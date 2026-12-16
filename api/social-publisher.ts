// api/social-publisher.ts
// Sends a social card to Make one post at a time and records what Make answers.
// Each call to Make carries one platform and one kind of post, so exactly one Make module runs
// and answers it:
//   {"posted":true}            the post went up
//   post_failed: <reason>      the platform refused it
//   anything else / no answer  not confirmed
// A LinkedIn post goes to DeAnna's profile and to the DRU AI Consulting Page as two separate calls
// (linkedin_target is 'profile' or 'page'), so each one is confirmed, and retried, on its own.
// Results are saved on the approvals row (post_results). The card is marked approved (or posted,
// when it was scheduled) when every selected platform confirms, and Darius King's and Nia Robinson's
// posts then move to Archived. Otherwise it goes back to pending. Publishing again skips what
// already posted.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { allowSender } from './_lib/senderCheck.js'

export const config = { maxDuration: 300 }

const SUPABASE_URL = 'https://dsflijqygsegonwxauce.supabase.co'
const MAKE_TIMEOUT_MS = 200_000      // Make waits up to 180 seconds before it answers
const LOCK_MS = 6 * 60 * 1000        // longer than this function can run
const PLATFORMS = ['LinkedIn', 'Facebook', 'Instagram'] as const
const MEDIA_FIELDS = ['video_url', 'image_url', 'instagram_video_url', 'facebook_reel_url'] as const
const ARCHIVE_WHEN_POSTED = ['Darius King', 'Nia Robinson']

type Platform = (typeof PLATFORMS)[number]
type State = 'sending' | 'posted' | 'failed' | 'unconfirmed'
type Entry = { state: State; detail: string; at: string }
type PostResults = {
  rev: number
  lock_until: string | null
  items: Record<string, Entry>
  platforms: Record<string, Entry>
}
type Unit = { key: string; platform: Platform; label: string; fields: Record<string, string | null>; blocked?: string }

const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const entry = (state: State, detail = ''): Entry => ({ state, detail: detail.slice(0, 300), at: new Date().toISOString() })
const isNonJpeg = (url: string) => ['.png', '.webp', '.gif'].some(ext => url.toLowerCase().includes(ext))

// The posts one platform needs for this card.
export function unitsFor(platform: Platform, body: any): Unit[] {
  const image = clean(body.image_url)
  const video = clean(body.video_url)
  const unit = (kind: string, label: string, fields: Record<string, string | null>, blocked?: string): Unit =>
    ({ key: `${platform}:${kind}`, platform, label, fields, blocked })

  if (platform === 'LinkedIn') {
    const text = body.linkedin_content || body.content || ''
    if (!clean(text)) return [unit('text', 'post', {}, 'There is no LinkedIn text on this card.')]
    const base = { linkedin_content: text, post_content: text }
    const posts: { kind: string; label: string; fields: Record<string, string> }[] = []
    if (image) posts.push({ kind: 'photo', label: 'photo post', fields: { ...base, image_url: image } })
    if (video) posts.push({ kind: 'video', label: 'video post', fields: { ...base, video_url: video } })
    if (!posts.length) posts.push({ kind: 'text', label: 'text post', fields: base })
    // The profile key is the one used before the Page was added, so earlier results still count.
    return posts.flatMap(({ kind, label, fields }) => {
      const what = posts.length > 1 ? ` ${label}` : ''
      return [
        unit(kind, `profile${what}`, { ...fields, linkedin_target: 'profile' }),
        unit(`${kind}_page`, `Page${what}`, { ...fields, linkedin_target: 'page' }),
      ]
    })
  }

  if (platform === 'Facebook') {
    const text = body.facebook_content || body.content || ''
    const reel = clean(body.facebook_reel_url)
    const noText = clean(text) ? undefined : 'There is no Facebook text on this card.'
    const units: Unit[] = []
    if (image) units.push(unit('photo', 'photo post', { facebook_content: text, image_url: image }, noText))
    if (video) units.push(unit('video', 'video post', { facebook_content: text, video_url: video }, noText))
    if (!image && !video && !noText) units.push(unit('text', 'text post', { facebook_content: text }))
    if (reel) units.push(unit('reel', 'reel', { facebook_reel_url: reel }))
    if (!units.length) units.push(unit('text', 'post', {}, noText))
    return units
  }

  const caption = body.instagram_caption || body.content || ''
  const reel = clean(body.instagram_video_url)
  if (!clean(caption)) return [unit('photo', 'post', {}, 'There is no Instagram caption on this card.')]
  const units: Unit[] = []
  if (reel) units.push(unit('reel', 'reel', { instagram_caption: caption, instagram_video_url: reel }))
  if (image) {
    units.push(unit('photo', 'photo post', { instagram_caption: caption, image_url: image },
      isNonJpeg(image) ? 'Instagram takes JPEG photos only. Add the photo again with Upload image.' : undefined))
  }
  if (!units.length) units.push(unit('photo', 'post', {}, 'Instagram needs a photo or a reel video.'))
  return units
}

