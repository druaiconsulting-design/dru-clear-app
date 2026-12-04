// api/_lib/senderCheck.ts
// Who may ask the app to send or post (Dec 4, 2026): DeAnna's admin sign-in and, on the routes
// that her scheduled posts and emails use, the app's own timer carrying the private cron password.
// Files that start with an underscore are not served as routes.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { fail, requireAdmin, supabaseConfig } from './hubShared.js'

// Confirms who is asking. Sends the error response itself when the caller is refused.
export async function allowSender(req: VercelRequest, res: VercelResponse, opts: { timer?: boolean } = {}): Promise<boolean> {
  const secret = process.env.CRON_SECRET
  if (opts.timer && secret && req.headers['x-cron-secret'] === secret) return true

  const config = supabaseConfig()
  if (!config) { fail(res, 500, 'The sign-in check is not set up.'); return false }
  try {
    return await requireAdmin(req, res, config.url, config.serviceKey)
  } catch (err) {
    console.error('[sender-check] Could not check the sign-in:', err)
    fail(res, 502, 'Your sign-in could not be checked. Retry.')
    return false
  }
}
