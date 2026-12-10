// api/raymond.ts
// Daily Synthesis — Raymond Holloway, Master Orchestrator and Chief of Staff
// Runs daily at 19:00 UTC via pg_cron job dru-raymond-synthesis-daily (formerly dru-twin-synthesis-daily → cmd-twin.ts)
// Picks up pipeline_approved items, produces division cards, agents' own cards + the Business Outlook Corrections card
// Fires ONE GHL notification to DeAnna when complete
//
// CARDS (Oct 2026 rewiring):
//   - Business Outlook Corrections = one card, built ONLY from NEW issues Raymond's pipeline review
//     (api/pipeline-review.ts) added to attention_items that day. Each issue is the agent's own
//     words, copied word for word -- Raymond writes nothing here. No new issues = no card.
//     The old Daily Briefing (one-sentence summaries, "do not ask DeAnna") is gone.
//   - Division cards = the agents' own actual work, lightly formatted by Raymond.
//     Raymond removes metadata preambles but NEVER summarizes, compresses, or rewrites deliverables.
//     No "Done:" prefix. The work speaks for itself.
//   - Marketing and Client Delivery have no division card (Dec 5, 2026). Each agent's work is on
//     that agent's own card; Andre Mitchell, Hyun-Ji Kim and Luca Romano each get a report card under
//     Marketing.
//   - "Needs Attention" section (inside division cards): last 24 hours ONLY (date-filtered). One brief
//     line per agent showing a truncated slice of the actual reason for Isabella's rejected work.
//     Flagged agents also get a warning mark inline on their card block.
//   - SMS: goes out every day division cards or Marketing and Client Delivery agents' cards are waiting;
//     names Business Outlook Corrections too on days that card exists.
//
// PHASE 2: Detects Darius multi-platform JSON → populates linkedin_content, facebook_content, instagram_caption
// The AI Twin no longer runs daily synthesis — she is the face of all video content and retains on-demand chat (twin.ts).

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { courseCardLabel, courseCardHeading } from "./_lib/simoneCourse.js";
import { readyText, WRITES_READY_TEXT } from './_lib/readyText.js';
export const config = { maxDuration: 300 };

const SOCIAL_DIVISIONS = ['Content & Brand', 'Marketing'];
const CLIENT_FACING_CATEGORIES = ['linkedin_post','instagram_post','facebook_post','twitter_post','tiktok_post','youtube_post','social_post','email_marketing','outreach','copywriting','press_release','localization','design_brief','content_creation','community_insight','community_lesson','community_challenge','community_edge','community_training','community_engagement','linkedin_article','newsletter_nonmember','newsletter_freetier','newsletter_navigator','newsletter_accelerator'];

// These divisions have no division summary card. Each agent's work is on that agent's own card.
const NO_SUMMARY_DIVISIONS = ['Marketing', 'Client Delivery'];

// Headings of the agents' own report cards, by agent id.
const OWN_REPORT_TITLES: Record<string, string> = { andre: 'SEO/SEM', hyunji: 'Analytics & ROI', luca: 'Digital Marketing' };

// Private-notes marker: for agents other than Nia and Jaylen, text after it is kept in
// original_content and left out of the sendable `output`. Nia's and Jaylen's text goes through
// readyText (api/_lib/readyText.ts), which keeps the finished post or email.
const INTERNAL_NOTES_MARKER = '===INTERNAL NOTES===';

// Agents that always get their own standalone Intelligence Hub card
// regardless of division — never buried in division synthesis
const CONTENT_ALWAYS_SURFACE = ['Nia Robinson', 'Jaylen Brooks', 'Chloe', 'Kwame', 'Theo Nguyen', 'Simone Laurent', 'Amelia Santos', 'Zara Ahmed'];

interface CSQItem {
  id: string; agent_id: string; agent_name: string; division: string;
  task: string; category: string; raw_output: string; priority: string;
  retry_count?: number; raymond_notes?: string; travis_notes?: string;
  priya_notes?: string; isabella_flags?: string; correction_notes?: string;
  governance_notes?: string; governance_flags?: string;
  context?: string;
  approval_id?: string | null;
}

// Course cards are written as soon as the course step is checked (api/_lib/courseCards.ts); the queue row
// holds that card's id.
function hasCourseCard(item: CSQItem): boolean {
  return courseCardLabel(item.task) !== null && !!item.approval_id;
}

