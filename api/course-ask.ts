// api/course-ask.ts
// Ask a Question on Simone Laurent's lesson card (api/_lib/courseAsk.ts).
//   POST {approval_id, question}  Answers her, or rewrites the lesson on the card when she asks for that.
//                                 A rewrite takes a few minutes, including both checks.
// Admin only: the caller's Supabase login must belong to DeAnna.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { fail, supabaseConfig, requireAdmin } from './_lib/hubShared.js'
import { db } from './_lib/courseCards.js'
import { askAboutLesson, isLessonCard, type LessonCard } from './_lib/courseAsk.js'

export const config = { maxDuration: 300 }

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const startedAt = Date.now()
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed')
  const supa = supabaseConfig()
  if (!supa) return fail(res, 500, 'Supabase settings are missing.')
  if (!(await requireAdmin(req, res, supa.url, supa.serviceKey))) return

  const approvalId = String(req.body?.approval_id ?? '')
  const question = String(req.body?.question ?? '').trim()
  if (!approvalId || !question) return fail(res, 400, 'approval_id and question required')

  try {
    const rows = await db(`approvals?id=eq.${encodeURIComponent(approvalId)}&select=id,agent_name,trigger_type,status,priority,output,edited_output,context,review_note,created_at`)
    const card = rows[0] as LessonCard | undefined
    if (!card) return fail(res, 404, 'Card not found.')
    if (!isLessonCard(card)) return fail(res, 400, "This is not one of Simone Laurent's lesson cards.")
    if (card.status !== 'pending') return fail(res, 409, 'This card is no longer waiting for you.')
    return res.status(200).json({ ok: true, ...(await askAboutLesson(card, question, startedAt)) })
  } catch (error) {
    console.error('[course-ask]', error)
    return fail(res, 500, 'The question could not be sent.')
  }
}
