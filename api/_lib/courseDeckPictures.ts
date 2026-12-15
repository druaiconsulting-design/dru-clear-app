// api/_lib/courseDeckPictures.ts
// Pictures for the slides of a lesson's deck. DeAnna picks which slides get one on Theo's deck card:
// the Hub makes it from the slide's title and words, or she uploads her own. Pictures sit in the
// private course-decks folder, one file per slide: <lesson id>/slide-<number>.<jpg|png|webp>. A picture is tied
// to the slide's number. Build PDF reads them from there.

import type { SupabaseClient } from '@supabase/supabase-js';
import { parseDeck, normalizeLayout, normalizePosition } from './courseDeckPdf.js';
import type { Deck, DeckSlide } from './courseDeckPdf.js';

export const DECK_BUCKET = 'course-decks';
const COURSE_ID = 'confusion_to_confidence';
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

export type DeckCard = {
  cardText: string;
  deck: Deck;
  moduleNumber: number;
  lessonNumber: number;
  lesson: { id: string; title: string; resources: any };
};

// Finds Theo's deck card, reads its deck script (DeAnna's edited version when she edited it) and the lesson it belongs to.
export async function loadDeckCard(sb: SupabaseClient, approvalId: string): Promise<{ ok: true; card: DeckCard } | { ok: false; status: number; error: string }> {
  const { data: card, error } = await sb.from('approvals').select('id, agent_name, trigger_type, output, edited_output').eq('id', approvalId).maybeSingle();
  if (error || !card) return { ok: false, status: 404, error: 'That card could not be found.' };
  const m = String(card.trigger_type || '').match(/^course_deck M(\d+) L(\d+) — (.+)$/);
  if (card.agent_name !== 'Theo Nguyen' || !m) return { ok: false, status: 400, error: "This card is not one of Theo's lesson decks." };
  const cardText = String(card.edited_output || card.output || '').trim();
  if (!cardText) return { ok: false, status: 422, error: 'The deck script on this card is empty.' };
  let deck: Deck;
  try { deck = parseDeck(cardText); } catch (e) { return { ok: false, status: 422, error: (e as Error).message }; }
  const moduleNumber = Number(m[1]);
  const lessonNumber = Number(m[2]);
  const { data: mod } = await sb.from('course_modules').select('id').eq('course_id', COURSE_ID).eq('module_number', moduleNumber).maybeSingle();
  if (!mod) return { ok: false, status: 404, error: `Module ${moduleNumber} was not found in the course records.` };
  const { data: lesson } = await sb.from('course_lessons').select('id, title, resources').eq('module_id', mod.id).eq('lesson_number', lessonNumber).maybeSingle();
  if (!lesson) return { ok: false, status: 404, error: `Module ${moduleNumber} Lesson ${lessonNumber} was not found in the course records.` };
  return { ok: true, card: { cardText, deck, moduleNumber, lessonNumber, lesson } };
}

