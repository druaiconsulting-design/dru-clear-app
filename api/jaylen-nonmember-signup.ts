// api/jaylen-nonmember-signup.ts
// The one door for every newsletter signup form (website, subscribe page) and for the SMS answer
// given on the assessment's first screen.
//
// Website and subscribe page: the email box must be ticked (consent_email). The SMS box is
// optional, and its answer is saved on the GHL contact either way.
//   - Already a member: newsletter_subscribed is turned on. No non-member emails.
//   - New non-member: saved to non_members (the weekly newsletter reads that) and sent to the
//     GHL "Non-Members Newletter" workflow, which sends the five welcome emails by itself.
//
// Assessment first screen (consent_only): saves the SMS answer on the contact and nothing else.
//
// Uses GHL_PRIVATE_INTEGRATIONS_KEY (contacts.readonly + contacts.write + conversations/message.write).

import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createClient } from '@supabase/supabase-js';
import { handleCors, smsConsentField } from './_lib/signupShared.js';

export const config = { maxDuration: 30 };

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const GHL_API_BASE = 'https://services.leadconnectorhq.com';
const GHL_LOCATION_ID = 'gl07I4JnbkGgW8zJprSz';
const GHL_VERSION = '2021-07-28';

// Inbound webhook that starts the GHL "Non-Members Newletter" workflow.
const WELCOME_WORKFLOW_WEBHOOK = 'https://services.leadconnectorhq.com/hooks/gl07I4JnbkGgW8zJprSz/webhook-trigger/abc01a91-40f0-4136-936e-d1e146b4732a';

