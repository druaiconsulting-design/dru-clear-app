// The Watermark and Corner boxes, as the backends keep them. Files that start with an underscore are not served as routes.
// An empty result means the video gets no logo.

const LOGOS = ['auto', 'white', 'gold']
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right']

export function watermarkChoice(w: any): { logo: string; corner: string } | null {
  if (!w || !LOGOS.includes(w.logo)) return null
  return { logo: String(w.logo), corner: CORNERS.includes(w.corner) ? String(w.corner) : 'top-right' }
}
