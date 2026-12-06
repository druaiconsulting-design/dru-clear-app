// api/travis-video-scripts.ts  —  ADMIN REPO (dru-clear-app)
// Travis Wealthy — Video Script Pipeline
//
// Five studio agents write 60-second avatar scripts for DeAnna's brand,
// each from their own lane. Scripts gate through Isabella before landing
// in the Intelligence Hub as video_script approval cards.
//
// Travis-render.ts (members repo) reads those approved cards via shared
// Supabase and submits them to HeyGen. The two files never call each other
// directly — Supabase is the bridge.
//
// Flow per script day:
//   pg_cron fires → agent writes script → Isabella reviews (2 tries)
//   PASS  → approvals (category: video_script, status: pending) + SMS to DeAnna
//   FAIL  → rejection logged to CSQ with both Isabella notes for agent training
//
// Rotation (10am CDT = 15:00 UTC, which is 9am CST in winter):
//   Monday    (job 212) — Darius King       viral hook / scroll-stopper
//   Wednesday (job 213) — Nia Robinson      authority thought leadership
//   Thursday  (job 214) — Chloe Dubois      CTA / conversion-focused
//   Saturday  (job 215) — Zara Ahmed        launch / momentum energy
//   Tue to Sun (job 216) — Amelia Santos    60-second script spoken as DeAnna by an agent,
//                                           plus on-screen captions, from Camila's weekly
//                                           theme and that day's Darius King post
//                                           (starts Tuesday, Dec 1, 2026)
//
// Darius, Nia, Chloe and Zara each fire on their one day. Amelia fires Tuesday through Sunday.

import type { VercelRequest, VercelResponse } from "@vercel/node";
export const config = { maxDuration: 300 };

import { GENIUS_MODE, VOICE_DNA, DIRECT_RESPONSE_PHILOSOPHY, fetchBrandCopy, getAgentCorrections, FRAMEWORK_NAMES, BRAND_VOCABULARY } from './_lib/agentKnowledge.js';
import { getLatestCamilaBrief } from './_lib/camilaInputs.js';
import { getWeekPosts, chicagoWeekStart } from './_lib/weekPosts.js';
import { askClaude } from './_lib/claude.js';
import { readWriterReply, replyText } from './_lib/writerReply.js';

// What each writer is told about the two video directions that ride on the card.
const HEYGEN_MOVEMENT_CODE = 'heygen_movement is the direction for how DeAnna moves in this video: her gestures, facial expression and posture. Begin with a sentence for her overall manner. Then give each gesture as: On "exact words from the script", a short physical action. Leave a few sentences between gestures. Keep it within 1,200 characters.';
const HEYGEN_TREATMENT_CODE = 'Wardrobe, setting, lighting, camera and graphics belong in treatment.';
const HIGGSFIELD_DIRECTION_CODE = "Higgsfield_direction is what moves in this video, starting from DeAnna's picture. Describe her action first, then the camera move in film terms such as push in, pull back wide or arc shot, then the mood. The picture already shows her outfit, the setting and the light.";
const DIRECTIONS_CODE = `${HEYGEN_MOVEMENT_CODE} ${HEYGEN_TREATMENT_CODE}\n\n${HIGGSFIELD_DIRECTION_CODE}`;
const DIRECTIONS_SHAPE = '"heygen_movement":"the HeyGen movement direction","higgsfield_direction":"the Higgsfield direction",';

