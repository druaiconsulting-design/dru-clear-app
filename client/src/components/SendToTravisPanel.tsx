// Send to Travis (Dec 5, 2026): the face, voice, movement and watermark choices for one video script card.
// Nothing is picked ahead of time and nothing is saved to a team member. The Movement box starts with
// the card's HeyGen_movement when there is one.
import { useEffect, useState } from "react";
import { callApi } from "../lib/adminApi";
import { HEYGEN_MOVEMENT_FORMAT, characterCount } from "../lib/videoCard";
import WatermarkBoxes from "./WatermarkBoxes";
import { DEFAULT_WATERMARK, type WatermarkChoice } from "../lib/watermark";

interface Face { key: string; name: string; group: "twin" | "looks" | "team"; photo_url: string | null; note?: string }
interface CardInfo {
  movement: string; movement_max: number; limit: number;
  seconds: number; cost: number; too_long: string | null;
  heygen_seconds: number; heygen_cost: number; heygen_too_long: string | null;
}
interface SavedVoice { id: string; label: string; preview_url: string | null }
interface ElevenVoice { voice_id: string; name: string; category: string | null; preview_url?: string | null; description?: string | null }

export interface TravisChoice { face: string; voice_source: "heygen" | "elevenlabs"; voice_id: string; voice_name: string; movement: string; watermark: WatermarkChoice; captions: "on" | "off" }

const FACE_GROUPS = [["twin", "My twin"], ["looks", "My Looks"], ["team", "Video team"]] as const;
const clock = (s: number) => (s < 60 ? `${s} seconds` : `${Math.floor(s / 60)} min ${s % 60} s`);

const label = { fontFamily: "'Montserrat', sans-serif", fontSize: "0.58rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" as const, color: "#0A2342", display: "block", marginBottom: "0.3rem" };
const field = { width: "100%", fontFamily: "'Inter', sans-serif", fontSize: "0.8rem", padding: "0.5rem", borderRadius: 6, border: "1px solid rgba(10,35,66,0.2)", background: "#FAFAF8", color: "#0A2342" };
const small = { fontFamily: "'Inter', sans-serif", fontSize: "0.72rem", color: "rgba(10,35,66,0.6)", margin: "0.4rem 0 0" };

