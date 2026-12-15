// Week View on Approvals (Dec 14, 2026): Social Media Post and Accelerator Circle cards shown one
// week at a time, Monday to Sunday, by the day each card was made (Central time). Community
// Connection cards do not follow a weekly theme and stay under their own pill.
import { pillCategory, isProposalsPressCard } from "./pills";

type WeekCard = {
  id: string; created_at: string; agent_name: string; category: string; source: string;
  platform: string | null; division: string; trigger_type?: string | null;
};

export function isWeekViewCard(a: WeekCard): boolean {
  if (a.category === "community_post") return a.division === "Accelerator Circle";
  return pillCategory(a) === "social" && !isProposalsPressCard(a);
}

const centralDayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" });

// The Central-time date a card was made, as YYYY-MM-DD.
export const cardDay = (a: { created_at: string }): string => centralDayFormat.format(new Date(a.created_at));

// The Monday of that day's week, as YYYY-MM-DD.
export function weekStart(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

export const cardWeek = (a: { created_at: string }): string => weekStart(cardDay(a));

const label = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

export const weekLabel = (monday: string): string => `Week of ${label(monday, { month: "short", day: "numeric" })}`;
export const dayLabel = (day: string): string => label(day, { weekday: "long", month: "short", day: "numeric" });

// Within a day: Darius King, Ravi Gupta, Amelia Santos, Nia Robinson, the other social cards, then
// Accelerator Circle.
const AGENT_ORDER = ["Darius King", "Ravi Gupta", "Amelia Santos", "Nia Robinson"];
function rank(a: WeekCard): number {
  if (a.category === "community_post") return AGENT_ORDER.length + 1;
  const i = AGENT_ORDER.indexOf(a.agent_name);
  return i === -1 ? AGENT_ORDER.length : i;
}

// Monday first, Sunday last.
export function sortWeekCards<T extends WeekCard>(cards: T[]): T[] {
  return [...cards].sort((a, b) =>
    cardDay(a).localeCompare(cardDay(b)) ||
    rank(a) - rank(b) ||
    a.created_at.localeCompare(b.created_at));
}

// The first line worth reading, for the short row. A design card opens with a generic heading, so
// that line is skipped and the "Post:" line under it is used.
export function firstLine(text: string): string {
  const lines = (text ?? "")
    .split("\n")
    .map(line => line.replace(/^[#>\s]+/, "").replace(/\*\*/g, "").trim())
    .filter(line => line && !/^-{3,}$/.test(line) && !/visual design brief/i.test(line));
  return (lines[0] ?? "").replace(/^post:\s*/i, "").replace(/^"(.*)"$/, "$1");
}
