// DRU AI Leadership Ecosystem — api/hub-send-to-travis.ts
// Send to Travis (Dec 5, 2026): DeAnna picks a face and a voice each time she sends a video script card.
//   GET  → the faces (her twin DeAnna R Upshaw-ai, her My Looks pictures, the video team, Raymond Holloway)
//          and her saved HeyGen voice. The twin's picture is read from HeyGen with the saved
//          HEYGEN_AVATAR_LOOK_ID. ElevenLabs voices come from /api/hub-elevenlabs.
//   GET  ?approval_id=<card> → the card's HeyGen_movement (fills the Movement box) and its estimated length and cost.
//   GET  ?view=line → Travis's Line: what is waiting, being made or stopped, and today's use of the daily limit.
//   POST {approval_id, face, voice_source, voice_id, voice_name?, movement?, watermark?, captions?: 'on'|'off'} → places the script in Travis's
//          line (travis_video_production, status 'waiting') with those choices, and marks the card approved.
//   POST {action:'return', row_id} → takes a waiting or stopped script out of the line and returns its card.
// Travis's 5-minute run (api/travis-render.ts, members app) takes it from there.
// The choices belong to that one video. Nothing is saved to a team member.
// Admin only: the caller's Supabase login must belong to DeAnna.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { fail, supabaseConfig, requireAdmin, sbHeaders, namesMatching, heygenKey } from './_lib/hubShared.js'
import { readLooks } from './_lib/looks.js'
import { parseCard, estimateRender, tooLong, cents, DAILY_LIMIT, MOVEMENT_MAX } from './_lib/travisLine.js'
import { watermarkChoice } from './_lib/watermarkChoice.js'

const TWIN_NAME = 'DeAnna R Upshaw-ai'
const VIDEO_TEAM = ['Darius King', 'Nia Robinson', 'Chloe Dubois', 'Zara Ahmed', 'Amelia Santos']
// A script being sent for longer than this was cut off partway.
const STUCK_MS = 15 * 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Cfg = { url: string; serviceKey: string }
interface Face { key: string; name: string; kind: 'twin' | 'photo'; group: 'twin' | 'looks' | 'team'; photo_url: string | null; path?: string; note?: string }
interface SavedVoice { id: string; label: string; preview_url: string | null }

async function read(cfg: Cfg, path: string): Promise<any[]> {
  const r = await fetch(`${cfg.url}/rest/v1/${path}`, { headers: sbHeaders(cfg.serviceKey) })
  if (!r.ok) throw new Error(`Could not read ${path.split('?')[0]} (${r.status}).`)
  return r.json()
}