export default function SendToTravisPanel({ approvalId, busy, onSend, onCancel }: { approvalId: string; busy: boolean; onSend: (choice: TravisChoice) => void; onCancel: () => void }) {
  const [faces, setFaces] = useState<Face[]>([]);
  const [saved, setSaved] = useState<SavedVoice[]>([]);
  const [eleven, setEleven] = useState<ElevenVoice[]>([]);
  const [face, setFace] = useState("");
  const [voice, setVoice] = useState("");
  const [info, setInfo] = useState<CardInfo | null>(null);
  const [movement, setMovement] = useState("");
  const [watermark, setWatermark] = useState<WatermarkChoice>(DEFAULT_WATERMARK);
  const [captions, setCaptions] = useState<"on" | "off">("on");
  const [loading, setLoading] = useState(true);
  const [problems, setProblems] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    (async () => {
      const [mine, el, about] = await Promise.all([
        callApi("/api/hub-send-to-travis"), callApi("/api/hub-elevenlabs"), callApi(`/api/hub-send-to-travis?approval_id=${approvalId}`),
      ]);
      if (!live) return;
      const found: string[] = [];
      if (about.ok) { setInfo(about.body as CardInfo); setMovement(about.body.movement || ""); }
      else found.push(about.body?.error || `The card's direction note could not be loaded (${about.status}).`);
      if (mine.ok) { setFaces(mine.body.faces || []); setSaved(mine.body.voices || []); }
      else found.push(mine.body?.error || `The faces could not be loaded (${mine.status}).`);
      if (el.ok) setEleven(el.body.voices || []);
      else found.push(el.body?.error || `ElevenLabs voices could not be loaded (${el.status}).`);
      setProblems(found);
      setLoading(false);
    })();
    return () => { live = false; };
  }, [approvalId]);

  const chosenFace = faces.find(f => f.key === face);
  const savedVoice = voice.startsWith("hg:") ? saved.find(v => v.id === voice.slice(3)) : undefined;
  const elevenVoice = voice.startsWith("el:") ? eleven.find(v => v.voice_id === voice.slice(3)) : undefined;
  const voiceName = savedVoice?.label || elevenVoice?.name || "";
  const sample = savedVoice?.preview_url || elevenVoice?.preview_url || "";
  // A HeyGen voice follows the card's speed setting, so its estimate can differ.
  const estimate = info && (savedVoice
    ? { seconds: info.heygen_seconds, cost: info.heygen_cost, tooLong: info.heygen_too_long }
    : { seconds: info.seconds, cost: info.cost, tooLong: info.too_long });
  const ready = !!chosenFace && !!(savedVoice || elevenVoice) && !estimate?.tooLong;

  return (
    <div style={{ width: "100%", border: "1px solid rgba(212,175,55,0.5)", borderRadius: 8, padding: "0.875rem 1rem", background: "rgba(212,175,55,0.06)" }}>
      {loading ? <p style={{ ...small, margin: 0 }}>Loading faces and voices...</p> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.875rem" }}>
          <div>
            <label style={label}>Face
              <select style={{ ...field, marginTop: "0.3rem" }} value={face} onChange={e => setFace(e.target.value)} disabled={busy}>
                <option value="">Choose a face</option>
                {FACE_GROUPS.map(([g, title]) => faces.some(f => f.group === g) && (
                  <optgroup key={g} label={title}>
                    {faces.filter(f => f.group === g).map(f => <option key={f.key} value={f.key}>{f.name}</option>)}
                  </optgroup>
                ))}
              </select>
            </label>
            {chosenFace?.photo_url && (
              <img src={chosenFace.photo_url} alt={`Photo of ${chosenFace.name}`} style={{ width: 96, height: chosenFace.group === "looks" ? 170 : 96, objectFit: "cover", borderRadius: 10, border: "1px solid rgba(212,175,55,0.4)" }} />
            )}
            {chosenFace?.note && <p style={small}>{chosenFace.note}</p>}
          </div>
          <div>
            <label style={label}>Voice
              <select style={{ ...field, marginTop: "0.3rem" }} value={voice} onChange={e => setVoice(e.target.value)} disabled={busy}>
                <option value="">Choose a voice</option>
                {saved.length > 0 && (
                  <optgroup label="HeyGen">
                    {saved.map(v => <option key={v.id} value={`hg:${v.id}`}>{v.label}</option>)}
                  </optgroup>
                )}
                {eleven.length > 0 && (
                  <optgroup label="ElevenLabs">
                    {eleven.map(v => <option key={v.voice_id} value={`el:${v.voice_id}`}>{v.name}{v.category ? ` · ${v.category}` : ""}</option>)}
                  </optgroup>
                )}
              </select>
            </label>
            {elevenVoice?.description && <p style={{ ...small, marginTop: 0, marginBottom: "0.3rem" }}>{elevenVoice.description}</p>}
            {(savedVoice || elevenVoice) && (sample
              ? <audio key={voice} controls preload="none" src={sample} style={{ width: "100%", height: 34 }} aria-label={`Sample of ${voiceName}`} />
              : <p style={{ ...small, marginTop: 0 }}>No sample available for this voice.</p>)}
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <label style={label}>HeyGen_movement (gestures, expression, posture)
              <textarea style={{ ...field, marginTop: "0.3rem", minHeight: 110, resize: "vertical", boxSizing: "border-box", textTransform: "none", fontWeight: 400, letterSpacing: "normal" }}
                value={movement} maxLength={info?.movement_max || 1200} placeholder={HEYGEN_MOVEMENT_FORMAT} onChange={e => setMovement(e.target.value)} disabled={busy} />
            </label>
            <p style={{ ...small, marginTop: 0 }}>{characterCount(movement, info?.movement_max || 1200)} · HeyGen's format: {HEYGEN_MOVEMENT_FORMAT}</p>
            <p style={{ ...small, marginTop: "0.2rem" }}>Left empty, HeyGen chooses the movement. Outfit and background come from the picture you choose.</p>
            {estimate && (estimate.tooLong
              ? <p role="alert" style={{ ...small, color: "#C2185B" }}>⚠ {estimate.tooLong}</p>
              : <p style={small}>About {clock(estimate.seconds)} · about ${estimate.cost.toFixed(2)} of the ${info!.limit.toFixed(2)} daily limit.</p>)}
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <label htmlFor={`travis-captions-${approvalId}`} style={label}>Captions</label>
            <select id={`travis-captions-${approvalId}`} style={{ ...field, width: 220 }} value={captions} disabled={busy} onChange={e => setCaptions(e.target.value === "off" ? "off" : "on")}>
              <option value="on">On</option>
              <option value="off">Off</option>
            </select>
            <p style={small}>{captions === "on" ? "HeyGen puts the words on the video as they are spoken, in its default look." : "The video has no words on it."}</p>
          </div>
          <div style={{ gridColumn: "1 / -1" }}>
            <WatermarkBoxes id={`travis-mark-${approvalId}`} value={watermark} disabled={busy} onChange={setWatermark} labelStyle={label} fieldStyle={field} />
            {watermark.logo !== "none" && <p style={small}>Your browser adds the logo when you press Approve + Upload on the finished video.</p>}
          </div>
        </div>
      )}
      {problems.map(p => <p key={p} style={{ ...small, color: "#C2185B" }}>⚠ {p}</p>)}
      <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end", marginTop: "0.875rem" }}>
        <button onClick={onCancel} disabled={busy} style={{ fontFamily: "'Montserrat', sans-serif", fontSize: "0.62rem", fontWeight: 700, padding: "0.45rem 1rem", borderRadius: 6, cursor: "pointer", border: "1px solid rgba(10,35,66,0.2)", background: "transparent", color: "rgba(10,35,66,0.6)" }}>Cancel</button>
        <button
          onClick={() => ready && onSend({ face, voice_source: savedVoice ? "heygen" : "elevenlabs", voice_id: voice.slice(3), voice_name: voiceName, movement, watermark, captions })}
          disabled={!ready || busy}
          style={{ fontFamily: "'Montserrat', sans-serif", fontSize: "0.62rem", fontWeight: 700, padding: "0.45rem 1.25rem", borderRadius: 6, cursor: ready && !busy ? "pointer" : "default", border: "none", background: "#D4AF37", color: "#0A2342", opacity: ready && !busy ? 1 : 0.5 }}>
          {busy ? "Sending..." : "Send with these"}
        </button>
      </div>
    </div>
  );
}
