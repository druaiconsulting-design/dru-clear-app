// api/_lib/aidenReview.ts
// Aiden Park's weekly onboarding review. DeAnna approved this on Dec 14, 2026: he runs on Mondays, looks
// at the real results and nurture sequences in GHL, and reports what went well and where she can grow.
// The code reads GHL (read only), hands him the facts, and checks every number he writes against them.
//
// Aiden has his own GHL Private Integration with three read permissions (View Workflows, View Workflow
// Logs, View Email Statistics), stored in Vercel as GHL_AIDENS_WEEKLY_REVIEW_INTEGATION_KEY.

const GHL_API_BASE = 'https://services.leadconnectorhq.com';
const GHL_LOCATION_ID = 'gl07I4JnbkGgW8zJprSz';
// Spelled exactly as it is saved in Vercel.
export const AIDEN_KEY_ENV = 'GHL_AIDENS_WEEKLY_REVIEW_INTEGATION_KEY';

const SEQUENCES = [
  { key: 'results', label: 'Results sequence', id: '896e8f0e-6264-4b49-8ad9-cb6b53ff7ce9' },
  { key: 'nurture', label: 'Nurture sequence', id: '9eff7d46-4f58-453f-b85c-fb7adbdcd1cd' },
] as const;

const PURCHASES = [
  { label: 'Strategic Diagnostic purchase workflow', id: 'b3f071f9-c529-4040-99c1-26a827c80b3d' },
  { label: 'Executive Diagnostic purchase workflow', id: 'a884cd5b-bca2-423a-a2f7-b66580cb5b6f' },
] as const;

const AIDEN_ROLE = 'You are Aiden Park, Internal Onboarding Specialist for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.';

const NUMBER_RULES = `The GHL facts below are your source for the flow and for every number. Each point names the GHL number behind it, copied exactly as it appears in the facts. Where the facts show something as not available, say "not available". Email totals are running totals that include test sends, and you say so when you use them.`;

interface EmailTotals { label: string; sent: number; delivered: number; opened: number; clicked: number }

