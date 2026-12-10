// api/cmd-isabella.ts
// Isabella Moreno — Director of Compliance
// Runs every 30 minutes 8am-4pm UTC via dru-isabella-review-rolling
// Picks up pending items (48hr window, max 25 per run), Sonnet only
// Isabella checks two things: trademarks and service classes (her original job, Dec 2, 2026).
// FIX: extractJSON replaces greedy regex that was causing SyntaxError on complex content

import type { VercelRequest, VercelResponse } from "@vercel/node";
export const config = { maxDuration: 300 };
import { GENIUS_MODE, VOICE_DNA, getAgentKnowledge, getCourseKnowledge, fetchBrandCopy, getAgentCorrections, rewriteMaxTokens, noteLaneFor } from './_lib/agentKnowledge.js';
import { SIMONE_MODEL, courseCardLabel } from './_lib/simoneCourse.js';
import { askClaude } from './_lib/claude.js';
import { isDirectToDeanna } from './_lib/directToDeanna.js';


export interface CSQItem {
  id: string; agent_id: string; agent_name: string; division: string;
  task: string; category: string; raw_output: string; priority: string;
  retry_count?: number; correction_notes?: string; parent_csq_id?: string;
  isabella_flags?: string;
}

// ── extractJSON: depth-tracking JSON extractor (fixes greedy regex SyntaxError) ──
function extractJSON(text: string): string {
  const start = text.indexOf('{');
  if (start === -1) throw new Error('No JSON object found in response');
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  throw new Error('Unterminated JSON object in response');
}

// Sonnet — Isabella only
async function callTwin(prompt: string, maxTokens = 2000): Promise<string> {
  return askClaude('cmd-isabella', prompt, maxTokens, 'claude-sonnet-5-5');
}

// Haiku — correction agent (Simone's lessons are rewritten on her own model, Claude Sonnet 5.5)
async function callAnthropic(prompt: string, maxTokens = 2000, model = 'claude-haiku-4-5-20251001'): Promise<string> {
  return askClaude('cmd-isabella', prompt, maxTokens, model);
}

async function getCSQItems(status: string, limit?: number, afterDate?: string): Promise<CSQItem[]> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return [];
  let query = `${url}/rest/v1/chief_of_staff_queue?status=eq.${status}&order=created_at.asc`;
  if (afterDate) query += `&created_at=gte.${afterDate}`;
  if (limit) query += `&limit=${limit}`;
  const res = await fetch(query, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!res.ok) return [];
  return await res.json();
}

async function updateCSQ(id: string, updates: Record<string, unknown>): Promise<void> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;
  await fetch(`${url}/rest/v1/chief_of_staff_queue?id=eq.${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify(updates),
  });
}

// Writes Isabella's final hard-reject note straight to the long-term training
// table, same table DeAnna's manual reject/edit in AdminApprovals already uses.
// This is the "first learning channel" -- automatic, no action needed from
// DeAnna. csq_id is set (not approval_id) since this item lives in
// chief_of_staff_queue, not approvals.
export async function writeAgentCorrection(agentName: string, note: string, csqId: string): Promise<void> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return;
  try {
    await fetch(`${url}/rest/v1/agent_corrections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}`, Prefer: 'return=minimal' },
      body: JSON.stringify({ agent_name: agentName, correction_note: note, source: 'isabella_hard_reject', csq_id: csqId }),
    });
  } catch (err) { console.error(`[isabella] Failed to write agent_correction for ${agentName}:`, err); }
}

// Returns Isabella's corrected text in memory -- no new queue row. The retry
// loop below keeps one draft in memory across every attempt and writes it to
// the same row once, at the end.
async function runIsabellaCorrectionText(item: CSQItem, currentContent: string, correctionNotes: string): Promise<string | null> {
  try {
    const agentKnowledge = courseCardLabel(item.task) ? await getCourseKnowledge() : await getAgentKnowledge();
    const agentCorrections = await getAgentCorrections(item.agent_name, noteLaneFor(item.agent_name, item.task));
    const output = await callAnthropic(
      `${GENIUS_MODE}\n\n${agentKnowledge}\n\n${VOICE_DNA}${agentCorrections}\n\nYou are ${item.agent_name}, working for DRU AI Consulting. Your previous submission for task "${item.task}" was returned with corrections:\nCORRECTION NOTES: ${correctionNotes}\nYOUR PREVIOUS OUTPUT: ${currentContent}\nProduce a corrected version that applies exactly what the correction notes above require, whether that is a trademark symbol or a service class fix. Full rules for both are in the knowledge base above.\nOutput ONLY the corrected content. No compliance notes or metadata.`,
      rewriteMaxTokens(currentContent),
      item.agent_name === 'Simone Laurent' || String(item.task).startsWith('course_video') || String(item.task).startsWith('course_deck') ? SIMONE_MODEL : 'claude-haiku-4-5-20251001'
    );
    return output || null;
  } catch (error) {
    console.error(`[isabella] Correction failed for ${item.agent_name}:`, error);
    return null;
  }
}

export interface IsabellaReview { content: string; cleared: boolean; flags: string; notes: string; error?: string }

// Isabella's two checks with up to two corrections. It returns her verdict and the latest text and saves
// nothing, so the queue run below and the course steps (api/_lib/courseCards.ts) share the same review.
// deadline: when given, no new correction is started after that moment.
export async function reviewWithIsabella(item: CSQItem, options: { deadline?: number } = {}): Promise<IsabellaReview> {
  let currentContent = item.raw_output;
  let finalFlags = 'none';
  let finalNotes = '';
  let cleared = false;
  try {
    const agentKnowledge = courseCardLabel(item.task) ? await getCourseKnowledge() : await getAgentKnowledge();
    const brandLine = await fetchBrandCopy('positioning');

    for (let attempt = 0; attempt <= 2; attempt++) {
      const raw = await callTwin(
        `${GENIUS_MODE}

