// DRU AI Leadership Ecosystem — api/_lib/looks.ts
// My Looks: DeAnna's own pictures, used as faces for Send to Travis, Travis's Videos and the Micro Drama
// Studio Cast step. Each look is one row in micro_drama_brand_cast (face_source 'my_look'); the picture sits
// in the private studio-media storage. Files that start with an underscore are not served as routes.

import { rest, UUID, type Cfg } from './studioData.js'
import { signPaths } from './studioImages.js'

export const LOOK_SOURCE = 'my_look'

export interface Look { id: string; name: string; path: string }
export interface ShownLook extends Look { url: string | null }

// Newest last, so the first pictures added stay first in every list. `url` works for one hour.
export async function readLooks(cfg: Cfg): Promise<ShownLook[]> {
  const r = await rest(cfg, `micro_drama_brand_cast?face_source=eq.${LOOK_SOURCE}&select=id,name,approved_path&order=created_at.asc&limit=200`)
  if (!r.ok || !Array.isArray(r.body)) throw new Error(`My Looks could not be read (${r.status}).`)
  const rows = (r.body as any[]).filter(x => x.approved_path)
  const urls = await signPaths(cfg, rows.map(x => x.approved_path))
  return rows.map(x => ({ id: x.id, name: x.name, path: x.approved_path, url: urls[x.approved_path] || null }))
}

export async function readLook(cfg: Cfg, id: string): Promise<Look | null> {
  if (!UUID.test(id)) return null
  const r = await rest(cfg, `micro_drama_brand_cast?id=eq.${id}&face_source=eq.${LOOK_SOURCE}&select=id,name,approved_path`)
  const x = r.ok && Array.isArray(r.body) ? r.body[0] : null
  return x?.approved_path ? { id: x.id, name: x.name, path: x.approved_path } : null
}
