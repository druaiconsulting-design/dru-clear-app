// api/course-flow.ts
// DeAnna's approval moves a course lesson to its next step right then:
//   she approves Simone Laurent's lesson  → Theo Nguyen writes that lesson's slides
//   she approves Theo Nguyen's slides     → Amelia Santos writes that lesson's video script
//   POST {approval_id}  The Hub calls this after Send to Theo or Send to Amelia. It answers at once and
//                       the writing, the checks and the new card carry on (api/_lib/courseCards.ts).
// A step that already has a card is not written again.
// Admin only: the caller's Supabase login must belong to DeAnna.

import type { VercelRequest, VercelResponse } from '@vercel/node'
import { waitUntil } from '@vercel/functions'
import { fail, supabaseConfig, requireAdmin, sbHeaders } from './_lib/hubShared.js'
import { stepAfterApproval, writeCourseStep } from './_lib/courseCards.js'

export const config = { maxDuration: 300 }

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const startedAt = Date.now()
  if (req.method !== 'POST') return fail(res, 405, 'Method not allowed')
  const supa = supabaseConfig()
  if (!supa) return fail(res, 500, 'Supabase settings are missing.')
  if (!(await requireAdmin(req, res, supa.url, supa.serviceKey))) return

  const approvalId = String(req.body?.approval_id ?? '')
  if (!approvalId) return fail(res, 400, 'approval_id required')

  try {
    const r = await fetch(`${supa.url}/rest/v1/approvals?id=eq.${encodeURIComponent(approvalId)}&select=agent_name,trigger_type,status`, { headers: sbHeaders(supa.serviceKey) })
    if (!r.ok) return fail(res, 500, `The database could not be read (${r.status}).`)
    const card = (await r.json())?.[0]
    if (!card) return fail(res, 404, 'Card not found.')
    if (card.status !== 'approved' && card.status !== 'ready_to_use') return fail(res, 409, 'This card is not approved yet.')

    const step = await stepAfterApproval(String(card.agent_name), String(card.trigger_type ?? ''))
    if (!step) return res.status(200).json({ ok: true, started: false })

    waitUntil(
      writeCourseStep(step, 'course-flow', startedAt)
        .then(result => console.log(`[course-flow] ${step.agentName} — ${step.task}: ${result.outcome}`))
        .catch(error => console.error(`[course-flow] ${step.agentName} — ${step.task} stopped:`, error))
    )
    return res.status(202).json({ ok: true, started: true, agent_name: step.agentName, task: step.task })
  } catch (error) {
    console.error('[course-flow]', error)
    return fail(res, 500, 'The next course step could not be started.')
  }
}