const FRAMEWORK_KNOWLEDGE = `
## THE DRU AI TRANSFORMATION PATHWAY
Sequential journey every client walks — no shortcuts, no skipped steps:
Discover → Diagnose → Design → Deploy → Dominate
- DISCOVER: Uncover where the organization is today and where AI can take them
- DIAGNOSE: Deep analysis across all frameworks — identify gaps and highest-impact opportunities
- DESIGN: Build the strategy, execution plan, and alignment system
- DEPLOY: Activate transformation — implement frameworks with live facilitation
- DOMINATE: Sustain, measure, and scale AI leadership results

## THE 4 FRAMEWORKS — TRUE MEANINGS

### DRU CLEAR™ — The Connector (Flagship) | $7,500 | 3 sessions x 90 min
NOT just an assessment. The complete AI readiness diagnosis, strategy design, and
execution alignment system that CONNECTS all four frameworks into a unified strategy.
- C — CLARITY: Define the AI vision with precision. Where are you going, why does it matter?
- L — LEADERSHIP: AI fluency, executive sponsorship, strategic conviction top-down and inside-out.
- E — EXECUTION: Close the gap between strategy and action. Identify processes and capabilities.
- A — ALIGNMENT: Unify around a single AI strategy. Break silos, synchronize departments.
- R — RESULTS: Define, measure, and demonstrate ROI. What gets measured gets transformed.

### 5C Cultural DNA — Culture | $6,000 | 3 sessions x 90 min
Theme: Learn IT. Live IT. Lead IT. Leadership Thinking with AI.
Most organizations don't have an AI problem — they have a CULTURE problem.
- COMMUNICATION: Foundation. How leaders and teams share vision and create clarity around AI.
- CONNECTION: Relational layer. Trust and meaningful relationships that enable collaboration.
- COLLABORATION: Action layer. Breaking silos so AI initiatives flow through the whole organization.
- COACHING: Development layer. Building confidence and competency from the inside out.
- CULTURE TRANSFORMATION: Outcome. From resistance and fear to ownership and strategic adoption.

### 5D Leadership — Leadership | $6,500 | 3 sessions x 90 min
An AI-infused methodology where personal mastery and strategic impact develop together.
- I. SELF: Personal mastery. How a leader thinks, decides, and shows up.
- II. PEOPLE: Relational intelligence. Connects with and develops the individuals around them.
- III. TEAM: Collective effectiveness. Builds cohesion, trust, and high performance.
- IV. ORGANIZATION: Systemic strength. Aligns culture, strategy, and operations.
- V. VISIONARY: Strategic impact. Sees beyond today, positions organization to lead.

### AI Sales Mastery — Sales | $6,000 | 3 sessions x 90 min
Combines DISC behavioral insights with AI. Selling stops feeling like selling.
- HYPER-PERSONALIZED OUTREACH AT SCALE: Right person, right message, right time — every time.
- SPEAK YOUR CLIENT'S DECISION LANGUAGE: DISC gives you the map. AI gives you the speed.
- PREDICT OBJECTIONS BEFORE THEY HAPPEN: Stop reacting and start anticipating.
- CLOSE WITH CONFIDENCE, NOT PRESSURE: Clarity makes closing a natural next step.
- BUILD LONG-TERM CLIENT RELATIONSHIPS: Not transactions — transformation.

## HOW THE FRAMEWORKS RELATE
DRU CLEAR™ is the CONNECTOR — anchors every engagement.
Bundles: Full Ecosystem $26,000 | DRU CLEAR + 2 $19,500 | DRU CLEAR + 1 $13,500
Diagnostics: Executive Diagnostic $4,997 (120 min) | Strategic Diagnostic $3,497 (90 min)
Course: From Confusion to Confidence with AI — Self-Paced $1,497 | Cohort $7,997 | Mastermind $12,997
`;

// ── Anthropic callers ─────────────────────────────────────────────────────────
// Sonnet for Isabella (quality gate), Haiku for agents (cost efficiency)
async function callSonnet(prompt: string, maxTokens = 800): Promise<string> {
  return askClaude('travis-video-scripts', prompt, maxTokens, 'claude-sonnet-5-5');
}

async function callHaiku(prompt: string, maxTokens = 3500): Promise<string> {
  return askClaude('travis-video-scripts', prompt, maxTokens, 'claude-haiku-4-5-20251001');
}

