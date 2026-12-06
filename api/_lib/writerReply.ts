// DRU AI Leadership Ecosystem — api/_lib/writerReply.ts
// Reads the reply of a video script writer. The reply is a JSON object, and a movement direction quotes words
// from the script (On "exact words", ...). When a writer leaves those inner quotes unmarked the reply is not
// strict JSON, so each known field is then read from its own place in the reply.
// Files that start with an underscore are not served as routes.

const KEYS = ['script', 'treatment', 'heygen_movement', 'higgsfield_direction', 'linkedin_caption', 'facebook_caption', 'instagram_caption', 'captions']

const lowerKeys = (o: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]))

const unescape = (s: string) =>
  s.replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (_, c: string) =>
    c.length > 1 ? String.fromCharCode(parseInt(c.slice(1), 16)) : c === 'n' ? '\n' : c === 't' ? ' ' : c === 'r' ? '' : c)

function readValue(segment: string): unknown {
  const s = segment.trim().replace(/,$/, '').trim()
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return unescape(s.slice(1, -1))
  if (s.startsWith('[') && s.endsWith(']')) {
    try { return JSON.parse(s) } catch { /* unmarked quotes inside a line */ }
    const inner = s.slice(1, -1).trim().replace(/,$/, '').trim()
    return inner.replace(/^"/, '').replace(/"$/, '').split(/"\s*,\s*"/).map(unescape)
  }
  return undefined // cut off before the end
}

export function readWriterReply(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{')
  if (start === -1) return null
  const text = raw.slice(start)
  const end = text.lastIndexOf('}')
  if (end > 0) {
    try {
      const parsed = JSON.parse(text.slice(0, end + 1))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return lowerKeys(parsed)
    } catch { /* read field by field below */ }
  }
  const marks = Array.from(text.matchAll(new RegExp(`[{,]\\s*"(${KEYS.join('|')})"\\s*:\\s*`, 'gi')))
  const out: Record<string, unknown> = {}
  marks.forEach((m, i) => {
    const from = (m.index as number) + m[0].length
    const to = i + 1 < marks.length ? (marks[i + 1].index as number) : end
    if (to <= from) return
    const value = readValue(text.slice(from, to))
    if (value !== undefined) out[m[1].toLowerCase()] = value
  })
  return Object.keys(out).length ? out : null
}

export const replyText = (v: unknown): string =>
  (typeof v === 'string' ? v : Array.isArray(v) ? v.map(x => String(x)).join(' ') : '').trim()
