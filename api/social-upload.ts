// DRU AI Leadership Ecosystem — api/social-upload.ts
// Upload buttons on the social post cards in Approvals.
//   image_url    — gives the browser a one-time link to save a photo in the public `social-images` bucket
//                  and returns the https address the photo will have.
//   video_create — creates the video in the Social Bunny library and returns the upload signature,
//                  so the phone or laptop uploads straight to Bunny (the upload key stays on the server).
//                  With library 'members' it uses the private Members library (Leadership Lab).
//   video_status — reports whether Bunny has finished preparing the video. Social: the play_720p.mp4 link.
//                  Members: the embed link the members site turns into a short-lived private player.
//   pdf_url      — one-time link to save a PDF in the private `acc-weekly-pdfs` bucket (ACC Bi-Weekly PDF).
//   pdf_link     — a link to that PDF that works for one year.
// Admin only: the caller's Supabase login must belong to DeAnna.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createHash, randomUUID } from 'crypto'
import { resolveDestination } from './_lib/bunnyCopy.js'

export const config = { maxDuration: 30 }

const ADMIN_EMAIL = 'deanna@druaiconsulting.com'
const IMAGE_BUCKET = 'social-images'
const PDF_BUCKET = 'acc-weekly-pdfs'
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60
const IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

function fail(res: VercelResponse, status: number, error: string) {
  return res.status(status).json({ ok: false, error })
}

function encodePath(p: string): string {
  return p.split('/').map(encodeURIComponent).join('/')
}

// The Social library's ID and upload key come from the shared Vercel variables that the Video Hub
// already uses (VITE_BUNNY_SOCIAL_MEDIA_LIBRARY_ID and VITE_BUNNY_SOCIAL_MEDIA_API_KEY).
function resolveSocialLibrary() {
  const libraryName = ['VITE_BUNNY_SOCIAL_MEDIA_LIBRARY_ID'].find(n => !!process.env[n]) || null
  let keyName = ['VITE_BUNNY_SOCIAL_MEDIA_API_KEY'].find(n => !!process.env[n]) || null
  if (!keyName) {
    keyName = Object.keys(process.env).find(
      n => /^VITE_BUNNY/.test(n) && /API_KEY$/.test(n) && !/TOKEN/.test(n) && /SOCIAL/.test(n) && !!process.env[n]
    ) || null
  }
  return {
    libraryId: libraryName ? process.env[libraryName]! : null,
    apiKey: keyName ? process.env[keyName]! : null,
  }
}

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