// ── Supabase helpers ──────────────────────────────────────────────────────────
function sbHeaders() {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase env not set');
  return { url, headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` } };
}

async function sbPost(path: string, body: unknown): Promise<any[] | null> {
  const { url, headers } = sbHeaders();
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method: 'POST',
    headers: { ...headers, Prefer: 'return=representation' },
    body: JSON.stringify(body),
  });
  if (!res.ok) { console.error(`[sb POST ${path}] ${res.status} ${await res.text()}`); return null; }
  return res.json();
}

// ── Brand marks ───────────────────────────────────────────────────────────────
async function fetchBrandMarks(): Promise<string> {
  return FRAMEWORK_NAMES.join(', ');
}

// ── Write approved script to approvals table ──────────────────────────────────
// output field format: script text + JSON block at end (treatment, heygen_movement, higgsfield_direction).
// parseCard (api/_lib/travisLine.ts), parseCreative (members travis-render.ts) and the card page read this format.
async function writeVideoScriptApproval({
  agentId, agentName, division, title, scriptText, treatment, heygenMovement, higgsfieldDirection, taskBrief,
  linkedinCaption, facebookCaption, instagramCaption,
}: {
  agentId: string; agentName: string; division: string; title: string;
  scriptText: string; treatment: string; heygenMovement: string; higgsfieldDirection: string; taskBrief: string;
  linkedinCaption: string; facebookCaption: string; instagramCaption: string;
}): Promise<string | null> {
  // The notes and the two directions ride as trailing JSON, which is cut off before anything is spoken.
  const block = {
    ...(treatment ? { treatment } : {}),
    ...(heygenMovement ? { heygen_movement: heygenMovement } : {}),
    ...(higgsfieldDirection ? { higgsfield_direction: higgsfieldDirection } : {}),
  };
  const output = Object.keys(block).length ? `${scriptText}\n${JSON.stringify(block, null, 2)}` : scriptText;

  const rows = await sbPost('approvals', {
    agent_name: agentName,
    agent_role: division,
    division,
    source: `${agentId}_video_script`,
    trigger_type: 'video_script_daily',
    task_brief: taskBrief,
    output,
    edited_output: null,
    category: 'video_script',
    platform: 'Video',
    title,
    status: 'pending',
    priority: 'high',
    notify_deanna: false,
    archived: false,
    linkedin_content: linkedinCaption || scriptText,
    facebook_content: facebookCaption || '',
    instagram_caption: instagramCaption || '',
  });
  return Array.isArray(rows) && rows.length > 0 ? rows[0].id : null;
}

// ── Log hard rejection to CSQ for agent training ──────────────────────────────
async function logRejection(
  agentId: string, agentName: string, division: string,
  script: string, reason1: string, reason2: string
): Promise<void> {
  await sbPost('chief_of_staff_queue', {
    agent_id: agentId, agent_name: agentName, division,
    task: 'video_script_daily', category: 'video_script',
    raw_output: script,
    priority: 'normal', status: 'rejected', retry_count: 2,
    correction_notes: `ATTEMPT 1 REJECTION:\n${reason1}\n\nATTEMPT 2 REJECTION:\n${reason2}\n\nHard rejection after 2 attempts. Study both notes to improve future scripts.`,
  });
}

// ── SMS to DeAnna when script passes Isabella ─────────────────────────────────
async function fireVideoScriptSMS(agentName: string, approvalId: string): Promise<void> {
  const webhookUrl = process.env.GHL_NOTIFICATION_WEBHOOK_URL;
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'druaiconsulting@gmail.com',
        phone: '+19796186671',
        first_name: 'DeAnna',
        last_name: 'Upshaw',
        agent_name: agentName,
        division: 'Video Production',
        task: 'video_script_daily',
        approval_id: approvalId,
        summary: `📝 ${agentName} has a new video script ready for your review.`,
        triggered_at: new Date().toISOString(),
        review_url: 'https://app.druaiconsulting.com/admin-approvals',
        sms_body: `DRU AI Consulting | 📝 ${agentName} video script ready.\n\nReview: app.druaiconsulting.com/admin-approvals`,
        email_subject: `DRU AI Consulting — ${agentName} Video Script Ready`,
        email_body: `${agentName} has submitted a video script for Travis's pipeline.\n\nReview and approve:\nhttps://app.druaiconsulting.com/admin-approvals\n\n— DRU AI Leadership Ecosystem`,
      }),
    });
    console.log(`[travis-video-scripts] SMS sent for ${agentName}`);
  } catch (err) { console.warn('[travis-video-scripts] SMS failed (non-fatal):', err); }
}

// ── Isabella compliance gate ──────────────────────────────────────────────────
// Sonnet only — this is a quality gate, not a cost-optimization task.
async function runIsabellaReview(
  script: string, agentName: string, attempt: number, priorReason?: string
): Promise<{ pass: boolean; reason: string }> {
  const brandMarks = await fetchBrandMarks();
  const priorContext = priorReason
    ? `\n\nThe earlier review (attempt ${attempt - 1}) said:\n${priorReason}\nThe writer has rewritten the script based on this feedback, and you review the new version with that in mind.`
    : '';

  const raw = await callSonnet(
    `${GENIUS_MODE}

You are Isabella Moreno, Director of Compliance for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.

You review this video script before it enters the approval queue.

${BRAND_VOCABULARY}

Responsibilities, two checks:
1. Trademarks: DRU CLEAR™ carries ™ in exact casing, never abbreviated, in body copy and headlines. DRU AI Leadership Ecosystem, DRU AI Transformation Pathway, 5C Cultural DNA, 5D Leadership, AI Sales Mastery, and From Confusion to Confidence with AI are written plain, in full and in exact casing, and that is correct. A ™ placed on any of these six names is the item to flag.
2. Service classes: content stays within Classes 35, 41, and 42. Content outside these classes is flagged.

Business name: DRU AI Consulting is the registered business name and is written without ™. That is correct.

Clearing standard:
- Marks written correctly, in exact casing and with the full mark name, and content within Classes 35, 41, and 42 → pass:true
- A brand phrase (see the brand vocabulary section above) written without ™ is correct and is left as written
- The six plain framework names above, written without ™, are correct and are left as written
- A mark written incorrectly → pass:false, state exactly which mark and where
- Content outside the classes → pass:false, state exactly what is outside

Approved trademark marks: ${brandMarks}
${priorContext}

SCRIPT:
${script}

reason is your completed verdict. Reach your conclusion first, then write the finished answer in one to three plain sentences. On a pass, name the two checks that passed. On a fail, name which check applies (trademark or service class), quote the exact words from the script, and give the exact fix, so the writer can correct it.

Reply with valid JSON, with no markdown fences:
{"pass":true,"reason":"Both checks passed."}
or
{"pass":false,"reason":"Check that applies, the exact words, and the exact fix."}`,
    4000
  );

  try {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('No JSON found');
    const parsed = JSON.parse(raw.slice(start, end + 1));
    return { pass: !!parsed.pass, reason: parsed.reason ?? 'No reason provided' };
  } catch {
    return { pass: false, reason: 'Isabella review failed to parse — treating as rejection for safety' };
  }
}

