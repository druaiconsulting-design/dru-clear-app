// The week's posts so far (Dec 2, 2026) -- one shared helper for Camila, Darius, Ravi and Amelia.
//
// The weekly theme is a story told a little more each day. This returns the full text of every
// LinkedIn post and article that Darius King and Nia Robinson have written this week, oldest first,
// so Camila, Darius, Ravi and Amelia all read the same week in the same way. The week runs from
// Monday 12:00 am through Sunday, Central time.
// The text comes from chief_of_staff_queue, which holds what each agent wrote the moment they wrote it.
// Nia's internal notes are left out. Rejected pieces are left out.

const INTERNAL_NOTES_MARKER = '===INTERNAL NOTES===';
const COMPLIANCE_CUTOFFS = ['## COMPLIANCE AUDIT', 'COMPLIANCE AUDIT', '## Isabella', 'CORRECTION REQUIRED'];

// Darius saves his three versions as JSON, often wrapped in ```json marks. Nia saves plain text with a
// title line, a date line and a divider on top. This returns just the LinkedIn text a reader would see.
export function cleanPostText(raw: string): string {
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

export const chicagoWeekday = (d: Date): string =>
  d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'America/Chicago' });

const chicagoHour = (d: Date): number =>
  Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hourCycle: 'h23' }).format(d));

// The moment the week began: Monday 12:00 am Central, for the week that contains `now`.
// Midnight Central is 06:00 UTC in winter and 05:00 UTC in summer, so the code takes the one that reads 12:00 am in Chicago.
export function chicagoWeekStart(now: Date = new Date()): Date {
  const [y, m, d] = chicagoDate(now).split('-').map(Number);
  const daysSinceMonday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(y, m - 1, d - daysSinceMonday));
  const mondayDate = chicagoDate(new Date(Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate(), 12)));
  for (const hour of [6, 5]) {
    const candidate = new Date(Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate(), hour));
    if (chicagoHour(candidate) === 0 && chicagoDate(candidate) === mondayDate) return candidate;
  }
  return new Date(Date.UTC(monday.getUTCFullYear(), monday.getUTCMonth(), monday.getUTCDate(), 6));
}

// excludeTodayFor: agent ids whose post from today is left out (Darius reads this before writing
// today's post, and Ravi is handed today's Darius post separately).
// asOf (YYYY-MM-DD, a day of this week): reads the week as it stood on that day.
export async function getWeekPosts(opts: { excludeTodayFor?: string[]; maxCharsPerPost?: number; asOf?: string } = {}): Promise<string> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return '';
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const excludeTodayFor = opts.excludeTodayFor ?? [];
  const maxChars = opts.maxCharsPerPost ?? 2500;

  try {
    const now = new Date();
    // The week starts Monday at 12:00 am Central and runs through Sunday.
    const since = chicagoWeekStart(now);

    const res = await fetch(
      `${url}/rest/v1/chief_of_staff_queue?agent_id=in.(darius,nia)&category=in.(linkedin_post,linkedin_article)&created_at=gte.${encodeURIComponent(since.toISOString())}&order=created_at.asc&limit=40&select=agent_id,agent_name,category,status,raw_output,created_at`,
      { headers }
    );
    if (!res.ok) return '';
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return '';

    const today = opts.asOf ?? chicagoDate(now);
    const posts: string[] = [];
    for (const row of rows as Record<string, string>[]) {
      if (row.status === 'rejected') continue;
      const wroteAt = new Date(row.created_at);
      if (opts.asOf && chicagoDate(wroteAt) > opts.asOf) continue;
      if (excludeTodayFor.includes(row.agent_id) && chicagoDate(wroteAt) === today) continue;
      const text = cleanPostText(row.raw_output);
      if (!text) continue;
      const kind = row.category === 'linkedin_article' ? ' — LinkedIn article' : '';
      posts.push(`[${chicagoWeekday(wroteAt)} — ${row.agent_name}${kind}]\n${text.slice(0, maxChars)}`);
    }
    return posts.join('\n\n---\n\n');
  } catch {
    return '';
  }
}