interface MultiPlatformPost {
  linkedin_content: string;
  facebook_content: string;
  instagram_caption: string;
  spanish_content?: string;
  hook?: string;
  content_type?: string;
}

// sinceIso: optional created_at lower bound — used to keep compliance flags to the
// last 24 hours instead of accumulating forever.
async function getCSQItems(status: string, sinceIso?: string): Promise<CSQItem[]> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return [];
  const since = sinceIso ? `&created_at=gte.${sinceIso}` : '';
  const res = await fetch(`${url}/rest/v1/chief_of_staff_queue?status=eq.${status}${since}&order=created_at.asc`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  });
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

async function writeApproval(record: Record<string, unknown>): Promise<string | null> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const res = await fetch(`${url}/rest/v1/approvals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}`, Prefer: 'return=representation' },
    body: JSON.stringify(record),
  });
  if (!res.ok) { console.error(`[approvals] Write failed: ${await res.text()}`); return null; }
  const data = await res.json();
  return data?.[0]?.id ?? null;
}

// Nia Robinson, Jaylen Brooks and the other agents named in CONTENT_ALWAYS_SURFACE have their own card.
function isAlwaysSurfaced(item: CSQItem): boolean {
  return CONTENT_ALWAYS_SURFACE.some(name => item.agent_name.toLowerCase().includes(name.toLowerCase()));
}

function isSocialCardItem(item: CSQItem): boolean {
  return SOCIAL_DIVISIONS.includes(item.division) && CLIENT_FACING_CATEGORIES.includes(item.category);
}

function getDivisionCategory(division: string): string {
  const map: Record<string, string> = {
    'Revenue, Growth & Sales': 'revenue_growth', 'Content & Brand': 'content_brand',
    'Marketing': 'marketing', 'Legal & Finance': 'legal_finance',
    'AI Governance': 'ai_governance', 'HR': 'hr', 'Client Delivery': 'client_delivery',
    'Customer Support': 'customer_support', 'Community Connection': 'community_connection',
  };
  return map[division] ?? 'division_briefing';
}

function getPlatformLabel(category: string): string {
  const map: Record<string, string> = {
    linkedin_post: 'LinkedIn', instagram_post: 'Instagram', facebook_post: 'Facebook',
    twitter_post: 'X', tiktok_post: 'TikTok', youtube_post: 'YouTube', social_post: 'Social',
    content_creation: 'Content', press_release: 'Press', design_brief: 'Design',
    localization: 'Localization', copywriting: 'Copy', email_marketing: 'Email', outreach: 'Outreach',
    linkedin_article: 'LinkedIn Article', newsletter_nonmember: 'Email', newsletter_freetier: 'Email', newsletter_navigator: 'Email', newsletter_accelerator: 'Email',
  };
  return map[category] ?? 'Social';
}

// Nia Robinson's Tuesday newsletter: the card's Contributors line names which audience the edition is for
// (Dec 5, 2026), the same way Jaylen's weekly emails do. Same list sits in process-on-demand.ts.
const NIA_NEWSLETTER_LABELS: Record<string, string> = {
  newsletter_nonmember: 'Weekly Newsletter — Non-Member',
  newsletter_freetier: 'Weekly Newsletter — Free-Tier',
  newsletter_navigator: 'Weekly Newsletter — Navigator',
  newsletter_accelerator: 'Weekly Newsletter — Accelerator',
};

function tryParseMultiPlatform(rawOutput: string): MultiPlatformPost | null {
  try {
    const jsonStr = rawOutput.replace(/```json|```/g, '').trim();
    const parsed = JSON.parse(jsonStr);
    if (
      typeof parsed.linkedin_content === 'string' &&
      typeof parsed.facebook_content === 'string' &&
      typeof parsed.instagram_caption === 'string'
    ) {
      return parsed as MultiPlatformPost;
    }
    return null;
  } catch {
    return null;
  }
}

