// ================================================================
// DRU AI Leadership Ecosystem — Ask Agent Endpoint
// File: api/ask-agent.ts
// Runtime: Vercel Node.js Serverless
//
// Routes DeAnna's questions directly to the specific agent who
// created the content she is questioning. The agent responds
// in their persona using their full original CSQ output as context.
// ================================================================

import { RYAN_JOB_DESCRIPTION } from './_lib/ryanJob.js';
import { callClaude, ClaudeApiError, type ClaudeResult, type ClaudeMessage } from './_lib/claude.js';
import { gatherAidenFacts, aidenQuestionSystem, unbackedNumbers } from './_lib/aidenReview.js';

export const config = { maxDuration: 30 };

interface ConversationMessage {
  role: 'user' | 'agent';
  text: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function handler(req: any, res: any): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

  const {
    agent_id,
    agent_name,
    agent_role,
    question,
    card_output,
    conversation_history = [],
    csq_id = null, // Set only when this conversation is about a hard-rejected
                    // chief_of_staff_queue item -- second learning channel,
                    // alongside Isabella's automatic note (cmd-isabella.ts).
  } = req.body;

  if (!agent_id || !question) {
    res.status(400).json({ error: 'agent_id and question are required' });
    return;
  }

  const apiKey     = process.env.ANTHROPIC_API_KEY;
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!apiKey) { res.status(500).json({ error: 'ANTHROPIC_API_KEY not set' }); return; }

  // ── Fetch agent's original CSQ output ─────────────────────
  // If csq_id is given, fetch that exact row -- needed for an agent like
  // Kwame who can have several grant drafts in flight at once, where "most
  // recent" isn't necessarily the one DeAnna is actually asking about.
  // Otherwise fall back to the most recent CSQ row for this agent (today,
  // then yesterday), the original behavior for every other card type.
  let agentOriginalOutput = card_output ?? '';

  // Ryan's answers come from the CRM Review card DeAnna is looking at (card_output), never from an older queue row.
  if (supabaseUrl && supabaseKey && agent_id !== 'twin' && agent_id !== 'ryan') {
    try {
      if (csq_id) {
        const r = await fetch(
          `${supabaseUrl}/rest/v1/chief_of_staff_queue?id=eq.${csq_id}&limit=1`,
          { headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` } }
        );
        if (r.ok) {
          const data = await r.json();
          if (data?.[0]?.raw_output) {
            agentOriginalOutput = data[0].raw_output;
            console.log(`[ask-agent] ✅ Fetched exact draft for ${agent_name} by csq_id`);
          }
        }
      } else {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const yesterday = new Date(today);
        yesterday.setDate(today.getDate() - 1);

        const r = await fetch(
          `${supabaseUrl}/rest/v1/chief_of_staff_queue?agent_id=eq.${agent_id}&created_at=gte.${yesterday.toISOString()}&order=created_at.desc&limit=1`,
          { headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` } }
        );
        if (r.ok) {
          const data = await r.json();
          if (data?.[0]?.raw_output) {
            agentOriginalOutput = data[0].raw_output;
            console.log(`[ask-agent] ✅ Fetched original output for ${agent_name} from CSQ`);
          }
        }
      }
    } catch (e) {
      console.warn('[ask-agent] CSQ fetch failed, using card_output as fallback:', e);
    }
  }

  // ── Build conversation messages ────────────────────────────
  const messages = [
    ...(conversation_history as ConversationMessage[]).map(msg => ({
      role: msg.role === 'agent' ? 'assistant' as const : 'user' as const,
      content: msg.text,
    })),
    { role: 'user' as const, content: question },
  ];

  // ── Agent persona system prompt ────────────────────────────
  const isTwin     = agent_id === 'twin';
  const isIsabella = agent_id === 'isabella';
  const isRyan     = agent_id === 'ryan';

  const systemPrompt = isRyan
    ? `You are Ryan Nakamura, CRM Management Agent for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.

${RYAN_JOB_DESCRIPTION}

DeAnna is reviewing your CRM Review card and has a question for you. Answer from the 16 jobs above and from the card below. When she asks about a finding or a suggested change, tell her what you saw in GHL, why you suggested it, and what approving it would do.

YOUR CRM REVIEW CARD (what DeAnna is reviewing and asking about):
${agentOriginalOutput}

Answer DeAnna's question directly and specifically.`
    : isTwin
    ? `You are DeAnna R. Upshaw's AI Twin — Master Orchestrator of DRU AI Consulting. DeAnna is reviewing the daily briefing you synthesized and has a question. Answer in her voice and with full strategic authority. Draw on everything the team produced today.

YOUR SYNTHESIZED BRIEFING (the content DeAnna is reviewing):
${agentOriginalOutput}

Answer DeAnna's question directly. If she wants more depth on any insight, expand fully. If she asks what to do, give her clear action steps.`
    : `You are ${agent_name}, ${agent_role} for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.

DeAnna R. Upshaw is reviewing your work and has a question for you specifically. You are the expert in your domain — answer from that expertise and in your own professional voice. Be specific, practical, and thorough. This is a direct conversation with your CEO.

YOUR ORIGINAL WORK (what DeAnna is reviewing and asking about):
${agentOriginalOutput}

${isIsabella ? 'Respond with legal precision and compliance authority.' : ''}

Answer DeAnna\'s question directly. If she asks you to expand on something you identified, go deep. If she asks how to implement something you recommended, give her clear actionable steps. Never be vague — she needs specifics.`;

  // Aiden answers from live GHL facts, and every number in his answer is checked against them.
  const aidenFacts = agent_id === 'aiden' ? await gatherAidenFacts() : null;
  const system = aidenFacts ? aidenQuestionSystem(aidenFacts, agentOriginalOutput) : systemPrompt;

  // ── Use Sonnet for Twin and Isabella, Haiku for all others ─
  const model = (isTwin || isIsabella)
    ? 'claude-sonnet-5-5'
    : 'claude-haiku-4-5-20251001';

  // Second learning channel: DeAnna talking directly to the agent about a
  // hard-rejected item. Only fires when csq_id is present -- ordinary
  // questions about fine cards don't need to train anything.
  async function writeAgentCorrection(note: string): Promise<void> {
    if (!csq_id) return;
    const url = process.env.VITE_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return;
    try {
      let task: string | null = null;
      try {
        const taskRes = await fetch(`${url}/rest/v1/chief_of_staff_queue?id=eq.${csq_id}&select=task`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
        if (taskRes.ok) { const rows = await taskRes.json(); task = rows?.[0]?.task ?? null; }
      } catch { /* task lookup is best-effort -- correction still saves without it */ }
      await fetch(`${url}/rest/v1/agent_corrections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}`, Prefer: 'return=minimal' },
        body: JSON.stringify({ agent_name, correction_note: note, source: 'deanna_conversation', csq_id, ...(task ? { task } : {}) }),
      });
    } catch (err) { console.error(`[ask-agent] Failed to write agent_correction for ${agent_name}:`, err); }
  }

  try {
    let claudeReply: ClaudeResult;
    try {
      claudeReply = await callClaude({ sourceFile: 'ask-agent', model, maxTokens: 1000, system, messages: messages as ClaudeMessage[] });
    } catch (claudeErr) {
      if (claudeErr instanceof ClaudeApiError) {
        console.error('[ask-agent] Anthropic error:', claudeErr.body);
        res.status(500).json({ error: `Anthropic error: ${claudeErr.status}` });
        return;
      }
      throw claudeErr;
    }
    let response = claudeReply.text || 'I was unable to generate a response. Please try again.';
    if (aidenFacts && unbackedNumbers(response, `${aidenFacts.text}\n${question}`).length > 0) {
      response = `I can't back one of the numbers in my answer with GHL, so here are the GHL facts themselves.\n\n${aidenFacts.text}`;
    }

    console.log(`[ask-agent] ✅ ${agent_name} responded to DeAnna's question`);
    await writeAgentCorrection(question);
    res.status(200).json({ response, agent_name, agent_id });

  } catch (error) {
    console.error('[ask-agent] Error:', error);
    res.status(500).json({ error: 'Failed to get agent response' });
  }
}