// ── Parse agent JSON output ───────────────────────────────────────────────────
function parseAgentOutput(raw: string): {
  script: string; treatment: string; heygenMovement: string; higgsfieldDirection: string;
  linkedinCaption: string; facebookCaption: string; instagramCaption: string;
} {
  const parsed = readWriterReply(raw);
  const script = replyText(parsed?.script);
  if (!script) {
    // A reply in the JSON shape that cannot be read is never put on a card as the words to speak.
    if (/"script"\s*:/i.test(raw) || !raw.trim()) throw new Error('The writer\'s reply could not be read');
    return { script: raw, treatment: '', heygenMovement: '', higgsfieldDirection: '', linkedinCaption: raw, facebookCaption: '', instagramCaption: '' };
  }
  return {
    script,
    treatment:           replyText(parsed?.treatment),
    heygenMovement:      replyText(parsed?.heygen_movement),
    higgsfieldDirection: replyText(parsed?.higgsfield_direction),
    linkedinCaption:     replyText(parsed?.linkedin_caption) || script,
    facebookCaption:     replyText(parsed?.facebook_caption),
    instagramCaption:    replyText(parsed?.instagram_caption),
  };
}

// Asks the writer, and asks once more if the reply cannot be read.
async function readReply<T>(generate: () => Promise<string>, parse: (raw: string) => T): Promise<T> {
  const first = await generate();
  try { return parse(first); }
  catch (err: any) {
    console.warn(`[travis-video-scripts] reply unreadable, asking again: ${err?.message ?? err}`);
    return parse(await generate());
  }
}

// ── Shared orchestrator: 2 tries through Isabella, SMS on pass, log on fail ───
async function runWithIsabellaGate(
  agentId: string, agentName: string, division: string, title: string, taskBrief: string,
  generateScript: () => Promise<string>,
  generateScriptWithFeedback: (reason: string) => Promise<string>,
): Promise<{ approvalId: string | null; result: 'passed' | 'rejected' | 'error' }> {
  try {
    // Attempt 1
    const parsed1 = await readReply(generateScript, parseAgentOutput);
    const review1 = await runIsabellaReview(parsed1.script, agentName, 1);

    if (review1.pass) {
      const approvalId = await writeVideoScriptApproval({ agentId, agentName, division, title, taskBrief, scriptText: parsed1.script, ...parsed1 });
      if (approvalId) await fireVideoScriptSMS(agentName, approvalId);
      console.log(`[travis-video-scripts] ${agentName} passed Isabella (attempt 1) → approval ${approvalId}`);
      return { approvalId, result: 'passed' };
    }
    console.log(`[travis-video-scripts] ${agentName} attempt 1 rejected: ${review1.reason}`);

    // Attempt 2 — agent receives Isabella's exact feedback
    const parsed2 = await readReply(() => generateScriptWithFeedback(review1.reason), parseAgentOutput);
    const review2 = await runIsabellaReview(parsed2.script, agentName, 2, review1.reason);

    if (review2.pass) {
      const approvalId = await writeVideoScriptApproval({ agentId, agentName, division, title, taskBrief, scriptText: parsed2.script, ...parsed2 });
      if (approvalId) await fireVideoScriptSMS(agentName, approvalId);
      console.log(`[travis-video-scripts] ${agentName} passed Isabella (attempt 2) → approval ${approvalId}`);
      return { approvalId, result: 'passed' };
    }

    // Hard rejection — log both reasons for training
    console.warn(`[travis-video-scripts] ${agentName} hard rejected after 2 attempts`);
    await logRejection(agentId, agentName, division, parsed2.script, review1.reason, review2.reason);
    return { approvalId: null, result: 'rejected' };

  } catch (err: any) {
    console.error(`[travis-video-scripts] ${agentName} error:`, err?.message ?? err);
    return { approvalId: null, result: 'error' };
  }
}

// ── Agent: Darius King — Viral hook, scroll-stopper energy ───────────────────
async function runDariusVideoScript(): Promise<{ approvalId: string | null; result: string }> {
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
  const brandMarks = await fetchBrandMarks();
  const positioning = await fetchBrandCopy('positioning');

  const buildPrompt = (feedback = '') => `${GENIUS_MODE}\n\n${DIRECT_RESPONSE_PHILOSOPHY}\n\nYou are Darius King, Copy Writer for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.\nPositioning: "${positioning}." Every script stops the scroll in the first 3 seconds.\nTRADEMARK RULES: DRU CLEAR™ carries ™ and every other framework name is written plain. APPROVED FRAMEWORKS: ${brandMarks}\nSERVICE CLASS RULES: Classes 35, 41, 42 only.\n\nFRAMEWORK REFERENCE — use exact definitions, never paraphrase or invent:\n${FRAMEWORK_KNOWLEDGE}\n${feedback ? `\nISABELLA COMPLIANCE FEEDBACK — fix these issues before rewriting:\n${feedback}\n` : ''}\nToday: ${today}\n\nWrite a 60-second avatar video script for DeAnna R. Upshaw.\nFormat: scroll-stopping hook (first 3 seconds — create a feeling), sharp insight from one DRU framework, clear CTA to assessment.druaiconsulting.com.\nEnergy: punchy, high-energy, never stiff. This is Darius — make it hit.\n\n${DIRECTIONS_CODE}\n\nReturn ONLY valid JSON — no markdown fences, no preamble:\n{"script":"full word-for-word script DeAnna speaks to camera","treatment":"Darius direction: energy level, pacing, wardrobe vibe, any visual note",${DIRECTIONS_SHAPE}"linkedin_caption":"60-90 word LinkedIn caption for when this video posts","facebook_caption":"60-90 word Facebook caption","instagram_caption":"50-70 word Instagram caption with 5-7 hashtags"}`;

  return runWithIsabellaGate(
    'darius', 'Darius King', 'Content & Brand',
    `🎬 Darius — Viral Script | ${today}`,
    `Viral hook script — Darius King | ${today}`,
    () => callHaiku(buildPrompt()),
    (reason) => callHaiku(buildPrompt(reason)),
  );
}

