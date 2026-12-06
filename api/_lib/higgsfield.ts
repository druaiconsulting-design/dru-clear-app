// DRU AI Leadership Ecosystem — api/_lib/higgsfield.ts
// The Higgsfield connection, shared by the Micro Drama Studio's Video step and Travis's Videos.
// Files that start with an underscore are not served as routes.

import { findEnv, namesMatching, providerMessage } from './hubShared.js'

export const HF = 'https://api.higgsfield.ai'

// The Higgsfield credential is "KEY_ID:KEY_SECRET". It can be saved whole in HIGGSFIELD_API_KEY, or as the key id there and the secret in a second variable.
export function higgsAuth(): { ok: true; header: string } | { ok: false; error: string } {
  const key = findEnv(['HIGGSFIELD_API_KEY', 'VITE_HIGGSFIELD_API_KEY', 'HF_KEY', 'HF_CREDENTIALS'], /HIGGS|^HF_/, /SECRET/)
  const seen = namesMatching(/HIGGS|^HF_/)
  if (!key) return { ok: false, error: `Higgsfield is not connected yet. This app cannot see the Higgsfield key (looked for HIGGSFIELD_API_KEY). Higgsfield variables it can see: ${seen.length ? seen.join(', ') : 'none'}.` }
  if (key.value.includes(':')) return { ok: true, header: `Key ${key.value}` }
  const secret = findEnv(['HIGGSFIELD_API_SECRET', 'HIGGSFIELD_API_KEY_SECRET', 'VITE_HIGGSFIELD_API_SECRET', 'HF_API_KEY_SECRET', 'HF_SECRET'], /(HIGGS|^HF_).*SECRET/)
  if (secret) return { ok: true, header: `Key ${key.value}:${secret.value}` }
  return { ok: false, error: `Higgsfield's credential is incomplete. The API needs the Key ID and the Secret written together as KEY_ID:KEY_SECRET in ${key.name}, or the Secret saved in a second variable named HIGGSFIELD_API_SECRET. Higgsfield variables this app can see: ${seen.join(', ')}.` }
}

export const needsFunds = (status: number, msg: string) =>
  status === 401 || status === 402 || status === 403 || status === 429 || /credit|balance|fund|billing|insufficient|payment/i.test(msg)

const FUNDS_NOTE = ' This may be where the Higgsfield API account needs funds (Add funds in the Higgsfield API console).'
export const fundsNote = (status: number, msg: string) => (needsFunds(status, msg) ? FUNDS_NOTE : '')

// Puts a file in Higgsfield's upload space and returns the link its video model can read.
export async function higgsUpload(
  authHeader: string, bytes: Buffer, mime: string, what: string
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const up = await fetch(`${HF}/files/generate-upload-url`, {
    method: 'POST',
    headers: { Authorization: authHeader, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ content_type: mime }),
  })
  if (!up.ok) {
    const msg = providerMessage(await up.text())
    return { ok: false, error: `Higgsfield would not accept ${what} (${up.status}): ${msg}${fundsNote(up.status, msg)}` }
  }
  const slot: any = await up.json()
  if (!slot?.upload_url || !slot?.public_url) return { ok: false, error: `Higgsfield did not return a place to put ${what}. Try again.` }
  const put = await fetch(slot.upload_url, {
    method: 'PUT',
    headers: (slot.upload_headers && typeof slot.upload_headers === 'object' ? slot.upload_headers : { 'Content-Type': mime }) as Record<string, string>,
    body: bytes as any,
  })
  if (!put.ok) return { ok: false, error: `${what.charAt(0).toUpperCase()}${what.slice(1)} could not be sent to Higgsfield (${put.status}).` }
  return { ok: true, url: slot.public_url }
}
