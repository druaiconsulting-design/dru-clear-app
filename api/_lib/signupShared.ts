// api/_lib/signupShared.ts
// Shared by the signup endpoints: which sites may call them, and how the SMS answer is saved.

import type { VercelRequest, VercelResponse } from '@vercel/node';

// The website and the assessment live on their own addresses, so the browser needs this
// permission before it will let their forms reach the app.
const ALLOWED_ORIGINS = [
  'https://druaiconsulting.com',
  'https://www.druaiconsulting.com',
  'https://assessment.druaiconsulting.com',
];

// Returns true when the request was the browser's permission check and has been answered.
export function handleCors(req: VercelRequest, res: VercelResponse): boolean {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') { res.status(204).end(); return true; }
  return false;
}

// GHL contact field "SMS Consent" (contact.sms_consent).
const SMS_CONSENT_FIELD_ID = 'Ztd7z4fWcWROukTdg4pH';

export function smsConsentField(consent: boolean) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  return { id: SMS_CONSENT_FIELD_ID, field_value: consent ? `Yes (${today})` : 'No (emails only)' };
}