export function readMakeAnswer(status: number, text: string): Entry {
  const answer = text.trim()
  if (status >= 200 && status < 300) {
    try { if (JSON.parse(answer)?.posted === true) return entry('posted') } catch { /* not the success answer */ }
    if (answer.startsWith('post_failed:')) return entry('failed', answer.slice('post_failed:'.length).trim() || 'Make reported an error.')
    return entry('unconfirmed', 'Make received it and sent no confirmation.')
  }
  if (status >= 500) return entry('unconfirmed', `Make stopped before confirming (status ${status}).`)
  return entry('failed', `Make did not accept it (status ${status}). ${answer}`)
}

async function sendToMake(url: string, payload: Record<string, unknown>): Promise<Entry> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(MAKE_TIMEOUT_MS),
    })
    return readMakeAnswer(res.status, await res.text())
  } catch (e: any) {
    console.error('[social-publisher] no answer from Make:', e)
    return entry('unconfirmed', 'No answer came back from Make.')
  }
}

// One line per platform, built from the results of its posts.
function platformEntry(units: Unit[], items: Record<string, Entry>): Entry {
  const found = units.map(u => ({ u, r: items[u.key] }))
  if (found.every(f => f.r?.state === 'posted')) {
    return entry('posted', units.some(u => u.fields.linkedin_target === 'page') ? 'profile and Page' : '')
  }
  const state: State = found.some(f => f.r?.state === 'failed') ? 'failed'
    : found.some(f => f.r?.state === 'sending') ? 'sending' : 'unconfirmed'
  const detail = units.length === 1
    ? found[0].r?.detail || ''
    : found.map(f => `${f.u.label}: ${f.r?.state === 'posted' ? 'posted' : f.r?.detail || f.r?.state}`).join(' · ')
  return entry(state, detail)
}