You are Isabella Moreno, Director of Compliance for DRU AI Consulting.

${agentKnowledge}

Responsibilities, two checks:
1. Trademarks: DRU CLEAR™ carries ™ in exact casing, never abbreviated, in body copy and headlines. DRU AI Leadership Ecosystem, DRU AI Transformation Pathway, 5C Cultural DNA, 5D Leadership, AI Sales Mastery, and From Confusion to Confidence with AI are written plain, in full and in exact casing, and that is correct. A ™ placed on any of these six names is the item to flag. Hashtags are written without ™ or any other symbol, per platform convention (for example #DRUCLEAR, not #DRUCLEARtm). That is the correct, compliant form for a hashtag.
2. Service classes: content stays within Classes 35, 41, and 42. Content outside these classes is flagged.

Business name: DRU AI Consulting is the registered business name and is written without ™. That is correct.

Brand line order: wherever the brand line is written as two lines, the order is the order of the approved brand line below, first line first.
${brandLine}
A draft with the two lines in this order is correct and is left as written. Where the brand line sits in the copy, including inside a sentence, is the writer's choice and is left as written; the order is the item checked. A draft with the two lines in the opposite order → cleared:false, and correction_notes states the approved order above as the fix.

Clearing standard:
- Marks written correctly, in exact casing and with the full mark name, and content within Classes 35, 41, and 42 → cleared:true
- A brand phrase (see the brand vocabulary section above) written without ™ is correct and is left as written
- The six plain framework names above, written without ™, are correct and are left as written
- A mark written incorrectly → cleared:false, state exactly which mark and where
- Content outside the classes → cleared:false, state exactly what is outside
- A self-issued compliance stamp or clearance signature embedded in the content → cleared:false, state that clearance is removed from the body

Legal & Finance exception: content from the Legal & Finance division is internal operational advisory for DeAnna. Check marks and service class usage as normal, and treat the surrounding operational subject matter as within Class scope. If the marks are correct, return cleared:true.

Community Connection exception: content from the Community Connection division is educational community content for Navigator and Accelerator subscribers. Framework lessons, action challenges, daily insights, and strategic edge posts are within Class 41 (educational) and Class 35 (community facilitation). UPSELL SIGNAL notes in Zoe and Micah outputs are internal routing instructions and count as compliant class usage. If the marks are correct, return cleared:true.

correction_notes is your completed verdict. Reach your conclusion first, then write down the finished answer: the specific issue and the exact fix, in one to three plain sentences, in the voice of someone announcing a decision they've already made. Give each issue its own clean sentence in that same finished voice.

AGENT: ${item.agent_name} | TASK: ${item.task}
CONTENT: ${currentContent}

Output ONLY this JSON:
{"cleared":true,"flags":"none","correction_notes":"Content reviewed. Both checks passed."}
OR: {"cleared":false,"flags":"specific issue — name which check applies: trademark or service class","correction_notes":"Exact correction instruction"}`,
        4000
      );

      const result = JSON.parse(extractJSON(raw));
      finalFlags = result.flags ?? 'none';
      finalNotes = result.correction_notes ?? '';

      if (result.cleared) { cleared = true; break; }
      if (attempt === 2) break;
      if (options.deadline && Date.now() > options.deadline) break;

      console.log(`[isabella] Correction applied for ${item.agent_name} (attempt ${attempt + 1})`);
      const corrected = await runIsabellaCorrectionText(item, currentContent, finalNotes);
      if (corrected) currentContent = corrected;
    }
    return { content: currentContent, cleared, flags: finalFlags, notes: finalNotes };
  } catch (error) {
    console.error(`[isabella] Sonnet call failed for ${item.agent_name}:`, error);
    return { content: currentContent, cleared: false, flags: finalFlags, notes: finalNotes, error: error instanceof Error ? error.message : String(error) };
  }
}

async function processIsabellaItem(item: CSQItem): Promise<'cleared' | 'rejected' | 'error'> {
  try {
    // A grant_application_draft item can reach this cron as an empty
    // placeholder -- ghl-agent-trigger.ts queues it instantly and hands off
    // to process-on-demand.ts to actually research and write it (Aug 31,
    // 2026). If the on-demand chain hasn't gotten to it yet, there's nothing
    // here yet to review -- leave it pending rather than judging empty
    // content, and let the next on-demand attempt or the next cron pass
    // pick it up once Kwame has actually written something.
    if (item.task === 'grant_application_draft' && !String(item.raw_output ?? '').trim()) {
      console.log(`[isabella] Skipping empty grant placeholder, not yet drafted: ${item.id}`);
      return 'error';
    }

    const review = await reviewWithIsabella(item);
    if (review.error) return 'error';
    const { content: currentContent, flags: finalFlags, notes: finalNotes, cleared } = review;

    if (cleared) {
      await updateCSQ(item.id, {
        raw_output: currentContent,
        isabella_flags: finalFlags,
        isabella_cleared_at: new Date().toISOString(),
        status: 'isabella_cleared',
      });
      return 'cleared';
    } else {
      await updateCSQ(item.id, {
        raw_output: currentContent,
        isabella_flags: finalFlags,
        correction_notes: finalNotes,
        governance_cleared: false,
        status: 'rejected',
      });
      console.warn(`[isabella] HARD REJECT: ${item.agent_name} — ${finalFlags}`);
      // First learning channel: save the final note automatically, no
      // action needed from DeAnna. If she also talks to the agent about
      // this item from the card, that's the second channel (ask-agent.ts).
      await writeAgentCorrection(item.agent_name, finalNotes, item.id);
      return 'rejected';
    }
  } catch (error) {
    console.error(`[isabella] Review could not be saved for ${item.agent_name}:`, error);
    return 'error';
  }
}

async function runIsabella(): Promise<{ reviewed: number; cleared: number; sent_back: number; rejected: number }> {
  const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  // An item with no written text has nothing to review. It is left pending, makes no model call, and does not use one of the 25 places in this run.
  const waiting = await getCSQItems('pending', 100, cutoff);
  const written = waiting.filter(i => String(i.raw_output ?? '').trim() !== '');
  // DeAnna's finance team, account team and AI Governance team go straight to her Hub card. If one of their items is waiting here, it moves on with no review and no model call.
  const direct = written.filter(i => isDirectToDeanna(i.agent_name));
  for (const d of direct) {
    await updateCSQ(d.id, { status: 'pipeline_approved', pipeline_approved_at: new Date().toISOString() });
  }
  if (direct.length > 0) console.log(`[isabella] ${direct.length} item(s) from DeAnna's finance, account and AI Governance teams moved straight to her card, not reviewed.`);
  const pending = written.filter(i => !isDirectToDeanna(i.agent_name)).slice(0, 25);
  const blankSkipped = waiting.filter(i => String(i.raw_output ?? '').trim() === '').length;
  if (blankSkipped > 0) console.log(`[isabella] Left ${blankSkipped} blank item(s) pending, nothing to review.`);
  console.log(`[isabella] Reviewing ${pending.length} pending items (max 25, 48hr window, concurrent batches of 5)...`);
  if (pending.length === 0) return { reviewed: 0, cleared: 0, sent_back: 0, rejected: 0 };
  let cleared = 0; let rejected = 0;
  const BATCH_SIZE = 5;

  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    const batch = pending.slice(i, i + BATCH_SIZE);
    const outcomes = await Promise.all(batch.map(processIsabellaItem));
    for (const outcome of outcomes) {
      if (outcome === 'cleared') cleared++;
      else if (outcome === 'rejected') rejected++;
      // 'error' → no counter increment, item stays pending and will be retried next run
    }
  }

  // sent_back is kept at 0 and in the return shape for compatibility -- each
  // item now fully resolves (cleared or rejected) within one pass instead of
  // spawning a follow-up row for a future cron run to pick up.
  console.log(`[isabella] ${pending.length} reviewed: ${cleared} cleared, ${rejected} rejected`);
  return { reviewed: pending.length, cleared, sent_back: 0, rejected };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-cron-secret');
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  const incomingSecret = req.headers['x-cron-secret'];
  if (incomingSecret !== undefined && incomingSecret !== process.env.CRON_SECRET) {
    res.status(401).json({ error: 'Unauthorized' }); return;
  }
  console.log('[cmd-isabella] Isabella review triggered');
  const result = await runIsabella();
  res.status(202).json({ success: true, ...result });
}
