// DRU AI Leadership Ecosystem — api/hub-send-to-travis.ts
// Send to Travis (Dec 5, 2026): DeAnna picks a face and a voice each time she sends a video script card.
//   GET  → the faces (her twin DeAnna R Upshaw-ai, the video team, Raymond Holloway) and her saved HeyGen voice.
//          The twin's picture is read from HeyGen with the saved HEYGEN_AVATAR_LOOK_ID.
//          ElevenLabs voices come from /api/hub-elevenlabs.
//   POST {approval_id, face, voice_source, voice_id, voice_name?} → places the script in Travis's line
//          (travis_video_production, status 'waiting') with those choices, and marks the card approved.
// Travis's 5-minute run (api/travis-render.ts, members app) takes it from there.
// The choices belong to that one video. Nothing is saved to a team member.
// Admin only: the caller's Supabase login must belong to DeAnna.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { fail, supabaseConfig, requireAdmin, sbHeaders, namesMatching, heygenKey } from './_lib/hubShared.js'

const TWIN_NAME = 'DeAnna R Upshaw-ai'
const VIDEO_TEAM = ['Darius King', 'Nia Robinson', 'Chloe Dubois', 'Zara Ahmed', 'Amelia Santos']

type Cfg = { url: string; serviceKey: string }
interface Face { key: string; name: string; kind: 'twin' | 'photo'; photo_url: string | null; note?: string }
interface SavedVoice { id: string; label: string; preview_url: string | null }

async function read(cfg: Cfg, path: string): Promise<any[]> {
  const r = await fetch(`${cfg.url}/rest/v1/${path}`, { headers: sbHeaders(cfg.serviceKey) })
  if (!r.ok) throw new Error(`Could not read ${path.split('?')[0]} (${r.status}).`)
  return r.json()
}

