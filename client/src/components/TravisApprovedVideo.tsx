// The approved "VIDEO READY" card (Dec 4, 2026): plays the original saved in Video Que and, once Bunny
// has finished preparing its copy, shows the video link with a Copy link button for a post card.
import { useEffect, useRef, useState } from "react";
import { callApi } from "../lib/adminApi";

type Phase = "loading" | "preparing" | "ready" | "problem";

export default function TravisApprovedVideo({ approvalId, savedUrl, onLink }: {
  approvalId: string;
  savedUrl: string | null;
  onLink: (url: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [playUrl, setPlayUrl] = useState("");
  const [link, setLink] = useState("");
  const [note, setNote] = useState("Opening the video…");
  const [copied, setCopied] = useState(false);
  const [round, setRound] = useState(0);
  const latest = useRef({ savedUrl, onLink });
  latest.current = { savedUrl, onLink };

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;

    const problem = (message: string) => { if (alive) { setPhase("problem"); setNote(message); } };

    async function checkBunny(videoId: string, attempt: number) {
      try {
        const res = await callApi("/api/social-upload", { method: "POST", body: { action: "video_status", video_id: videoId } });
        if (!alive) return;
        if (!res.ok) return problem(res.body?.error || `Could not check the video (${res.status}).`);
        const s = res.body;
        if (s.state === "ready") {
          setLink(s.url);
          setPhase("ready");
          if (latest.current.savedUrl !== s.url) latest.current.onLink(s.url);
          return;
        }
        if (s.state === "failed" || s.state === "no_mp4") return problem(s.message || "Bunny could not prepare this video.");
        setPhase("preparing");
        setNote(s.progress ? `Bunny is preparing this video… ${s.progress}%` : "Bunny is preparing this video…");
        if (attempt > 240) return problem("Bunny is taking longer than usual. Press Check again in a few minutes.");
        timer = window.setTimeout(() => checkBunny(videoId, attempt + 1), 5000);
      } catch {
        problem("Could not check the video.");
      }
    }

    (async () => {
      setPhase("loading");
      setNote("Opening the video…");
      try {
        const res = await callApi("/api/hub-travis-video", { method: "POST", body: { action: "status", approval_id: approvalId } });
        if (!alive) return;
        if (!res.ok) return problem(res.body?.error || `Could not open the video (${res.status}).`);
        if (res.body.play_url) setPlayUrl(res.body.play_url);
        if (!res.body.bunny_video_id) return problem("There is no Bunny copy of this video.");
        checkBunny(res.body.bunny_video_id, 0);
      } catch {
        problem("Could not open the video.");
      }
    })();

    return () => { alive = false; if (timer) window.clearTimeout(timer); };
  }, [approvalId, round]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setNote("Copying is blocked in this browser. Press and hold the link to copy it.");
    }
  };

  const text: React.CSSProperties = { fontFamily: "'Inter', sans-serif", fontSize: "0.65rem", lineHeight: 1.5, margin: 0, overflowWrap: "anywhere" };
  const button: React.CSSProperties = { fontFamily: "'Montserrat', sans-serif", fontSize: "0.6rem", fontWeight: 700, letterSpacing: "0.06em", padding: "0.4rem 0.875rem", borderRadius: 6, cursor: "pointer", border: "none", background: "#D4AF37", color: "#0A2342", flexShrink: 0 };

  return (
    <div style={{ padding: "0 1rem 0.875rem" }}>
      <div style={{ background: "rgba(26,82,118,0.04)", border: "1px solid rgba(26,82,118,0.2)", borderRadius: 8, padding: "0.75rem 1rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
        <p style={{ fontFamily: "'Montserrat', sans-serif", color: "rgba(26,82,118,0.9)", fontSize: "0.58rem", fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", margin: 0 }}>Approved video</p>
        {(playUrl || link) && <video src={playUrl || link} controls preload="metadata" style={{ width: "100%", maxHeight: 320, borderRadius: 6, background: "#000", display: "block" }} />}
        {phase === "ready" ? (
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
            <p style={{ ...text, color: "rgba(10,35,66,0.7)", flex: "1 1 200px", minWidth: 0, userSelect: "all" }}>{link}</p>
            <button type="button" onClick={copy} style={button}>{copied ? "Copied ✓" : "Copy link"}</button>
            {note.startsWith("Copying is blocked") && <p style={{ ...text, color: "#C2185B", width: "100%" }}>{note}</p>}
          </div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
            <p role="status" style={{ ...text, color: phase === "problem" ? "#C2185B" : "rgba(10,35,66,0.6)" }}>{note}</p>
            {phase === "problem" && <button type="button" onClick={() => setRound(r => r + 1)} style={button}>Check again</button>}
          </div>
        )}
      </div>
    </div>
  );
}
