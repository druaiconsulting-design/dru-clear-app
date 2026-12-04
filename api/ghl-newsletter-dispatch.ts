// api/ghl-newsletter-dispatch.ts
// Sends one approved LEAD, CLARITY, WIN! Newsletter or Jaylen email card to its real recipient list
// through GHL's Conversations/Messages send API.
//
// Called by the Send Email button in the Intelligence Hub, and by social-scheduler-fire for a
// scheduled email. The request carries approval_id; the text and the list type are read from the card.
//
// Every person is sent on their own and recorded in email_sends (Dec 3, 2026). One person failing
// never stops the others. When every send succeeds the card is marked sent and archived. When any
// are missed the card stays in the Hub with the counts, and sending again reaches only the missed
// people.
//
// Uses GHL_PRIVATE_INTEGRATIONS_KEY — plural "INTEGRATIONS" — NOT GHL_API_KEY (a different,
// older credential used elsewhere in this codebase for Omar/Ryan's lead scoring).
//
// RECIPIENT LOOKUP — Aug 19, 2026 architecture, replaces an earlier GHL tag-search approach
// that was never verifiable against real GHL behavior and, once tested, turned out to be
// broken. Recipients now come from Supabase directly: `profiles.tier` for free-tier/
// navigator/accelerator (independently verified reliable since May 2026), and a dedicated
// `non_members` table for true non-members (people with no login, tracked separately — see
// TIER_SOURCE_MAP below). GHL is still used, but only for the part it's actually needed for:
// finding/creating each person's real contact record by email (via the official Upsert
// Contact endpoint, confirmed working) and sending the message. GHL tags themselves still
// exist and stay in sync for her own reference in the GHL UI, but dispatch no longer reads
// them to decide who gets an email.

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from '@supabase/supabase-js';
import { unsubscribeUrl } from './_lib/newsletterUnsubscribe.js';
import { allowSender } from './_lib/senderCheck.js';
export const config = { maxDuration: 300 };

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const GHL_API_BASE = 'https://services.leadconnectorhq.com';
const GHL_LOCATION_ID = 'gl07I4JnbkGgW8zJprSz';
const GHL_VERSION = '2021-07-28';
const GHL_TIMEOUT_MS = 30_000;
const SEND_BUDGET_MS = 230_000;      // stop starting new sends with time left to save the results
const LOCK_MS = 6 * 60 * 1000;       // longer than this function can run
const BATCH_SIZE = 5;
const PAGE_SIZE = 1000;

// Maps each newsletter/weekly-email trigger_type to which Supabase table holds its
// recipients. Aug 19, 2026 — replaces GHL tag search entirely. The GHL tags themselves still
// exist and stay in sync (that part is proven working via ghl-subscription-webhook.ts /
// ghl-tag-freetier.ts), but dispatch no longer asks GHL "who has this tag" — it asks
// Supabase directly, independently verified reliable since May 2026 (profiles.tier), plus
// the new non_members table (Aug 2026) for true non-members, who have no profiles row.
const TIER_SOURCE_MAP: Record<string, { table: 'non_members' | 'profiles'; tierValue?: string }> = {
  newsletter_nonmember:      { table: 'non_members' },
  newsletter_freetier:       { table: 'profiles', tierValue: 'free' },
  newsletter_navigator:      { table: 'profiles', tierValue: 'navigator' },
  newsletter_accelerator:    { table: 'profiles', tierValue: 'accelerator' },
  jaylen_weekly_freetier:    { table: 'profiles', tierValue: 'free' },
  jaylen_weekly_navigator:   { table: 'profiles', tierValue: 'navigator' },
  jaylen_weekly_accelerator: { table: 'profiles', tierValue: 'accelerator' },
};

type Recipient = { email: string; firstName: string | null; ghlContactId: string | null };

// Reads every row of a query, a page at a time. A failed read throws, so an empty result always
// means the list really is empty.
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await page(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    all.push(...rows);
    if (rows.length < PAGE_SIZE) return all;
  }
}

