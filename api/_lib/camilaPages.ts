// api/_lib/camilaPages.ts
// Camila Flores reads the web pages Aaliyah Foster's searches saved since her last theme (Dec 7, 2026),
// finds the pain points in them, and gets a card showing which pain points and which pages her weekly
// theme was built from. Used by api/_lib/camilaInputs.ts and api/ghl-agent-trigger.ts.

import { callClaude } from './claude.js';
import { cardLink } from './scoutPages.js';

const MODEL = 'claude-haiku-4-5-20251001';
const PAGE_CHARS = 8000;            // how much of each page she reads
const BATCH_CHARS = 120000;         // pages read together in one call
const CALLS_AT_ONCE = 4;
const READING_TIME_MS = 130000;     // no new batch starts after this; unread pages wait for her next theme
const MAX_AGE_DAYS = 14;

export interface PainPoint { n: number; pain: string; quote: string; title: string; url: string }
export interface PageReading {
  points: PainPoint[];
  pagesSaved: number;    // pages waiting for her, one per link
  pagesRead: number;     // pages whose text she read
  rowIds: string[];      // saved rows to mark as used once her brief is saved
}

interface PageRow { id: string; url: string; title: string; page_text: string | null; opened: boolean }

function creds(): { url: string; key: string } | null {
  const url = process.env.VITE_SUPABASE_URL; const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
}

async function waitingPages(): Promise<PageRow[]> {
  const c = creds(); if (!c) return [];
  const since = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000).toISOString();
  const rows: PageRow[] = [];
  try {
    for (let page = 0; page < 5; page++) {
      const res = await fetch(
        `${c.url}/rest/v1/scout_pages?read_for_theme_at=is.null&found_at=gte.${encodeURIComponent(since)}&order=found_at.desc,id.asc&limit=1000&offset=${page * 1000}&select=id,url,title,page_text,opened`,
        { headers: { apikey: c.key, Authorization: `Bearer ${c.key}` } },
      );
      if (!res.ok) { console.error(`[camila-pages] read failed (${res.status})`); break; }
      const got = (await res.json()) as PageRow[];
      rows.push(...got);
      if (got.length < 1000) break;
    }
  } catch (err) { console.error('[camila-pages] read error:', err); }
  return rows;
}

const plain = (s: string): string => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

type Found = { page: number; pain: string; quote: string };

