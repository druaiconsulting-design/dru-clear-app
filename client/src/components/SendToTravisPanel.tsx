// Send to Travis (Dec 5, 2026): the face and voice choices for one video script card.
// Nothing is picked ahead of time and nothing is saved to a team member.
import { useEffect, useState } from "react";
import { callApi } from "../lib/adminApi";

interface Face { key: string; name: string; photo_url: string | null; note?: string }
interface SavedVoice { id: string; label: string; preview_url: string | null }
interface ElevenVoice { voice_id: string; name: string; category: string | null; preview_url?: string | null; description?: string | null }

export interface TravisChoice { face: string; voice_source: "heygen" | "elevenlabs"; voice_id: string; voice_name: string }

const label = { fontFamily: "'Montserrat', sans-serif", fontSize: "0.58rem", fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase" as const, color: "#0A2342", display: "block", marginBottom: "0.3rem" };
const field = { width: "100%", fontFamily: "'Inter', sans-serif", fontSize: "0.8rem", padding: "0.5rem", borderRadius: 6, border: "1px solid rgba(10,35,66,0.2)", background: "#FAFAF8", color: "#0A2342" };
const small = { fontFamily: "'Inter', sans-serif", fontSize: "0.72rem", color: "rgba(10,35,66,0.6)", margin: "0.4rem 0 0" };

export default function SendToTravisPanel({ busy, onSend, onCancel }: { busy: boolean; onSend: (choice: TravisChoice) => void; onCancel: () => void }) {
  const [faces, setFaces] = useState<Face[]>([]);
  const [saved, setSaved] = useState<SavedVoice[]>([]);
  const [eleven, setEleven] = useState<ElevenVoice[]>([]);
  const [face, setFace] = useState("");
  const [voice, setVoice] = useState("");
  const [loading, setLoading] = useState(true);
  const [problems, setProblems] = useState<string[]>([]);

  useEffect(() => {
    let live = true;
    (async () => {
      const [mine, el] = await Promise.all([callApi("/api/hub-send-to-travis"), callApi("/api/hub-elevenlabs")]);
      if (!live) return;
      const found: string[] = [];
      if (mine.ok) { setFaces(mine.body.faces || []); setSaved(mine.body.voices || []); }
      else found.push(mine.body?.error || `The faces could not be loaded (${mine.status}).`);
      if (el.ok) setEleven(el.body.voices || []);
      else found.push(el.body?.error || `ElevenLabs voices could not be loaded (${el.status}).`);
      setProblems(found);
      setLoading(false);
    })();
    return () => { live = false; };
  }, []);

  const chosenFace = faces.find(f => f.key === face);
  const savedVoice = voice.startsWith("hg:") ? saved.find(v => v.id === voice.slice(3)) : undefined;
  const elevenVoice = voice.startsWith("el:") ? eleven.find(v => v.voice_id === voice.slice(3)) : undefined;
  const voiceName = savedVoice?.label || elevenVoice?.name || "";
  const sample = savedVoice?.preview_url || elevenVoice?.preview_url || "";
  const ready = !!chosenFace && !!(savedVoice || elevenVoice);

  return (
    <div style={{ width: "100%", border: "1px solid rgba(212,175,55,0.5)", borderRadius: 8, padding: "0.875rem 1rem", background: "rgba(212,175,55,0.06)" }}>
      {loading ? <p style={{ ...small, margin: 0 }}>Loading faces and voices...</p> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.875rem" }}>
          <div>
            <label style={label}>Face
              <select style={{ ...field, marginTop: "0.3rem" }} value={face} onChange={e => setFace(e.target.value)} disabled={busy}>
                <option value="">Choose a face</option>
                {faces.map(f => <option key={f.key} value={f.key}>{f.name}</option>)}
              </select>
            </label>
            {chosenFace?.photo_url && (
              <img src={chosenFace.photo_url} alt={`Photo of ${chosenFace.name}`} style={{ width: 96, height: 96, objectFit: "cover", borderRadius: 10, border: "1px solid rgba(212,175,55,0.4)" }} />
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
        </div>
      )}
      {problems.map(p => <p key={p} style={{ ...small, color: "#C2185B" }}>⚠ {p}</p>)}
      <div style={{ display: "flex", gap: "0.5rem", justifyContent: "flex-end", marginTop: "0.875rem" }}>
        <button onClick={onCancel} disabled={busy} style={{ fontFamily: "'Montserrat', sans-serif", fontSize: "0.62rem", fontWeight: 700, padding: "0.45rem 1rem", borderRadius: 6, cursor: "pointer", border: "1px solid rgba(10,35,66,0.2)", background: "transparent", color: "rgba(10,35,66,0.6)" }}>Cancel</button>
        <button
          onClick={() => ready && onSend({ face, voice_source: savedVoice ? "heygen" : "elevenlabs", voice_id: voice.slice(3), voice_name: voiceName })}
          disabled={!ready || busy}
          style={{ fontFamily: "'Montserrat', sans-serif", fontSize: "0.62rem", fontWeight: 700, padding: "0.45rem 1.25rem", borderRadius: 6, cursor: ready && !busy ? "pointer" : "default", border: "none", background: "#D4AF37", color: "#0A2342", opacity: ready && !busy ? 1 : 0.5 }}>
          {busy ? "Sending..." : "Send with these"}
        </button>
      </div>
    </div>
  );
}
