// DRU AI Leadership Ecosystem — api/hub-travis-video.ts
// The "VIDEO READY" card Travis Wealthy puts in the Intelligence Hub (Dec 4, 2026).
//   POST {action:'approve', approval_id}  Approve + Upload: saves the finished video in Video Que (the
//        original stays there), copies it to the Social library in Bunny with the Video Hub's own steps
//        and shared keys, then marks the card approved. Posting is DeAnna's own step.
//                 A video sent with a watermark is saved first and answered with needs_logo: her browser
//                 adds the logo, then asks again, and only the copy with the logo goes to Bunny.
//   POST {action:'status', approval_id}   what the approved card needs: a private link to play the
//        original, and the ID of its copy in Bunny.
// Safe to press again after a problem: a video already in Video Que or already in Bunny is reused.
// Admin only: the caller's Supabase login must belong to DeAnna.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { randomUUID } from 'crypto'
import {
  fail, supabaseConfig, requireAdmin, sbHeaders, safeName, heygenKey, uploadToShelf, insertShelfItem, BUCKET,
} from './_lib/hubShared.js'
import { watermarkChoice } from './_lib/watermarkChoice.js'
import { copyItemToBunny, type BunnyCopy } from './_lib/bunnyCopy.js'

export const config = { maxDuration: 300 }

// A run is cut off at 5 minutes, so a claim older than this was left behind and can be taken over.
const CLAIM_STALE_MS = 6 * 60 * 1000

type Supa = { url: string; serviceKey: string }

async function rows(supa: Supa, path: string): Promise<any[]> {
  const r = await fetch(`${supa.url}/rest/v1/${path}`, { headers: sbHeaders(supa.serviceKey) })
  if (!r.ok) throw new Error(`The database could not be read (${r.status}).`)
  return r.json()
}