// ── Agent: Nia Robinson — Authority thought leadership ────────────────────────
async function runNiaVideoScript(): Promise<{ approvalId: string | null; result: string }> {
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
  const brandMarks = await fetchBrandMarks();

  const buildPrompt = (feedback = '') => `${GENIUS_MODE}\n\nYou are Nia Robinson, Content Strategist for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.\nTRADEMARK RULES: DRU CLEAR™ carries ™ and every other framework name is written plain. APPROVED FRAMEWORKS: ${brandMarks}\nSERVICE CLASS RULES: Classes 35, 41, 42 only.\n\nFRAMEWORK REFERENCE — use exact definitions, never paraphrase or invent:\n${FRAMEWORK_KNOWLEDGE}\n${feedback ? `\nISABELLA COMPLIANCE FEEDBACK — fix these issues before rewriting:\n${feedback}\n` : ''}\nToday: ${today}\n\nWrite a 60-second avatar video script for DeAnna R. Upshaw.\nNia's angle: authority thought leadership. Position DeAnna as the expert senior leaders turn to when they need clarity on AI — not a tool vendor, not a coach, the strategic authority. One insight, one framework reference, one moment where the viewer thinks "she gets exactly where I am."\nCTA: assessment.druaiconsulting.com\n\n${DIRECTIONS_CODE}\n\nReturn ONLY valid JSON — no markdown fences, no preamble:\n{"script":"full word-for-word script DeAnna speaks to camera","treatment":"Nia direction: tone, pacing, authority level, visual note",${DIRECTIONS_SHAPE}"linkedin_caption":"60-90 word LinkedIn caption","facebook_caption":"60-90 word Facebook caption","instagram_caption":"50-70 word Instagram caption with 5-7 hashtags"}`;

  return runWithIsabellaGate(
    'nia', 'Nia Robinson', 'Marketing',
    `🎬 Nia — Authority Script | ${today}`,
    `Authority thought leadership script — Nia Robinson | ${today}`,
    () => callHaiku(buildPrompt()),
    (reason) => callHaiku(buildPrompt(reason)),
  );
}

// ── Agent: Chloe Dubois — CTA-focused, conversion copy ───────────────────────
async function runChloeVideoScript(): Promise<{ approvalId: string | null; result: string }> {
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
  const brandMarks = await fetchBrandMarks();

  const buildPrompt = (feedback = '') => `${GENIUS_MODE}\n\nYou are Chloe Dubois, Video Script Writer for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.\nTRADEMARK RULES: DRU CLEAR™ carries ™ and every other framework name is written plain. APPROVED FRAMEWORKS: ${brandMarks}\nSERVICE CLASS RULES: Classes 35, 41, 42 only.\n\nFRAMEWORK REFERENCE — use exact definitions, never paraphrase or invent:\n${FRAMEWORK_KNOWLEDGE}\n${feedback ? `\nISABELLA COMPLIANCE FEEDBACK — fix these issues before rewriting:\n${feedback}\n` : ''}\nToday: ${today}\n\nWrite a 60-second avatar video script for DeAnna R. Upshaw.\nChloe's angle: conversion copy. Every word earns its place. The hook creates urgency, the body removes the last objection standing between this viewer and taking action, the close makes assessment.druaiconsulting.com feel like the only logical next step. RGS energy — this script moves people.\n\n${DIRECTIONS_CODE}\n\nReturn ONLY valid JSON — no markdown fences, no preamble:\n{"script":"full word-for-word script DeAnna speaks to camera","treatment":"Chloe direction: CTA emphasis, pacing, energy level, visual note",${DIRECTIONS_SHAPE}"linkedin_caption":"60-90 word LinkedIn caption","facebook_caption":"60-90 word Facebook caption","instagram_caption":"50-70 word Instagram caption with 5-7 hashtags"}`;

  return runWithIsabellaGate(
    'chloe', 'Chloe Dubois', 'Revenue, Growth & Sales',
    `🎬 Chloe — Conversion Script | ${today}`,
    `CTA conversion script — Chloe Dubois | ${today}`,
    () => callHaiku(buildPrompt()),
    (reason) => callHaiku(buildPrompt(reason)),
  );
}

