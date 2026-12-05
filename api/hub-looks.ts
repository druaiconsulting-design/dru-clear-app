// DRU AI Leadership Ecosystem — api/hub-looks.ts
// My Looks (Video Hub): DeAnna's own pictures. They show up as faces in Send to Travis, Travis's Videos and
// the Micro Drama Studio Cast step.
//   GET  → the looks, each with a one-hour link so the page can show it
//   POST {action:'add', name, data_url}      → saves a new look
//   POST {action:'rename', look_id, name}
//   POST {action:'delete', look_id}          → deletes the picture and takes it off every character using it
// Pictures sit in the private studio-media storage. Admin only: the caller's Supabase login must belong to DeAnna.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomUUID } from 'node:crypto'
import { fail, supabaseConfig, requireAdmin } from './_lib/hubShared.js'
import { rest, type Cfg } from './_lib/studioData.js'
import { saveStudioFile, deleteStudioFile, parseDataUrl, extFor, syncPictureSteps, STUDIO_BUCKET } from './_lib/studioImages.js'
import { LOOK_SOURCE, readLooks, readLook, type Look } from './_lib/looks.js'

const NAME_MAX = 60
const quiet = { Prefer: 'return=minimal' }

async function removeFile(cfg: Cfg, path: string): Promise<boolean> {
  const r = await fetch(`${cfg.url}/storage/v1/object/${STUDIO_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'DELETE', headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` },
  })
  if (r.ok) return true
  return /not.?found/i.test(await r.text()) // already gone
}

// Delete means everywhere: off every character that uses the picture, out of the brand kit, then the file.
async function deleteLook(cfg: Cfg, look: Look): Promise<{ ok: true; characters: number } | { ok: false; error: string }> {
  const chars = await rest(cfg, 'micro_drama_characters?select=id,project_id,reference_paths,approved_path,extra&limit=10000')
  if (!chars.ok || !Array.isArray(chars.body)) return { ok: false, error: `The cast lists could not be checked (${chars.status}). Nothing was deleted.` }
  const projects = new Set<string>()
  let characters = 0
  for (const c of chars.body as any[]) {
    const pics: any[] = c.reference_paths || []
    const kept = pics.filter(p => p.path !== look.path)
    if (kept.length === pics.length && c.approved_path !== look.path) continue
    const extra = { ...(c.extra || {}) }
    const wasApproved = c.approved_path === look.path
    if (wasApproved) extra.approved_id = null
    if (extra.look_id === look.id) extra.look_id = null
    const upd = await rest(cfg, `micro_drama_characters?id=eq.${c.id}`, {
      method: 'PATCH', headers: quiet,
      body: JSON.stringify({ reference_paths: kept, approved_path: wasApproved ? null : c.approved_path, extra, updated_at: new Date().toISOString() }),
    })
    if (!upd.ok) return { ok: false, error: `The look could not be taken off a character (${upd.status}). Press Delete again.` }
    projects.add(c.project_id)
    characters++
  }
  const kit = await rest(cfg, `micro_drama_brand_cast?approved_path=eq.${encodeURIComponent(look.path)}&id=neq.${look.id}`, { method: 'DELETE', headers: quiet })
  if (!kit.ok) return { ok: false, error: `The brand kit copy could not be removed (${kit.status}). Press Delete again.` }
  for (const id of projects) await syncPictureSteps(cfg, id)
  if (!(await removeFile(cfg, look.path))) return { ok: false, error: 'Storage did not delete the picture. Press Delete again.' }
  const row = await rest(cfg, `micro_drama_brand_cast?id=eq.${look.id}`, { method: 'DELETE', headers: quiet })
  if (!row.ok) return { ok: false, error: `The look could not be removed from the list (${row.status}). Press Delete again.` }
  return { ok: true, characters }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return fail(res, 405, 'Method not allowed')
  const cfg = supabaseConfig()
  if (!cfg) return fail(res, 500, 'Supabase credentials are not configured for this app.')
  if (!(await requireAdmin(req, res, cfg.url, cfg.serviceKey))) return

  try {
    if (req.method === 'GET') {
      const looks = await readLooks(cfg)
      return res.status(200).json({ ok: true, looks: looks.map(l => ({ id: l.id, name: l.name, url: l.url })) })
    }

    const b = (req.body || {}) as { action?: string; look_id?: string; name?: string; data_url?: string }
    const name = String(b.name ?? '').trim().slice(0, NAME_MAX)

    if (b.action === 'add') {
      if (!name) return fail(res, 400, 'Name the look.')
      const parsed = parseDataUrl(String(b.data_url || ''))
      if (!parsed.ok) return fail(res, 400, parsed.error)
      const path = `looks/${randomUUID()}.${extFor(parsed.mime)}`
      const saved = await saveStudioFile(cfg, path, parsed.bytes, parsed.mime)
      if (!saved.ok) return fail(res, 500, saved.error)
      const row = await rest(cfg, 'micro_drama_brand_cast', {
        method: 'POST', headers: quiet,
        body: JSON.stringify({ kind: 'character', name, face_source: LOOK_SOURCE, approved_path: path }),
      })
      if (!row.ok) { await deleteStudioFile(cfg, path); return fail(res, 500, `The look could not be saved (${row.status}).`) }
      return res.status(200).json({ ok: true })
    }

    const look = await readLook(cfg, String(b.look_id || ''))
    if (!look) return fail(res, 404, 'That look no longer exists.')

    if (b.action === 'rename') {
      if (!name) return fail(res, 400, 'Name the look.')
      const upd = await rest(cfg, `micro_drama_brand_cast?id=eq.${look.id}`, { method: 'PATCH', headers: quiet, body: JSON.stringify({ name }) })
      if (!upd.ok) return fail(res, 500, `The name could not be saved (${upd.status}).`)
      return res.status(200).json({ ok: true })
    }

    if (b.action === 'delete') {
      const done = await deleteLook(cfg, look)
      if (!done.ok) return fail(res, 500, done.error)
      return res.status(200).json({ ok: true, characters: done.characters })
    }

    return fail(res, 400, 'Unknown request.')
  } catch (e: any) {
    console.error('[hub-looks]', e)
    return fail(res, 500, e?.message || 'My Looks could not do that. Please try again.')
  }
}
