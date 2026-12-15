// api/social-analytics-ingest.ts
// Receives the daily social numbers that Make.com reads from a platform and saves them in the
// social_analytics table. Make sends one request per platform per day:
//   { "platform": "Instagram", "read_on": "2026-12-16",
//     "rows": [ { "scope": "account", "metric": "views", "value": 120, "period": "day" },
//               { "scope": "post", "post_id": "1789", "post_label": "https://...", "posted_at": "2026-12-14T15:00:00Z",
//                 "metric": "views", "value": 48 } ] }
// The request carries the private word in the x-analytics-secret header. Reading the same number
// again on the same day replaces the earlier value, so a re-run never doubles a count.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { fail, sbHeaders, supabaseConfig } from './_lib/hubShared.js'

const PLATFORMS = ['Instagram', 'Facebook', 'LinkedIn']
const MAX_ROWS = 500

type Row = { scope?: unknown; post_id?: unknown; post_label?: unknown; posted_at?: unknown; metric?: unknown; value?: unknown; period?: unknown }

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return fail(res, 405, 'Send the numbers with POST.')

  const secret = process.env.SOCIAL_ANALYTICS_SECRET
  if (!secret) return fail(res, 500, 'SOCIAL_ANALYTICS_SECRET is not set in Vercel.')
  if (req.headers['x-analytics-secret'] !== secret) return fail(res, 401, 'Unauthorized')

  const config = supabaseConfig()
  if (!config) return fail(res, 500, 'The database connection is not set up.')

  const body: any = req.body && typeof req.body === 'object' ? req.body : {}
  const platform = text(body.platform, 40)
  if (!PLATFORMS.includes(platform)) return fail(res, 400, `platform must be one of ${PLATFORMS.join(', ')}.`)
  if (!Array.isArray(body.rows) || body.rows.length === 0) return fail(res, 400, 'rows must hold at least one number.')
  if (body.rows.length > MAX_ROWS) return fail(res, 400, `Send ${MAX_ROWS} numbers or fewer in one request.`)

  const readOn = isDay(body.read_on) ? body.read_on : new Date().toISOString().slice(0, 10)

  const saved = new Map<string, any>()
  const skipped: string[] = []
  for (const [i, r] of (body.rows as Row[]).entries()) {
    const scope = r.scope === 'post' ? 'post' : r.scope === 'account' ? 'account' : ''
    const metric = text(r.metric, 80)
    const value = typeof r.value === 'number' ? r.value : Number(r.value)
    if (!scope || !metric || r.value === null || r.value === '' || !Number.isFinite(value)) {
      skipped.push(`row ${i + 1}: needs scope (account or post), metric and a numeric value`)
      continue
    }
    const postId = scope === 'post' ? text(r.post_id, 120) : ''
    if (scope === 'post' && !postId) { skipped.push(`row ${i + 1}: a post number needs post_id`); continue }
    const postedAt = typeof r.posted_at === 'string' && !Number.isNaN(Date.parse(r.posted_at)) ? new Date(r.posted_at).toISOString() : null
    saved.set(`${scope}|${postId}|${metric}`, {
      platform, scope, post_id: postId, post_label: text(r.post_label, 300) || null, posted_at: postedAt,
      metric, value, period: text(r.period, 40) || null, read_on: readOn,
    })
  }

  if (saved.size === 0) return res.status(400).json({ ok: false, error: 'No row could be saved.', skipped })

  const write = await fetch(`${config.url}/rest/v1/social_analytics?on_conflict=platform,scope,post_id,metric,read_on`, {
    method: 'POST',
    headers: { ...sbHeaders(config.serviceKey), Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([...saved.values()]),
  })
  if (!write.ok) {
    console.error('[social-analytics] Save failed:', write.status, (await write.text()).slice(0, 300))
    return fail(res, 502, 'The numbers could not be saved.')
  }
  return res.status(200).json({ ok: true, platform, read_on: readOn, saved: saved.size, skipped })
}
