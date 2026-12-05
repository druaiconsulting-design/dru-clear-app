// DRU AI Leadership Ecosystem — api/hub-send-to-bunny.ts
// Video Hub step 2: copies a Hub video (kept in the private `hub-videos` bucket)
// into one of three Bunny libraries. The original stays in the Hub.
// Admin only: the caller's Supabase login must belong to DeAnna.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { DESTINATIONS, resolveDestination, copyItemToBunny, type Destination, type BunnyCopy } from './_lib/bunnyCopy.js'

export const config = { maxDuration: 300 }

const ADMIN_EMAIL = 'deanna@druaiconsulting.com'

async function requireAdmin(req: VercelRequest, res: VercelResponse, supaUrl: string, serviceKey: string): Promise<boolean> {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) { fail(res, 401, 'Sign in again and retry.'); return false }
  const userRes = await fetch(`${supaUrl}/auth/v1/user`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${token}` },
  })
  if (!userRes.ok) { fail(res, 401, 'Sign in again and retry.'); return false }
  const user: any = await userRes.json()
  if (String(user?.email || '').toLowerCase() !== ADMIN_EMAIL) { fail(res, 403, 'Admin only.'); return false }
  return true
}

function fail(res: VercelResponse, status: number, error: string) {
  return res.status(status).json({ ok: false, error })
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') return fail(res, 405, 'Method not allowed')

  const supaUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supaUrl || !serviceKey) return fail(res, 500, 'Supabase credentials are not configured for this app.')

  // 1. Confirm the caller is DeAnna's admin login.
  if (!(await requireAdmin(req, res, supaUrl, serviceKey))) return

  // Connection check: which library ID and upload key variables this app can see (names only).
  if (req.method === 'GET') {
    const status: Record<string, { library_id_name: string | null; upload_key_name: string | null }> = {}
    for (const d of Object.keys(DESTINATIONS) as Destination[]) {
      const r = resolveDestination(d)
      status[d] = { library_id_name: r.libraryName, upload_key_name: r.keyName }
    }
    const bunny_names = Object.keys(process.env).filter(n => /BUNNY/.test(n)).sort()
    return res.status(200).json({ ok: true, status, bunny_names })
  }

  // 2. Read the request.
  const { item_id, destination } = (req.body || {}) as { item_id?: string; destination?: Destination }
  const dest = destination && DESTINATIONS[destination]
  if (!item_id || !dest || !destination) return fail(res, 400, 'Choose a video and a destination (social, course or members).')

  const sbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' }

  // 4. Load the shelf item.
  const itemRes = await fetch(`${supaUrl}/rest/v1/video_hub_items?id=eq.${encodeURIComponent(item_id)}&select=*`, { headers: sbHeaders })
  const items: any[] = itemRes.ok ? await itemRes.json() : []
  const item = items[0]
  if (!item) return fail(res, 404, 'That video is not in Video Que.')

  const copies: BunnyCopy[] = Array.isArray(item.bunny_copies) ? item.bunny_copies : []
  if (copies.some(c => c.destination === destination)) {
    return fail(res, 409, `This video already has a copy in the ${dest.label} library.`)
  }

  // 5. Copy it to Bunny (api/_lib/bunnyCopy.ts).
  const result = await copyItemToBunny({ url: supaUrl, serviceKey }, item, destination)
  if (result.ok === false) return fail(res, result.status, result.error)
  return res.status(200).json({ ok: true, copy: result.copy })
}