// ── Agent: Zara Ahmed — Launch and momentum energy ────────────────────────────
async function runZaraVideoScript(): Promise<{ approvalId: string | null; result: string }> {
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
  const brandMarks = await fetchBrandMarks();

  const buildPrompt = (feedback = '') => `${GENIUS_MODE}\n\nYou are Zara Ahmed, Product Launch Strategist for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.\nTRADEMARK RULES: DRU CLEAR™ carries ™ and every other framework name is written plain. APPROVED FRAMEWORKS: ${brandMarks}\nSERVICE CLASS RULES: Classes 35, 41, 42 only.\n\nFRAMEWORK REFERENCE — use exact definitions, never paraphrase or invent:\n${FRAMEWORK_KNOWLEDGE}\n${feedback ? `\nISABELLA COMPLIANCE FEEDBACK — fix these issues before rewriting:\n${feedback}\n` : ''}\nToday: ${today}\n\nWrite a 60-second avatar video script for DeAnna R. Upshaw.\nZara's angle: launch and momentum energy. Announcements, milestones, upcoming events, new offers. The script creates excitement and signals that something important is happening in DeAnna's world right now. Tie to a current or upcoming offer. CTA: assessment.druaiconsulting.com.\n\n${DIRECTIONS_CODE}\n\nReturn ONLY valid JSON — no markdown fences, no preamble:\n{"script":"full word-for-word script DeAnna speaks to camera","treatment":"Zara direction: launch energy, excitement level, visual note",${DIRECTIONS_SHAPE}"linkedin_caption":"60-90 word LinkedIn caption","facebook_caption":"60-90 word Facebook caption","instagram_caption":"50-70 word Instagram caption with 5-7 hashtags"}`;

  return runWithIsabellaGate(
    'zara', 'Zara Ahmed', 'Revenue, Growth & Sales',
    `🎬 Zara — Launch Script | ${today}`,
    `Launch and momentum script — Zara Ahmed | ${today}`,
    () => callHaiku(buildPrompt()),
    (reason) => callHaiku(buildPrompt(reason)),
  );
}

// ── Agent: Amelia Santos — 60-second video script and captions ───────────────
// Starts Tuesday, Dec 1, 2026 and runs every day. Each morning she reads Camila's weekly
// theme and that day's Darius King post, writes the 60-second script an agent speaks as
// DeAnna (first person), and writes the on-screen captions for it. DeAnna edits the card,
// makes the video, and posts the same video on all three platforms. Darius's post is the
// written text for each platform. The weekly theme title lands on the card through the
// approvals_set_week_theme database trigger.
const AMELIA_START_DATE = '2026-12-01';

// Central-time calendar date as YYYY-MM-DD.
function chicagoDate(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}

async function sbGetRows(path: string): Promise<any[]> {
  const { url, headers } = sbHeaders();
  const res = await fetch(`${url}/rest/v1/${path}`, { headers });
  if (!res.ok) { console.error(`[sb GET ${path}] ${res.status} ${await res.text()}`); return []; }
  return res.json();
}

// Darius's newest post from the given day (Central time) that has not been rejected.
// Returns his hook plus the LinkedIn, Facebook and Instagram versions as text.
async function getDariusPostFor(dayCt: string): Promise<string> {
  const rows = await sbGetRows(
    'chief_of_staff_queue?agent_id=eq.darius&task=eq.generate_daily_linkedin_post&status=neq.rejected&order=created_at.desc&limit=30&select=raw_output,created_at'
  );
  const row = rows.find(r => chicagoDate(new Date(r.created_at)) === dayCt);
  if (!row) return '';
  const raw = String(row.raw_output ?? '');
  try {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end === -1) throw new Error('No JSON');
    const p = JSON.parse(raw.slice(start, end + 1));
    return [
      p.hook ? `Hook: ${p.hook}` : '',
      p.linkedin_content ? `LinkedIn version:\n${p.linkedin_content}` : '',
      p.facebook_content ? `Facebook version:\n${p.facebook_content}` : '',
      p.instagram_caption ? `Instagram version:\n${p.instagram_caption}` : '',
    ].filter(Boolean).join('\n\n');
  } catch {
    return raw.slice(0, 4000);
  }
}

function parseAmeliaOutput(raw: string): { script: string; heygenMovement: string; higgsfieldDirection: string; captions: string[] } {
  const parsed = readWriterReply(raw);
  if (!parsed) throw new Error('Amelia output had no JSON');
  const script = replyText(parsed.script);
  const captions: string[] = Array.isArray(parsed.captions)
    ? parsed.captions.map((c: unknown) => String(c).trim()).filter(Boolean)
    : String(parsed.captions ?? '').split('\n').map((c) => c.trim()).filter(Boolean);
  if (!script || captions.length === 0) throw new Error('Amelia output was missing the script or the captions');
  return { script, heygenMovement: replyText(parsed.heygen_movement), higgsfieldDirection: replyText(parsed.higgsfield_direction), captions };
}