// Reads the newest copy of a saved file. Storage keeps a quick-access copy of a file for up to an hour, so a plain
// download can hand back what was there before the last save. A one-time address skips that copy.
// Gives null when the file does not exist, and stops with an error when it exists and cannot be read, so a save
// never starts from an empty list by mistake.
async function readNewest(sb: SupabaseClient, path: string): Promise<Response | null> {
  const { data, error } = await sb.storage.from(DECK_BUCKET).createSignedUrl(path, 60);
  if (error && /not.?found/i.test(error.message)) return null;
  if (error || !data) throw new Error(`A saved slide file could not be read: ${error?.message || path}`);
  const res = await fetch(`${data.signedUrl}&cacheNonce=${Date.now()}-${Math.random().toString(36).slice(2)}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`A saved slide file could not be read (${res.status}). Try again.`);
  return res;
}

// The request the Hub sends for a slide's picture (DeAnna's wording, Dec 14, 2026): the slide's title and words,
// in the editorial illustration style she chose. The last line shapes the picture for the space it goes in.
export function pictureRequest(slide: DeckSlide, wide: boolean): string {
  const words = slide.lines.map(l => l.replace(/^(left|right)\s*:\s*/i, '').replace(/[\s.;]+$/, '')).filter(Boolean).join('; ');
  return [
    `An editorial illustration about ${slide.title}${words ? `: ${words}` : ''}.`,
    'A rich, layered scene with symbolic objects that show this idea in its own way. Deep navy background, warm glowing light and strong contrast. Colors: navy #0A2342, gold #D4AF37 and magenta #C2185B. The scene is pure imagery, and the slide carries all the words.',
    wide
      ? 'The frame is a very wide banner, and the scene spreads across its full width.'
      : 'The subject sits in the middle of a tall portrait frame.',
  ].join('\n');
}

export const picturePrefix = (lessonId: string, slide: number) => `${lessonId}/slide-${slide}.`;

// The stored pictures for a lesson, by slide number.
export async function listPictures(sb: SupabaseClient, lessonId: string): Promise<Map<number, { path: string; mime: string }>> {
  const out = new Map<number, { path: string; mime: string }>();
  const { data } = await sb.storage.from(DECK_BUCKET).list(lessonId, { limit: 200 });
  for (const f of data ?? []) {
    const m = f.name.match(/^slide-(\d+)\.(jpg|png|webp)$/);
    if (m) out.set(Number(m[1]), { path: `${lessonId}/${f.name}`, mime: MIME[m[2]] });
  }
  return out;
}

// Saves a picture for a slide, replacing any earlier one for that slide.
export async function savePicture(sb: SupabaseClient, lessonId: string, slide: number, bytes: Buffer, mime: string): Promise<string> {
  const ext = EXT[mime];
  if (!ext) throw new Error('Use a JPG, PNG or WebP picture.');
  const existing = await listPictures(sb, lessonId);
  const old = existing.get(slide);
  const path = `${picturePrefix(lessonId, slide)}${ext}`;
  if (old && old.path !== path) await sb.storage.from(DECK_BUCKET).remove([old.path]);
  const { error } = await sb.storage.from(DECK_BUCKET).upload(path, bytes, { contentType: mime, upsert: true });
  if (error) throw new Error(`The picture could not be saved: ${error.message}`);
  return path;
}

export async function removePicture(sb: SupabaseClient, lessonId: string, slide: number): Promise<void> {
  const old = (await listPictures(sb, lessonId)).get(slide);
  if (old) await sb.storage.from(DECK_BUCKET).remove([old.path]);
}

// The lesson's pictures as data links, for Build PDF to lay onto the slides.
export async function loadPictureDataUrls(sb: SupabaseClient, lessonId: string, validSlides: Set<number>): Promise<Record<number, string>> {
  const out: Record<number, string> = {};
  for (const [slide, f] of await listPictures(sb, lessonId)) {
    if (!validSlides.has(slide)) continue;
    const data = await readNewest(sb, f.path);
    if (!data) continue;
    out[slide] = `data:${f.mime};base64,${Buffer.from(await data.arrayBuffer()).toString('base64')}`;
  }
  return out;
}

// DeAnna's layout choices for a lesson's slides, by slide number. A slide that has no entry uses the layout Theo wrote.
// They are kept in one small file beside the pictures: <lesson id>/layouts.json.
export async function loadLayouts(sb: SupabaseClient, lessonId: string): Promise<Record<number, string>> {
  const data = await readNewest(sb, `${lessonId}/layouts.json`);
  if (!data) return {};
  try {
    const raw = JSON.parse(await data.text());
    const out: Record<number, string> = {};
    for (const [k, v] of Object.entries(raw ?? {})) {
      const id = normalizeLayout(String(v));
      if (id && Number.isInteger(Number(k))) out[Number(k)] = id;
    }
    return out;
  } catch { return {}; }
}

// Saves one slide's layout. An empty layout takes DeAnna's choice away, so the slide goes back to Theo's.
export async function saveLayout(sb: SupabaseClient, lessonId: string, slide: number, layout: string): Promise<void> {
  const cur = await loadLayouts(sb, lessonId);
  const id = normalizeLayout(layout);
  if (id) cur[slide] = id; else delete cur[slide];
  const { error } = await sb.storage.from(DECK_BUCKET).upload(`${lessonId}/layouts.json`, Buffer.from(JSON.stringify(cur)), { contentType: 'application/json', upsert: true });
  if (error) throw new Error(`The layout could not be saved: ${error.message}`);
}

// DeAnna's picture positions for a lesson's slides, by slide number. A slide that has no entry has its picture on the right.
// They are kept in one small file beside the pictures: <lesson id>/positions.json.
export async function loadPositions(sb: SupabaseClient, lessonId: string): Promise<Record<number, string>> {
  const data = await readNewest(sb, `${lessonId}/positions.json`);
  if (!data) return {};
  try {
    const raw = JSON.parse(await data.text());
    const out: Record<number, string> = {};
    for (const [k, v] of Object.entries(raw ?? {})) {
      const id = normalizePosition(String(v));
      if (id && Number.isInteger(Number(k))) out[Number(k)] = id;
    }
    return out;
  } catch { return {}; }
}

// Saves one slide's picture position. Right is where every slide starts, so choosing it clears the entry.
export async function savePosition(sb: SupabaseClient, lessonId: string, slide: number, position: string): Promise<void> {
  const cur = await loadPositions(sb, lessonId);
  const id = normalizePosition(position);
  if (id && id !== 'right') cur[slide] = id; else delete cur[slide];
  const { error } = await sb.storage.from(DECK_BUCKET).upload(`${lessonId}/positions.json`, Buffer.from(JSON.stringify(cur)), { contentType: 'application/json', upsert: true });
  if (error) throw new Error(`The picture position could not be saved: ${error.message}`);
}

// How each picture sits in its space, by slide number. A slide that has no entry shows the whole picture; 'fill'
// covers the space edge to edge and trims what hangs over. Kept beside the pictures: <lesson id>/fits.json.
export async function loadFits(sb: SupabaseClient, lessonId: string): Promise<Record<number, string>> {
  const data = await readNewest(sb, `${lessonId}/fits.json`);
  if (!data) return {};
  try {
    const raw = JSON.parse(await data.text());
    const out: Record<number, string> = {};
    for (const [k, v] of Object.entries(raw ?? {})) if (v === 'fill' && Number.isInteger(Number(k))) out[Number(k)] = 'fill';
    return out;
  } catch { return {}; }
}

export async function saveFit(sb: SupabaseClient, lessonId: string, slide: number, fit: string): Promise<void> {
  const cur = await loadFits(sb, lessonId);
  if (fit === 'fill') cur[slide] = 'fill'; else delete cur[slide];
  const { error } = await sb.storage.from(DECK_BUCKET).upload(`${lessonId}/fits.json`, Buffer.from(JSON.stringify(cur)), { contentType: 'application/json', upsert: true });
  if (error) throw new Error(`The picture fit could not be saved: ${error.message}`);
}