export interface AidenFacts {
  readable: boolean;   // at least one GHL read worked
  text: string;        // the facts as Aiden sees them
  totals: EmailTotals[];
  emailLines: string[]; // the email numbers, one line per email, as the report shows them
  asOf: string;
  problems: string[];  // what GHL refused, in GHL's own words
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function ghlRead(path: string, query: Record<string, string> = {}): Promise<{ data?: Json; error?: string }> {
  const key = process.env[AIDEN_KEY_ENV];
  if (!key) return { error: `the key ${AIDEN_KEY_ENV} is not saved in Vercel yet` };
  const qs = new URLSearchParams(query).toString();
  try {
    const res = await fetch(`${GHL_API_BASE}${path}${qs ? `?${qs}` : ''}`, {
      headers: { Authorization: `Bearer ${key}`, Version: 'v3', Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    const body = await res.text();
    if (!res.ok) return { error: `GHL answered ${res.status}: ${body.slice(0, 200)}` };
    return { data: JSON.parse(body) };
  } catch (err) {
    return { error: `GHL did not answer (${err instanceof Error ? err.message : String(err)})` };
  }
}

const dayLabel = (d: Date) => d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
const percent = (part: number, whole: number) => whole > 0 ? `${Math.round((part / whole) * 100)}%` : 'not available';

// The branch a step sits under (for example the Emerging or Advancing tier), read from the workflow's edges.
function branchName(definition: Json, stepId: string): string {
  const branches: Json[] = (definition.actions ?? []).flatMap((a: Json) => a.attributes?.branches ?? []);
  let current = stepId;
  for (let hops = 0; hops < 5; hops++) {
    const edge = (definition.edges ?? []).find((e: Json) => e.to === current);
    if (!edge) return '';
    if (edge.branch) return String(branches.find(b => b.id === edge.branch)?.name ?? '').trim();
    current = edge.from;
  }
  return '';
}

function describeStep(definition: Json, step: Json): string | null {
  const a = step.attributes ?? {};
  const branch = branchName(definition, step.id);
  const where = branch ? ` (${branch})` : '';
  if (step.type === 'email') return `Email "${step.name}"${where}, subject "${a.subject ?? ''}"`;
  if (step.type === 'sms') return `SMS "${step.name}"${where}`;
  if (step.type === 'wait') return `Wait ${a.startAfter?.value ?? ''} ${a.startAfter?.type ?? ''}`.trim();
  if (step.type === 'add_to_workflow') return `Adds the person to another workflow ("${step.name}")`;
  return null;
}

async function entriesLast7Days(workflowId: string, since: Date, until: Date): Promise<{ count?: number; error?: string }> {
  const r = await ghlRead(`/workflows/${workflowId}/logs/aggregate`, {
    locationId: GHL_LOCATION_ID, startDate: since.toISOString(), endDate: until.toISOString(),
    statuses: 'added_to_workflow', groupBy: 'status',
  });
  if (r.error || !Array.isArray(r.data?.statistics)) return { error: r.error ?? 'GHL sent no statistics' };
  return { count: r.data!.statistics.reduce((sum: number, row: Json) => sum + Number(row.count ?? 0), 0) };
}

// GHL gives email figures as running totals, so each Monday's totals are saved with his report (the
// context column of chief_of_staff_queue) and read back the next Monday to show what changed.
async function previousTotals(before: Date): Promise<{ date: string; rows: EmailTotals[] } | null> {
  const url = process.env.VITE_SUPABASE_URL; const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  try {
    const res = await fetch(`${url}/rest/v1/chief_of_staff_queue?agent_id=eq.aiden&context=not.is.null&created_at=lt.${before.toISOString()}&order=created_at.desc&limit=10&select=context`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) return null;
    for (const row of await res.json() as { context: string }[]) {
      try {
        const saved = JSON.parse(row.context)?.aiden_totals;
        if (saved?.rows?.length) return { date: String(saved.date), rows: saved.rows };
      } catch { /* this row holds something else */ }
    }
  } catch { /* no earlier report to compare against */ }
  return null;
}

const change = (n: number) => n >= 0 ? `+${n}` : `${n}`;

export async function gatherAidenFacts(now = new Date()): Promise<AidenFacts> {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const todayStart = new Date(now.toISOString().slice(0, 10));
  const problems: string[] = [];
  const totals: EmailTotals[] = [];
  let worked = 0;
  const note = (what: string, error: string) => { problems.push(`${what}: ${error}`); };

  const lines: string[] = [`GHL facts read ${dayLabel(now)}. "Last 7 days" means ${dayLabel(since)} to ${dayLabel(now)}.`];
  const emailLines: string[] = [];

  // Both sequences and both purchase workflows are read at the same time, so a question on a card is answered quickly.
  const [sequences, bought] = await Promise.all([
    Promise.all(SEQUENCES.map(async seq => {
      const [def, entries] = await Promise.all([
        ghlRead(`/workflows/${seq.id}/definition`, { locationId: GHL_LOCATION_ID }),
        entriesLast7Days(seq.id, since, now),
      ]);
      const definition: Json | undefined = def.data?.definition;
      // Lead emails only. DeAnna's own alert emails are a different step type and are left out.
      const emails: Json[] = (definition?.actions ?? []).filter((s: Json) => s.type === 'email');
      const stats = await Promise.all(emails.map(s =>
        ghlRead(`/emails/locations/${GHL_LOCATION_ID}/campaigns/stats/workflow-campaigns/${seq.id}`, { subSourceId: s.id })));
      return { seq, def, entries, definition, emails, stats };
    })),
    Promise.all(PURCHASES.map(p => entriesLast7Days(p.id, since, now))),
  ]);

  for (const { seq, def, entries, definition, emails, stats } of sequences) {
    lines.push('', `${seq.label}${definition?.name ? ` ("${definition.name}", ${def.data?.status ?? ''})` : ''}`);
    if (entries.count === undefined) { note(`${seq.label} entries`, entries.error!); lines.push('People who entered in the last 7 days: not available'); }
    else { worked++; lines.push(`People who entered in the last 7 days: ${entries.count}`); }

    if (!definition) { note(`${seq.label} steps`, def.error ?? 'GHL sent no definition'); lines.push('Steps: not available', 'Email totals: not available'); continue; }
    worked++;
    const actions: Json[] = definition.actions ?? [];
    lines.push('Steps:', ...actions.map(s => describeStep(definition, s)).filter(Boolean).map(s => `- ${s}`));
    lines.push(`SMS steps: ${actions.filter(s => s.type === 'sms').length}`);

    emails.forEach((step, i) => {
      const branch = branchName(definition, step.id);
      const label = `${seq.label} | ${step.name}${branch ? ` (${branch})` : ''}`;
      const s = stats[i].data?.stats;
      if (!s) { note(`${label} totals`, stats[i].error ?? 'GHL sent no statistics'); emailLines.push(`- ${label}: not available`); return; }
      worked++;
      totals.push({ label, sent: Number(s.sent ?? s.accepted ?? 0), delivered: Number(s.delivered ?? 0), opened: Number(s.opened ?? 0), clicked: Number(s.clicked ?? 0) });
    });
  }

  lines.push('', 'Purchases');
  PURCHASES.forEach((p, i) => {
    if (bought[i].count === undefined) { note(p.label, bought[i].error!); lines.push(`${p.label}, entered in the last 7 days: not available`); }
    else { worked++; lines.push(`${p.label}, entered in the last 7 days: ${bought[i].count}`); }
  });

  const previous = await previousTotals(todayStart);
  for (const t of totals) {
    let line = `- ${t.label}: sent ${t.sent}, delivered ${t.delivered}, opened ${t.opened} (${percent(t.opened, t.delivered)}), clicked ${t.clicked} (${percent(t.clicked, t.delivered)})`;
    const before = previous?.rows.find(r => r.label === t.label);
    if (before) line += `. Change since ${previous!.date}: sent ${change(t.sent - before.sent)}, delivered ${change(t.delivered - before.delivered)}, opened ${change(t.opened - before.opened)}, clicked ${change(t.clicked - before.clicked)}`;
    emailLines.push(line);
  }
  lines.push('', 'Email totals (running totals, test sends included)', ...(emailLines.length ? emailLines : ['not available']));
  if (!previous) lines.push('Week to week change: not available yet, there is no earlier report to compare against.');

  if (problems.length) console.error('[aiden] GHL reads that failed:', problems.join(' | '));
  return { readable: worked > 0, text: lines.join('\n'), totals, emailLines, asOf: dayLabel(now), problems };
}

// Numbers as they are written, without list markers, commas or a trailing ".0".
function numbersIn(text: string): string[] {
  const cleaned = text.replace(/^\s*\d+[.)]\s+/gm, '').replace(/(\d),(?=\d{3})/g, '$1');
  return (cleaned.match(/\d+(\.\d+)?/g) ?? []).map(n => String(Number(n)));
}

export function unbackedNumbers(reply: string, sources: string): string[] {
  const known = new Set(numbersIn(sources));
  return [...new Set(numbersIn(reply).filter(n => !known.has(n)))];
}

// True when a line states an email figure. The app writes those itself, so Aiden's points leave them out.
export function statesEmailFigure(line: string): boolean {
  return /\d/.test(line) && /%|\b(sends?|sent|deliver\w*|open(s|ed|ing)?|click\w*|CTR)\b/i.test(line);
}

// The weekly report. ask is the model call; corrections is what DeAnna has told Aiden before.
export async function writeAidenReport(
  ask: (prompt: string) => Promise<string>, knowledge: string, corrections: string, now = new Date(),
): Promise<{ report: string; context?: string; problems: string[] }> {
  const facts = await gatherAidenFacts(now);
  if (!facts.readable) {
    return { report: `I could not read GHL this week, so I have no facts to report.\n\nWhat GHL said:\n- ${[...new Set(facts.problems.map(p => p.replace(/^[^:]+: /, '')))].join('\n- ')}`, problems: facts.problems };
  }

  const prompt = `${knowledge}\n\n${AIDEN_ROLE} Today: ${dayLabel(now)}.\nYour job is a weekly look at the client onboarding flow as it is set up in GHL, telling DeAnna what went well and where she can grow.\n${NUMBER_RULES}\nThe app prints every email total above your report, so your points describe emails in words. Each point states what GHL shows.\n\n${facts.text}${corrections}\n\nWrite two sections, headed "What went well" and "Where you can grow". Under each heading, write short points that each start with "- ". Where the facts hold nothing for a section, say that in a point of its own. Format: 200 words or fewer, plain text, in first person as Aiden.`;

  const wrong = (line: string) => unbackedNumbers(line, facts.text).length > 0 || statesEmailFigure(line);
  let report = (await ask(prompt)).trim();
  if (report && report.split('\n').some(wrong)) {
    const bad = report.split('\n').filter(wrong).join('\n');
    report = (await ask(`${prompt}\n\nThese lines of your last draft hold an email figure or a number that is missing from the GHL facts:\n${bad}\nWrite it again, describing emails in words and copying every other number from the facts.`)).trim();
  }
  const kept = report.split('\n').filter(line => !wrong(line));
  if (kept.length < report.split('\n').length) {
    report = `${kept.join('\n').trim()}\n\nA point was removed because the app could not match its number to GHL.`;
  }
  if (!report) return { report: '', problems: facts.problems };

  const numbers = facts.emailLines.length ? facts.emailLines.join('\n') : '- not available';
  report = `Email numbers from GHL (running totals, test sends included; percentages are out of delivered)\n${numbers}\n\n${report}`;

  const context = facts.totals.length ? JSON.stringify({ aiden_totals: { date: facts.asOf, rows: facts.totals } }) : undefined;
  return { report, context, problems: facts.problems };
}

// DeAnna's question to Aiden on a card: same facts, same number check.
export function aidenQuestionSystem(facts: AidenFacts, card: string): string {
  return `${AIDEN_ROLE}\n\nDeAnna is reviewing your work and has a question for you. Answer her directly and specifically, in your own voice.\n${NUMBER_RULES} An earlier message or card may hold numbers that came from somewhere else; the GHL facts are the ones that count.\n\n${facts.text}\n\nThe card she is looking at:\n${card}`;
}