// The captions ride at the end of the card text in a JSON block, the same place the
// treatment rides for the other studio agents. travis-render.ts cuts that block off before
// anything is spoken (render_settings keeps the block recognized), so the captions stay
// on-screen text. Each caption is its own line on the card, so DeAnna can edit line by line.
async function writeAmeliaApproval(title: string, taskBrief: string, parsed: ReturnType<typeof parseAmeliaOutput>): Promise<string | null> {
  const { script, heygenMovement, higgsfieldDirection, captions } = parsed;
  const output = `${script}\n${JSON.stringify({
    ...(heygenMovement ? { heygen_movement: heygenMovement } : {}),
    ...(higgsfieldDirection ? { higgsfield_direction: higgsfieldDirection } : {}),
    captions, render_settings: {},
  }, null, 2)}`;
  const rows = await sbPost('approvals', {
    agent_name: 'Amelia Santos',
    agent_role: 'Client Delivery',
    division: 'Client Delivery',
    source: 'amelia_video_script',
    trigger_type: 'video_script_daily',
    task_brief: taskBrief,
    output,
    edited_output: null,
    category: 'video_script',
    platform: 'Video',
    title,
    status: 'pending',
    priority: 'high',
    notify_deanna: false,
    archived: false,
    linkedin_content: script,
    facebook_content: '',
    instagram_caption: '',
  });
  return Array.isArray(rows) && rows.length > 0 ? rows[0].id : null;
}

// Same 2-tries-through-Isabella flow as the other studio agents. Isabella reads the script
// and the captions together.
async function runAmeliaGate(
  title: string, taskBrief: string,
  generate: (feedback?: string) => Promise<string>,
): Promise<{ approvalId: string | null; result: 'passed' | 'rejected' | 'error' }> {
  const agentName = 'Amelia Santos';
  const reviewText = (p: { script: string; captions: string[] }) =>
    `${p.script}\n\nCaptions (on-screen text):\n${p.captions.join('\n')}`;
  try {
    const first = await readReply(() => generate(), parseAmeliaOutput);
    const review1 = await runIsabellaReview(reviewText(first), agentName, 1);
    if (review1.pass) {
      const approvalId = await writeAmeliaApproval(title, taskBrief, first);
      if (approvalId) await fireVideoScriptSMS(agentName, approvalId);
      console.log(`[travis-video-scripts] ${agentName} passed Isabella (attempt 1) → approval ${approvalId}`);
      return { approvalId, result: 'passed' };
    }
    console.log(`[travis-video-scripts] ${agentName} attempt 1 rejected: ${review1.reason}`);

    const second = await readReply(() => generate(review1.reason), parseAmeliaOutput);
    const review2 = await runIsabellaReview(reviewText(second), agentName, 2, review1.reason);
    if (review2.pass) {
      const approvalId = await writeAmeliaApproval(title, taskBrief, second);
      if (approvalId) await fireVideoScriptSMS(agentName, approvalId);
      console.log(`[travis-video-scripts] ${agentName} passed Isabella (attempt 2) → approval ${approvalId}`);
      return { approvalId, result: 'passed' };
    }

    console.warn(`[travis-video-scripts] ${agentName} hard rejected after 2 attempts`);
    await logRejection('amelia', agentName, 'Client Delivery', reviewText(second), review1.reason, review2.reason);
    return { approvalId: null, result: 'rejected' };
  } catch (err: any) {
    console.error(`[travis-video-scripts] ${agentName} error:`, err?.message ?? err);
    return { approvalId: null, result: 'error' };
  }
}

