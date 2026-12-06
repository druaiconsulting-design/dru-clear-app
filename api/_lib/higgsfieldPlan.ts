// DRU AI Leadership Ecosystem — api/_lib/higgsfieldPlan.ts
// The working-out for a Higgsfield video in Travis's Videos: how a script is split into clips, how long each
// clip is, what it is estimated to cost, and what Higgsfield is told. No network calls here.
// Files that start with an underscore are not served as routes.

import { WORDS_PER_SECOND } from './travisLine.js'

export const RESOLUTIONS = ['480p', '720p', '1080p'] as const
export type Resolution = (typeof RESOLUTIONS)[number]

// Estimated Seedance 2.5 reference-to-video rate per second of finished video, as shown to DeAnna with the plan.
export const USD_PER_SECOND: Record<Resolution, number> = { '480p': 0.2056, '720p': 0.4622, '1080p': 1.1372 }

// Higgsfield makes clips of 4 to 30 seconds, and takes up to 30 seconds of reference audio.
export const CLIP_MIN_SECONDS = 4
export const CLIP_MAX_SECONDS = 30
export const AUDIO_LIMIT_SECONDS = 29.5
export const PART_MAX_WORDS = 50
const SHORT_LAST_PART_WORDS = 12
const MERGED_MAX_WORDS = 56
export const MAX_PARTS = 12

export const resolutionOf = (v: unknown): Resolution => (RESOLUTIONS as readonly string[]).includes(String(v)) ? (v as Resolution) : '720p'
export const countWords = (t: string) => t.split(/\s+/).filter(Boolean).length
export const clipSeconds = (audioSeconds: number) =>
  Math.min(CLIP_MAX_SECONDS, Math.max(CLIP_MIN_SECONDS, Math.ceil(audioSeconds + 0.3)))
export const usdFor = (seconds: number, resolution: Resolution) => Math.round(seconds * USD_PER_SECOND[resolution] * 100) / 100

// Sentences first; a sentence too long for one clip is cut at its commas, and only then between words.
function pieces(script: string, maxWords: number): string[] {
  const sentences = script
    .split(/\n+|(?<=[.!?…]["'”’)\]]?)\s+/)
    .map(s => s.trim())
    .filter(Boolean)
  const out: string[] = []
  for (const sentence of sentences) {
    if (countWords(sentence) <= maxWords) { out.push(sentence); continue }
    for (const clause of sentence.split(/(?<=[,;:—])\s+/)) {
      const words = clause.split(/\s+/).filter(Boolean)
      for (let i = 0; i < words.length; i += maxWords) out.push(words.slice(i, i + maxWords).join(' '))
    }
  }
  return out
}

export function splitScript(script: string, maxWords = PART_MAX_WORDS, joinShortEnding = true): string[] {
  const parts: string[] = []
  let current = ''
  for (const piece of pieces(script, maxWords)) {
    if (current && countWords(current) + countWords(piece) > maxWords) { parts.push(current); current = piece }
    else current = current ? `${current} ${piece}` : piece
  }
  if (current) parts.push(current)
  // A very short ending joins the part before it, so there is no tiny last clip.
  if (joinShortEnding && parts.length > 1) {
    const last = parts[parts.length - 1], before = parts[parts.length - 2]
    if (countWords(last) < SHORT_LAST_PART_WORDS && countWords(before) + countWords(last) <= MERGED_MAX_WORDS) {
      parts.splice(parts.length - 2, 2, `${before} ${last}`)
    }
  }
  return parts
}

export function planFor(script: string, resolution: Resolution) {
  const parts = splitScript(script)
  const seconds = parts.reduce((n, p) => n + clipSeconds(countWords(p) / WORDS_PER_SECOND), 0)
  return { parts, seconds, estimate_usd: usdFor(seconds, resolution) }
}

// ElevenLabs sends bare sound samples (16-bit, one channel). A WAV header makes them a file Higgsfield accepts.
export const PCM_RATE = 24000
export const pcmSeconds = (pcm: Buffer, rate = PCM_RATE) => pcm.length / (rate * 2)
export function wavFromPcm(pcm: Buffer, rate = PCM_RATE): Buffer {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8)
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22)
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34)
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([h, pcm])
}

// References are written the way Higgsfield's own guide writes them.
export function referencePrompt(direction: string): string {
  const base = 'The video starts from <<<image_1>>>, with the same person, outfit, setting and light. <<<audio_1>>> is that person\'s voice; the lips sync exactly to it, and it is the only speech in the shot.'
  return direction.trim() ? `${base} ${direction.trim()}` : base
}
