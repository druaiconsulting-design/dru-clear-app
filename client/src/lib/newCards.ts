// New cards in the Intelligence Hub (Dec 5, 2026).
//
// A card is New from the moment it arrives until DeAnna acts on it: Approve, Schedule, Send to Theo,
// Send to Amelia, Send to Travis, Post, Send Email, Archive, Read or Corrective Feedback. Opening a
// pill, or saving an edit without approving, leaves it New. Cards that arrived before NEW_SINCE are
// never counted.

import { useEffect, useState } from "react";

// Dec 5, 2026, 9:23 AM Central.
export const NEW_SINCE = Date.parse("2026-12-05T15:23:00Z");

// The statuses of a card that is still waiting on her.
const WAITING = ["pending", "needs_your_input"];

// finished_reports statuses that mean she has approved the report on its review page.
const REPORT_APPROVED = ["approved", "report_built", "sent"];

export interface NewShape {
  id: string; created_at: string; status: string; archived: boolean;
  category: string; original_content: string | null; context: string | null;
}

// Business Outlook Corrections takes Corrective Feedback issue by issue, inside the card.
function hasCorrectionFeedback(content: string | null): boolean {
  try {
    const issues = JSON.parse(content || "[]");
    return Array.isArray(issues) && issues.some(i => Array.isArray(i?.feedback) && i.feedback.length > 0);
  } catch {
    return false;
  }
}

export function isNewCard(a: NewShape, approvedReports: ReadonlySet<string>): boolean {
  if (a.archived || !WAITING.includes(a.status)) return false;
  if (!(Date.parse(a.created_at) >= NEW_SINCE)) return false;
  if (a.category === "business_outlook_corrections") return !hasCorrectionFeedback(a.original_content);
  if (a.category === "sd_report") return !approvedReports.has(a.id);
  return true;
}

type ReportReader = (token: string) => Promise<string | null>;

// An SD or ED report is approved on its review page, which leaves the card itself as it is. This reads
// the report behind each recent report card, and reads again when she comes back to the dashboard.
export function useApprovedReports(cards: NewShape[], readStatus: ReportReader): ReadonlySet<string> {
  const [approved, setApproved] = useState<ReadonlySet<string>>(new Set());
  const recent = cards.filter(c => c.category === "sd_report" && !!c.context && Date.parse(c.created_at) >= NEW_SINCE);
  const key = recent.map(c => `${c.id}:${c.context}`).join("|");

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const load = async () => {
      const done = await Promise.all(recent.map(async c => {
        const status = await readStatus(c.context as string).catch(() => null);
        return status && REPORT_APPROVED.includes(status) ? c.id : null;
      }));
      if (alive) setApproved(new Set(done.filter((id): id is string => !!id)));
    };
    load();
    window.addEventListener("focus", load);
    return () => { alive = false; window.removeEventListener("focus", load); };
  }, [key]);

  return approved;
}