async function getTierRecipients(source: { table: 'non_members' | 'profiles'; tierValue?: string }): Promise<Recipient[]> {
  const rows = await readAll<{ email: string; first_name: string | null; ghl_contact_id?: string | null }>((from, to) =>
    source.table === 'non_members'
      ? supabase.from('non_members').select('email, first_name, ghl_contact_id').is('converted_at', null).is('unsubscribed_at', null).order('email').range(from, to)
      : supabase.from('profiles').select('email, first_name').eq('tier', source.tierValue).eq('newsletter_subscribed', true).order('email').range(from, to));
  return rows.filter(r => r.email).map(r => ({ email: r.email, firstName: r.first_name, ghlContactId: r.ghl_contact_id ?? null }));
}

// Jaylen's non-member 5-email sequence (Aug 2026) doesn't use tags at all — recipients are
// whoever's currently due in jaylen_sequence_progress, not a stable GHL tag. Stage number is
// the last character of the trigger_type (jaylen_sequence_1 .. jaylen_sequence_5).
const SEQUENCE_DAY_OFFSETS: Record<number, number> = { 1: 0, 2: 3, 3: 7, 4: 10, 5: 14 };

const FALLBACK_SUBJECT = "Lead, Clarity, Win! — This Week's Insight";

// Pulls the subject line out of Nia's already-cleaned card content (the "output" field —
// markdown bold is already stripped by raymond.ts, but heading markers like ## are not).
// Falls back to FALLBACK_SUBJECT if no "SUBJECT LINE" section is found. Also strips the
// subject-line heading/text out of the body so it isn't duplicated inside the email itself.
function extractSubjectAndBody(content: string): { subject: string; body: string } {
  const lines = content.split('\n');
  let subject = '';
  let headingIdx = -1;
  let textIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    if (/subject\s*line/i.test(lines[i])) {
      headingIdx = i;
      const sameLine = lines[i].replace(/^#{1,6}\s*/, '').replace(/subject\s*line\s*[:|]?\s*/i, '').trim();
      if (sameLine) {
        subject = sameLine;
        textIdx = i;
      } else {
        for (let j = i + 1; j < lines.length; j++) {
          const candidate = lines[j].trim();
          if (candidate) {
            subject = candidate.replace(/^#{1,6}\s*/, '').trim();
            textIdx = j;
            break;
          }
        }
      }
      break;
    }
  }

  if (!subject) subject = FALLBACK_SUBJECT;

  let bodyLines = lines;
  if (headingIdx !== -1) {
    const removeIndices = new Set([headingIdx]);
    if (textIdx !== -1 && textIdx !== headingIdx) removeIndices.add(textIdx);

    // The model sometimes writes literal section labels/dividers (e.g. "---" then "BODY:")
    // despite the format instruction being descriptive, not literal text to include — strip
    // any of those found in the few lines right after the subject, so they never reach the
    // actual sent email. Scans up to 3 non-blank lines past the subject.
    let checked = 0;
    for (let j = (textIdx !== -1 ? textIdx : headingIdx) + 1; j < lines.length && checked < 3; j++) {
      const trimmed = lines[j].trim();
      if (!trimmed) continue;
      checked++;
      if (/^[-_—=]{3,}$/.test(trimmed) || /^body\s*:?\s*$/i.test(trimmed)) {
        removeIndices.add(j);
      } else {
        break; // real content starts here — stop scanning
      }
    }

    bodyLines = lines.filter((_, idx) => !removeIndices.has(idx));
  }
  const body = bodyLines.join('\n').trim();
  return { subject, body };
}

// {{unsubscribe}} below is a placeholder that THIS app fills in with its own unsubscribe link
// for each recipient (see sendIfSubscribed -> unsubscribeUrl). GHL's own {{unsubscribe}} merge
// tag works for bulk email, workflows and campaigns, but GHL leaves it blank for one-to-one
// Conversations API messages (Nov 26, 2026 test: the link arrived empty), which is how every
// email here is sent. Added to every email that passes through this function — which is all of
// them, Nia's and Jaylen's alike — so there's exactly one place this could ever go missing.
// Legally required (CAN-SPAM/GDPR), and per her explicit instruction Aug 19 2026: every email
// must have this, no exceptions.
const UNSUBSCRIBE_FOOTER = '<p style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #ddd; font-size: 12px; color: #888;">DRU AI Consulting — 2002 11th Ave N #41 Texas City, Tx 77592 TX<br>If you\'d rather not receive these emails, <a href="{{unsubscribe}}" style="color: #888;">unsubscribe here</a>.</p>';

function toHtml(body: string): string {
  const paragraphs = body.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const htmlParas = paragraphs.map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('\n');
  return `<div style="font-family: Georgia, serif; font-size: 15px; line-height: 1.6; color: #0A2342;">${htmlParas}\n${UNSUBSCRIBE_FOOTER}</div>`;
}

// Substitutes the {{contact.first_name}} merge tag ourselves rather than relying on GHL to
// resolve it — that resolution is confirmed for GHL's own Workflow "Send Email" action, but
// this dispatch calls /conversations/messages directly, a different path with no confirmed
// merge-tag support. Doing it in our own code means it's guaranteed, not assumed. No-op on
// content that doesn't contain the tag (e.g. Nia's newsletters), so this is safe to apply
// universally rather than branching by agent.
function personalize(html: string, firstName: string | null | undefined): string {
  return html.replace(/\{\{\s*contact\.first_name\s*\}\}/gi, firstName?.trim() || 'there');
}

// Returns 'sent', 'failed', or 'dnd' — 'dnd' means GHL itself refused the send because the
// contact's email do-not-disturb is active, which is how GHL reports an unsubscribe.
async function sendEmailToContact(contactId: string, subject: string, html: string, apiKey: string): Promise<'sent' | 'failed' | 'dnd'> {
  try {
    const res = await fetch(`${GHL_API_BASE}/conversations/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, Version: GHL_VERSION },
      body: JSON.stringify({ type: 'Email', contactId, subject, html }),
      signal: AbortSignal.timeout(GHL_TIMEOUT_MS),
    });
    if (res.ok) return 'sent';
    const text = await res.text();
    if (res.status === 400 && text.includes('DND_ACTIVE_EMAIL')) return 'dnd';
    console.error(`[ghl-newsletter-dispatch] Send failed for contact ${contactId}: ${res.status} ${text}`);
    return 'failed';
  } catch (err) {
    console.error(`[ghl-newsletter-dispatch] Send error for contact ${contactId}:`, err);
    return 'failed';
  }
}

// UNSUBSCRIBE SYNC (Nov 26, 2026). When someone clicks the {{unsubscribe}} link in an email,
// GHL records it on their contact record. Before every send we read that record: a contact is
// unsubscribed if GHL's overall do-not-disturb is on (`dnd`) or the email channel's do-not-
// disturb status (`dndSettings.email.status`) is active or permanent, or GHL's own
// `unsubscribeEmail` flag is true. The result is true
// (unsubscribed), false (subscribed) or null (GHL could not be read — the caller skips the send
// so nobody is emailed after unsubscribing just because GHL had a bad moment).
async function isUnsubscribedInGhl(contactId: string, apiKey: string): Promise<boolean | null> {
  try {
    const res = await fetch(`${GHL_API_BASE}/contacts/${contactId}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Version: GHL_VERSION },
      signal: AbortSignal.timeout(GHL_TIMEOUT_MS),
    });
    if (!res.ok) { console.error(`[ghl-newsletter-dispatch] Unsubscribe check failed for contact ${contactId}: ${res.status} ${await res.text()}`); return null; }
    const data = await res.json();
    const contact = data.contact ?? {};
    // GHL's field names vary by API version (`email` vs `Email`), so the channel key is matched
    // without regard to capitalisation.
    const channels = Object.entries(contact.dndSettings ?? {}) as Array<[string, { status?: string }]>;
    const emailChannelBlocked = channels.some(([key, value]) => {
      const status = String(value?.status ?? 'inactive').toLowerCase();
      return key.toLowerCase() === 'email' && (status === 'active' || status === 'permanent');
    });
    return contact.dnd === true || contact.unsubscribeEmail === true || emailChannelBlocked;
  } catch (err) {
    console.error(`[ghl-newsletter-dispatch] Unsubscribe check error for contact ${contactId}:`, err);
    return null;
  }
}