// A clean file name: lowercase letters, numbers and hyphens only.
// Asks storage for a one-time upload link and returns its token.
async function uploadToken(supaUrl: string, serviceKey: string, bucket: string, path: string): Promise<{ token?: string; status: number }> {
  const r = await fetch(`${supaUrl}/storage/v1/object/upload/sign/${bucket}/${encodePath(path)}`, {
    method: 'POST',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!r.ok) return { status: r.status }
  const j: any = await r.json()
  const token: string | undefined =
    j?.token || (typeof j?.url === 'string' ? new URL(j.url, supaUrl).searchParams.get('token') || undefined : undefined)
  return { token, status: r.status }
}

function stamped(name: string, ext: string): string {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  return `${stamp}-${cleanName(name)}-${randomUUID().slice(0, 6)}.${ext}`
}

function cleanName(name: string): string {
  const base = String(name || 'image').replace(/\.[^.]+$/, '')
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return slug || 'image'
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed')

  const supaUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supaUrl || !serviceKey) return fail(res, 500, 'Supabase credentials are not configured for this app.')
  if (!(await requireAdmin(req, res, supaUrl, serviceKey))) return

  const b: any = req.body || {}
  const action = String(b.action || '')

  try {
    // ── Image: one-time upload link into the public social-images bucket ──
    if (action === 'image_url') {
      const ext = IMAGE_TYPES[String(b.mime || '')]
      if (!ext) return fail(res, 400, 'Choose a PNG, JPG, WEBP or GIF image.')
      const path = stamped(b.filename, ext)
      const { token, status } = await uploadToken(supaUrl, serviceKey, IMAGE_BUCKET, path)
      if (!token) return fail(res, 502, `Storage would not give an upload link (${status}).`)
      return res.status(200).json({
        ok: true,
        path,
        token,
        public_url: `${supaUrl}/storage/v1/object/public/${IMAGE_BUCKET}/${encodePath(path)}`,
      })
    }

    // ── PDF: one-time upload link into the private acc-weekly-pdfs bucket ──
    if (action === 'pdf_url') {
      const path = stamped(String(b.filename || 'acc-bi-weekly').replace(/\.[^.]+$/, ''), 'pdf')
      const { token, status } = await uploadToken(supaUrl, serviceKey, PDF_BUCKET, path)
      if (!token) return fail(res, 502, `Storage would not give an upload link (${status}).`)
      return res.status(200).json({ ok: true, path, token })
    }

    // ── PDF: the one-year link members open ──
    if (action === 'pdf_link') {
      const path = String(b.path || '')
      if (!/^[a-z0-9-]+\.pdf$/.test(path)) return fail(res, 400, 'That PDF name is not valid.')
      const r = await fetch(`${supaUrl}/storage/v1/object/sign/${PDF_BUCKET}/${encodePath(path)}`, {
        method: 'POST',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: ONE_YEAR_SECONDS }),
      })
      if (!r.ok) return fail(res, 502, `Storage would not give a link for that PDF (${r.status}).`)
      const signed: any = await r.json()
      if (!signed?.signedURL) return fail(res, 502, 'Storage did not return a link.')
      return res.status(200).json({ ok: true, url: `${supaUrl}/storage/v1${signed.signedURL}` })
    }

    // ── Video: create in the Social library and sign the direct upload ──
    if (action === 'video_create') {
      const members = b.library === 'members'
      const { libraryId, apiKey } = members ? resolveDestination('members') : resolveSocialLibrary()
      if (!libraryId || !apiKey) {
        const seen = Object.keys(process.env).filter(n => /BUNNY/.test(n)).sort()
        return fail(res, 500, `The ${members ? 'Members' : 'Social'} video library is not connected to this app. Bunny variables it can see: ${seen.length ? seen.join(', ') : 'none'}.`)
      }
      const title = String(b.title || 'Video').trim().slice(0, 120) || 'Video'
      const createRes = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos`, {
        method: 'POST',
        headers: { AccessKey: apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ title }),
      })
      if (!createRes.ok) return fail(res, 502, `Bunny refused to create the video (${createRes.status}).`)
      const guid: string | undefined = (await createRes.json())?.guid
      if (!guid) return fail(res, 502, 'Bunny did not return a video ID.')
      const expire = Math.floor(Date.now() / 1000) + 6 * 3600
      const signature = createHash('sha256').update(`${libraryId}${apiKey}${expire}${guid}`).digest('hex')
      return res.status(200).json({ ok: true, library_id: String(libraryId), video_id: guid, signature, expire })
    }

    // ── Video: has Bunny finished preparing it? ──
    if (action === 'video_status') {
      const members = b.library === 'members'
      const { libraryId, apiKey } = members ? resolveDestination('members') : resolveSocialLibrary()
      if (!libraryId || !apiKey) return fail(res, 500, `The ${members ? 'Members' : 'Social'} video library is not connected to this app.`)
      const guid = String(b.video_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(guid)) return fail(res, 400, 'That video ID is not valid.')

      const vRes = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/${guid}`, {
        headers: { AccessKey: apiKey, Accept: 'application/json' },
      })
      if (!vRes.ok) return fail(res, 502, `Bunny could not find that video (${vRes.status}).`)
      const v: any = await vRes.json()
      const status = Number(v?.status)
      // Bunny status: 0 created, 1 uploaded, 2 processing, 3 transcoding, 4 finished, 5 error, 6 upload failed.
      if (status === 5 || status === 6) {
        return res.status(200).json({ ok: true, state: 'failed', message: 'Bunny could not process this video. Upload it again.' })
      }
      if (status !== 4) {
        return res.status(200).json({ ok: true, state: 'preparing', progress: Number(v?.encodeProgress) || 0 })
      }

      // Members library is private: the box gets the embed link, with no expiry date on it.
      if (members) {
        return res.status(200).json({ ok: true, state: 'ready', url: `https://iframe.mediadelivery.net/embed/${libraryId}/${guid}` })
      }

      // Finished. Find the library's web address from Bunny's own play data, then confirm the MP4 opens.
      const pRes = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/${guid}/play`, {
        headers: { AccessKey: apiKey, Accept: 'application/json' },
      })
      if (!pRes.ok) return fail(res, 502, `Bunny would not share the play address (${pRes.status}).`)
      const play: any = await pRes.json()
      let origin = ''
      for (const candidate of [play?.thumbnailUrl, play?.fallbackUrl, play?.previewUrl]) {
        try {
          const u = new URL(String(candidate))
          if (/\.b-cdn\.net$/i.test(u.hostname)) { origin = u.origin; break }
        } catch { /* try the next one */ }
      }
      if (!origin) {
        return res.status(200).json({ ok: true, state: 'failed', message: 'Bunny did not give a b-cdn.net address for this library, so the MP4 link cannot be built.' })
      }
      const sizes = String(v?.availableResolutions || '')
        .split(',').map((s: string) => parseInt(s, 10)).filter((n: number) => n > 0).sort((a: number, c: number) => c - a)
      const height = sizes.includes(720) ? 720 : (sizes.find((n: number) => n < 720) || sizes[0] || 720)
      const mp4 = `${origin}/${guid}/play_${height}p.mp4`
      const head = await fetch(mp4, { method: 'HEAD' }).catch(() => null)
      if (!head || !head.ok) {
        return res.status(200).json({
          ok: true,
          state: 'no_mp4',
          message: `Bunny finished the video, but the MP4 link does not open (${head ? head.status : 'no answer'}). Turn on MP4 Fallback in the Social library's settings in Bunny, then press Check again.`,
          url: mp4,
        })
      }
      return res.status(200).json({ ok: true, state: 'ready', url: mp4 })
    }

    return fail(res, 400, 'Unknown action.')
  } catch (err: any) {
    console.error('[social-upload] failed:', err)
    return fail(res, 500, err?.message || 'The upload step failed.')
  }
}