// Changes the matching rows and returns them, so the caller knows whether anything changed.
async function change(supa: Supa, path: string, body: unknown): Promise<any[]> {
  const r = await fetch(`${supa.url}/rest/v1/${path}`, {
    method: 'PATCH',
    headers: { ...sbHeaders(supa.serviceKey), Prefer: 'return=representation' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`The database could not be updated (${r.status}).`)
  return r.json()
}

async function productionRow(supa: Supa, approvalId: string) {
  const found = await rows(
    supa,
    `travis_video_production?preview_approval_id=eq.${encodeURIComponent(approvalId)}` +
    `&select=id,title,agent_name,heygen_video_id,heygen_video_url,render_settings,status,error_detail,bunny_video_id&limit=1`
  )
  return found[0]
}

// A video waiting for its logo counts as saved, so it is never saved twice.
async function shelfItem(supa: Supa, heygenVideoId: string) {
  const found = await rows(
    supa,
    `video_hub_items?source=eq.heygen&status=in.(ready,stamping)&provider_video_id=eq.${encodeURIComponent(heygenVideoId)}&select=*&order=created_at.asc&limit=1`
  )
  return found[0]
}

// HeyGen's links expire, so a fresh one is asked for; the link saved at render time is the fallback.
async function finishedVideo(row: any): Promise<{ url: string | null; seconds: number | null }> {
  const key = heygenKey()
  if (key && row.heygen_video_id) {
    try {
      const r = await fetch(`https://api.heygen.com/v3/videos/${encodeURIComponent(row.heygen_video_id)}`, {
        headers: { 'x-api-key': key.value, Accept: 'application/json' },
      })
      const d: any = r.ok ? (await r.json())?.data : null
      if (d?.video_url) return { url: d.video_url, seconds: typeof d.duration === 'number' ? Math.round(d.duration) : null }
    } catch { /* use the saved link */ }
  }
  return { url: row.heygen_video_url || null, seconds: null }
}

// Saves the finished video as a Video Que original, once.
async function saveToVideoQue(supa: Supa, row: any): Promise<any> {
  const already = await shelfItem(supa, row.heygen_video_id)
  if (already) return already

  const video = await finishedVideo(row)
  if (!video.url) throw new Error('There is no HeyGen link for this video.')
  const file = await fetch(video.url)
  if (!file.ok) throw new Error(`Could not download the finished video from HeyGen (${file.status}).`)
  const bytes = Buffer.from(await file.arrayBuffer())
  if (!bytes.length) throw new Error('HeyGen returned an empty video file.')

  const title = String(row.title || 'Travis video').trim()
  const fileName = `${safeName(title) || 'video'}.mp4`
  const path = `${new Date().getFullYear()}/${randomUUID()}-${fileName}`
  const up = await uploadToShelf(supa, path, bytes, 'video/mp4')
  if (up.ok === false) throw new Error(up.error)

  const aspect = row.render_settings?.aspect_ratio
  const mark = watermarkChoice(row.render_settings?.watermark)
  const saved = await insertShelfItem(supa, {
    title,
    video_type: 'social',
    source: 'heygen',
    aspect_ratio: typeof aspect === 'string' && aspect ? aspect : '9:16',
    storage_path: path,
    status: mark ? 'stamping' : 'ready',
    watermark: mark,
    file_name: fileName,
    file_size_bytes: bytes.length,
    mime_type: 'video/mp4',
    length_seconds: video.seconds,
    notes: `Made by Travis with HeyGen${row.agent_name ? ` · script by ${row.agent_name}` : ''}`,
    provider_video_id: row.heygen_video_id,
  })
  if (saved.error) {
    // Take the unlisted file back out so nothing is left behind.
    await fetch(`${supa.url}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`, {
      method: 'DELETE', headers: { apikey: supa.serviceKey, Authorization: `Bearer ${supa.serviceKey}` },
    }).catch(() => undefined)
    throw new Error(saved.error)
  }
  const item = await shelfItem(supa, row.heygen_video_id)
  if (!item) throw new Error('The video was saved but could not be read back from Video Que.')
  return item
}

async function approve(supa: Supa, approvalId: string, res: VercelResponse) {
  const card = (await rows(supa, `approvals?id=eq.${encodeURIComponent(approvalId)}&select=id,category`))[0]
  if (!card || card.category !== 'travis_video_production') return fail(res, 404, 'That video card was not found.')

  const row = await productionRow(supa, approvalId)
  if (!row || !row.heygen_video_id) return fail(res, 404, "Travis's record for this video was not found.")

  // Claim the video so two presses at once never make two copies.
  let guard = `status=eq.${encodeURIComponent(row.status)}`
  if (row.status === 'copying') {
    const since = Date.parse(String(row.error_detail || '').replace(/^claimed /, ''))
    if (Number.isFinite(since) && Date.now() - since < CLAIM_STALE_MS) {
      return fail(res, 409, 'This video is already being copied. Give it a few minutes, then refresh.')
    }
    guard += `&error_detail=eq.${encodeURIComponent(row.error_detail || '')}`
  } else if (row.status !== 'rendered' && row.status !== 'banked') {
    return fail(res, 409, `This video is not ready to upload (Travis's record says "${row.status}").`)
  }
  const claimed = await change(supa, `travis_video_production?id=eq.${row.id}&${guard}`, {
    status: 'copying', error_detail: `claimed ${new Date().toISOString()}`,
  })
  if (!claimed.length) return fail(res, 409, 'This video is already being copied. Give it a few minutes, then refresh.')

  let copy: BunnyCopy
  let itemId: string
  try {
    const item = await saveToVideoQue(supa, row)
    itemId = item.id
    if (item.status === 'stamping') {
      // The card keeps waiting until the browser has added the logo and asks again.
      await change(supa, `travis_video_production?id=eq.${row.id}`, { status: 'rendered', error_detail: null })
      return res.status(200).json({ ok: true, needs_logo: true, item_id: itemId })
    }
    const existing = (Array.isArray(item.bunny_copies) ? item.bunny_copies as BunnyCopy[] : []).find(c => c.destination === 'social')
    if (existing) {
      copy = existing
    } else {
      const result = await copyItemToBunny(supa, item, 'social')
      if (result.ok === false) throw new Error(result.error)
      copy = result.copy
    }
  } catch (e: any) {
    const message = e?.message || 'The upload failed.'
    await change(supa, `travis_video_production?id=eq.${row.id}`, { status: 'rendered', error_detail: message.slice(0, 400) }).catch(() => undefined)
    return fail(res, 502, `${message} The card is still waiting. Press Approve + Upload to try again.`)
  }

  await change(supa, `travis_video_production?id=eq.${row.id}`, { status: 'banked', bunny_video_id: copy.bunny_video_id, error_detail: null })
  const marked = await change(supa, `approvals?id=eq.${encodeURIComponent(approvalId)}`, { status: 'approved' })
  if (!marked.length) return fail(res, 500, 'The video is in Video Que and in Bunny, but the card could not be marked approved. Press Approve + Upload again.')
  return res.status(200).json({ ok: true, item_id: itemId, bunny_video_id: copy.bunny_video_id })
}

async function status(supa: Supa, approvalId: string, res: VercelResponse) {
  const row = await productionRow(supa, approvalId)
  if (!row || !row.heygen_video_id) return fail(res, 404, "Travis's record for this video was not found.")
  const item = await shelfItem(supa, row.heygen_video_id)
  const copy = item && Array.isArray(item.bunny_copies) ? (item.bunny_copies as BunnyCopy[]).find(c => c.destination === 'social') : undefined

  let playUrl: string | null = null
  if (item?.storage_path) {
    const signRes = await fetch(
      `${supa.url}/storage/v1/object/sign/${BUCKET}/${item.storage_path.split('/').map(encodeURIComponent).join('/')}`,
      { method: 'POST', headers: sbHeaders(supa.serviceKey), body: JSON.stringify({ expiresIn: 6 * 3600 }) }
    )
    if (signRes.ok) playUrl = `${supa.url}/storage/v1${(await signRes.json() as any).signedURL}`
  }
  return res.status(200).json({ ok: true, play_url: playUrl, bunny_video_id: copy?.bunny_video_id || row.bunny_video_id || null })
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed')

  const supa = supabaseConfig()
  if (!supa) return fail(res, 500, 'Supabase credentials are not configured for this app.')
  if (!(await requireAdmin(req, res, supa.url, supa.serviceKey))) return

  const { action, approval_id } = (req.body || {}) as { action?: string; approval_id?: string }
  if (!approval_id) return fail(res, 400, 'No video card was named.')

  try {
    if (action === 'approve') return await approve(supa, approval_id, res)
    if (action === 'status') return await status(supa, approval_id, res)
    return fail(res, 400, 'Unknown request.')
  } catch (e: any) {
    console.error('[hub-travis-video] failed:', e)
    return fail(res, 500, e?.message || 'The video step failed.')
  }
}