// GHL's official upsert endpoint — one call finds-or-creates by email using GHL's own
// duplicate-detection logic (the same logic that produced "This location does not allow
// duplicated contacts" when this file tried to create a contact that already existed).
// Replaces the separate search+create dance entirely — https://marketplace.gohighlevel.com/docs/ghl/contacts/upsert-contact
async function upsertGHLContact(email: string, firstName: string, lastName: string, apiKey: string, phone: string | null, smsConsent: boolean): Promise<string | null> {
  const res = await fetch(`${GHL_API_BASE}/contacts/upsert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, Version: GHL_VERSION },
    body: JSON.stringify({
      locationId: GHL_LOCATION_ID,
      email,
      ...(firstName ? { firstName } : {}),
      ...(lastName ? { lastName } : {}),
      ...(phone ? { phone } : {}),
      customFields: [smsConsentField(smsConsent)],
    }),
  });
  if (!res.ok) {
    console.error(`[jaylen-nonmember-signup] Upsert contact failed: ${res.status} ${await res.text()}`);
    return null;
  }
  const data = await res.json();
  return data.contact?.id ?? null;
}

async function addTags(contactId: string, tags: string[], apiKey: string): Promise<boolean> {
  const res = await fetch(`${GHL_API_BASE}/contacts/${contactId}/tags`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, Version: GHL_VERSION },
    body: JSON.stringify({ tags }),
  });
  if (!res.ok) console.error(`[jaylen-nonmember-signup] Add tags failed for ${contactId}: ${res.status} ${await res.text()}`);
  return res.ok;
}

// Social subscribe form (Nov 26, 2026): a non-member gives a phone number. GHL wants it in international form, so a
// 10-digit US number becomes +1XXXXXXXXXX. Returns null when it is not a usable number.
function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (raw.trim().startsWith('+') && digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  return null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (handleCors(req, res)) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

  const { email, first_name, last_name } = req.body ?? {};
  // The link in a social post ends with the platform name, and the subscribe page passes it along.
  // It becomes a "from-<platform>" tag on the person's GHL record. Letters, numbers and dashes only.
  const rawSource = typeof req.body?.source === 'string' ? req.body.source : '';
  const source = rawSource.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30);
  if (!email || typeof email !== 'string') { res.status(400).json({ error: 'email is required' }); return; }
  const normalizedEmail = email.toLowerCase().trim();
  const firstName = typeof first_name === 'string' ? first_name.trim() : '';
  const lastName = typeof last_name === 'string' ? last_name.trim() : '';
  const phone = normalizePhone(req.body?.phone);
  const smsConsent = req.body?.consent_sms === true;

  const apiKey = process.env.GHL_PRIVATE_INTEGRATIONS_KEY;
  if (!apiKey) { res.status(500).json({ error: 'GHL_PRIVATE_INTEGRATIONS_KEY not set' }); return; }

  try {
    // Assessment first screen: keep the SMS answer and stop there.
    if (req.body?.consent_only === true) {
      const contactId = await upsertGHLContact(normalizedEmail, firstName, lastName, apiKey, phone, smsConsent);
      res.status(contactId ? 200 : 502).json({ success: !!contactId });
      return;
    }

    if (req.body?.consent_email !== true) { res.status(400).json({ success: false, needConsent: true }); return; }
    if (!phone) { res.status(200).json({ success: false, needPhone: true }); return; }

    const { data: member, error: memberLookupError } = await supabase
      .from('profiles')
      .select('id')
      .eq('email', normalizedEmail)
      .maybeSingle();
    if (memberLookupError) {
      console.error(`[jaylen-nonmember-signup] Member lookup failed for ${normalizedEmail}:`, memberLookupError);
      res.status(500).json({ error: 'Member lookup failed' });
      return;
    }

    const contactId = await upsertGHLContact(normalizedEmail, firstName, lastName, apiKey, phone, smsConsent);
    if (!contactId) { res.status(502).json({ error: 'Could not save contact' }); return; }

    // Already a member: their yes goes onto their member profile and nothing else changes.
    if (member) {
      const { error: flagError } = await supabase.from('profiles').update({ newsletter_subscribed: true }).eq('email', normalizedEmail);
      if (flagError) {
        console.error(`[jaylen-nonmember-signup] Could not turn on newsletter for member ${normalizedEmail}:`, flagError);
        res.status(500).json({ error: 'Could not save subscription' });
        return;
      }
      if (source) await addTags(contactId, [`from-${source}`], apiKey);
      res.status(200).json({ success: true, existingMember: true });
      return;
    }

    const { data: already, error: lookupError } = await supabase.from('non_members').select('email').eq('email', normalizedEmail).maybeSingle();
    if (lookupError) {
      console.error(`[jaylen-nonmember-signup] non_members lookup failed for ${normalizedEmail}:`, lookupError);
      res.status(500).json({ error: 'Could not save subscription' });
      return;
    }

    await addTags(contactId, ['non-member', 'newsletter', ...(source ? [`from-${source}`] : [])], apiKey);

    // Welcome emails go to people signing up for the first time, so nobody gets them twice.
    if (!already) {
      const hook = await fetch(WELCOME_WORKFLOW_WEBHOOK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: normalizedEmail,
          first_name: firstName,
          last_name: lastName,
          phone,
          source: source || 'newsletter_signup',
          signup_date: new Date().toISOString(),
        }),
      });
      if (!hook.ok) {
        console.error(`[jaylen-nonmember-signup] Welcome workflow did not start for ${normalizedEmail}: ${hook.status}`);
        res.status(502).json({ error: 'Could not start welcome emails' });
        return;
      }
    }

    // non_members is what the weekly newsletter reads.
    const { error: nonMemberError } = await supabase
      .from('non_members')
      .upsert(
        { email: normalizedEmail, first_name: firstName || null, ghl_contact_id: contactId },
        { onConflict: 'email' }
      );
    if (nonMemberError) {
      console.error(`[jaylen-nonmember-signup] non_members upsert failed for ${normalizedEmail}:`, nonMemberError);
      res.status(500).json({ error: 'Could not save subscription' });
      return;
    }

    res.status(200).json({ success: true });
  } catch (err) {
    console.error('[jaylen-nonmember-signup] Fatal error:', err);
    res.status(500).json({ error: String(err) });
  }
}
