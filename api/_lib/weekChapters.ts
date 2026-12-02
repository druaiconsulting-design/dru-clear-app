// The week's chapters (Dec 2, 2026) -- one shared reader for Darius and Ravi.
//
// Each day's post is the next chapter of the week's story. This returns the full text of every
// LinkedIn post and article that Darius King and Nia Robinson have written since Camila's current
// weekly brief was saved, oldest first, so Darius and Ravi both read the same week in the same way.
// The text comes from chief_of_staff_queue, which holds what each agent wrote the moment they wrote it.
// Nia's internal notes are left out. Rejected pieces are left out.

const INTERNAL_NOTES_MARKER = '===INTERNAL NOTES===';
const COMPLIANCE_CUTOFFS = ['## COMPLIANCE AUDIT', 'COMPLIANCE AUDIT', '## Isabella', 'CORRECTION REQUIRED'];

// Darius saves his three versions as JSON, often wrapped in ```json marks. Nia saves plain text with a
// title line, a date line and a divider on top. This returns just the LinkedIn text a reader would see.
export function cleanChapterText(raw: string): string {
  let text = String(raw ?? '');

  const unwrapped = text.replace(/```json|```/g, '').trim();
  let found = false;
  try {
    const parsed = JSON.parse(unwrapped);
    if (parsed && typeof parsed.linkedin_content === 'string') { text = parsed.linkedin_content; found = true; }
  } catch { /* not whole JSON -- try the next way */ }
  if (!found) {
    const m = unwrapped.match(/"linkedin_content"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (m) {
      try { text = JSON.parse(`"${m[1]}"`); } catch { /* keep the text as saved */ }
    }
  }

  const notesAt = text.indexOf(INTERNAL_NOTES_MARKER);
  if (notesAt !== -1) text = text.slice(0, notesAt);
  for (const cutoff of COMPLIANCE_CUTOFFS) {
    const at = text.indexOf(cutoff);
    if (at !== -1) text = text.slice(0, at);
  }

  return text
    .replace(/^\s*(#[^\n]*\n)?\s*(\*\*[^\n]*\*\*\s*\n)?\s*(-{3,}\s*\n)?/, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/(\s*-{3,})+\s*$/, '')
    .trim();
}

const chicagoDate = (d: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

const chicagoWeekday = (d: Date): string =>
  d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'America/Chicago' });

// excludeTodayFor: agent ids whose post from today is left out (Darius reads this before writing
// today's post, and Ravi is handed today's Darius post separately).
export async function getWeekChapters(opts: { excludeTodayFor?: string[]; maxCharsPerChapter?: number } = {}): Promise<string> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return '';
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const excludeTodayFor = opts.excludeTodayFor ?? [];
  const maxChars = opts.maxCharsPerChapter ?? 2500;

  try {
    const now = new Date();
    // The week starts when Camila's current brief was saved. If her brief is more than 8 days old
    // (or missing), the week is the last 7 days.
    let since = new Date(now.getTime() - 7 * 86400000);
    const briefRes = await fetch(`${url}/rest/v1/chief_of_staff_queue?agent_id=eq.camila&order=created_at.desc&limit=1&select=created_at`, { headers });
    if (briefRes.ok) {
      const briefRows = await briefRes.json();
      const savedAt = Array.isArray(briefRows) && briefRows[0]?.created_at ? new Date(briefRows[0].created_at) : null;
      if (savedAt && !isNaN(savedAt.getTime()) && now.getTime() - savedAt.getTime() <= 8 * 86400000) since = savedAt;
    }

    const res = await fetch(
      `${url}/rest/v1/chief_of_staff_queue?agent_id=in.(darius,nia)&category=in.(linkedin_post,linkedin_article)&created_at=gte.${encodeURIComponent(since.toISOString())}&order=created_at.asc&limit=20&select=agent_id,agent_name,category,status,raw_output,created_at`,
      { headers }
    );
    if (!res.ok) return '';
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return '';

    const today = chicagoDate(now);
    const chapters: string[] = [];
    for (const row of rows as Record<string, string>[]) {
      if (row.status === 'rejected') continue;
      const wroteAt = new Date(row.created_at);
      if (excludeTodayFor.includes(row.agent_id) && chicagoDate(wroteAt) === today) continue;
      const text = cleanChapterText(row.raw_output);
      if (!text) continue;
      const kind = row.category === 'linkedin_article' ? ' — LinkedIn article' : '';
      chapters.push(`[${chicagoWeekday(wroteAt)} — ${row.agent_name}${kind}]\n${text.slice(0, maxChars)}`);
    }
    return chapters.join('\n\n---\n\n');
  } catch {
    return '';
  }
}
