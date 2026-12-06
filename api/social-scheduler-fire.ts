// api/social-scheduler-fire.ts
// Called by pg_cron (dru-social-scheduler-fire) every 15 minutes, 9am-5pm Central window only.
// Finds every approvals row that's been scheduled and whose time has arrived. A post sends its
// frozen payload through the same /api/social-publisher endpoint the Post button uses; an email goes
// through the same /api/ghl-newsletter-dispatch endpoint the Send Email button uses, and its
// recipient list is gathered at that moment. A Community Connection or Accelerator Circle post
// (category community_post, Dec 6, 2026) is written live into community_posts here, the same way the
// Post button writes it, and its card is marked posted. A card that fails goes back to the
// Intelligence Hub (pending) and is not retried automatically.

import type { VercelRequest, VercelResponse } from '@vercel/node'

export const config = { maxDuration: 300 }

const SUPABASE_URL = 'https://dsflijqygsegonwxauce.supabase.co'
const PUBLISHER_URL = 'https://app.druaiconsulting.com/api/social-publisher'
const EMAIL_URL = 'https://app.druaiconsulting.com/api/ghl-newsletter-dispatch'
const MEDIA_FIELDS = ['video_url', 'image_url', 'instagram_video_url', 'facebook_reel_url'] as const

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Puts a scheduled Community Connection or Accelerator Circle post live. The first non-blank line is the
// title and the rest is the body, as the Post button does it. The agent's hidden post is updated when it
// still exists; otherwise a new post is created.
async function publishCommunityPost(
  payload: Record<string, any>,
  dbHeaders: Record<string, string>,
): Promise<boolean> {
  const text = String(payload.content ?? '')
  const lines = text.split('\n')
  const first = lines.findIndex(l => l.trim().length > 0)
  if (first < 0) return false
  const agentName = String(payload.agent_name ?? 'Community Post')
  const title = lines[first].trim().replace(/^#+\s*/, '').slice(0, 120) || `${agentName} Post`
  const body = lines.slice(first + 1).join('\n').replace(/^\n+/, '').trim()
  const tier = payload.tier_required === 'accelerator' ? 'accelerator' : 'navigator'
  const media: Record<string, string> = {}
  if (payload.image_url) media.image_url = String(payload.image_url)
  if (payload.video_url) media.video_url = String(payload.video_url)
  const now = new Date().toISOString()
  const postId = typeof payload.post_id === 'string' && UUID.test(payload.post_id) ? payload.post_id : null

  if (postId) {
    const upd = await fetch(`${SUPABASE_URL}/rest/v1/community_posts?id=eq.${postId}`, {
      method: 'PATCH',
      headers: { ...dbHeaders, Prefer: 'return=representation' },
      body: JSON.stringify({ is_active: true, title, content: body, ...media, published_at: now }),
    })
    if (!upd.ok) return false
    const rows = (await upd.json().catch(() => [])) as unknown[]
    if (Array.isArray(rows) && rows.length > 0) return true
  }
  const ins = await fetch(`${SUPABASE_URL}/rest/v1/community_posts`, {
    method: 'POST',
    headers: { ...dbHeaders, Prefer: 'return=minimal' },
    body: JSON.stringify({
      ...(postId ? { id: postId } : {}),
      title, content: body, ...media, agent_name: agentName, post_type: 'agent',
      is_active: true, tier_required: tier, published_at: now,
    }),
  })
  return ins.ok || ins.status === 409
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-cron-secret')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  if (req.method === 'OPTIONS') return res.status(200).send('ok')

  if (req.headers['x-cron-secret'] !== process.env.CRON_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not set' })
  const dbHeaders = { 'Content-Type': 'application/json', apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` }

  const nowIso = new Date().toISOString()

  // Every "scheduled" row whose time has arrived — including any from a slot that already
  // passed before this run caught it, so nothing scheduled ever silently gets skipped.
  const dueRes = await fetch(
    `${SUPABASE_URL}/rest/v1/approvals?status=eq.scheduled&scheduled_post_at=lte.${encodeURIComponent(nowIso)}&select=id,category,scheduled_payload`,
    { headers: dbHeaders }
  )
  if (!dueRes.ok) return res.status(502).json({ error: 'Failed to read due approvals', detail: await dueRes.text() })
  const due = (await dueRes.json()) as { id: string; category: string | null; scheduled_payload: Record<string, any> | null }[]

  const results = await Promise.all(due.map(async row => {
    let posted = false
    let busy = false
    try {
      if (row.category === 'community_post') {
        posted = await publishCommunityPost(row.scheduled_payload ?? {}, dbHeaders)
        if (posted) {
          // Marked posted so the next run does not publish it again. One retry if the first try fails.
          for (let attempt = 0; attempt < 2; attempt++) {
            const done = await fetch(`${SUPABASE_URL}/rest/v1/approvals?id=eq.${row.id}&status=eq.scheduled`, {
              method: 'PATCH',
              headers: { ...dbHeaders, Prefer: 'return=minimal' },
              body: JSON.stringify({ status: 'posted' }),
            })
            if (done.ok) break
            console.error(`social-scheduler-fire: community post ${row.id} is live but its card was not marked posted:`, await done.text())
          }
        }
      } else {
        const isEmail = row.category === 'email'
        const publishRes = await fetch(isEmail ? EMAIL_URL : PUBLISHER_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-cron-secret': process.env.CRON_SECRET! },
          body: JSON.stringify(isEmail ? { approval_id: row.id } : row.scheduled_payload ?? {}),
        })
        posted = publishRes.ok
        if (publishRes.status === 409) busy = !!((await publishRes.json().catch(() => null)) as any)?.busy
      }
    } catch (e) {
      console.error(`social-scheduler-fire: publish call failed for ${row.id}:`, e)
    }

    // The publisher normally updates the card itself. If a failed card is still "scheduled"
    // (the publisher could not be reached), return it to Approvals here.
    if (!posted && !busy) {
      const patch: Record<string, unknown> = { status: 'pending', scheduled_post_at: null, scheduled_payload: null, archived: false }
      const payload = row.scheduled_payload ?? {}
      for (const field of MEDIA_FIELDS) if (payload[field]) patch[field] = payload[field]
      const r = await fetch(`${SUPABASE_URL}/rest/v1/approvals?id=eq.${row.id}&status=eq.scheduled`, {
        method: 'PATCH',
        headers: { ...dbHeaders, Prefer: 'return=minimal' },
        body: JSON.stringify(patch),
      })
      if (!r.ok) console.error(`social-scheduler-fire: could not return ${row.id} to Approvals:`, await r.text())
    }

    return { id: row.id, posted }
  }))

  return res.status(200).json({ checked_at: nowIso, found: due.length, results })
}