async function write(cfg: Cfg, method: 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<any[]> {
  const r = await fetch(`${cfg.url}/rest/v1/${path}`, {
    method,
    headers: { ...sbHeaders(cfg.serviceKey), Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`Could not save to ${path.split('?')[0]} (${r.status}): ${(await r.text()).slice(0, 200)}`)
  return r.json()
}

// Her twin is the HeyGen avatar saved as HEYGEN_AVATAR_LOOK_ID, which Travis uses to make the video.
// Her My Looks pictures, the team and Raymond are photos.
async function faces(cfg: Cfg): Promise<Face[]> {
  const [looks, agents, top] = await Promise.all([
    readLooks(cfg),
    read(cfg, `agents?select=name,photo_url&name=in.(${VIDEO_TEAM.map(n => `"${encodeURIComponent(n)}"`).join(',')})`),
    read(cfg, `org_chart_top?select=slot,photo_url&slot=eq.raymond`),
  ])
  const absolute = (u: unknown) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null)
  const list: Face[] = [{ key: 'twin', name: TWIN_NAME, kind: 'twin', group: 'twin', photo_url: null }]
  for (const l of looks) list.push({ key: `look:${l.id}`, name: l.name, kind: 'photo', group: 'looks', photo_url: l.url, path: l.path })
  for (const name of VIDEO_TEAM) {
    const url = absolute(agents.find(a => a.name === name)?.photo_url)
    if (url) list.push({ key: name, name, kind: 'photo', group: 'team', photo_url: url })
  }
  const raymond = absolute(top.find(t => t.slot === 'raymond')?.photo_url)
  if (raymond) list.push({ key: 'raymond', name: 'Raymond Holloway', kind: 'photo', group: 'team', photo_url: raymond })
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

async function scriptCard(cfg: Cfg, id: string): Promise<any | null> {
  const card = (await read(cfg, `approvals?id=eq.${id}&select=id,category,status,agent_name,title,output,edited_output`))[0]
  return card && card.category === 'video_script' ? card : null
}

function cardDetails(card: any) {
  const { script, heygenMovement, settings } = parseCard(card.edited_output || card.output || '')
  return { script, heygenMovement, settings }
}

async function today(cfg: Cfg): Promise<{ spent: number; limit: number }> {
  const date = new Date().toISOString().slice(0, 10)
  const row = (await read(cfg, `render_spend_cap?spend_date=eq.${date}&select=total_spent,cap_amount`))[0]
  return { spent: row ? Number(row.total_spent) : 0, limit: row ? Number(row.cap_amount) : DAILY_LIMIT }
}

const isStuck = (row: any) => {
  if (row.status !== 'queued') return false
  const since = Date.parse(row.render_settings?.taken_at || row.created_at || '')
  return !Number.isFinite(since) || Date.now() - since > STUCK_MS
}

// Travis takes the oldest script first, so once one has to wait for the limit, the ones behind it wait too.
async function travisLine(cfg: Cfg) {
  const [rows, day] = await Promise.all([
    read(cfg, 'travis_video_production?status=in.(waiting,queued,rendering,failed)&select=id,title,agent_name,status,error_detail,estimated_cost,created_at,render_settings&order=created_at.asc&limit=100'),
    today(cfg),
  ])
  let planned = day.spent
  let held = false
  const line = rows.map(r => {
    const cost = r.estimated_cost === null || r.estimated_cost === undefined ? null : Number(r.estimated_cost)
    if (r.status === 'waiting' && cost !== null) {
      if (!held && cents(planned + cost) <= day.limit) planned = cents(planned + cost)
      else held = true
    }
    const stuck = isStuck(r)
    const state = r.status === 'waiting' ? 'waiting' : r.status === 'failed' || stuck ? 'stopped' : 'making'
    return {
      id: r.id, title: r.title, agent_name: r.agent_name, state, cost, sent_at: r.created_at,
      waits_for_reset: r.status === 'waiting' && held,
      reason: stuck ? 'Sending was cut off partway. Look in HeyGen for this video before you send it again.' : r.status === 'failed' ? r.error_detail || 'No reason was given.' : null,
      face: r.render_settings?.face?.name || null,
      voice: r.render_settings?.voice?.name || null,
    }
  })
  return { line, spent: day.spent, limit: day.limit }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return fail(res, 405, 'Method not allowed')

  const cfg = supabaseConfig()
  if (!cfg) return fail(res, 500, 'Supabase credentials are not configured for this app.')
  if (!(await requireAdmin(req, res, cfg.url, cfg.serviceKey))) return

  try {
    if (req.method === 'GET') {
      if (req.query.view === 'line') return res.status(200).json({ ok: true, ...(await travisLine(cfg)) })
      if (req.query.approval_id) {
        const id = String(req.query.approval_id)
        if (!UUID.test(id)) return fail(res, 400, 'That card was not found.')
        const card = await scriptCard(cfg, id)
        if (!card) return fail(res, 404, 'That video script card was not found.')
        const { script, heygenMovement, settings } = cardDetails(card)
        const { seconds, cost } = estimateRender(script)
        const heygenSpeed = estimateRender(script, settings.voice_speed)
        return res.status(200).json({
          ok: true, movement: heygenMovement.slice(0, MOVEMENT_MAX), movement_max: MOVEMENT_MAX, limit: DAILY_LIMIT,
          seconds: Math.round(seconds), cost, too_long: cost > DAILY_LIMIT ? tooLong(seconds, cost) : null,
          heygen_seconds: Math.round(heygenSpeed.seconds), heygen_cost: heygenSpeed.cost,
          heygen_too_long: heygenSpeed.cost > DAILY_LIMIT ? tooLong(heygenSpeed.seconds, heygenSpeed.cost) : null,
        })
      }
      const [list, twin, voices] = await Promise.all([faces(cfg), twinFromHeyGen(), addSamples(savedVoices())])
      return res.status(200).json({ ok: true, faces: list.map(({ path, ...f }) => (f.kind === 'twin' ? { ...f, ...twin } : f)), voices })
    }

    if (req.body?.action === 'return') {
      const rowId = String(req.body.row_id || '')
      if (!UUID.test(rowId)) return fail(res, 400, 'That script was not found.')
      const row = (await read(cfg, `travis_video_production?id=eq.${rowId}&select=id,approval_id,status,created_at,render_settings`))[0]
      if (!row) return fail(res, 404, 'That script is no longer in the line. Refresh the page.')
      if (row.status !== 'waiting' && row.status !== 'failed' && !isStuck(row)) return fail(res, 409, 'Travis is making this video now.')
      // Removed only if Travis has not moved it since it was read.
      const removed = await write(cfg, 'DELETE', `travis_video_production?id=eq.${rowId}&status=eq.${row.status}`)
      if (!removed.length) return fail(res, 409, 'Travis just picked this one up. Refresh the page.')
      let returned = false
      if (row.approval_id && UUID.test(row.approval_id)) {
        const other = await read(cfg, `travis_video_production?approval_id=eq.${row.approval_id}&status=neq.failed&select=id&limit=1`)
        if (!other.length) {
          returned = (await write(cfg, 'PATCH', `approvals?id=eq.${row.approval_id}&category=eq.video_script`, { status: 'pending', archived: false })).length > 0
        }
      }
      return res.status(200).json({ ok: true, card_returned: returned })
    }

    const { approval_id, face, voice_source, voice_id, voice_name, movement } = (req.body || {}) as {
      approval_id?: string; face?: string; voice_source?: string; voice_id?: string; voice_name?: string; movement?: string
    }
    if (!approval_id || !UUID.test(approval_id)) return fail(res, 400, 'That card was not found.')
    const moves = String(movement || '').trim()
    if (moves.length > MOVEMENT_MAX) return fail(res, 400, `The Movement box holds up to ${MOVEMENT_MAX.toLocaleString()} characters.`)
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

    const card = await scriptCard(cfg, approval_id)
    if (!card) return fail(res, 404, 'That video script card was not found.')
    const { script, settings } = cardDetails(card)
    if (!script.trim()) return fail(res, 400, 'This card has no script.')
    const { seconds, cost } = estimateRender(script, voice_source === 'heygen' ? settings.voice_speed : 1)
    if (cost > DAILY_LIMIT) return fail(res, 400, tooLong(seconds, cost))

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
        estimated_cost: cost,
        render_settings: {
          // A look is private: only its storage path is kept, and Travis makes a one-hour link when he sends it.
          face: chosenFace.path
            ? { kind: 'photo', name: chosenFace.name, photo_url: null, photo_path: chosenFace.path }
            : { kind: chosenFace.kind, name: chosenFace.name, photo_url: chosenFace.kind === 'photo' ? chosenFace.photo_url : null },
          voice: { source: voice_source, id: voice_id, name: voiceLabel },
          movement: moves,
          // The logo is added when she presses Approve + Upload on the finished video.
          watermark: watermarkChoice(req.body?.watermark),
          // HeyGen burns the words into the video when this is 'on'. A send without the choice has no captions.
          captions: req.body?.captions === 'on' ? 'on' : 'off',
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