// Carries an unsubscribe from GHL into our own database. Members (profiles) keep their tier and
// account — only newsletter_subscribed turns off. Non-members get an unsubscribed_at date, and
// their welcome sequence is ended so no later stage goes to them either.
async function recordUnsubscribe(email: string, table: 'non_members' | 'profiles' | 'sequence'): Promise<void> {
  if (table === 'profiles') {
    const { error } = await supabase.from('profiles').update({ newsletter_subscribed: false }).eq('email', email);
    if (error) console.error(`[ghl-newsletter-dispatch] Failed to turn off newsletter flag for ${email}:`, error);
    else console.log(`[ghl-newsletter-dispatch] ${email} unsubscribed in GHL — member newsletter flag turned off`);
    return;
  }
  const { error: nmError } = await supabase.from('non_members').update({ unsubscribed_at: new Date().toISOString() }).eq('email', email).is('unsubscribed_at', null);
  if (nmError) console.error(`[ghl-newsletter-dispatch] Failed to stamp unsubscribed_at for ${email}:`, nmError);
  const { error: seqError } = await supabase.from('jaylen_sequence_progress').update({ sequence_complete: true }).eq('email', email);
  if (seqError) console.error(`[ghl-newsletter-dispatch] Failed to end sequence for ${email}:`, seqError);
  else console.log(`[ghl-newsletter-dispatch] ${email} unsubscribed in GHL — non-member marked unsubscribed, sequence ended`);
}

