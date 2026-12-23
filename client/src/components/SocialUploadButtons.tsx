// Upload buttons for the Media box on social post cards in Approvals.
// ImageUploadButton: saves a photo (as a JPEG) in the public social-images bucket and returns its https address.
// VideoUploadButton: uploads a video straight to the Social Bunny library, waits for Bunny to finish
// preparing it, then returns the play_720p.mp4 address (library "members": the private embed address).
// PdfUploadButton: saves a PDF in the private acc-weekly-pdfs bucket and returns a one-year link.
import { useEffect, useRef, useState } from "react";
import * as tus from "tus-js-client";
import { supabase } from "../lib/supabase";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_JPEG_BYTES = 8 * 1024 * 1024; // Instagram's photo limit
const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_SIDE = 4096;                  // keeps large photos within what phone browsers can draw

// Instagram takes JPEG photos only. Anything else (and any JPEG over 8 MB) is redrawn as a JPEG
// with the same shape. Transparent areas become white.
async function toJpeg(file: File): Promise<File> {
  if (file.type === "image/jpeg" && file.size <= MAX_JPEG_BYTES) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error("This picture could not be opened. Choose another one."); });
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser could not prepare the picture.");
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.92, 0.85, 0.75, 0.6]) {
      const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/jpeg", quality));
      if (blob && blob.size <= MAX_JPEG_BYTES) {
        return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
      }
    }
    throw new Error("This picture is too large to prepare. Choose a smaller one.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function callUpload(body: Record<string, unknown>) {
  const { data: sess } = await supabase.auth.getSession();
  const res = await fetch("/api/social-upload", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${sess.session?.access_token ?? ""}` },
    body: JSON.stringify(body),
  });
  let json: any = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !json?.ok) throw new Error(json?.error || `The upload step failed (${res.status}).`);
  return json;
}

const buttonStyle = (accent: string, busy: boolean): React.CSSProperties => ({
  fontFamily: "'Montserrat', sans-serif",
  fontSize: "0.6rem",
  fontWeight: 700,
  letterSpacing: "0.06em",
  color: accent,
  background: "#FFFFFF",
  border: `1px solid ${accent}`,
  borderRadius: 6,
  padding: "0.35rem 0.75rem",
  cursor: busy ? "default" : "pointer",
  opacity: busy ? 0.6 : 1,
  flexShrink: 0,
});

const noteStyle = (color: string): React.CSSProperties => ({
  fontFamily: "'Inter', sans-serif",
  fontSize: "0.62rem",
  lineHeight: 1.4,
  color,
  overflowWrap: "anywhere",
  minWidth: 0,
  flex: "1 1 160px",
});

export function ImageUploadButton({ onUrl, accent = "#0A2342" }: { onUrl: (url: string) => void; accent?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) { setNote({ text: "That image is over 10 MB. Choose a smaller one.", error: true }); return; }
    setBusy(true);
    setNote({ text: "Uploading image…", error: false });
    try {
      const jpeg = await toJpeg(file);
      const up = await callUpload({ action: "image_url", filename: jpeg.name, mime: jpeg.type });
      const put = await supabase.storage.from("social-images").uploadToSignedUrl(up.path, up.token, jpeg, { contentType: jpeg.type });
      if (put.error) throw new Error(put.error.message || "The image could not be saved.");
      onUrl(up.public_url);
      setNote({ text: "Image uploaded. The link is in the box.", error: false });
    } catch (e: any) {
      setNote({ text: e?.message || "The image could not be uploaded.", error: true });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" as const }}>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" style={{ display: "none" }} onChange={e => pick(e.target.files?.[0])} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} style={buttonStyle(accent, busy)}>
        {busy ? "Uploading…" : "Upload image"}
      </button>
      {note && <span style={noteStyle(note.error ? "#C2185B" : "rgba(10,35,66,0.6)")}>{note.text}</span>}
    </div>
  );
}

type VideoPhase = "idle" | "uploading" | "preparing" | "no_mp4" | "ready" | "error";

export function VideoUploadButton({ onUrl, title, accent = "#0A2342", library = "social" }: { onUrl: (url: string) => void; title: string; accent?: string; library?: "social" | "members" }) {
  const input = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const timer = useRef<number | null>(null);
  const videoId = useRef<string>("");
  const [phase, setPhase] = useState<VideoPhase>("idle");
  const [pct, setPct] = useState(0);
  const [note, setNote] = useState("");

  useEffect(() => () => { alive.current = false; if (timer.current) window.clearTimeout(timer.current); }, []);

  async function checkStatus(attempt = 0) {
    if (!alive.current) return;
    try {
      const s = await callUpload({ action: "video_status", video_id: videoId.current, library });
      if (!alive.current) return;
      if (s.state === "ready") {
        onUrl(s.url);
        setPhase("ready");
        setNote("Video is ready. The link is in the box.");
        return;
      }
      if (s.state === "failed") { setPhase("error"); setNote(s.message || "Bunny could not process this video."); return; }
      if (s.state === "no_mp4") { setPhase("no_mp4"); setNote(s.message || "The MP4 link does not open yet."); return; }
      setPhase("preparing");
      setNote(s.progress ? `Bunny is preparing this video… ${s.progress}%` : "Bunny is preparing this video…");
      if (attempt > 240) { setPhase("error"); setNote("Bunny is taking longer than usual. Press Check again in a few minutes."); return; }
      timer.current = window.setTimeout(() => checkStatus(attempt + 1), 5000);
    } catch (e: any) {
      if (!alive.current) return;
      setPhase("error");
      setNote(e?.message || "Could not check the video.");
    }
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    if (timer.current) window.clearTimeout(timer.current);
    setPhase("uploading");
    setPct(0);
    setNote("");
    try {
      const c = await callUpload({ action: "video_create", title: title || file.name, library });
      videoId.current = c.video_id;
      const upload = new tus.Upload(file, {
        endpoint: "https://video.bunnycdn.com/tusupload",
        retryDelays: [0, 3000, 5000, 10000, 20000, 60000],
        headers: {
          AuthorizationSignature: c.signature,
          AuthorizationExpire: String(c.expire),
          VideoId: c.video_id,
          LibraryId: String(c.library_id),
        },
        metadata: { filetype: file.type, title: title || file.name },
        onError: err => {
          if (!alive.current) return;
          setPhase("error");
          setNote(`The upload stopped: ${err?.message || "connection problem"}. Choose the video again.`);
        },
        onProgress: (sent, total) => { if (alive.current) setPct(total ? Math.round((sent / total) * 100) : 0); },
        onSuccess: () => { if (alive.current) { setPhase("preparing"); setNote("Upload finished. Bunny is preparing this video…"); checkStatus(0); } },
      });
      upload.start();
    } catch (e: any) {
      setPhase("error");
      setNote(e?.message || "The video could not be uploaded.");
    } finally {
      if (input.current) input.current.value = "";
    }
  }

  const busy = phase === "uploading" || phase === "preparing";
  const error = phase === "error" || phase === "no_mp4";

  return (
    <div style={{ display: "flex", flexDirection: "column" as const, gap: "0.3rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" as const }}>
        <input ref={input} type="file" accept="video/*" style={{ display: "none" }} onChange={e => pick(e.target.files?.[0])} />
        <button type="button" disabled={busy} onClick={() => input.current?.click()} style={buttonStyle(accent, busy)}>
          {phase === "uploading" ? `Uploading… ${pct}%` : phase === "preparing" ? "Preparing…" : "Upload video"}
        </button>
        {phase === "no_mp4" && (
          <button type="button" onClick={() => { setPhase("preparing"); setNote("Checking…"); checkStatus(0); }} style={buttonStyle(accent, false)}>Check again</button>
        )}
        {note && <span style={noteStyle(error ? "#C2185B" : "rgba(10,35,66,0.6)")}>{note}</span>}
      </div>
      {phase === "uploading" && (
        <div style={{ height: 4, background: "rgba(10,35,66,0.08)", borderRadius: 2, overflow: "hidden" }}>
          <div style={{ width: `${pct}%`, height: "100%", background: accent, transition: "width 0.3s" }} />
        </div>
      )}
    </div>
  );
}

export function PdfUploadButton({ onUrl, accent = "#0A2342" }: { onUrl: (url: string) => void; accent?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    if (file.type !== "application/pdf") { setNote({ text: "Choose a PDF file.", error: true }); return; }
    if (file.size > MAX_PDF_BYTES) { setNote({ text: "That PDF is over 25 MB. Choose a smaller one.", error: true }); return; }
    setBusy(true);
    setNote({ text: "Uploading PDF…", error: false });
    try {
      const up = await callUpload({ action: "pdf_url", filename: file.name });
      const put = await supabase.storage.from("acc-weekly-pdfs").uploadToSignedUrl(up.path, up.token, file, { contentType: "application/pdf" });
      if (put.error) throw new Error(put.error.message || "The PDF could not be saved.");
      const link = await callUpload({ action: "pdf_link", path: up.path });
      onUrl(link.url);
      setNote({ text: `${file.name} uploaded. The link is in the box and works for one year.`, error: false });
    } catch (e: any) {
      setNote({ text: e?.message || "The PDF could not be uploaded.", error: true });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" as const }}>
      <input ref={input} type="file" accept="application/pdf" style={{ display: "none" }} onChange={e => pick(e.target.files?.[0])} />
      <button type="button" disabled={busy} onClick={() => input.current?.click()} style={buttonStyle(accent, busy)}>
        {busy ? "Uploading…" : "Upload PDF"}
      </button>
      {note && <span style={noteStyle(note.error ? "#C2185B" : "rgba(10,35,66,0.6)")}>{note.text}</span>}
    </div>
  );
}
