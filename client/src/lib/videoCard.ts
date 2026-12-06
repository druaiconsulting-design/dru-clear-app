// A video script card is the spoken script followed by a JSON block:
// { "treatment", "heygen_movement", "higgsfield_direction", "captions", "render_settings" }.
// This reads that text into its labeled parts and writes it back. api/_lib/travisLine.ts reads the same block.

export const MOVEMENT_MAX = 1200;
export const HEYGEN_MOVEMENT_FORMAT = 'A sentence for the overall manner, then On "exact words from the script", a short physical action.';
export const characterCount = (text: string, max = MOVEMENT_MAX) => `${text.length.toLocaleString()} / ${max.toLocaleString()} characters`;

export interface VideoCard {
  script: string;
  heygen: string;
  higgsfield: string;
  notes: string;
  captions: string[] | null;
  other: Record<string, unknown>;
}

const BLOCK_KEYS = ["treatment", "heygen_movement", "higgsfield_direction", "render_settings", "captions"];
const text = (v: unknown) => (typeof v === "string" ? v : "");

export function readVideoCard(raw: string): VideoCard {
  const whole: VideoCard = { script: (raw ?? "").trim(), heygen: "", higgsfield: "", notes: "", captions: null, other: {} };
  const match = (raw ?? "").match(/\{[\s\S]*\}\s*$/);
  if (!match) return whole;
  try {
    const parsed = JSON.parse(match[0]);
    if (!parsed || !BLOCK_KEYS.some(k => k in parsed)) return whole;
    const { treatment, heygen_movement, higgsfield_direction, captions, ...other } = parsed;
    return {
      script: raw.slice(0, match.index).trim(),
      heygen: text(heygen_movement),
      higgsfield: text(higgsfield_direction),
      notes: text(treatment),
      captions: Array.isArray(captions) ? captions.map(String) : typeof captions === "string" ? captions.split("\n") : null,
      other,
    };
  } catch {
    return whole;
  }
}

export function writeVideoCard(card: VideoCard): string {
  const block: Record<string, unknown> = {
    ...(card.notes.trim() ? { treatment: card.notes.trim() } : {}),
    ...(card.heygen.trim() ? { heygen_movement: card.heygen.trim() } : {}),
    ...(card.higgsfield.trim() ? { higgsfield_direction: card.higgsfield.trim() } : {}),
    ...(card.captions ? { captions: card.captions.map(c => c.trim()).filter(Boolean) } : {}),
    ...card.other,
  };
  return Object.keys(block).length ? `${card.script}\n${JSON.stringify(block, null, 2)}` : card.script;
}

export function videoCardParts(raw: string): { label: string; text: string }[] {
  const c = readVideoCard(raw);
  return [
    { label: "Script", text: c.script },
    { label: "HeyGen_movement", text: c.heygen },
    { label: "Higgsfield_direction", text: c.higgsfield },
    { label: "Wardrobe, lighting and graphics notes", text: c.notes },
    { label: "Captions", text: c.captions ? c.captions.join("\n") : "" },
  ].filter(p => p.text.trim());
}

// The card as plain labeled text, for downloads.
export const videoCardText = (raw: string) => videoCardParts(raw).map(p => `## ${p.label}\n\n${p.text}`).join("\n\n");
