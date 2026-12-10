// api/course-rewrite-once.ts
// One-time use: Simone writes one of her ten lessons again with the current code and the new lesson goes onto the
// lesson's existing card in the Hub. Called once per lesson, in order, and removed after the ten are done.
// It answers only to the scheduled-run password.

import { rewriteLessonOnCard } from './_lib/courseCards.js';

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers['x-cron-secret'] !== secret) { res.status(401).json({ error: 'Unauthorized' }); return; }
  const task = String(req.body?.task ?? '');
  if (!/^course_lesson M\d+ L\d+ — .+$/.test(task)) { res.status(400).json({ error: 'task must be a course lesson label' }); return; }
  const startedAt = Date.now();
  try {
    const result = await rewriteLessonOnCard(task, 'course-rewrite-once', startedAt);
    console.log(`[course-rewrite-once] ${result.ok ? 'done' : 'not done'}: ${result.detail}`);
    res.status(result.ok ? 200 : 409).json(result);
  } catch (error) {
    console.error('[course-rewrite-once] failed:', error);
    res.status(500).json({ ok: false, detail: String(error instanceof Error ? error.message : error).slice(0, 300) });
  }
}
