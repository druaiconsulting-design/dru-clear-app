// My Looks: her own pictures, offered as faces in Send to Travis, Travis's Videos and the Micro Drama
// Studio Cast step. Pictures are private; the links shown here last one hour.
import { useCallback, useEffect, useRef, useState } from "react";
import { callApi } from "../lib/adminApi";
import { NAVY, btn, card, h2, input, label, small, fileToDataUrl } from "./micro-drama/ui";

export interface MyLook { id: string; name: string; url: string | null }

export default function MyLooks({ onChanged }: { onChanged: () => void }) {
  const [looks, setLooks] = useState<MyLook[] | null>(null);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const r = await callApi("/api/hub-looks");
    if (r.ok) setLooks(r.body.looks as MyLook[]);
    else { setLooks([]); setMsg({ kind: "error", text: r.body?.error || `My Looks could not be loaded (${r.status}).` }); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function send(body: Record<string, unknown>, done: string): Promise<boolean> {
    setBusy(true); setMsg(null);
    const r = await callApi("/api/hub-looks", { method: "POST", body });
    if (r.ok) setMsg({ kind: "ok", text: done });
    else setMsg({ kind: "error", text: r.body?.error || `That did not work (${r.status}).` });
    await load();
    onChanged();
    setBusy(false);
    return r.ok;
  }

  async function add() {
    if (!file) return setMsg({ kind: "error", text: "Choose a picture first." });
    if (!name.trim()) return setMsg({ kind: "error", text: "Name the look." });
    let dataUrl: string;
    try { dataUrl = await fileToDataUrl(file, 2048); }
    catch (e: any) { return setMsg({ kind: "error", text: e?.message || "The picture could not be read." }); }
    if (await send({ action: "add", name, data_url: dataUrl }, `“${name.trim()}” is in My Looks.`)) {
      setName(""); setFile(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const little = (primary = false) => ({ ...btn(primary, busy), padding: "0.3rem 0.6rem" });

  return (
    <section style={{ ...card, marginBottom: "1.5rem" }}>
      <h2 style={h2}>My Looks</h2>
      <p style={{ ...small, marginBottom: "0.9rem" }}>Your pictures. Choose one as the face in Send to Travis, Travis's Videos or the Micro Drama Studio Cast step.</p>

      {looks === null ? <p style={small}>Loading My Looks…</p> : looks.length === 0 ? <p style={small}>No looks yet.</p> : (
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          {looks.map(l => (
            <figure key={l.id} style={{ margin: 0, width: 140 }}>
              {l.url
                ? <img src={l.url} alt={l.name} loading="lazy" style={{ width: "100%", aspectRatio: "9 / 16", objectFit: "cover", borderRadius: 8, border: "1px solid rgba(212,175,55,0.4)" }} />
                : <div style={{ ...small, padding: "4rem 0.4rem", textAlign: "center" }}>Picture unavailable</div>}
              {renaming?.id === l.id ? (
                <>
                  <input aria-label="Look name" style={{ ...input, margin: "6px 0" }} maxLength={60} value={renaming.name} onChange={e => setRenaming({ id: l.id, name: e.target.value })} />
                  <div style={{ display: "flex", gap: 4 }}>
                    <button style={little(true)} disabled={busy} onClick={async () => { if (await send({ action: "rename", look_id: l.id, name: renaming.name }, "Name saved.")) setRenaming(null); }}>Save</button>
                    <button style={little()} disabled={busy} onClick={() => setRenaming(null)}>Cancel</button>
                  </div>
                </>
              ) : deleting === l.id ? (
                <>
                  <p style={{ ...small, color: "#B3261E", margin: "6px 0" }}>Delete {l.name}? It also comes off any character using it.</p>
                  <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                    <button style={{ ...little(true), background: "#B3261E", color: "#fff" }} disabled={busy} onClick={async () => { await send({ action: "delete", look_id: l.id }, `“${l.name}” is deleted.`); setDeleting(null); }}>Delete for good</button>
                    <button style={little()} disabled={busy} onClick={() => setDeleting(null)}>Keep it</button>
                  </div>
                </>
              ) : (
                <>
                  <figcaption style={{ ...small, color: NAVY, fontWeight: 600, margin: "6px 0" }}>{l.name}</figcaption>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button style={little()} disabled={busy} onClick={() => { setDeleting(null); setRenaming({ id: l.id, name: l.name }); }}>Rename</button>
                    <button style={little()} disabled={busy} onClick={() => { setRenaming(null); setDeleting(l.id); }}>Delete</button>
                  </div>
                </>
              )}
            </figure>
          ))}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.9rem", marginTop: "1.1rem" }}>
        <div>
          <label style={label} htmlFor="look-file">Picture (JPG, PNG, WebP)</label>
          <input id="look-file" ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" style={input} disabled={busy}
            onChange={e => { const f = e.target.files?.[0] || null; setFile(f); setMsg(null); if (f && !name.trim()) setName(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 60)); }} />
        </div>
        <div>
          <label style={label} htmlFor="look-name">Name</label>
          <input id="look-name" style={input} maxLength={60} value={name} disabled={busy} onChange={e => setName(e.target.value)} placeholder="Name this look" />
        </div>
      </div>
      <div style={{ marginTop: "0.9rem", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button style={btn(true, busy || !file)} disabled={busy || !file} onClick={add}>{busy ? "Working…" : "Add to My Looks"}</button>
        {msg && <span role={msg.kind === "error" ? "alert" : "status"} style={{ ...small, color: msg.kind === "ok" ? "#1B6E3C" : "#B3261E" }}>{msg.text}</span>}
      </div>
    </section>
  );
}