// forDate (YYYY-MM-DD): writes the script for an earlier day of this week that has none, from that day's
// Darius King post and this week's theme.
async function runAmeliaVideoScript(forDate?: string): Promise<{ approvalId: string | null; result: string }> {
  const realToday = chicagoDate(new Date());
  if (forDate && (!/^\d{4}-\d{2}-\d{2}$/.test(forDate) || forDate > realToday || forDate < chicagoDate(chicagoWeekStart()))) {
    console.log(`[travis-video-scripts] Amelia writes a missed script for a day of this week only; nothing written for ${forDate}`);
    return { approvalId: null, result: 'date_outside_this_week' };
  }
  const now = forDate ? new Date(`${forDate}T18:00:00Z`) : new Date();
  const todayCt = chicagoDate(now);
  if (todayCt < AMELIA_START_DATE) {
    console.log(`[travis-video-scripts] Amelia starts ${AMELIA_START_DATE}; nothing written on ${todayCt}`);
    return { approvalId: null, result: 'waiting_for_start_date' };
  }
  if (now.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'America/Chicago' }) === 'Monday') {
    console.log(`[travis-video-scripts] Amelia writes Tuesday through Sunday; nothing written on ${todayCt}`);
    return { approvalId: null, result: 'no_monday_script' };
  }

  const today = now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
  const title = `🎬 Amelia — Video Script and Captions | ${today}`;
  if (forDate) {
    const have = await sbGetRows(`approvals?source=eq.amelia_video_script&title=eq.${encodeURIComponent(title)}&status=neq.rejected&select=id&limit=1`);
    if (have.length > 0) return { approvalId: have[0].id, result: 'already_written' };
  }
  const brandMarks = await fetchBrandMarks();
  const { brief: camilaBrief, theme } = await getLatestCamilaBrief();
  const dariusPost = await getDariusPostFor(todayCt);
  if (forDate && !dariusPost) return { approvalId: null, result: 'no_darius_post_that_day' };
  // Dec 2, 2026: the week's earlier posts (that day's Darius post is handed over separately below).
  const weekPosts = await getWeekPosts({ excludeTodayFor: ['darius'], ...(forDate ? { asOf: forDate } : {}) });
  const scriptNotes = await getAgentCorrections('Amelia Santos', 'amelia_video_script');

  const themeSection = `This week's theme: ${theme}\n\nCamila Flores' weekly content strategy:\n${camilaBrief}`;
  const weekPostsSection = weekPosts ? `The week's posts so far (Darius King's and Nia Robinson's posts, oldest first):\n${weekPosts}` : '';
  const storyLine = `Today's video is the next step in the week's story, so the audience stays engaged and wants more. Pick the story up from the posts already written this week, following Camila's direction for today.`;
  const topicSection = dariusPost
    ? `Darius King's post for today:\n${dariusPost}\n\nThe script covers this topic and stays inside the weekly theme. ${storyLine}`
    : `Darius King's post is not available today. The script covers this week's theme. ${storyLine}`;

  const buildPrompt = (feedback = '') => [
    GENIUS_MODE,
    VOICE_DNA,
    `You are Amelia Santos, Training Video Producer for DRU AI Consulting — DeAnna R. Upshaw, AI Authority. Today: ${today}.`,
    `Trademark rules: DRU CLEAR™ carries ™ and every other framework name is written plain. Approved frameworks: ${brandMarks}\nContent stays within service Classes 35, 41 and 42.`,
    `Framework reference — use the exact definitions:\n${FRAMEWORK_KNOWLEDGE}`,
    feedback ? `Isabella's compliance feedback — apply these fixes in the rewrite:\n${feedback}` : '',
    themeSection,
    weekPostsSection,
    topicSection,
    `Your job today is a 60-second video script and its captions.\n\nThe script is spoken by an agent in first person as DeAnna R. Upshaw, so "I" is DeAnna. It closes with a call to action to assessment.druaiconsulting.com.\n\nCaptions are on-screen text that represents the spoken dialogue, sound cues, and speaker changes. They run as long as the video and match what is said.`,
    scriptNotes.trim(),
    HEYGEN_MOVEMENT_CODE,
    HIGGSFIELD_DIRECTION_CODE,
    `Return valid JSON that starts with { and ends with }, in this shape:\n{"script":"full word-for-word script the agent speaks as DeAnna",${DIRECTIONS_SHAPE}"captions":["caption lines in the order they appear on screen"]}`,
  ].filter(Boolean).join('\n\n');

  return runAmeliaGate(
    title,
    `Video script and captions — ${theme} | ${today}`,
    (feedback = '') => callHaiku(buildPrompt(feedback)),
  );
}

// ── Handler ───────────────────────────────────────────────────────────────────
const ROUTES: Record<string, (forDate?: string) => Promise<{ approvalId: string | null; result: string }>> = {
  cron_darius_video_script: runDariusVideoScript,
  cron_nia_video_script:    runNiaVideoScript,
  cron_chloe_video_script:  runChloeVideoScript,
  cron_zara_video_script:   runZaraVideoScript,
  cron_amelia_video_script: runAmeliaVideoScript,
};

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

  const { trigger_type } = req.body ?? {};
  if (!trigger_type) { res.status(400).json({ error: 'trigger_type is required' }); return; }

  const runFn = ROUTES[trigger_type];
  if (!runFn) { res.status(400).json({ error: `Unknown trigger_type: ${trigger_type}` }); return; }

  // for_date writes a missed script for Amelia Santos and always needs the secret.
  const forDate = trigger_type === 'cron_amelia_video_script' && req.body?.for_date ? String(req.body.for_date) : undefined;
  if (forDate && (!process.env.CRON_SECRET || incomingSecret !== process.env.CRON_SECRET)) {
    res.status(401).json({ error: 'Unauthorized' }); return;
  }

  console.log(`[travis-video-scripts] ${trigger_type} triggered${forDate ? ` for ${forDate}` : ''}`);
  try {
    const result = await runFn(forDate);
    res.status(202).json({ success: true, trigger_type, ...result });
  } catch (err: any) {
    console.error(`[travis-video-scripts] Unhandled error:`, err?.message ?? err);
    res.status(500).json({ error: err?.message ?? 'pipeline error' });
  }
}