// Checks GHL, then either sends or records the unsubscribe and skips. Returns 'sent', 'failed'
// or 'unsubscribed' so the callers can report all three.
async function sendIfSubscribed(
  contactId: string, email: string, table: 'non_members' | 'profiles' | 'sequence',
  subject: string, html: string, apiKey: string
): Promise<'sent' | 'failed' | 'unsubscribed'> {
  const unsubscribed = await isUnsubscribedInGhl(contactId, apiKey);
  if (unsubscribed === null) return 'failed';
  if (unsubscribed) { await recordUnsubscribe(email, table); return 'unsubscribed'; }
  const personalLink = html.split('{{unsubscribe}}').join(unsubscribeUrl(email));
  const result = await sendEmailToContact(contactId, subject, personalLink, apiKey);
  if (result === 'dnd') { await recordUnsubscribe(email, table); return 'unsubscribed'; }
  return result;
}

// Re-computes who's currently due for this stage at send time (not a frozen list from when the
// content was written), so anyone newly due by the time of the first send is included.
async function getSequenceRecipients(stage: number): Promise<Recipient[]> {
  const rows = await readAll<{ email: string; ghl_contact_id: string | null; first_name: string | null; signup_date: string }>((from, to) =>
    supabase.from('jaylen_sequence_progress')
      .select('email, ghl_contact_id, first_name, current_email_number, signup_date')
      .eq('sequence_complete', false)
      .eq('current_email_number', stage - 1)
      .order('email')
      .range(from, to));

  const offset = SEQUENCE_DAY_OFFSETS[stage] ?? 0;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return rows
    .filter(row => {
      const signup = new Date(row.signup_date + 'T00:00:00');
      const daysSince = Math.floor((today.getTime() - signup.getTime()) / 86400000);
      return daysSince >= offset;
    })
    .map(row => ({ email: row.email, firstName: row.first_name, ghlContactId: row.ghl_contact_id }));
}

