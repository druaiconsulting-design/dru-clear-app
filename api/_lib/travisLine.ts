// DRU AI Leadership Ecosystem — api/_lib/travisLine.ts
// What Send to Travis and Travis's Videos share. Files that start with an underscore are not served as routes.
// Keep the price, speaking pace and daily limit in step with api/travis-render.ts in the members app,
// which does the actual sending.

export const HEYGEN_ENGINE = 'heygen-avatar-6-turbo'
export const HEYGEN_RESOLUTION = '1080p'
export const COST_PER_SECOND = 0.05   // HeyGen's listed Avatar 6 Turbo price at 1080p
export const WORDS_PER_SECOND = 2.3   // average speaking pace, used to estimate length from the script
export const DAILY_LIMIT = 10
export const MOVEMENT_MAX = 1200

export const cents = (n: number) => Math.round(n * 100) / 100

// Studio agents may end a card with a JSON block:
// { "treatment": "...", "heygen_movement": "...", "higgsfield_direction": "...", "render_settings": {...}, "captions": ... }
const BLOCK_KEYS = ['treatment', 'heygen_movement', 'higgsfield_direction', 'render_settings', 'captions']

export function parseCard(raw: string): { script: string; treatment: string; heygenMovement: string; higgsfieldDirection: string; settings: Record<string, any> } {
  let script = raw ?? ''
  let treatment = ''
  let heygenMovement = ''
  let higgsfieldDirection = ''
  let settings: Record<string, any> = {}
  const match = script.match(/\{[\s\S]*\}\s*$/)
  if (match) {
    try {
      const parsed = JSON.parse(match[0])
      if (parsed && BLOCK_KEYS.some(k => k in parsed)) {
        if (typeof parsed.treatment === 'string') treatment = parsed.treatment.trim()
        if (typeof parsed.heygen_movement === 'string') heygenMovement = parsed.heygen_movement.trim()
        if (typeof parsed.higgsfield_direction === 'string') higgsfieldDirection = parsed.higgsfield_direction.trim()
        if (parsed.render_settings && typeof parsed.render_settings === 'object') settings = parsed.render_settings
        script = script.slice(0, match.index).trim()
      }
    } catch { /* not a creative block — the whole text is the script */ }
  }
  return { script, treatment, heygenMovement, higgsfieldDirection, settings }
}

export function estimateRender(script: string, speed?: unknown): { seconds: number; cost: number } {
  const words = script.trim().split(/\s+/).filter(Boolean).length
  const pace = Number(speed) > 0 ? Number(speed) : 1
  const seconds = words / WORDS_PER_SECOND / pace
  return { seconds, cost: cents(seconds * COST_PER_SECOND) }
}

export function lengthText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  return s < 60 ? `${s} seconds` : `${Math.floor(s / 60)} min ${s % 60} s`
}

export function tooLong(seconds: number, cost: number): string {
  return `This script runs about ${lengthText(seconds)}, about $${cost.toFixed(2)}. The $${DAILY_LIMIT.toFixed(2)} daily limit fits about ${lengthText(DAILY_LIMIT / COST_PER_SECOND)}. Shorten it or split it into two cards.`
}
