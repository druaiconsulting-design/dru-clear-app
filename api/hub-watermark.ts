// DRU AI Leadership Ecosystem — api/hub-watermark.ts
// Travis's videos that asked for the logo wait in Video Que (status 'stamping') while her browser adds it.
//   POST {action:'stamped', item_id, storage_path, logo, length_seconds, file_size_bytes, mime_type}
//        → the copy with the logo becomes the Video Que video, and the file without it is removed
//   POST {action:'skip', item_id} → keeps the video as it is, without the logo
// Admin only. Nothing here posts to social, and nothing is charged by any video maker.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { fail, supabaseConfig, requireAdmin, sbHeaders, safeName, BUCKET } from './_lib/hubShared.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/')
type Cfg = { url: string; serviceKey: string }

// Changes the item only while it is still waiting for its logo, so two tabs never both save one.
async function finish(cfg: Cfg, id: string, change: Record<string, unknown>): Promise<boolean> {
  const r = await fetch(`${cfg.url}/rest/v1/video_hub_items?id=eq.${id}&status=eq.stamping`, {
    method: 'PATCH',
    headers: { ...sbHeaders(cfg.serviceKey), Prefer: 'return=representation' },
    body: JSON.stringify({ ...change, status: 'ready', error_detail: null, updated_at: new Date().toISOString() }),
  })
  if (!r.ok) return false
  return ((await r.json()) as any[]).length > 0
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed')
  const cfg = supabaseConfig()
  if (!cfg) return fail(res, 500, 'Supabase credentials are not configured for this app.')
  if (!(await requireAdmin(req, res, cfg.url, cfg.serviceKey))) return

  const b = (req.body || {}) as Record<string, any>
  const id = String(b.item_id || '')
  if (!UUID.test(id)) return fail(res, 400, 'That video was not found.')

  try {
    const found = await fetch(`${cfg.url}/rest/v1/video_hub_items?id=eq.${id}&select=id,title,status,storage_path,watermark`, { headers: sbHeaders(cfg.serviceKey) })
    const item: any = found.ok ? (await found.json())[0] : null
    if (!item) return fail(res, 404, 'That video is no longer in Video Que.')
    if (item.status !== 'stamping') return fail(res, 409, 'This video is no longer waiting for its logo. Refresh the page.')

    if (b.action === 'skip') {
      if (!(await finish(cfg, id, { watermark: null }))) return fail(res, 500, 'That could not be saved. Try again.')
      return res.status(200).json({ ok: true })
    }

    if (b.action === 'stamped') {
      const path = String(b.storage_path || '')
      const ext = /^\d{4}\/[A-Za-z0-9._-]+\.(mp4|webm)$/.exec(path)?.[1]
      if (!ext || path === item.storage_path) return fail(res, 400, 'The video with the logo was not saved where it was expected.')
      if (b.logo !== 'white' && b.logo !== 'gold') return fail(res, 400, 'The logo that was used was not named.')
      const there = await fetch(`${cfg.url}/storage/v1/object/sign/${BUCKET}/${encodePath(path)}`, { method: 'POST', headers: sbHeaders(cfg.serviceKey), body: JSON.stringify({ expiresIn: 60 }) })
      if (!there.ok) return fail(res, 400, 'The video with the logo is not in storage. Press Add the logo again.')
      const saved = await finish(cfg, id, {
        storage_path: path, file_name: `${safeName(item.title)}.${ext}`, mime_type: ext === 'mp4' ? 'video/mp4' : 'video/webm',
        file_size_bytes: Math.round(Number(b.file_size_bytes)) || null, length_seconds: Math.round(Number(b.length_seconds)) || null,
        watermark: { ...(item.watermark || {}), applied: b.logo },
      })
      if (!saved) return fail(res, 500, 'The video with the logo could not be recorded. Refresh the page.')
      if (item.storage_path) {
        await fetch(`${cfg.url}/storage/v1/object/${BUCKET}/${encodePath(item.storage_path)}`, {
          method: 'DELETE', headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` },
        }).catch(() => undefined)
      }
      return res.status(200).json({ ok: true })
    }

    return fail(res, 400, 'Unknown request.')
  } catch (e: any) {
    console.error('[hub-watermark] failed:', e)
    return fail(res, 500, e?.message || 'The logo step failed.')
  }
}