// ─── Division card prompt: light formatting only, never summarize ───────────
// Raymond's job here is to make the work readable, not to describe it.
// The actual deliverable must survive intact — protocols, posts, tables, plans, all of it.
// Cleans one agent's raw output for direct display on a card — NO LLM rewrite, so the
// real content is never paraphrased or compressed away. Only two jobs:
//   1. Strip markdown formatting artifacts (**, *, # headers) so it reads as plain English,
//      not "code."
//   2. Guarantee paragraph spacing. If the agent already wrote real paragraph breaks, that
//      structure is kept as-is. If they wrote one dense block with no breaks at all, force it
//      into 2-3 sentence paragraphs so it's never a wall of text.
function cleanForCard(rawText: string): string {
  let out = rawText;
  const cutoffs = ['## COMPLIANCE AUDIT', 'COMPLIANCE AUDIT', '## Isabella', 'CORRECTION REQUIRED'];
  for (const cutoff of cutoffs) { const idx = out.indexOf(cutoff); if (idx !== -1) out = out.slice(0, idx).trim(); }
  out = out.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1');
  out = out.replace(/^#{1,6}\s*/gm, '').trim();

  if (/\n\s*\n/.test(out)) {
    // Already has real paragraph breaks — keep that structure. Don't flatten lines that
    // look like a bullet or numbered list — only run-on prose gets its internal breaks joined.
    return out.split(/\n{2,}/).map(p => {
      const looksLikeList = /^\s*([-•*]|\d+[.)])\s+/m.test(p);
      return looksLikeList ? p.trim() : p.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
    }).filter(p => p.length > 0).join('\n\n');
  }

  // One dense block, no breaks at all — force it into 2-3 sentence paragraphs.
  // The boundary allows an optional closing quote/paren after the period, so a sentence
  // that ends inside quotes (e.g. "...here.") isn't skipped or merged into the next one.
  const sentences = (out.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]+[)"'\u201d\u2019]*(?=\s|$)/g) || [out]).map(s => s.trim());
  const paragraphs: string[] = [];
  for (let i = 0; i < sentences.length; i += 3) {
    paragraphs.push(sentences.slice(i, i + 3).join(' ').trim());
  }
  return paragraphs.filter(p => p.length > 0).join('\n\n');
}

// The hub lists the newest card first. Ravi's card is made just before Darius's, so Darius's card
// shows first and Ravi's directly under it. Every other item keeps its place.
function raviBeforeDarius(items: CSQItem[]): CSQItem[] {
  const pendingRavi = items.filter(i => i.agent_id === 'ravi');
  const out: CSQItem[] = [];
  for (const item of items) {
    if (item.agent_id === 'ravi') continue;
    if (item.agent_id === 'darius' && pendingRavi.length > 0) out.push(pendingRavi.shift() as CSQItem);
    out.push(item);
  }
  return out.concat(pendingRavi);
}

