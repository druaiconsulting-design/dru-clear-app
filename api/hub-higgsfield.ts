// DRU AI Leadership Ecosystem — api/hub-higgsfield.ts
// Video Hub: Travis's videos made with Higgsfield (Seedance 2.5 reference-to-video). Her picture, an ElevenLabs
// recording and the Higgsfield_direction go to Higgsfield. A clip runs 4 to 30 seconds, so a longer script is
// split between sentences into several clips; the page joins them in the browser.
//   POST {action:'plan', script, resolution}  → how many clips, about how long, and the estimated cost. Nothing is spent.
//   POST {action:'create', title, script, agent_id, voice_id, voice_name?, resolution, aspect_ratio, video_type, direction?, watermark?}
//   POST {action:'check'}                     → asks Higgsfield about clips still being made and saves finished ones
//   POST {action:'retry', item_id}            → sends the failed clips again, with the recordings already made
//   POST {action:'joined', item_id, storage_path, length_seconds, file_size_bytes, mime_type, logo?}
//   POST {action:'delete', item_id}           → removes the video, its clips and its recordings
// Where each clip stands is kept on the Video Que item (provider_video_id). Recordings sit in studio-media,
// clips in hub-videos. Admin only. Nothing here posts to social.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomUUID } from 'node:crypto'
import {
  fail, supabaseConfig, requireAdmin, sbHeaders, safeName, uploadToShelf, insertShelfItem, providerMessage,
  elevenKey, elevenSpeak, logActivity, BUCKET,
} from './_lib/hubShared.js'
import { HF, higgsAuth, higgsUpload, fundsNote } from './_lib/higgsfield.js'
import {
  planFor, splitScript, countWords, clipSeconds, usdFor, resolutionOf, pcmSeconds, wavFromPcm, referencePrompt,
  AUDIO_LIMIT_SECONDS, MAX_PARTS, PCM_RATE, type Resolution,
} from './_lib/higgsfieldPlan.js'
import { saveStudioFile, readStudioFile, deleteStudioFile, fetchPhoto } from './_lib/studioImages.js'
import { resolveFace } from './_lib/faces.js'
import { watermarkChoice } from './_lib/watermarkChoice.js'
import { UUID, type Cfg } from './_lib/studioData.js'

export const config = { maxDuration: 300 }

const MODEL_PATH = 'bytedance/seedance-2.5/reference-to-video'
const ASPECTS = ['9:16', '16:9', '1:1']

type PartStatus = 'unsent' | 'queued' | 'in_progress' | 'done' | 'failed'
interface Part {
  n: number; seconds: number; usd: number; audio_path: string; status: PartStatus
  request_id?: string; status_url?: string; cancel_url?: string | null; clip_path?: string; bytes?: number; error?: string | null
}
interface Job { v: 1; key: string; face: string; face_name: string; voice_name: string; resolution: Resolution; aspect: string; direction: string; parts: Part[] }

const readJob = (raw: unknown): Job | null => {
  try {
    const j = JSON.parse(String(raw || ''))
    return j && Array.isArray(j.parts) ? (j as Job) : null
  } catch { return null }
}
const pending = (p: Part) => p.status === 'queued' || p.status === 'in_progress'
const whyFailed = (job: Job) => job.parts.filter(p => p.status === 'failed')
  .map(p => (job.parts.length > 1 ? `Clip ${p.n} of ${job.parts.length}: ${p.error || 'no reason given'}` : p.error || 'no reason given'))
  .join(' · ').slice(0, 500)
const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/')

