// api/_lib/courseClaims.ts
// Which course steps are already taken. A step is taken when the queue holds a row for it that was not
// rejected. While a lesson, deck or script is being written its row holds 'course_writing'; a row left
// that way for more than ten minutes means the writing stopped, so the step is open again.

export const COURSE_STALE_MS = 10 * 60 * 1000;

export function isDeadClaim(row: { status?: unknown; created_at?: unknown }): boolean {
  return row.status === 'course_writing' && Date.now() - Date.parse(String(row.created_at)) > COURSE_STALE_MS;
}
