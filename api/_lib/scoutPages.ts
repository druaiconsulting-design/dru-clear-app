// api/_lib/scoutPages.ts
// The web pages Aaliyah Foster's searches return (Dec 7, 2026).
//
// Every page her searches bring back is saved in the scout_pages table with its title, link, search words
// and page text, and she gets a card in the Intelligence Hub listing them, so DeAnna can open each one.
// Camila Flores reads the saved pages when she picks the week's theme (api/_lib/camilaPages.ts).
// Only the server can reach scout_pages.

export interface FoundPage { query: string; title: string; url: string }
export interface ReadPage extends FoundPage { pageText: string; opened: boolean }

type Block = { type: string; [key: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any

const PAGE_TEXT_CHARS = 20000;       // each saved page is cut here
const PAGE_BYTES = 1_500_000;        // the most of a web page that is read
const MIN_TEXT_CHARS = 400;          // less than this means the page did not give its text
const OPEN_TIMEOUT_MS = 10000;
const OPEN_AT_ONCE = 10;

function creds(): { url: string; key: string } | null {
  const url = process.env.VITE_SUPABASE_URL; const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
}

// ─── What the searches returned ───────────────────────────────────────────────────────────

export function pagesFromSearch(blocks: Block[]): { queries: string[]; pages: FoundPage[] } {
  const searches = blocks.filter(b => b.type === 'server_tool_use' && b.name === 'web_search');
  const queryById = new Map<string, string>(searches.map(b => [String(b.id), String(b.input?.query ?? '')]));
  const seen = new Set<string>();
  const pages: FoundPage[] = [];
  for (const block of blocks) {
    // A failed search carries an error object here in place of a list.
    if (block.type !== 'web_search_tool_result' || !Array.isArray(block.content)) continue;
    const query = queryById.get(String(block.tool_use_id)) ?? '';
    for (const r of block.content) {
      const url = String(r?.url ?? '').trim();
      if (!url || seen.has(url)) continue;
      seen.add(url);
      pages.push({ query, title: String(r?.title ?? '').replace(/\s+/g, ' ').trim() || url, url });
    }
  }
  return { queries: searches.map(b => String(b.input?.query ?? '')), pages };
}

// ─── Opening each page ────────────────────────────────────────────────────────────────────

function isPublicWebAddress(address: string): boolean {
  try {
    const u = new URL(address);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (!host.includes('.') || host.includes(':') || /^[\d.]+$/.test(host)) return false;
    return !/\.(local|internal|localhost)$/.test(host);
  } catch { return false; }
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘',
  rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…', trade: '™', copy: '©', reg: '®',
};

const decodeEntities = (s: string): string => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
  if (name[0] === '#') {
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  }
  return ENTITIES[name.toLowerCase()] ?? whole;
});

const stripTags = (html: string): string => decodeEntities(
  html.replace(/<\/(p|div|li|h[1-6]|tr|blockquote|section|article)\s*>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '),
).replace(/[ \t\r\f\v ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// The words of a web page, without its menus, scripts and styling. The article or main part is used
// when the page marks one with enough text in it.
export function htmlToText(html: string): string {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  for (const part of [/<article\b[\s\S]*<\/article>/i, /<main\b[\s\S]*<\/main>/i]) {
    const found = body.match(part)?.[0];
    if (found) {
      const text = stripTags(found);
      if (text.length >= 1500) return text;
    }
  }
  return stripTags(body.replace(/<head\b[\s\S]*?<\/head>/i, ' '));
}

// Keeps text the database accepts: no control characters and no half characters left by cutting.
const cleanForSaving = (s: string): string => s
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
  .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');

async function openPage(page: FoundPage): Promise<ReadPage> {
  const closed: ReadPage = { ...page, pageText: '', opened: false };
  if (!isPublicWebAddress(page.url)) return closed;
  try {
    const res = await fetch(page.url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; DRUAIConsulting/1.0; +https://druaiconsulting.com)',
        Accept: 'text/html,application/xhtml+xml,text/plain',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(OPEN_TIMEOUT_MS),
    });
    const kind = res.headers.get('content-type') ?? '';
    if (!res.ok || !/text\/html|application\/xhtml|text\/plain/i.test(kind)) return closed;
    const bytes = new Uint8Array(await res.arrayBuffer()).subarray(0, PAGE_BYTES);
    let decoder: TextDecoder;
    try { decoder = new TextDecoder(kind.match(/charset=["']?([\w-]+)/i)?.[1] ?? 'utf-8'); }
    catch { decoder = new TextDecoder(); }
    const raw = decoder.decode(bytes);
    const text = cleanForSaving((/text\/plain/i.test(kind) ? raw : htmlToText(raw)).slice(0, PAGE_TEXT_CHARS)).trim();
    return text.length >= MIN_TEXT_CHARS ? { ...page, pageText: text, opened: true } : closed;
  } catch { return closed; }
}

export async function openPages(pages: FoundPage[]): Promise<ReadPage[]> {
  const out: ReadPage[] = new Array(pages.length);
  let next = 0;
  const worker = async () => {
    while (next < pages.length) {
      const i = next++;
      out[i] = await openPage(pages[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(OPEN_AT_ONCE, pages.length) }, worker));
  return out;
}

export async function savePages(pages: ReadPage[]): Promise<boolean> {
  const c = creds();
  if (!c) return false;
  if (pages.length === 0) return true;
  const res = await fetch(`${c.url}/rest/v1/scout_pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: c.key, Authorization: `Bearer ${c.key}`, Prefer: 'return=minimal' },
    body: JSON.stringify(pages.map(p => ({
      search_query: cleanForSaving(p.query), title: cleanForSaving(p.title), url: p.url, page_text: p.pageText || null, opened: p.opened,
    }))),
  });
  if (!res.ok) console.error(`[scout-pages] save failed (${res.status}): ${await res.text()}`);
  return res.ok;
}

// ─── Her card ─────────────────────────────────────────────────────────────────────────────

// A title and address the card can show as a link that can be tapped.
export const cardLink = (title: string, url: string): string =>
  `[${title.replace(/\[/g, '(').replace(/\]/g, ')').replace(/\*\*/g, '')}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20')})`;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function pagesCardText(queries: string[], pages: ReadPage[], saved: boolean): string {
  const opened = pages.filter(p => p.opened).length;
  const lines: string[] = [
    `${plural(queries.length, 'search', 'searches')} returned ${plural(pages.length, 'page', 'pages')}. ${opened} could be opened and read. Tap a title to read the page.`,
  ];
  if (!saved) lines.push('', 'These pages could not be saved for Camila Flores to read.');
  queries.forEach((query, i) => {
    lines.push('', `## Search ${i + 1}: ${query}`);
    // The same words searched twice share one list, shown under the first.
    const mine = queries.indexOf(query) === i ? pages.filter(p => p.query === query) : [];
    if (mine.length === 0) lines.push('No new pages came back.');
    else mine.forEach(p => lines.push(`- ${cardLink(p.title, p.url)}${p.opened ? '' : ' (could not be opened)'}`));
  });
  return lines.join('\n');
}