async function removeShelfFile(cfg: Cfg, path: string) {
  if (!path) return
  await fetch(`${cfg.url}/storage/v1/object/${BUCKET}/${encodePath(path)}`, {
    method: 'DELETE', headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` },
  }).catch(() => undefined)
}
async function removeWorkFiles(cfg: Cfg, job: Job, keep = '') {
  for (const p of job.parts) {
    if (p.audio_path) await deleteStudioFile(cfg, p.audio_path)
    if (p.clip_path && p.clip_path !== keep) await removeShelfFile(cfg, p.clip_path)
  }
}

// Changes an item; with `from`, only while it still has that status (so two requests never act on it at once).
async function patchItem(cfg: Cfg, id: string, change: Record<string, unknown>, from?: string): Promise<boolean> {
  const r = await fetch(`${cfg.url}/rest/v1/video_hub_items?id=eq.${id}${from ? `&status=eq.${from}` : ''}`, {
    method: 'PATCH',
    headers: { ...sbHeaders(cfg.serviceKey), Prefer: 'return=representation' },
    body: JSON.stringify({ ...change, updated_at: new Date().toISOString() }),
  })
  if (!r.ok) return false
  const rows: any[] = await r.json()
  return rows.length > 0
}
const deleteItemRow = (cfg: Cfg, id: string) =>
  fetch(`${cfg.url}/rest/v1/video_hub_items?id=eq.${id}`, { method: 'DELETE', headers: { ...sbHeaders(cfg.serviceKey), Prefer: 'return=minimal' } })

async function readItem(cfg: Cfg, id: string): Promise<any | null> {
  if (!UUID.test(id)) return null
  const r = await fetch(`${cfg.url}/rest/v1/video_hub_items?id=eq.${id}&source=eq.higgsfield&select=*`, { headers: sbHeaders(cfg.serviceKey) })
  return r.ok ? (await r.json())[0] || null : null
}

// Asks Higgsfield to make one clip.
async function submitClip(authHeader: string, job: Job, part: Part, pictureUrl: string, audioUrl: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const r = await fetch(`${HF}/${MODEL_PATH}`, {
      method: 'POST',
      headers: { Authorization: authHeader, Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({
        prompt: referencePrompt(job.direction), duration: part.seconds, image_urls: [pictureUrl], audio_urls: [audioUrl],
        resolution: job.resolution, aspect_ratio: job.aspect, output_format: 'mp4', generate_audio: true,
      }),
    })
    if (!r.ok) {
      const msg = providerMessage(await r.text())
      return { ok: false, error: `Higgsfield would not start the clip (${r.status}): ${msg}${fundsNote(r.status, msg)}` }
    }
    const made: any = await r.json()
    if (!made?.request_id || !made?.status_url) return { ok: false, error: 'Higgsfield did not return a request number for the clip.' }
    Object.assign(part, { status: made.status === 'in_progress' ? 'in_progress' : 'queued', request_id: made.request_id, status_url: made.status_url, cancel_url: made.cancel_url || null, error: null })
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: `Higgsfield could not be reached: ${e?.message || 'network error'}` }
  }
}

async function cancelClip(authHeader: string, part: Part): Promise<boolean> {
  if (!part.cancel_url) return false
  try { return (await fetch(part.cancel_url, { method: 'POST', headers: { Authorization: authHeader, Accept: 'application/json' } })).ok }
  catch { return false }
}

async function picturedFace(cfg: Cfg, authHeader: string, agentId: string): Promise<{ ok: true; name: string; url: string } | { ok: false; status: number; error: string }> {
  const face = await resolveFace(cfg, agentId)
  if (!face.ok) return face
  const picture = await fetchPhoto(face.photo_url)
  if (!picture) return { ok: false, status: 500, error: 'That picture could not be read. Choose a JPG, PNG or WebP picture.' }
  const up = await higgsUpload(authHeader, picture.bytes, picture.mime, 'the picture')
  if (!up.ok) return { ok: false, status: 502, error: up.error }
  return { ok: true, name: face.name, url: up.url }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed')
  const cfg = supabaseConfig()
  if (!cfg) return fail(res, 500, 'Supabase credentials are not configured for this app.')
  if (!(await requireAdmin(req, res, cfg.url, cfg.serviceKey))) return

  const b = (req.body || {}) as Record<string, any>
  const action = String(b.action || '')

  try {
    // ── The working-out, before anything is spent ────────────────────────────
    if (action === 'plan') {
      const script = String(b.script || '').trim()
      if (!script) return fail(res, 400, 'Paste a script first.')
      const resolution = resolutionOf(b.resolution)
      const plan = planFor(script, resolution)
      if (plan.parts.length > MAX_PARTS) {
        return fail(res, 400, `This script would need ${plan.parts.length} clips, and up to ${MAX_PARTS} are made at a time. Shorten it or split it into two videos.`)
      }
      return res.status(200).json({ ok: true, clips: plan.parts.length, seconds: plan.seconds, estimate_usd: plan.estimate_usd, resolution })
    }

    // ── Remove a video and everything made for it ────────────────────────────
    if (action === 'delete') {
      const item = await readItem(cfg, String(b.item_id || ''))
      if (!item) return fail(res, 404, 'That video is no longer in Video Que.')
      const job = readJob(item.provider_video_id)
      if (job) {
        const auth = higgsAuth()
        if (auth.ok) for (const p of job.parts.filter(pending)) await cancelClip(auth.header, p)
        await removeWorkFiles(cfg, job)
      }
      await removeShelfFile(cfg, item.storage_path)
      const r = await deleteItemRow(cfg, item.id)
      return r.ok ? res.status(200).json({ ok: true }) : fail(res, 500, `The video could not be removed (${r.status}).`)
    }

    // ── The page joined the clips into one film ──────────────────────────────
    if (action === 'joined') {
      const item = await readItem(cfg, String(b.item_id || ''))
      const job = item ? readJob(item.provider_video_id) : null
      if (!item || !job) return fail(res, 404, 'That video is no longer in Video Que.')
      if (item.status !== 'joining') return fail(res, 400, 'This video is not waiting to be joined.')
      const path = String(b.storage_path || '')
      const ext = /^\d{4}\/[A-Za-z0-9._-]+\.(mp4|webm)$/.exec(path)?.[1]
      if (!ext) return fail(res, 400, 'The joined film was not saved where it was expected.')
      const mark = watermarkChoice(item.watermark)
      if (mark && b.logo !== 'white' && b.logo !== 'gold') return fail(res, 400, 'The joined film is missing your logo. Reload the page and press Join the parts again.')
      const there = await fetch(`${cfg.url}/storage/v1/object/sign/${BUCKET}/${encodePath(path)}`, { method: 'POST', headers: sbHeaders(cfg.serviceKey), body: JSON.stringify({ expiresIn: 60 }) })
      if (!there.ok) return fail(res, 400, 'The joined film is not in storage. Press Join the parts again.')
      const saved = await patchItem(cfg, item.id, {
        status: 'ready', storage_path: path, file_name: `${safeName(item.title)}.${ext}`,
        file_size_bytes: Math.round(Number(b.file_size_bytes)) || null, mime_type: ext === 'mp4' ? 'video/mp4' : 'video/webm',
        length_seconds: Math.round(Number(b.length_seconds)) || null, error_detail: null,
        ...(mark ? { watermark: { ...mark, applied: b.logo } } : {}),
        provider_video_id: JSON.stringify({ ...job, parts: job.parts.map(({ clip_path, audio_path, ...p }) => ({ ...p, audio_path: '' })) }),
      }, 'joining')
      if (!saved) return fail(res, 500, 'The joined film could not be recorded. Press Join the parts again.')
      await removeWorkFiles(cfg, job, path)
      return res.status(200).json({ ok: true })
    }

    // Everything below talks to Higgsfield.
    const auth = higgsAuth()
    if (!auth.ok) return fail(res, 500, auth.error)

    // ── Start a video ────────────────────────────────────────────────────────
    if (action === 'create') {
      const title = String(b.title || '').trim()
      const script = String(b.script || '').trim()
      const direction = String(b.direction || '').trim()
      const agentId = String(b.agent_id || '')
      const voiceId = String(b.voice_id || '')
      const voiceName = String(b.voice_name || voiceId)
      if (!title) return fail(res, 400, 'Give the video a title.')
      if (!script) return fail(res, 400, 'Paste a script first.')
      if (!agentId) return fail(res, 400, 'Choose a face.')
      if (!voiceId) return fail(res, 400, 'Choose an ElevenLabs voice.')
      const resolution = resolutionOf(b.resolution)
      const aspect = ASPECTS.includes(b.aspect_ratio) ? String(b.aspect_ratio) : '9:16'
      const type = ['micro_drama', 'course', 'social', 'other'].includes(b.video_type) ? String(b.video_type) : 'other'
      const texts = splitScript(script)
      if (texts.length > MAX_PARTS) return fail(res, 400, `This script would need ${texts.length} clips, and up to ${MAX_PARTS} are made at a time. Shorten it or split it into two videos.`)
      const eleven = elevenKey()
      if (!eleven) return fail(res, 500, 'ElevenLabs is not connected yet. This app cannot see the ElevenLabs key (looked for VITE_ELEVENLABS_API_KEY). Check that the Shared variable is linked to dru-clear-app, then redeploy.')

      // 1. The picture goes up first, so a problem with Higgsfield shows before any voice characters are used.
      const face = await picturedFace(cfg, auth.header, agentId)
      if (!face.ok) return fail(res, face.status, face.error)

      // 2. ElevenLabs reads each part. A recording too long for one clip is cut in two and read again.
      const queue = [...texts]
      const readings: { wav: Buffer; seconds: number }[] = []
      let characters = 0
      const logVoice = (status: 'ok' | 'failed', detail: string) => logActivity(cfg, {
        provider: 'elevenlabs', action: "Voice reading for Travis's video", detail: `${title} · ${detail}`,
        units_label: `${characters.toLocaleString()} characters`, status,
      })
      while (queue.length) {
        const text = queue.shift()!
        const spoken = await elevenSpeak(eleven.value, voiceId, text, `pcm_${PCM_RATE}`)
        if (!spoken.ok) { await logVoice('failed', spoken.error); return fail(res, 502, spoken.error) }
        characters += text.length
        const length = pcmSeconds(spoken.audio)
        if (length > AUDIO_LIMIT_SECONDS) {
          const halves = splitScript(text, Math.ceil(countWords(text) / 2), false)
          if (halves.length < 2) { await logVoice('failed', 'a recording was too long for one clip'); return fail(res, 400, 'Part of this script reads longer than 30 seconds and cannot be split. Add a period or two and try again.') }
          queue.unshift(...halves)
          continue
        }
        readings.push({ wav: wavFromPcm(spoken.audio), seconds: clipSeconds(length) })
        if (readings.length + queue.length > MAX_PARTS) { await logVoice('failed', 'too many clips'); return fail(res, 400, `Read aloud, this script needs more than ${MAX_PARTS} clips. Shorten it or split it into two videos.`) }
      }
      await logVoice('ok', voiceName)
      const used = 'ElevenLabs made the voice (its characters were used), but '

      // 3. The recordings go to Higgsfield, and a copy is kept in case a clip has to be sent again.
      const job: Job = { v: 1, key: randomUUID(), face: agentId, face_name: face.name, voice_name: voiceName, resolution, aspect, direction, parts: [] }
      const audioUrls: string[] = []
      for (let i = 0; i < readings.length; i++) {
        const path = `travis/${job.key}/part-${i + 1}.wav`
        const up = await higgsUpload(auth.header, readings[i].wav, 'audio/wav', 'the voice recording')
        const kept = up.ok ? await saveStudioFile(cfg, path, readings[i].wav, 'audio/wav') : null
        if (!up.ok || !kept?.ok) {
          await removeWorkFiles(cfg, job)
          return fail(res, 502, used + (!up.ok ? up.error : `the recording could not be saved: ${(kept as { error: string }).error}`))
        }
        audioUrls.push(up.url)
        job.parts.push({ n: i + 1, seconds: readings[i].seconds, usd: usdFor(readings[i].seconds, resolution), audio_path: path, status: 'unsent' })
      }

      // 4. The Video Que item is written before any clip is asked for, so every clip has a record.
      const saved = await insertShelfItem(cfg, {
        title, video_type: type, source: 'higgsfield', aspect_ratio: aspect, storage_path: '', status: 'saving',
        notes: `Made by Travis with Higgsfield · face: ${face.name} · voice: ElevenLabs ${voiceName} · ${resolution}`,
        script_text: script, provider_video_id: JSON.stringify(job), watermark: watermarkChoice(b.watermark),
      })
      if (saved.error || !saved.id) {
        await removeWorkFiles(cfg, job)
        return fail(res, 500, used + (saved.error || 'Video Que could not record the video.'))
      }
      const itemId = saved.id

      // 5. One request for each clip.
      let problem: string | null = null
      for (let i = 0; i < job.parts.length; i++) {
        const sent = await submitClip(auth.header, job, job.parts[i], face.url, audioUrls[i])
        if (!sent.ok) { problem = sent.error; break }
        await patchItem(cfg, itemId, { provider_video_id: JSON.stringify(job) })
      }
      await logActivity(cfg, {
        provider: 'higgsfield', action: "Travis's video sent to Higgsfield", detail: problem ? `${title} · ${problem}` : title,
        units_label: `${job.parts.length} clip${job.parts.length === 1 ? '' : 's'} · ${resolution} · ${aspect}`, status: problem ? 'failed' : 'ok',
      })
      if (problem) {
        // Clips already asked for are cancelled. Any that Higgsfield has already started are kept.
        let running = 0
        for (const p of job.parts) {
          if (pending(p) && !(await cancelClip(auth.header, p))) { running++; continue }
          Object.assign(p, { error: p.status === 'unsent' ? problem : 'Cancelled because another clip could not start.', status: 'failed' })
        }
        if (!running) {
          await removeWorkFiles(cfg, job)
          await deleteItemRow(cfg, itemId)
          return fail(res, 502, used + problem)
        }
      }
      if (!(await patchItem(cfg, itemId, { status: 'making', provider_video_id: JSON.stringify(job) }))) {
        return fail(res, 500, 'Higgsfield started the video but Video Que could not record it. It will show in Video Que within 10 minutes.')
      }
      const seconds = job.parts.reduce((n, p) => n + p.seconds, 0)
      return res.status(200).json({ ok: true, item_id: itemId, clips: job.parts.length, seconds, estimate_usd: usdFor(seconds, resolution), warning: problem })
    }

    // ── Send failed clips again ──────────────────────────────────────────────
    if (action === 'retry') {
      const item = await readItem(cfg, String(b.item_id || ''))
      const job = item ? readJob(item.provider_video_id) : null
      if (!item || !job) return fail(res, 404, 'That video is no longer in Video Que.')
      if (!(await patchItem(cfg, item.id, { status: 'saving' }, 'failed'))) return fail(res, 400, 'This video is not waiting to be sent again.')
      const stop = async (status: number, error: string) => {
        await patchItem(cfg, item.id, { status: 'failed', error_detail: error.slice(0, 500), provider_video_id: JSON.stringify(job) })
        return fail(res, status, error)
      }
      const face = await picturedFace(cfg, auth.header, job.face)
      if (!face.ok) return stop(face.status, face.error)
      let sentCount = 0
      let problem: string | null = null
      for (const part of job.parts.filter(p => p.status === 'failed')) {
        const recording = part.audio_path ? await readStudioFile(cfg, part.audio_path) : null
        if (!recording) { problem = 'The voice recording for this video is gone. Delete it and make it again.'; break }
        const up = await higgsUpload(auth.header, recording.bytes, 'audio/wav', 'the voice recording')
        if (!up.ok) { problem = up.error; break }
        const sent = await submitClip(auth.header, job, part, face.url, up.url)
        if (!sent.ok) { problem = sent.error; part.error = sent.error; break }
        sentCount++
        await patchItem(cfg, item.id, { provider_video_id: JSON.stringify(job) })
      }
      if (!sentCount) return stop(502, problem || 'There was no failed clip to send.')
      await patchItem(cfg, item.id, { status: 'making', error_detail: null, provider_video_id: JSON.stringify(job) })
      return res.status(200).json({ ok: true, sent: sentCount, warning: problem })
    }

    // ── Check clips still being made; save finished ones ─────────────────────
    if (action === 'check') {
      // A video left in "saving" for over 10 minutes (a request was cut off) is picked up again.
      const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString()
      await fetch(`${cfg.url}/rest/v1/video_hub_items?source=eq.higgsfield&status=eq.saving&updated_at=lt.${encodeURIComponent(staleBefore)}`, {
        method: 'PATCH', headers: { ...sbHeaders(cfg.serviceKey), Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'making', updated_at: new Date().toISOString() }),
      }).catch(() => undefined)

      const list = await fetch(`${cfg.url}/rest/v1/video_hub_items?source=eq.higgsfield&status=eq.making&select=id,title,provider_video_id,watermark`, { headers: sbHeaders(cfg.serviceKey) })
      const items: { id: string; title: string; provider_video_id: string | null; watermark: unknown }[] = list.ok ? await list.json() : []
      let finished = 0, failed = 0, stillMaking = 0, progressed = 0
      const problems: string[] = []

      for (const item of items) {
        const job = readJob(item.provider_video_id)
        if (!job) continue
        if (!(await patchItem(cfg, item.id, { status: 'saving' }, 'making'))) continue
        const single = job.parts.length === 1
        const keepJob = () => patchItem(cfg, item.id, { provider_video_id: JSON.stringify(job) })
        try {
          for (const part of job.parts) {
            if (part.status === 'unsent') { Object.assign(part, { status: 'failed', error: 'This clip was not sent to Higgsfield.' }); continue }
            if (!pending(part) || !part.status_url) continue
            const label = single ? `“${item.title}”` : `“${item.title}” clip ${part.n}`
            const r = await fetch(part.status_url, { headers: { Authorization: auth.header, Accept: 'application/json' } })
            if (!r.ok) { problems.push(`Higgsfield would not report on ${label} (${r.status}): ${providerMessage(await r.text())}`); continue }
            const made: any = await r.json()
            const status = String(made?.status || '')
            if (status === 'queued' || status === 'in_progress') { part.status = status; continue }
            if (status === 'completed') {
              const url: string | undefined = made?.video?.url || made?.videos?.[0]?.url
              if (!url) { problems.push(`Higgsfield says ${label} is finished but did not give a file yet.`); continue }
              const file = await fetch(url)
              if (!file.ok) { problems.push(`${label} could not be downloaded from Higgsfield (${file.status}). It will be tried again.`); continue }
              const bytes = Buffer.from(await file.arrayBuffer())
              const path = single
                ? `${new Date().getFullYear()}/${randomUUID()}-${safeName(item.title)}.mp4`
                : `parts/${job.key}/part-${part.n}-${Date.now()}.mp4`
              const up = await uploadToShelf(cfg, path, bytes, 'video/mp4')
              if (!up.ok) { problems.push(`${label}: ${up.error} It will be tried again.`); continue }
              Object.assign(part, { status: 'done', clip_path: path, bytes: bytes.length, error: null })
              progressed++
              await keepJob()
              await logActivity(cfg, {
                provider: 'higgsfield', action: "Travis's video clip", detail: single ? item.title : `${item.title} · clip ${part.n} of ${job.parts.length}`,
                units_label: `${part.seconds} seconds · ${job.resolution} · Seedance 2.5`, est_cost_usd: part.usd,
              })
              continue
            }
            if (status === 'failed' || status === 'nsfw' || status === 'canceled') {
              const why = status === 'nsfw' ? "Higgsfield's safety check stopped it."
                : status === 'canceled' ? 'It was cancelled.'
                : made?.error ? (typeof made.error === 'string' ? made.error : JSON.stringify(made.error)).slice(0, 300) : 'No reason given.'
              Object.assign(part, { status: 'failed', error: why })
              progressed++
              await logActivity(cfg, { provider: 'higgsfield', action: "Travis's video clip", detail: `${item.title} · ${why}`, status: 'failed' })
            }
          }

          if (job.parts.some(pending)) {
            await patchItem(cfg, item.id, { status: 'making', provider_video_id: JSON.stringify(job) })
            stillMaking++
          } else if (job.parts.some(p => p.status === 'failed')) {
            await patchItem(cfg, item.id, { status: 'failed', error_detail: whyFailed(job), provider_video_id: JSON.stringify(job) })
            failed++
          } else if (single) {
            const part = job.parts[0]
            await patchItem(cfg, item.id, {
              status: watermarkChoice(item.watermark) ? 'stamping' : 'ready', storage_path: part.clip_path, file_name: `${safeName(item.title)}.mp4`, file_size_bytes: part.bytes ?? null,
              mime_type: 'video/mp4', length_seconds: part.seconds, error_detail: null, provider_video_id: JSON.stringify(job),
            })
            if (part.audio_path) await deleteStudioFile(cfg, part.audio_path)
            finished++
          } else {
            await patchItem(cfg, item.id, { status: 'joining', error_detail: null, provider_video_id: JSON.stringify(job) })
            finished++
          }
        } catch (e: any) {
          await patchItem(cfg, item.id, { status: 'making', provider_video_id: JSON.stringify(job) })
          problems.push(`“${item.title}”: ${e?.message || 'check failed'}`)
          stillMaking++
        }
      }
      return res.status(200).json({ ok: true, finished, failed, progressed, still_making: stillMaking, problems })
    }

    return fail(res, 400, 'Unknown request.')
  } catch (e: any) {
    console.error('[hub-higgsfield] failed:', e)
    return fail(res, 500, e?.message || 'The Higgsfield request failed.')
  }
}
