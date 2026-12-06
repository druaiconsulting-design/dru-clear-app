// A video script card shown as labeled blocks, each with its own Copy button, and the same blocks as
// separate boxes while editing.
import { useState } from "react";
import { readVideoCard, writeVideoCard, videoCardParts, characterCount, HEYGEN_MOVEMENT_FORMAT, MOVEMENT_MAX } from "../lib/videoCard";

const heading = { fontFamily: "'Montserrat', sans-serif", fontSize: "0.58rem", fontWeight: 700, letterSpacing: "0.06em", color: "#0A2342" };
const body = { fontFamily: "'Inter', sans-serif", fontSize: "0.76rem", color: "#0A2342", lineHeight: 1.65, whiteSpace: "pre-wrap" as const, overflowWrap: "anywhere" as const, margin: "0.4rem 0 0" };
const note = { fontFamily: "'Inter', sans-serif", fontSize: "0.65rem", color: "rgba(10,35,66,0.55)", margin: "0.25rem 0 0", overflowWrap: "anywhere" as const };

export function CopyButton({ text, what }: { text: string; what: string }) {
  const [state, setState] = useState<"" | "done" | "failed">("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setState("done"); }
    catch { setState("failed"); }
    setTimeout(() => setState(""), 2000);
  };
  return (
    <button type="button" onClick={copy} aria-label={`Copy ${what}`} style={{ fontFamily: "'Montserrat', sans-serif", fontSize: "0.58rem", fontWeight: 700, padding: "0.3rem 0.75rem", borderRadius: 6, cursor: "pointer", border: "1px solid rgba(212,175,55,0.6)", background: "#FFFFFF", color: state === "failed" ? "#C2185B" : "#0A2342", flexShrink: 0 }}>
      {state === "done" ? "✓ Copied" : state === "failed" ? "Copy failed" : "Copy"}
    </button>
  );
}

export function VideoScriptBlocks({ raw }: { raw: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
      {videoCardParts(raw).map(p => (
        <div key={p.label} style={{ border: "1px solid rgba(10,35,66,0.12)", borderRadius: 8, padding: "0.6rem 0.75rem", background: "#FAFAF8" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <span style={heading}>{p.label}</span>
            <CopyButton text={p.text} what={p.label} />
          </div>
          <p style={body}>{p.text}</p>
          {p.label === "HeyGen_movement" && <p style={note}>{characterCount(p.text)}{p.text.length > MOVEMENT_MAX ? " · HeyGen takes up to 1,200, so shorten it before sending." : ""}</p>}
        </div>
      ))}
    </div>
  );
}

// `value` is the card text as it is saved. Each box edits one part, and the whole text is handed back.
export function VideoScriptEditor({ id, value, captionsCard, onChange }: { id?: string; value: string; captionsCard: boolean; onChange: (raw: string) => void }) {
  const [card] = useState(() => readVideoCard(value));
  const [parts, setParts] = useState(() => ({
    script: card.script, heygen: card.heygen, higgsfield: card.higgsfield, notes: card.notes,
    captions: card.captions ? card.captions.join("\n") : "",
  }));

  const set = (key: keyof typeof parts, v: string) => {
    const next = { ...parts, [key]: v };
    setParts(next);
    onChange(writeVideoCard({
      script: next.script, heygen: next.heygen, higgsfield: next.higgsfield, notes: next.notes,
      captions: card.captions || next.captions.trim() ? next.captions.split("\n") : null,
      other: card.other,
    }));
  };

  const box = (key: keyof typeof parts, label: string, height: string, placeholder = "") => (
    <label style={{ ...heading, display: "block" }}>{label}
      <textarea value={parts[key]} placeholder={placeholder} onChange={e => set(key, e.target.value)}
        style={{ display: "block", width: "100%", height, marginTop: "0.3rem", background: "#FFFFFF", border: "1px solid rgba(212,175,55,0.4)", borderRadius: 6, color: "#0A2342", fontFamily: "'Inter', sans-serif", fontSize: "0.75rem", fontWeight: 400, letterSpacing: "normal", padding: "0.5rem", lineHeight: 1.6, resize: "vertical", boxSizing: "border-box", outline: "none" }} />
    </label>
  );

  return (
    <div id={id} style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
      {box("script", "Script", "34vh")}
      <div>
        {box("heygen", "HeyGen_movement", "18vh", HEYGEN_MOVEMENT_FORMAT)}
        <p style={{ ...note, color: parts.heygen.length > MOVEMENT_MAX ? "#C2185B" : note.color }}>{characterCount(parts.heygen)}</p>
      </div>
      {box("higgsfield", "Higgsfield_direction", "14vh")}
      {(!captionsCard || card.notes) && box("notes", "Wardrobe, lighting and graphics notes", "10vh")}
      {(captionsCard || card.captions) && box("captions", "Captions (one line each)", "24vh")}
    </div>
  );
}