async function runRaymondSynthesis(): Promise<{ cards_created: number; items_synthesized: number }> {
  const items = await getCSQItems('pipeline_approved');
  console.log(`[raymond] Synthesizing ${items.length} pipeline-approved items...`);
  if (items.length === 0) { console.log('[raymond] No items to synthesize today.'); return { cards_created: 0, items_synthesized: 0 }; }

  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
  const byDivision: Record<string, CSQItem[]> = {};
  for (const item of items) { if (!byDivision[item.division]) byDivision[item.division] = []; byDivision[item.division].push(item); }

  // Compliance flags: last 24 hours ONLY. The queue was zeroed of six weeks of stale
  // rejected/needs_correction items on July 11, 2026 — this filter prevents re-accumulation.
  const flagsSince = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [rejectedItems, correctionItems] = await Promise.all([
    getCSQItems('rejected', flagsSince),
    getCSQItems('needs_correction', flagsSince),
  ]);

  // One entry per agent per division — store a brief reason so DeAnna can see
  // what happened at a glance without opening the queue.
  const flagData: Record<string, Record<string, { count: number; reason: string }>> = {};
  for (const f of [...rejectedItems, ...correctionItems]) {
    if (!flagData[f.division]) flagData[f.division] = {};
    if (!flagData[f.division][f.agent_name]) {
      // A straight slice of correction_notes, not a "first sentence" guess -- Isabella's
      // notes are often numbered lists ("1. ... 2. ..."), and splitting on ". " cut the
      // reason off right after the list number itself (e.g. just "1"). Truncating on
      // length instead always shows real, actionable text, regardless of her formatting.
      // A reject can also come from the Governance & Legal panel AFTER Isabella clears
      // an item -- when that's the case her own fields read "cleared, no issue" and the
      // real reason sits in governance_notes/governance_flags instead, so check those too.
      const full = (f.correction_notes || (f.isabella_flags && f.isabella_flags !== 'none' ? f.isabella_flags : '') || f.governance_notes || f.governance_flags || '').trim().replace(/\n+/g, ' ');
      const brief = full.length > 140 ? `${full.slice(0, 140).trim()}...` : full;
      flagData[f.division][f.agent_name] = { count: 1, reason: brief || 'flagged for review' };
    } else {
      flagData[f.division][f.agent_name].count++;
    }
  }

  const triggeredAt = new Date().toISOString();
  const approvalMap: Record<string, string> = {};

  // Division cards — each agent's actual work, lightly formatted
  const divisionSynthesisPromises = Object.entries(byDivision)
    .filter(([division]) => division !== 'Community Connection' && division !== 'Content & Brand' && !NO_SUMMARY_DIVISIONS.includes(division))
    .map(async ([division, divItems]) => {
      // Agent outputs only
      // Exclude grants items — Adaeze gets her own standalone Grants card, so she must not
      // also appear inside the RGS division roll-up. Same principle as Community Connection
      // being excluded from division synthesis entirely. Kwame's grant_application_draft
      // items are excluded the same way (Sept 1, 2026 fix) -- he gets his own standalone
      // "Grant Application Drafts" card too, and was wrongly still being swept into this
      // roll-up whenever the cron ran while a draft was mid-pipeline.
      const cardItems = divItems.filter(i =>
        i.category !== 'grants' &&
        i.category !== 'grant_applications' &&
        !(SOCIAL_DIVISIONS.includes(division) && CLIENT_FACING_CATEGORIES.includes(i.category))
      );
      if (cardItems.length === 0) return; // whole division was grants-only — no card needed
      try {
        const divFlagData = flagData[division] ?? {};
        const flaggedAgentNames = new Set(Object.keys(divFlagData));
        // One brief line per flagged agent — reason only, no counts, no essays.
        // Purpose: DeAnna sees who needs support at a glance, not a compliance report.
        const flagLines = Object.entries(divFlagData).map(([agent, { reason }]) => `- ${agent} — ${reason}`);

        // No LLM rewrite — each agent's real output, cleaned, under their own plain-text name.
        // Flagged agents get a ⚠️ right on their name so it's visible in context, not just at the bottom.
        const agentBlocks = cardItems.map(i => {
          const nameLine = flaggedAgentNames.has(i.agent_name) ? `${i.agent_name} ⚠️` : i.agent_name;
          return `${nameLine}\n\n${cleanForCard(i.raw_output)}`;
        }).join('\n\n---\n\n');

        const needsAttentionSection = flagLines.length > 0
          ? `\n\n---\n\nNeeds Attention\n${flagLines.join('\n')}`
          : '';

        const synthesis = `${division}\n\n${agentBlocks}${needsAttentionSection}`;
        const id = await writeApproval({
          source: 'raymond_synthesis', trigger_type: 'cron_raymond_synthesis',
          agent_name: division, agent_role: 'Division Report', division,
          task_brief: `${division} — ${divItems.length} agent${divItems.length > 1 ? 's' : ''} | ${today}`,
          output: synthesis, status: 'pending', notify_deanna: true,
          priority: divItems.some(i => i.priority === 'critical') ? 'high' : 'normal',
          category: getDivisionCategory(division), platform: null,
        });
        if (id) { approvalMap[division] = id; console.log(`[raymond] ${division} card written (agent work, light formatting)`); }
      } catch (err) { console.error(`[raymond] ${division} synthesis failed:`, err); }
    });

  await Promise.all(divisionSynthesisPromises);

  // Business Outlook Corrections -- one card from every issue not yet shown to DeAnna.
  // Issues are written once by pipeline-review.ts and attached to a card exactly once, so an
  // issue never comes back the next day. No new issues = no card.
  let correctionsApprovalId: string | null = null;
  try {
    const sbUrl = process.env.VITE_SUPABASE_URL;
    const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (sbUrl && sbKey) {
      const r = await fetch(`${sbUrl}/rest/v1/attention_items?approval_id=is.null&order=created_at.asc`, { headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}` } });
      const open: Array<{ id: string; agent_id: string | null; agent_name: string; division: string | null; task: string | null; csq_id: string | null; issue_text: string }> = r.ok ? await r.json() : [];
      if (open.length > 0) {
        const issues = open.map(o => ({ id: o.id, agent_id: o.agent_id, agent_name: o.agent_name, division: o.division, task: o.task, csq_id: o.csq_id, issue_text: o.issue_text, thread: [], feedback: [] }));
        const plain = open.map(o => `${o.agent_name}\n\n${o.issue_text}`).join('\n\n---\n\n');
        const id = await writeApproval({
          source: 'raymond_synthesis', trigger_type: 'cron_raymond_synthesis',
          agent_name: 'Raymond Holloway', agent_role: 'Master Orchestrator and Chief of Staff',
          task_brief: `Business Outlook Corrections — ${today}`,
          output: plain, original_content: JSON.stringify(issues), status: 'pending',
          notify_deanna: true, priority: items.some(i => i.priority === 'critical') ? 'high' : 'normal',
          category: 'business_outlook_corrections', platform: null,
        });
        if (id) {
          correctionsApprovalId = id;
          const ids = open.map(o => o.id).join(',');
          await fetch(`${sbUrl}/rest/v1/attention_items?id=in.(${ids})`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', apikey: sbKey, Authorization: `Bearer ${sbKey}` },
            body: JSON.stringify({ approval_id: id }),
          });
          console.log(`[raymond] Business Outlook Corrections card written -- ${open.length} issue${open.length === 1 ? '' : 's'}`);
        }
      } else {
        console.log('[raymond] No new issues -- no Business Outlook Corrections card today');
      }
    }
  } catch (err) { console.error('[raymond] Business Outlook Corrections failed:', err); }

  // The card made for each Marketing and Client Delivery queue item, by queue item id.
  const ownCardIds: Record<string, string> = {};
  const noteOwnCard = (item: CSQItem, id: string | null) => { if (id) ownCardIds[item.id] = id; };

  // Social media approval cards
  // PHASE 2: Detect Darius multi-platform JSON → populate new columns
  // Backward compat: all other agents continue using single-platform string flow
  for (const item of raviBeforeDarius(items)) {
    if (SOCIAL_DIVISIONS.includes(item.division) && CLIENT_FACING_CATEGORIES.includes(item.category)) {
      try {
        const multiPlatform = tryParseMultiPlatform(item.raw_output);

        if (multiPlatform) {
          // Multi-platform card — Darius Phase 2 structured output
          const cardId = await writeApproval({
            source: `${item.agent_id}_social`, trigger_type: item.task,
            agent_name: item.agent_name, agent_role: item.division, division: item.division,
            task_brief: item.context ? `${item.context} — Social — ${item.agent_name} | ${today}` : `Social — ${item.agent_name} | ${today}`,
            output: multiPlatform.linkedin_content,
            linkedin_content: multiPlatform.linkedin_content,
            facebook_content: multiPlatform.facebook_content,
            instagram_caption: multiPlatform.instagram_caption,
            ...(multiPlatform.spanish_content ? { spanish_content: multiPlatform.spanish_content } : {}),
            status: 'pending', notify_deanna: false,
            priority: 'normal', category: 'social', platform: 'LinkedIn',
          });
          noteOwnCard(item, cardId);
          console.log(`[raymond] Multi-platform social card: ${item.agent_name} (LinkedIn + Facebook + Instagram${multiPlatform.spanish_content ? ' + Spanish' : ''})`);
        } else {
          // Single-platform card — existing behavior for all other agents
          let rawContent = item.raw_output;

          // Split off private notes before any other cleanup runs, so they stay out of what
          // gets sent or posted.
          let internalNotes = '';
          const notesIdx = rawContent.indexOf(INTERNAL_NOTES_MARKER);
          if (notesIdx !== -1) {
            internalNotes = rawContent.slice(notesIdx + INTERNAL_NOTES_MARKER.length).trim();
            rawContent = rawContent.slice(0, notesIdx).trim();
          }

          let postContent = rawContent;
          const platformLabel = getPlatformLabel(item.category);
          const isEmailPlatform = platformLabel === 'Email';
          const writesReadyText = WRITES_READY_TEXT.includes(item.agent_name);
          const complianceCutoffs = ['## COMPLIANCE AUDIT', 'COMPLIANCE AUDIT', '## Isabella', 'CORRECTION REQUIRED'];
          for (const cutoff of complianceCutoffs) { const idx = postContent.indexOf(cutoff); if (idx !== -1) postContent = postContent.slice(0, idx).trim(); }
          postContent = postContent.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1');
          if (writesReadyText) {
            postContent = readyText(postContent, isEmailPlatform ? 'email' : 'post');
            internalNotes = '';
          }
          postContent = postContent.split(/\n{2,}/).map((p: string) => p.replace(/\n/g, ' ').trim()).filter((p: string) => p.length > 0).join('\n\n');
          const cardId = await writeApproval({
            source: `${item.agent_id}_social`, trigger_type: item.task,
            agent_name: item.agent_name, agent_role: item.division, division: item.division,
            task_brief: item.context ? `${item.context} — ${NIA_NEWSLETTER_LABELS[item.task] ?? platformLabel} — ${item.agent_name} | ${today}` : `${NIA_NEWSLETTER_LABELS[item.task] ?? platformLabel} — ${item.agent_name} | ${today}`,
            output: postContent, original_content: internalNotes || null,
            status: 'pending', notify_deanna: false,
            // "Emails" is its own category, separate from social media — Aug 2026 fix, category
            // was wrongly lumping Email in with LinkedIn/Facebook/Instagram under 'social'.
            // Email cards are high priority since they need same-day approval to send that day.
            priority: isEmailPlatform ? 'high' : 'normal', category: isEmailPlatform ? 'email' : 'social',
            // An article publishes to LinkedIn, so its card carries the LinkedIn platform.
            platform: platformLabel === 'LinkedIn Article' ? 'LinkedIn' : platformLabel,
          });
          noteOwnCard(item, cardId);
          console.log(`[raymond] Social card: ${item.agent_name} → ${platformLabel}${internalNotes ? ' (internal notes split off)' : ''}`);
        }
      } catch (err) { console.error(`[raymond] Social card failed for ${item.agent_name}:`, err); }
    }
  }

  // CONTENT_ALWAYS_SURFACE: Force standalone cards for key content agents
  // Skips agents already handled by social card flow to avoid duplicates
  // Chloe and Kwame get their own Copy/Proposal folders — same platform-tag mechanism
  // as Ravi's Designs folder — since their work is reusable deliverable content, not a report.
  for (const item of items) {
    if (isSocialCardItem(item)) continue;
    // A course lesson, deck or script already has its own card from the moment it was checked.
    if (hasCourseCard(item)) continue;
    if (isAlwaysSurfaced(item)) {
      try {
        const isChloe  = item.agent_name.toLowerCase().includes('chloe');
        const isKwame  = item.agent_name.toLowerCase().includes('kwame') && item.task !== 'grant_application_draft';
        const isKwameGrant = item.task === 'grant_application_draft';
        const isJaylen = item.agent_name.toLowerCase().includes('jaylen');
        // Readable label for Jaylen's specific email editions — matches the same mapping in
        // process-on-demand.ts so a card reads the same whether it's the Tuesday/daily cron
        // or a manually-triggered one.
        const JAYLEN_SEQUENCE_DAY: Record<string, string> = { jaylen_sequence_1: ' Day 0', jaylen_sequence_2: ' Day 3', jaylen_sequence_3: ' Day 7', jaylen_sequence_4: ' Day 10', jaylen_sequence_5: ' Day 14' };
        const JAYLEN_LABELS: Record<string, string> = {
          jaylen_sequence_1: 'Non Member 5 Email — Welcome Sequence',
          jaylen_sequence_2: 'Non Member 5 Email — Welcome Sequence',
          jaylen_sequence_3: 'Non Member 5 Email — Welcome Sequence',
          jaylen_sequence_4: 'Non Member 5 Email — Welcome Sequence',
          jaylen_sequence_5: 'Non Member 5 Email — Welcome Sequence',
          jaylen_weekly_freetier: 'Weekly Sales Email — Free-Tier',
          jaylen_weekly_navigator: 'Weekly Sales Email — Navigator',
          jaylen_weekly_accelerator: 'Weekly Sales Email — Accelerator',
        };

        // Jaylen's email gets the same tidy-up Nia's gets in the SOCIAL_DIVISIONS path above.
        // His division is outside that path, so it is applied here.
        let jaylenOutput = item.raw_output;
        if (isJaylen) {
          jaylenOutput = jaylenOutput.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1');
          jaylenOutput = readyText(jaylenOutput, 'email');
          jaylenOutput = jaylenOutput.split(/\n{2,}/).map((p: string) => p.replace(/\n/g, ' ').trim()).filter((p: string) => p.length > 0).join('\n\n');
        }

        const cardId = await writeApproval({
          source: `${item.agent_id}_content`,
          trigger_type: item.task,
          agent_name: item.agent_name,
          agent_role: item.division,
          division: item.division,
          task_brief: isKwameGrant
            ? `${item.context || 'Grant Application'} — ${item.agent_name} | ${today}`
            : isJaylen && JAYLEN_LABELS[item.task]
            ? `${JAYLEN_LABELS[item.task]} — ${item.agent_name} | ${today}${JAYLEN_SEQUENCE_DAY[item.task] ?? ''}`
            : courseCardLabel(item.task)
            ? `${(await courseCardHeading(item.task)) ?? courseCardLabel(item.task)} — ${item.agent_name} | ${today}`
            : item.task === 'acc_weekly_pdf_content'
            ? `ACC Bi-Weekly PDF — ${item.agent_name} | ${today}`
            : `${item.task.replace(/_/g, ' ')} — ${item.agent_name} | ${today}`,
          output: isJaylen ? jaylenOutput : item.raw_output,
          status: 'pending',
          notify_deanna: false,
          priority: item.priority === 'high' ? 'high' : 'normal',
          category: isKwameGrant ? 'grant_applications' : isJaylen ? 'email' : (isChloe || isKwame) ? 'social' : 'content_review',
          platform: isKwameGrant ? null : isChloe ? 'Copy' : isKwame ? 'Proposal' : isJaylen ? 'Email' : null,
        });
        noteOwnCard(item, cardId);
        console.log(`[raymond] ${isKwameGrant ? 'Grant Application' : isJaylen ? 'Email' : (isChloe || isKwame) ? 'Folder' : 'CONTENT_ALWAYS_SURFACE'} standalone card: ${item.agent_name}`);
      } catch (err) {
        console.error(`[raymond] Standalone card failed for ${item.agent_name}:`, err);
      }
    }
  }

  // Agents' own report cards: every other Marketing and Client Delivery item gets its own card, holding
  // that agent's work as written.
  let ownReports = 0;
  for (const item of items) {
    if (!NO_SUMMARY_DIVISIONS.includes(item.division)) continue;
    if (item.category === 'grants' || item.category === 'grant_applications') continue;
    if (isSocialCardItem(item) || hasCourseCard(item) || isAlwaysSurfaced(item)) continue;
    try {
      const title = OWN_REPORT_TITLES[item.agent_id] ?? item.task.replace(/_/g, ' ').replace(/ ?briefing/gi, '').trim();
      const cardId = await writeApproval({
        source: `${item.agent_id}_own_report`, trigger_type: item.task,
        agent_name: item.agent_name, agent_role: title, division: item.division,
        task_brief: `${title} — ${item.agent_name} | ${today}`,
        output: cleanForCard(item.raw_output), status: 'pending', notify_deanna: true,
        priority: item.priority === 'critical' ? 'high' : 'normal',
        category: getDivisionCategory(item.division), platform: null,
      });
      noteOwnCard(item, cardId);
      if (cardId) { ownReports++; console.log(`[raymond] Own report card: ${item.agent_name} — ${title}`); }
    } catch (err) { console.error(`[raymond] Own report card failed for ${item.agent_name}:`, err); }
  }

  // Grants: Adaeze's findings always get their own standalone "Grants" card,
  // untouched by division roll-up rewriting — she reports facts, not commentary.
  for (const item of items) {
    if (item.category === 'grants') {
      try {
        await writeApproval({
          source: `${item.agent_id}_grants`,
          trigger_type: item.category,
          agent_name: item.agent_name,
          agent_role: item.division,
          division: item.division,
          task_brief: `${item.task.replace(/_/g, ' ')} — ${item.agent_name} | ${today}`,
          output: item.raw_output,
          status: 'pending',
          notify_deanna: false,
          priority: item.priority === 'high' ? 'high' : 'normal',
          category: 'grants',
          platform: null,
        });
        console.log(`[raymond] Grants standalone card: ${item.agent_name}`);
      } catch (err) {
        console.error(`[raymond] Grants card failed for ${item.agent_name}:`, err);
      }
    }
  }

  // GHL notification (SMS + email) -- one per day, goes out every day cards are waiting.
  // Names Business Outlook Corrections only on days that card exists.
  // Only HIGH ALERT for genuinely critical items -- not routine high-priority work.
  // Agents self-flag most work as 'high' daily, which previously triggered HIGH ALERT every run
  // and blocked DeAnna's standard SMS notification. 'critical' is reserved for true blockers.
  const hasHighPriority = items.some(i => i.priority === 'critical');
  // The count is the division cards plus the Marketing and Client Delivery agents' cards (social posts and
  // emails have their own place and are not counted).
  const agentCardIds = items
    .filter(i => NO_SUMMARY_DIVISIONS.includes(i.division) && !isSocialCardItem(i) && i.category !== 'grants' && i.category !== 'grant_applications')
    .map(i => hasCourseCard(i) ? i.approval_id as string : ownCardIds[i.id])
    .filter(Boolean);
  const waitingIds = [...Object.values(approvalMap), ...agentCardIds];
  const cardCount = waitingIds.length;
  if (cardCount > 0 || correctionsApprovalId) {
    const cardPart = cardCount > 0 ? `${cardCount} card${cardCount === 1 ? '' : 's'}` : '';
    const waiting = [cardPart, correctionsApprovalId ? 'Business Outlook Corrections' : ''].filter(Boolean).join(' + ');
    const label = hasHighPriority
      ? `🚨 HIGH ALERT — Intelligence Hub ready. ${waiting}. Action required.`
      : `Intelligence Hub is ready. ${waiting} waiting for review.`;
    const webhookUrl = process.env.GHL_NOTIFICATION_WEBHOOK_URL;
    if (webhookUrl) {
      try {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'druaiconsulting@gmail.com', phone: '+19796186671',
            first_name: 'DeAnna', last_name: 'Upshaw',
            agent_name: 'Raymond Holloway', task: 'Intelligence Hub',
            approval_id: correctionsApprovalId ?? waitingIds[0], summary: label, triggered_at: triggeredAt,
            review_url: 'https://app.druaiconsulting.com/admin-approvals',
            sms_body: `DRU AI Consulting | ${label}\n\nReview: app.druaiconsulting.com/admin-approvals`,
            email_subject: `DRU AI Consulting — ${hasHighPriority ? '🚨 High Alert — ' : ''}Intelligence Hub Ready`,
            email_body: `${label}\n\nReview and approve:\nhttps://app.druaiconsulting.com/admin-approvals\n\n— DRU AI Leadership Ecosystem`,
          }),
        });
        console.log(`[raymond] ONE daily notification sent — ${hasHighPriority ? 'HIGH ALERT' : 'standard'}`);
      } catch (error) { console.warn('[raymond] Daily notification failed (non-fatal):', error); }
    }
  }

  // Mark all items raymond_processed
  for (const item of items) {
    const ownCard = NO_SUMMARY_DIVISIONS.includes(item.division);
    await updateCSQ(item.id, {
      raymond_processed: true,
      raymond_synthesis: ownCard ? `Own card: ${item.agent_name}` : `Division card: ${item.division}`,
      approval_id: hasCourseCard(item) ? item.approval_id : ownCard ? ownCardIds[item.id] ?? null : approvalMap[item.division] ?? null,
      raymond_processed_at: new Date().toISOString(),
      status: 'raymond_processed',
    });
  }

  const cardsCreated = Object.keys(approvalMap).length + ownReports + (correctionsApprovalId ? 1 : 0);
  console.log(`[raymond] Synthesis complete — ${cardsCreated} cards written`);
  return { cards_created: cardsCreated, items_synthesized: items.length };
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
  console.log('[raymond] Daily synthesis triggered — Raymond Holloway, Chief of Staff');
  const result = await runRaymondSynthesis();
  res.status(202).json({ success: true, ...result });
}
