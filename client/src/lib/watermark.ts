// The DRU AI Consulting watermark on films made in the browser: which logo, which corner, and the Automatic pick.
// Automatic looks at the chosen corner at several points in the finished film: a dark background gets the
// white logo, a light background gets the gold logo, and one logo stays on for the whole video.

export type LogoChoice = "auto" | "white" | "gold" | "none";
export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export interface WatermarkChoice { logo: LogoChoice; corner: Corner }

export const DEFAULT_WATERMARK: WatermarkChoice = { logo: "auto", corner: "top-right" };

export const LOGO_CHOICES: [LogoChoice, string][] = [["auto", "Automatic"], ["white", "White logo"], ["gold", "Gold logo"], ["none", "None"]];
export const CORNERS: [Corner, string][] = [["top-left", "Top left"], ["top-right", "Top right"], ["bottom-left", "Bottom left"], ["bottom-right", "Bottom right"]];

export const LOGO_URL: Record<"white" | "gold", string> = {
  white: "/watermarks/dru-ai-consulting-white-watermark.png",
  gold: "/watermarks/dru-ai-consulting-gold-watermark.png",
};

const WIDTH_SHARE = 0.28;     // logo width, as a share of the video's short side
const MARGIN_SHARE = 0.035;   // space from the edges, as a share of the short side
const HEIGHT_PER_WIDTH = 0.5; // both logo files are twice as wide as they are tall
export const OPACITY = 0.85;  // slightly see-through
export const LIGHT_FROM = 150; // average brightness (0 to 255) from which a background counts as light
export const SAMPLES = 9;      // points in the film that Automatic looks at

export function logoBox(corner: Corner, W: number, H: number): { x: number; y: number; w: number; h: number } {
  const short = Math.min(W, H);
  const w = Math.round(short * WIDTH_SHARE), h = Math.round(w * HEIGHT_PER_WIDTH), m = Math.round(short * MARGIN_SHARE);
  return { x: corner.endsWith("left") ? m : W - w - m, y: corner.startsWith("top") ? m : H - h - m, w, h };
}

// Average brightness of red, green, blue, alpha pixel data.
export function brightness(pixels: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 4) sum += 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
  return sum / (pixels.length / 4 || 1);
}

// Each point in the film votes light or dark; the logo that reads better at most points wins.
export function pickLogo(samples: number[]): "white" | "gold" {
  const light = samples.filter(s => s >= LIGHT_FROM).length;
  return light * 2 > samples.length ? "gold" : "white";
}

export function watermarkNote(logo: "white" | "gold", choice: WatermarkChoice): string {
  const corner = (CORNERS.find(c => c[0] === choice.corner)?.[1] || "").toLowerCase();
  return `Watermark: ${logo} logo, ${corner}${choice.logo === "auto" ? " (picked automatically)" : ""}.`;
}