async function write(cfg: Cfg, method: 'POST' | 'PATCH', path: string, body: unknown): Promise<any[]> {
  const r = await fetch(`${cfg.url}/rest/v1/${path}`, {
    method,
    headers: { ...sbHeaders(cfg.serviceKey), Prefer: 'return=representation' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`Could not save to ${path.split('?')[0]} (${r.status}): ${(await r.text()).slice(0, 200)}`)
  return r.json()
}

// Her twin is the HeyGen avatar saved as HEYGEN_AVATAR_LOOK_ID, which Travis uses to make the video.
// The team and Raymond are their photos.
async function faces(cfg: Cfg): Promise<Face[]> {
  const [agents, top] = await Promise.all([
    read(cfg, `agents?select=name,photo_url&name=in.(${VIDEO_TEAM.map(n => `"${encodeURIComponent(n)}"`).join(',')})`),
    read(cfg, `org_chart_top?select=slot,photo_url&slot=eq.raymond`),
  ])
  const absolute = (u: unknown) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null)
  const list: Face[] = [{ key: 'twin', name: TWIN_NAME, kind: 'twin', photo_url: null }]
  for (const name of VIDEO_TEAM) {
    const url = absolute(agents.find(a => a.name === name)?.photo_url)
    if (url) list.push({ key: name, name, kind: 'photo', photo_url: url })
  }
  const raymond = absolute(top.find(t => t.slot === 'raymond')?.photo_url)
  if (raymond) list.push({ key: 'raymond', name: 'Raymond Holloway', kind: 'photo', photo_url: raymond })
  return list
}

// The picture and name HeyGen holds for the saved avatar ID, so the panel shows who will appear.
// A video needs the ID of an avatar "look"; if the saved ID is the avatar itself, the panel says so.
async function twinFromHeyGen(): Promise<{ photo_url: string | null; note: string }> {
  const key = heygenKey()
  const id = (process.env.HEYGEN_AVATAR_LOOK_ID || '').trim()
  if (!key) return { photo_url: null, note: 'The picture could not be read: this app cannot see the HeyGen key.' }
  if (!id) return { photo_url: null, note: 'The picture could not be read: this app cannot see HEYGEN_AVATAR_LOOK_ID.' }
  const get = async (path: string) => {
    const r = await fetch(`https://api.heygen.com/v3/avatars/${path}`, { headers: { 'x-api-key': key.value, Accept: 'application/json' } })
    const b: any = await r.json().catch(() => null)
    return { status: r.status, data: r.ok ? b?.data : null }
  }
  try {
    const look = await get(`looks/${encodeURIComponent(id)}`)
    if (look.data) return { photo_url: look.data.preview_image_url || null, note: `HeyGen name for HEYGEN_AVATAR_LOOK_ID: ${look.data.name}` }
    const group = await get(encodeURIComponent(id))
    if (group.data) {
      return {
        photo_url: group.data.preview_image_url || null,
        note: `HEYGEN_AVATAR_LOOK_ID matches the avatar “${group.data.name}” rather than one of its looks. HeyGen asks for a look ID to make a video.`,
      }
    }
    return { photo_url: null, note: `HeyGen did not return an avatar for HEYGEN_AVATAR_LOOK_ID (${look.status}).` }
  } catch {
    return { photo_url: null, note: 'The picture could not be read from HeyGen just now.' }
  }
}

// Voice IDs DeAnna saved in the Shared variables (IDs are not secrets). The same voice saved twice shows once.
function savedVoices(): SavedVoice[] {
  const names = namesMatching(/HEYGEN.*VOICE|VOICE.*HEYGEN/).filter(n => !/TYPE|STYLE|SPEED/.test(n))
  const byId = new Map<string, string[]>()
  for (const n of names) {
    const id = (process.env[n] || '').trim()
    if (id) byId.set(id, [...(byId.get(id) || []), n])
  }
  return [...byId.entries()].map(([id, ns]) => ({
    id, label: byId.size === 1 ? 'Saved HeyGen voice' : `Saved: ${ns.join(', ')}`, preview_url: null,
  }))
}

// HeyGen keeps a short sample for her own voices. If it cannot be read, the voice still shows, without a sample.
async function addSamples(voices: SavedVoice[]): Promise<SavedVoice[]> {
  const key = heygenKey()
  if (!key || voices.length === 0) return voices
  try {
    let token = ''
    for (let page = 0; page < 5; page++) {
      const r = await fetch(`https://api.heygen.com/v3/voices?type=private&limit=100${token ? `&token=${encodeURIComponent(token)}` : ''}`, {
        headers: { 'x-api-key': key.value, Accept: 'application/json' },
      })
      if (!r.ok) break
      const b: any = await r.json()
      for (const v of voices) {
        const hit = (b?.data || []).find((d: any) => d.voice_id === v.id)
        if (hit?.preview_audio_url) v.preview_url = hit.preview_audio_url
      }
      if (!b?.has_more || !b?.next_token) break
      token = b.next_token
    }
  } catch { /* a sample is a convenience */ }
  return voices
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return fail(res, 405, 'Method not allowed')

  const cfg = supabaseConfig()
  if (!cfg) return fail(res, 500, 'Supabase credentials are not configured for this app.')
  if (!(await requireAdmin(req, res, cfg.url, cfg.serviceKey))) return

  try {
    if (req.method === 'GET') {
      const [list, twin, voices] = await Promise.all([faces(cfg), twinFromHeyGen(), addSamples(savedVoices())])
      return res.status(200).json({ ok: true, faces: list.map(f => (f.kind === 'twin' ? { ...f, ...twin } : f)), voices })
    }

    const { approval_id, face, voice_source, voice_id, voice_name } = (req.body || {}) as {
      approval_id?: string; face?: string; voice_source?: string; voice_id?: string; voice_name?: string
    }
    if (!approval_id || !/^[0-9a-f-]{36}$/i.test(approval_id)) return fail(res, 400, 'That card was not found.')
    if (!face) return fail(res, 400, 'Choose a face.')
    if (!voice_id || (voice_source !== 'heygen' && voice_source !== 'elevenlabs')) return fail(res, 400, 'Choose a voice.')

    const chosenFace = (await faces(cfg)).find(f => f.key === face)
    if (!chosenFace) return fail(res, 400, 'That face is not available. Choose another.')
    let voiceLabel = (voice_name || '').slice(0, 120) || voice_id
    if (voice_source === 'heygen') {
      const saved = savedVoices().find(v => v.id === voice_id)
      if (!saved) return fail(res, 400, 'That HeyGen voice is not saved. Choose another.')
      voiceLabel = saved.label
    }

    const card = (await read(cfg, `approvals?id=eq.${approval_id}&select=id,category,status,agent_name,title`))[0]
    if (!card || card.category !== 'video_script') return fail(res, 404, 'That video script card was not found.')

    const earlier = await read(cfg, `travis_video_production?approval_id=eq.${approval_id}&status=neq.failed&select=id&limit=1`)
    if (earlier.length) return fail(res, 409, 'Travis already has this script.')

    // Claim the card first, so two presses never make two videos.
    const claimed = await write(cfg, 'PATCH', `approvals?id=eq.${approval_id}&status=eq.pending`, { status: 'approved' })
    if (!claimed.length) return fail(res, 409, 'This card is no longer waiting. Refresh the page.')

    try {
      await write(cfg, 'POST', 'travis_video_production', {
        approval_id,
        agent_name: card.agent_name,
        title: card.title,
        status: 'waiting',
        render_settings: {
          face: { kind: chosenFace.kind, name: chosenFace.name, photo_url: chosenFace.kind === 'photo' ? chosenFace.photo_url : null },
          voice: { source: voice_source, id: voice_id, name: voiceLabel },
        },
      })
    } catch (e) {
      await write(cfg, 'PATCH', `approvals?id=eq.${approval_id}`, { status: 'pending' }).catch(() => undefined)
      throw e
    }
    return res.status(200).json({ ok: true })
  } catch (e: any) {
    console.error('[hub-send-to-travis]', e)
    return fail(res, 500, e?.message || 'That did not send. Please try again.')
  }
}
