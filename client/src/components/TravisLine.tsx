// Travis's Line: the scripts sent to Travis that are waiting, being made or stopped, with the reason,
// and a button that returns the card. Finished videos come back as their own cards.
import { useCallback, useEffect, useState } from "react";
import { callApi } from "../lib/adminApi";
import { NAVY, btn, card, h2, small } from "./micro-drama/ui";

interface Row {
  id: string; title: string | null; agent_name: string | null; state: "waiting" | "making" | "stopped"; cost: number | null;
  waits_for_reset: boolean; reason: string | null; face: string | null; voice: string | null;
}

// The daily limit starts over at midnight UTC; shown in the time of the device she is using.
function resetTime(): string {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export default function TravisLine() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [day, setDay] = useState<{ spent: number; limit: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await callApi("/api/hub-send-to-travis?view=line");
    if (r.ok) { setRows(r.body.line as Row[]); setDay({ spent: r.body.spent, limit: r.body.limit }); setError(null); }
    else setError(r.body?.error || `Travis's Line could not be loaded (${r.status}).`);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [load]);

  async function giveBack(row: Row) {
    setBusy(row.id); setNote(null); setError(null);
    const r = await callApi("/api/hub-send-to-travis", { method: "POST", body: { action: "return", row_id: row.id } });
    await load();
    if (r.ok) setNote(r.body.card_returned ? "The script card is back with your cards, ready to send again." : "Taken out of the line. Its card was not there to return.");
    else setError(r.body?.error || `That did not work (${r.status}).`);
    setBusy(null);
  }

  const status = (r: Row) => r.state === "making" ? "Being made at HeyGen"
    : r.state === "stopped" ? "Stopped"
    : r.waits_for_reset ? `Waiting for the daily limit to start over at ${resetTime()}`
    : "Waiting. Travis checks every 5 minutes";

  return (
    <section style={{ ...card, marginBottom: "1.5rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start", flexWrap: "wrap", marginBottom: "0.7rem" }}>
        <div>
          <h2 style={h2}>Travis's Line</h2>
          <p style={small}>Scripts from Send to Travis. Finished videos come back as cards for you to watch.</p>
          {day && <p style={{ ...small, marginTop: 4 }}>Daily limit used: ${day.spent.toFixed(2)} of ${day.limit.toFixed(2)} (estimated). Starts over at {resetTime()}.</p>}
        </div>
        <button style={{ ...btn(false), padding: "0.35rem 0.8rem" }} onClick={load}>Refresh</button>
      </div>
      {error && <p role="alert" style={{ ...small, color: "#B3261E", marginBottom: 8 }}>{error}</p>}
      {note && <p role="status" style={{ ...small, color: "#1B6E3C", marginBottom: 8 }}>{note}</p>}
      {rows === null ? (!error && <p style={small}>Loading…</p>) : rows.length === 0 ? <p style={small}>Nothing waiting, being made or stopped.</p> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {rows.map(r => (
            <div key={r.id} style={{ background: "#FFFFFF", border: "1px solid rgba(10,35,66,0.12)", borderRadius: 10, padding: "0.75rem 0.9rem", display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <div style={{ minWidth: 0, flex: "1 1 280px" }}>
                <p style={{ fontFamily: "'Playfair Display', serif", color: NAVY, fontSize: "0.92rem", fontWeight: 700, margin: 0 }}>{r.title || "Untitled"}</p>
                <p style={{ ...small, marginTop: 3 }}>
                  {[r.agent_name, r.face && `face: ${r.face}`, r.voice && `voice: ${r.voice}`, r.state !== "stopped" && r.cost !== null && `about $${r.cost.toFixed(2)}`].filter(Boolean).join(" · ")}
                </p>
                <p style={{ ...small, marginTop: 4, color: r.state === "stopped" ? "#B3261E" : "#8A6D00" }}>{status(r)}{r.reason ? `: ${r.reason}` : ""}</p>
              </div>
              {r.state !== "making" && (
                <button style={{ ...btn(false, busy !== null), padding: "0.35rem 0.8rem" }} disabled={busy !== null} onClick={() => giveBack(r)}>
                  {busy === r.id ? "Returning…" : "Return the card"}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