// ── SOCIAL ASSETS: keep the card's photo or video in the media library ──
async function logAsset(body: any, platforms: string[], dbHeaders: Record<string, string>) {
  const assetUrl = clean(body.video_url) || clean(body.image_url)
  if (!assetUrl) return
  try {
    const assetType = clean(body.video_url) ? 'video' : 'image'
    const urlParts = assetUrl.split('/')
    const today = new Date().toISOString().slice(0, 10)
    await fetch(`${SUPABASE_URL}/rest/v1/social_assets`, {
      method: 'POST',
      headers: { ...dbHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({
        title: `Social post — ${today}`,
        asset_url: assetUrl,
        asset_type: assetType,
        category: 'social_post',
        platform: platforms.join(', '),
        thumbnail_url: assetType === 'video' ? assetUrl.replace('/play_720p.mp4', '/thumbnail.jpg') : assetUrl,
        bunny_library_id: assetType === 'video' ? '681486' : null,
        bunny_video_id: assetType === 'video' ? urlParts[urlParts.length - 2] : null,
        used_count: 1,
        last_used_at: new Date().toISOString(),
        is_active: true,
      }),
    })
  } catch (e) {
    console.error('social_assets insert failed:', e)
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'content-type')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  if (req.method === 'OPTIONS') return res.status(200).send('ok')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await allowSender(req, res, { timer: true }))) return

  const makeWebhookUrl = process.env.MAKE_LINKEDIN_WEBHOOK_URL
  if (!makeWebhookUrl) return res.status(500).json({ error: 'MAKE_LINKEDIN_WEBHOOK_URL not set' })
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not set' })

  let body: any
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {} }
  catch { return res.status(400).json({ error: 'The request was not valid JSON.' }) }
  const approvalId = clean(body.approval_id)
  if (!/^[0-9a-f-]{36}$/i.test(approvalId)) return res.status(400).json({ error: 'approval_id is missing or not valid' })

  const dbHeaders = { 'Content-Type': 'application/json', apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` }
  const rowUrl = `${SUPABASE_URL}/rest/v1/approvals?id=eq.${approvalId}`

  const readRes = await fetch(`${rowUrl}&select=status,category,agent_name,post_results`, { headers: dbHeaders })
  if (!readRes.ok) return res.status(502).json({ error: 'Could not read the card.', detail: await readRes.text() })
  const row: any = ((await readRes.json()) as any[])[0]
  if (!row || row.category !== 'social') return res.status(404).json({ error: 'That social card was not found.' })
  if (!['pending', 'scheduled', 'approved'].includes(row.status)) {
    return res.status(409).json({ error: `This card is ${row.status} and was not published.` })
  }
  const wasScheduled = row.status === 'scheduled'

  const before: PostResults | null = row.post_results
  if (before?.lock_until && Date.parse(before.lock_until) > Date.now()) {
    return res.status(409).json({ error: 'This card is already being published.', busy: true })
  }

  const selected: string[] = Array.isArray(body.platforms_selected) && body.platforms_selected.length > 0
    ? body.platforms_selected
    : body.platform ? [body.platform] : ['LinkedIn']
  const targets = PLATFORMS.filter(p => selected.includes(p))
  const mediaPatch: Record<string, unknown> = {}
  for (const field of MEDIA_FIELDS) if (field in body) mediaPatch[field] = clean(body[field]) || null

  // A card for something else (a Design card) has nothing to post. Approving it saves it, as before.
  if (targets.length === 0) {
    const status = wasScheduled ? 'posted' : 'approved'
    const r = await fetch(rowUrl, {
      method: 'PATCH',
      headers: { ...dbHeaders, Prefer: 'return=minimal' },
      body: JSON.stringify({ status, ...mediaPatch }),
    })
    if (!r.ok) return res.status(502).json({ error: 'Could not save the card.', detail: await r.text() })
    await logAsset(body, selected, dbHeaders)
    return res.status(200).json({ success: true, approval_id: approvalId, status })
  }

  const results: PostResults = {
    rev: (before?.rev || 0) + 1,
    lock_until: new Date(Date.now() + LOCK_MS).toISOString(),
    items: { ...(before?.items || {}) },
    platforms: { ...(before?.platforms || {}) },
  }
  const alreadyPostedSomething = Object.values(results.items).some(i => i.state === 'posted')

  // A platform that already posted in full is left alone. Within the others, posted items are skipped.
  const plans = targets
    .filter(p => results.platforms[p]?.state !== 'posted')
    .map(p => ({ platform: p, units: unitsFor(p, body) }))
  const toSend: Unit[] = []
  for (const plan of plans) {
    for (const u of plan.units) {
      if (results.items[u.key]?.state === 'posted') continue
      if (u.blocked) results.items[u.key] = entry('failed', u.blocked)
      else { results.items[u.key] = entry('sending'); toSend.push(u) }
    }
    results.platforms[plan.platform] = platformEntry(plan.units, results.items)
  }

  // Claim the card. This succeeds for one request when two arrive together.
  const guard = before ? `post_results->>rev=eq.${before.rev}` : 'post_results=is.null'
  const claim = await fetch(`${rowUrl}&${guard}`, {
    method: 'PATCH',
    headers: { ...dbHeaders, Prefer: 'return=representation' },
    body: JSON.stringify({ post_results: results }),
  })
  if (!claim.ok) return res.status(502).json({ error: 'Could not start publishing.', detail: await claim.text() })
  if (((await claim.json()) as any[]).length === 0) {
    return res.status(409).json({ error: 'This card is already being published.', busy: true })
  }

  const save = async (extra: Record<string, unknown> = {}): Promise<boolean> => {
    results.rev += 1
    const patch = JSON.stringify({ post_results: results, ...extra })
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(rowUrl, { method: 'PATCH', headers: { ...dbHeaders, Prefer: 'return=minimal' }, body: patch })
        if (r.ok) return true
        console.error('[social-publisher] could not save results:', r.status, await r.text())
      } catch (e) {
        console.error('[social-publisher] could not save results:', e)
      }
    }
    return false
  }

  let saving: Promise<unknown> = Promise.resolve()
  await Promise.all(toSend.map(async u => {
    const result = await sendToMake(makeWebhookUrl, {
      linkedin_content: '', facebook_content: '', instagram_caption: '', post_content: '',
      video_url: null, instagram_video_url: null, image_url: null, facebook_reel_url: null,
      ...u.fields,
      agent_name: 'Darius King',
      category: 'social_post',
      approval_id: approvalId,
      platforms_selected: [u.platform],
    })
    results.items[u.key] = result
    const plan = plans.find(p => p.platform === u.platform)!
    results.platforms[u.platform] = platformEntry(plan.units, results.items)
    saving = saving.then(() => save())
    await saving
  }))

  const allPosted = targets.every(p => results.platforms[p]?.state === 'posted')
  const status = allPosted ? (wasScheduled ? 'posted' : 'approved') : 'pending'
  results.lock_until = null

  const finalPatch: Record<string, unknown> = { status, ...mediaPatch }
  if (allPosted && ARCHIVE_WHEN_POSTED.includes(row.agent_name)) finalPatch.archived = true
  if (!allPosted && wasScheduled) Object.assign(finalPatch, { scheduled_post_at: null, scheduled_payload: null, archived: false })
  const saved = await save(finalPatch)

  const postedNow = toSend.filter(u => results.items[u.key]?.state === 'posted')
  if (postedNow.length > 0 && !alreadyPostedSomething) {
    await logAsset(body, Array.from(new Set(postedNow.map(u => u.platform))), dbHeaders)
  }

  return res.status(allPosted && saved ? 200 : 502).json({
    success: allPosted && saved,
    approval_id: approvalId,
    status: saved ? status : null,
    post_results: results,
    ...(saved ? {} : { error: 'The posts were sent, and the results could not be saved on the card.' }),
  })
}
