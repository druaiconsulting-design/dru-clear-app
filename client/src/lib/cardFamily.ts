// Shared by the Intelligence Hub and the Archived page (Dec 3, 2026).
//
// Four kinds of card have their own buttons and file into the Social Media Posts and Emails banners:
//   post    Darius King and Nia Robinson posts      Edit · Post · Schedule
//   email   Jaylen Brooks and Nia Robinson emails   Edit · Send Email · Schedule
//   design  Ravi Gupta designs                      Edit · Already created
//   script  Video script cards from Darius King, Nia Robinson, Chloe Dubois, Zara Ahmed and
//           Amelia Santos                          Edit · Send to Travis · Already created
// A fifth kind, community (Dec 6, 2026), covers the Community Connection and Accelerator Circle posts
// (category community_post): Edit · Post · Schedule · Archive, with a Media box. These file under their
// own pill's banner in Archived, not under Social Media Posts.
//   community  Community Connection and Accelerator Circle posts

export type CardFamily = "post" | "email" | "design" | "script" | "community";

type CardShape = { category: string; agent_name: string; platform: string | null; source: string };

const POST_AGENTS = ["Darius King", "Nia Robinson"];
const POST_PLATFORMS = ["LinkedIn", "Facebook", "Instagram"];
const SCRIPT_SOURCES = ["darius_video_script", "nia_video_script", "chloe_video_script", "zara_video_script", "amelia_video_script"];

export function cardFamily(a: CardShape): CardFamily | null {
  if (a.category === "email") return "email";
  if (a.category === "social" && POST_AGENTS.includes(a.agent_name) && POST_PLATFORMS.includes(a.platform ?? "")) return "post";
  if (a.category === "social" && a.agent_name === "Ravi Gupta" && a.platform === "Design") return "design";
  if (a.category === "video_script" && SCRIPT_SOURCES.includes(a.source)) return "script";
  if (a.category === "community_post") return "community";
  return null;
}

// Some notes belong to one kind of work: Nia's post notes go to her posts, her email notes to her
// newsletters, and Amelia's video script notes to her video scripts. The server reads the same names
// (api/_lib/agentKnowledge.ts).
export function noteLane(a: CardShape): string | null {
  if (a.agent_name === "Nia Robinson" && a.category === "email") return "nia_newsletter";
  if (a.agent_name === "Nia Robinson" && a.category === "social") return "nia_post";
  if (a.agent_name === "Amelia Santos" && cardFamily(a) === "script") return "amelia_video_script";
  return null;
}

// Written by /api/ghl-newsletter-dispatch: how the last send of an email card went.
export interface SendResults {
  lock_until: string | null;
  sent: number;
  unsubscribed: number;
  missed: number;
  total: number;
  error: string | null;
}

export function isSending(a: { send_results?: SendResults | null }): boolean {
  const until = a.send_results?.lock_until;
  return !!until && Date.parse(until) > Date.now();
}

export function sendCounts(r: SendResults): string {
  return `${r.sent} sent · ${r.missed} missed${r.unsubscribed ? ` · ${r.unsubscribed} unsubscribed, skipped` : ""}`;
}

// Course cards: Simone Laurent's lesson, Theo Nguyen's slides and Amelia Santos's video script.
export type CourseCardKind = "lesson" | "deck" | "video";

export function courseCardKind(a: { agent_name: string; trigger_type?: string | null }): CourseCardKind | null {
  const task = a.trigger_type ?? "";
  if (a.agent_name === "Simone Laurent" && /^course_lesson M\d+ L\d+ — /.test(task)) return "lesson";
  if (a.agent_name === "Theo Nguyen" && /^course_deck M\d+ L\d+ — /.test(task)) return "deck";
  if (a.agent_name === "Amelia Santos" && /^course_video M\d+ L\d+ — /.test(task)) return "video";
  return null;
}
