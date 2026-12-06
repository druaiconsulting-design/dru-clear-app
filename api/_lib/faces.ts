// DRU AI Leadership Ecosystem — api/_lib/faces.ts
// The faces offered in Travis's Videos: one of DeAnna's looks, an agent's own photo, or Raymond Holloway's.
// A face is always read here, never taken from the page. Files that start with an underscore are not served as routes.

import { sbHeaders } from './hubShared.js'
import { signPaths } from './studioImages.js'
import { readLook } from './looks.js'

type Cfg = { url: string; serviceKey: string }

// Raymond Holloway's photo is on the org chart rather than in the agents table.
export async function raymondFace(cfg: Cfg) {
  const r = await fetch(`${cfg.url}/rest/v1/org_chart_top?slot=eq.raymond&select=title,label,photo_url`, { headers: sbHeaders(cfg.serviceKey) })
  const row: any = r.ok ? (await r.json())[0] : null
  if (!row || !/^https:\/\//.test(row.photo_url || '')) return null
  return { id: 'raymond', name: 'Raymond Holloway', role: (row.label as string) || null, photo_url: row.photo_url as string }
}

export async function resolveFace(cfg: Cfg, agentId: string): Promise<{ ok: true; name: string; photo_url: string } | { ok: false; status: number; error: string }> {
  let face: { name: string; photo_url: string | null } | null | undefined
  if (agentId.startsWith('look:')) {
    const look = await readLook(cfg, agentId.slice(5))
    if (!look) return { ok: false, status: 400, error: 'That look no longer exists. Choose another.' }
    // The video maker gets a one-hour link to this one picture.
    const link = (await signPaths(cfg, [look.path]))[look.path]
    if (!link) return { ok: false, status: 500, error: 'That look could not be opened. Please try again.' }
    face = { name: `My Look: ${look.name}`, photo_url: link }
  } else if (agentId === 'raymond') {
    face = await raymondFace(cfg)
  } else {
    const r = await fetch(`${cfg.url}/rest/v1/agents?id=eq.${encodeURIComponent(agentId)}&select=name,photo_url`, { headers: sbHeaders(cfg.serviceKey) })
    const rows: { name: string; photo_url: string | null }[] = r.ok ? await r.json() : []
    face = rows[0]
  }
  if (!face?.photo_url) return { ok: false, status: 400, error: 'That agent has no photo saved, so there is no face to use.' }
  return { ok: true, name: face.name, photo_url: face.photo_url }
}
