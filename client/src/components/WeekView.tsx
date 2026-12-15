// The week buttons and short rows of Week View on Approvals. A row opens into the card itself, so
// Edit, Post, Schedule and Archive work there as they do under the pills.
import type { ReactNode } from "react";
import { weekLabel } from "../lib/weekView";

export function WeekButtons({ weeks, selected, onSelect }: {
  weeks: { monday: string; waiting: number }[];
  selected: string | null;
  onSelect: (monday: string) => void;
}) {
  return (
    <div style={{ display:"flex", gap:"0.5rem", marginBottom:"1.25rem", flexWrap:"wrap" }}>
      {weeks.map(week => {
        const active = week.monday === selected;
        return (
          <button key={week.monday} onClick={() => onSelect(week.monday)} aria-pressed={active}
            style={{ fontFamily:"'Montserrat', sans-serif", fontSize:"0.65rem", fontWeight:700, letterSpacing:"0.08em", textTransform:"uppercase", padding:"0.55rem 0.875rem", borderRadius:20, cursor:"pointer", border:"none", background: active ? "#D4AF37" : "rgba(10,35,66,0.06)", color: active ? "#0A2342" : "rgba(10,35,66,0.6)" }}>
            {weekLabel(week.monday)} ({week.waiting} waiting)
          </button>
        );
      })}
    </div>
  );
}

export function WeekRow({ day, agent, group, theme, line, mark, open, onToggle, children }: {
  day: string | null;          // the day heading, on the first row of each day
  agent: string;
  group: string;               // "Social Media Post" or "Accelerator Circle"
  theme: string | null;
  line: string;
  mark: string;                // "" while the card is waiting
  open: boolean;
  onToggle: () => void;
  children: ReactNode;         // the full card, when open
}) {
  const accelerator = group === "Accelerator Circle";
  return (
    <div style={{ display:"flex", flexDirection:"column", gap:"0.5rem", minWidth:0 }}>
      {day && (
        <h3 style={{ fontFamily:"'Playfair Display', serif", color:"#0A2342", fontSize:"1.05rem", fontWeight:700, margin:"0.75rem 0 0" }}>{day}</h3>
      )}
      <button onClick={onToggle} aria-expanded={open}
        style={{ display:"block", width:"100%", textAlign:"left", cursor:"pointer", background: open ? "rgba(212,175,55,0.08)" : "#FFFFFF", border:"1px solid rgba(10,35,66,0.12)", borderLeft:`4px solid ${accelerator ? "#2D5A8E" : "#D4AF37"}`, borderRadius:10, padding:"0.6rem 0.75rem", minWidth:0 }}>
        <span style={{ display:"flex", justifyContent:"space-between", gap:"0.5rem", alignItems:"baseline" }}>
          <span style={{ fontFamily:"'Montserrat', sans-serif", fontSize:"0.65rem", fontWeight:700, color:"#0A2342" }}>{agent} <span style={{ color:"rgba(10,35,66,0.5)", fontWeight:600 }}>· {group}</span></span>
          <span aria-hidden="true" style={{ color:"rgba(10,35,66,0.4)", fontSize:"0.7rem" }}>{open ? "▲" : "▼"}</span>
        </span>
        <span style={{ display:"block", fontFamily:"'Inter', sans-serif", fontSize:"0.8rem", color:"#0A2342", marginTop:3, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{line}</span>
        {theme && <span style={{ display:"block", fontFamily:"'Inter', sans-serif", fontSize:"0.65rem", color:"#8A6E1A", marginTop:3 }}>Theme: {theme}</span>}
        {mark && <span style={{ display:"block", fontFamily:"'Montserrat', sans-serif", fontSize:"0.6rem", fontWeight:700, color:"#2E7D32", marginTop:3 }}>{mark}</span>}
      </button>
      {open && children}
    </div>
  );
}