// GHL's official upsert endpoint — finds-or-creates by email using GHL's own duplicate
// detection, replacing the unverified advanced-search approach entirely.
// https://marketplace.gohighlevel.com/docs/ghl/contacts/upsert-contact
async function findContactIdByEmail(email: string, apiKey: string): Promise<string | null> {
  try {
    const res = await fetch(`${GHL_API_BASE}/contacts/upsert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, Version: GHL_VERSION },
      body: JSON.stringify({ locationId: GHL_LOCATION_ID, email }),
      signal: AbortSignal.timeout(GHL_TIMEOUT_MS),
    });
    if (!res.ok) { console.error(`[ghl-newsletter-dispatch] Contact upsert failed: ${res.status} ${await res.text()}`); return null; }
    const data = await res.json();
    return data.contact?.id ?? null;
  } catch (err) {
    console.error('[ghl-newsletter-dispatch] Contact lookup error:', err);
    return null;
  }
}

async function markSequenceSent(email: string, stage: number): Promise<void> {
  const { error } = await supabase
    .from('jaylen_sequence_progress')
    .update({ current_email_number: stage, last_sent_at: new Date().toISOString(), sequence_complete: stage >= 5 })
    .eq('email', email);
  if (error) console.error(`[ghl-newsletter-dispatch] Failed to update sequence progress for ${email}:`, error);
}

// ── THE RECORD OF EACH SEND ──
type Outcome = 'pending' | 'sent' | 'unsubscribed' | 'missed' | 'removed';
type SendRecord = { email: string; outcome: Outcome };
type SendResults = {
  rev: number;
  lock_until: string | null;
  sent: number;
  unsubscribed: number;
  missed: number;
  total: number;
  at: string;
  error: string | null;
};

const key = (email: string) => email.trim().toLowerCase();

const readRecords = (approvalId: string) => readAll<SendRecord>((from, to) =>
  supabase.from('email_sends').select('email, outcome').eq('approval_id', approvalId).order('email').range(from, to));

async function recordOutcome(approvalId: string, email: string, outcome: Outcome, detail: string | null): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { error } = await supabase.from('email_sends')
      .update({ outcome, detail, updated_at: new Date().toISOString() })
      .eq('approval_id', approvalId).eq('email', key(email));
    if (!error) return;
    console.error(`[ghl-newsletter-dispatch] Could not record ${outcome} for ${email}:`, error);
  }
}

// Sends to one person. Anything that goes wrong counts that person as missed and leaves the rest alone.
async function sendToOne(
  r: Recipient, table: 'non_members' | 'profiles' | 'sequence', stage: number | null,
  subject: string, html: string, apiKey: string
): Promise<{ outcome: 'sent' | 'unsubscribed' | 'missed'; detail: string | null }> {
  let result: 'sent' | 'failed' | 'unsubscribed';
  try {
    const contactId = r.ghlContactId || await findContactIdByEmail(r.email, apiKey);
    if (!contactId) return { outcome: 'missed', detail: 'GHL did not return a contact for this address.' };
    result = await sendIfSubscribed(contactId, r.email, table, subject, personalize(html, r.firstName), apiKey);
  } catch (err) {
    console.error(`[ghl-newsletter-dispatch] Could not send to ${r.email}:`, err);
    return { outcome: 'missed', detail: 'The send did not go through.' };
  }
  if (result === 'failed') return { outcome: 'missed', detail: 'GHL did not accept or confirm the send.' };
  if (result === 'sent' && stage !== null) {
    try { await markSequenceSent(r.email, stage); }
    catch (err) { console.error(`[ghl-newsletter-dispatch] Failed to update sequence progress for ${r.email}:`, err); }
  }
  return { outcome: result, detail: null };
}

// The first run records the whole list before anything is sent. Later runs send only to the people
// still recorded as missed.
async function sendCard(approvalId: string, triggerType: string, content: string, apiKey: string): Promise<void> {
  const started = Date.now();
  if (!content.trim()) throw new Error('The card has no email text.');

  const sequenceMatch = /^jaylen_sequence_(\d)$/.exec(triggerType);
  const stage = sequenceMatch ? parseInt(sequenceMatch[1], 10) : null;
  const source = TIER_SOURCE_MAP[triggerType];
  if (stage === null && !source) throw new Error('This email has no recipient list, so nothing was sent.');

  const records = await readRecords(approvalId);
  const current = stage !== null ? await getSequenceRecipients(stage) : await getTierRecipients(source);
  const byEmail = new Map(current.map(r => [key(r.email), r]));

  let toSend: Recipient[] = [];
  if (records.length === 0) {
    toSend = Array.from(byEmail.values());
    if (toSend.length > 0) {
      const { error } = await supabase.from('email_sends')
        .insert(toSend.map(r => ({ approval_id: approvalId, email: key(r.email) })));
      if (error) throw new Error(`The recipient list could not be recorded, so nothing was sent. ${error.message}`);
    }
  } else {
    for (const record of records) {
      if (record.outcome !== 'pending' && record.outcome !== 'missed') continue;
      const person = byEmail.get(record.email);
      if (person) toSend.push(person);
      else await recordOutcome(approvalId, record.email, 'removed', 'No longer on this list.');
    }
  }

  const { subject, body } = extractSubjectAndBody(content);
  const html = toHtml(body);
  const table = stage !== null ? 'sequence' as const : source.table;

  for (let i = 0; i < toSend.length; i += BATCH_SIZE) {
    if (Date.now() - started > SEND_BUDGET_MS) break;   // the rest stay recorded as not sent yet
    await Promise.all(toSend.slice(i, i + BATCH_SIZE).map(async r => {
      const { outcome, detail } = await sendToOne(r, table, stage, subject, html, apiKey);
      await recordOutcome(approvalId, r.email, outcome, detail);
    }));
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  if (!(await allowSender(req, res, { timer: true }))) return;

  const approvalId = String(req.body?.approval_id ?? '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(approvalId)) { res.status(400).json({ error: 'approval_id is missing or not valid' }); return; }

  const apiKey = process.env.GHL_PRIVATE_INTEGRATIONS_KEY;
  if (!apiKey) { res.status(500).json({ error: 'GHL_PRIVATE_INTEGRATIONS_KEY not set' }); return; }

  const { data: card, error: readError } = await supabase.from('approvals')
    .select('id, category, status, trigger_type, output, edited_output, send_results')
    .eq('id', approvalId).maybeSingle();
  if (readError) { res.status(502).json({ error: 'Could not read the card.', detail: readError.message }); return; }
  if (!card || card.category !== 'email') { res.status(404).json({ error: 'That email card was not found.' }); return; }
  if (!['pending', 'scheduled'].includes(card.status)) { res.status(409).json({ error: `Nothing was sent. This card is marked ${card.status}.` }); return; }

  const before = card.send_results as SendResults | null;
  if (before?.lock_until && Date.parse(before.lock_until) > Date.now()) {
    res.status(409).json({ error: 'This email is already being sent.', busy: true }); return;
  }

  // Claim the card. This succeeds for one request when two arrive together.
  const claim: SendResults = {
    rev: (before?.rev || 0) + 1,
    lock_until: new Date(Date.now() + LOCK_MS).toISOString(),
    sent: before?.sent || 0, unsubscribed: before?.unsubscribed || 0, missed: before?.missed || 0, total: before?.total || 0,
    at: new Date().toISOString(), error: null,
  };
  const claimQuery = supabase.from('approvals').update({ send_results: claim }).eq('id', approvalId).in('status', ['pending', 'scheduled']);
  const { data: claimed, error: claimError } = await (before
    ? claimQuery.eq('send_results->>rev', String(before.rev))
    : claimQuery.is('send_results', null)).select('id');
  if (claimError) { res.status(502).json({ error: 'Could not start sending.', detail: claimError.message }); return; }
  if (!claimed?.length) { res.status(409).json({ error: 'This email is already being sent.', busy: true }); return; }

  let problem: string | null = null;
  try {
    await sendCard(approvalId, card.trigger_type ?? '', card.edited_output || card.output || '', apiKey);
  } catch (err: any) {
    console.error('[ghl-newsletter-dispatch] Sending stopped:', err);
    problem = String(err?.message ?? err).slice(0, 300);
  }

  let counts = { sent: claim.sent, unsubscribed: claim.unsubscribed, missed: claim.missed, total: claim.total };
  try {
    const records = await readRecords(approvalId);
    const count = (...outcomes: Outcome[]) => records.filter(r => outcomes.includes(r.outcome)).length;
    counts = {
      sent: count('sent'), unsubscribed: count('unsubscribed'), missed: count('pending', 'missed'),
      total: count('sent', 'unsubscribed', 'pending', 'missed'),
    };
  } catch (err: any) {
    console.error('[ghl-newsletter-dispatch] Could not count the results:', err);
    problem = problem ?? 'The results could not be counted.';
  }

  const success = !problem && counts.missed === 0;
  const results: SendResults = { rev: claim.rev + 1, lock_until: null, ...counts, at: new Date().toISOString(), error: problem };
  const patch = success
    ? { status: 'sent', archived: true, send_results: results }
    : { status: 'pending', archived: false, scheduled_post_at: null, scheduled_payload: null, send_results: results };

  let saved = false;
  for (let attempt = 0; attempt < 3 && !saved; attempt++) {
    const { error } = await supabase.from('approvals').update(patch).eq('id', approvalId);
    if (error) console.error('[ghl-newsletter-dispatch] Could not save the results:', error);
    else saved = true;
  }

  console.log(`[ghl-newsletter-dispatch] ${card.trigger_type}: ${counts.sent} sent, ${counts.unsubscribed} unsubscribed, ${counts.missed} missed (approval ${approvalId})`);
  res.status(success && saved ? 200 : 502).json({
    success: success && saved,
    ...counts,
    ...(problem ? { error: problem } : saved ? {} : { error: 'The emails were sent, and the results could not be saved on the card.' }),
  });
}