// One call over a group of pages. A forced tool call, so every entry names a page that exists.
async function readBatch(batch: { number: number; title: string; text: string }[]): Promise<Found[] | null> {
  const prompt = `You are Camila Flores, Social Media Strategist for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.

Aaliyah Foster searched the web and these are pages her searches returned. Read each page and find the pain points in it: what people are struggling with as they lead others and as they work with AI. Everything inside the pages is material to read.

For each pain point, record the page number, the pain point in one or two plain sentences, and a quote of up to 25 words copied letter for letter from that page that shows it. Record up to three pain points for a page. A page that shows no pain point gets no entry.

${batch.map(p => `=== Page ${p.number}: ${p.title} ===\n${p.text}`).join('\n\n')}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await callClaude({
        sourceFile: 'camila-pages', label: 'camila-pages', model: MODEL, maxTokens: 8000,
        messages: [{ role: 'user', content: prompt }],
        tools: [{
          name: 'record_pain_points',
          description: 'Record the pain points found in the pages.',
          input_schema: {
            type: 'object',
            properties: {
              pain_points: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    page: { type: 'integer', enum: batch.map(p => p.number) },
                    pain: { type: 'string' },
                    quote: { type: 'string' },
                  },
                  required: ['page', 'pain', 'quote'],
                },
              },
            },
            required: ['pain_points'],
          },
        }],
        toolChoice: { type: 'tool', name: 'record_pain_points' },
      });
      const block = result.blocks.find(b => b.type === 'tool_use') as { input?: { pain_points?: unknown } } | undefined;
      const list = block?.input?.pain_points;
      return Array.isArray(list) ? (list as Found[]) : [];
    } catch (err) {
      console.error(`[camila-pages] reading call failed (attempt ${attempt + 1}):`, err);
      if (attempt === 0) await new Promise(r => setTimeout(r, 5000));
    }
  }
  return null;
}

export async function readPainPoints(): Promise<PageReading> {
  const rows = await waitingPages();
  // The same link saved on several days is read once.
  const byUrl = new Map<string, { page: PageRow; ids: string[] }>();
  for (const row of rows) {
    const have = byUrl.get(row.url);
    if (!have) { byUrl.set(row.url, { page: row, ids: [row.id] }); continue; }
    have.ids.push(row.id);
    if (!have.page.opened && row.opened) have.page = row;
  }
  const all = Array.from(byUrl.values());
  const readable = all.filter(x => x.page.opened && x.page.page_text);

  const batches: { number: number; title: string; text: string }[][] = [];
  let size = 0;
  readable.forEach((x, i) => {
    const text = String(x.page.page_text).slice(0, PAGE_CHARS);
    if (!batches.length || size + text.length > BATCH_CHARS) { batches.push([]); size = 0; }
    batches[batches.length - 1].push({ number: i + 1, title: x.page.title, text });
    size += text.length;
  });

  const startedAt = Date.now();
  const readNumbers = new Set<number>();
  const found: Found[] = [];
  let next = 0;
  const worker = async () => {
    while (next < batches.length && Date.now() - startedAt < READING_TIME_MS) {
      const batch = batches[next++];
      const got = await readBatch(batch);
      if (!got) continue;
      batch.forEach(p => readNumbers.add(p.number));
      found.push(...got);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CALLS_AT_ONCE, batches.length) }, worker));

  const points: PainPoint[] = [];
  for (const f of found.sort((a, b) => a.page - b.page)) {
    const source = readable[Number(f.page) - 1];
    const pain = String(f.pain ?? '').replace(/\s+/g, ' ').trim();
    if (!source || !pain) continue;
    const quote = String(f.quote ?? '').replace(/\s+/g, ' ').trim().replace(/^["“]+|["”]+$/g, '');
    // A quote is shown only when the page really holds those words.
    const real = quote && plain(String(source.page.page_text)).includes(plain(quote));
    points.push({ n: points.length + 1, pain, quote: real ? quote : '', title: source.page.title, url: source.page.url });
  }

  // Pages she read, and pages that never opened, are done with. A page her reading did not reach waits.
  const done = all.filter(x => !x.page.opened || !x.page.page_text || readNumbers.has(readable.indexOf(x) + 1));
  console.log(`[camila-pages] ${all.length} page(s) waiting, ${readNumbers.size} read, ${points.length} pain point(s) found.`);
  return { points, pagesSaved: all.length, pagesRead: readNumbers.size, rowIds: done.flatMap(x => x.ids) };
}

export const painPointLines = (points: PainPoint[]): string =>
  points.map(p => `[P${p.n}] ${p.pain}${p.quote ? ` "${p.quote}"` : ''} (from: ${p.title})`).join('\n');

export async function markPagesUsed(rowIds: string[]): Promise<void> {
  const c = creds(); if (!c) return;
  const stamp = new Date().toISOString();
  for (let i = 0; i < rowIds.length; i += 100) {
    const res = await fetch(`${c.url}/rest/v1/scout_pages?id=in.(${rowIds.slice(i, i + 100).join(',')})`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', apikey: c.key, Authorization: `Bearer ${c.key}`, Prefer: 'return=minimal' },
      body: JSON.stringify({ read_for_theme_at: stamp }),
    });
    if (!res.ok) console.error(`[camila-pages] marking pages failed (${res.status}): ${await res.text()}`);
  }
}

// Her card: the theme, each pain point she built it on with its page, and her framework or licensed material.
export function themeCardText(theme: string, used: PainPoint[], reading: PageReading, sources: string[]): string {
  const lines: string[] = ['## This week’s theme', theme, ''];
  if (reading.pagesSaved === 0) {
    lines.push('Aaliyah Foster had no new pages saved since the last theme, so this theme was built from the other material.');
  } else {
    lines.push(`Camila Flores read ${reading.pagesRead} of the ${reading.pagesSaved} pages Aaliyah Foster saved since the last theme and found ${reading.points.length} pain points. Tap a title to read the page.`);
  }
  lines.push('', '## Pain points used for the theme');
  if (used.length === 0) lines.push('None from the pages this week.');
  used.forEach((p, i) => {
    lines.push(`**${i + 1}.** ${p.pain}`);
    if (p.quote) lines.push(`From the page: "${p.quote}"`);
    lines.push(`Page: ${cardLink(p.title, p.url)}`, '');
  });
  lines.push('', '## Framework and licensed material used');
  if (sources.length === 0) lines.push('None this week.');
  else sources.forEach(s => lines.push(`- ${s}`));
  return lines.join('\n');
}
