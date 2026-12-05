// The pill a card sits under in the Intelligence Hub. The Archived page names its banners the same way
// (Dec 5, 2026), so both read from here.
import { courseCardKind } from "./cardFamily";

export const CATEGORY_LABELS: Record<string, string> = {
  daily_briefing:"Daily Briefing", business_outlook_corrections:"Business Outlook Corrections", revenue_growth:"Revenue, Growth & Sales",
  division_briefing:"Revenue, Growth & Sales", content_brand:"Content & Brand",
  marketing:"Marketing", legal_finance:"Legal & Finance", ai_governance:"AI Governance",
  hr:"HR", client_delivery:"Client Delivery", customer_support:"Customer Support",
  social:"Social Media Post", proposals_press:"Proposals & Press Release", email:"Email", proposal:"Proposal", content:"Content",
  community_connection:"Community Connection", community_post:"CC Post", other:"Other",
  community_comment_reply:"CC Agent Reply", "CC Post Triggers":"CC Policy Violation",
  cc_upsell_outreach:"CC Upsell Signal",
  community_opportunity:"CC Opportunity", acc_opportunity:"ACC Opportunity",
  ac_upsell_outreach:"AC Upsell Outreach", grants:"Grants", grant_applications:"Grant Application Drafts",
  travis_video_production:"Travis Video Production",
  video_script:"Video Script",
  sd_report:"Client Delivery · SD/ED Reports",
  crm_review:"CRM Review",
  support_reply:"Support Replies",
};

// Names for pills and banners. Card headings keep reading CATEGORY_LABELS.
export const PILL_LABELS: Record<string, string> = { ...CATEGORY_LABELS, courses:"Courses", content_review:"Content Review" };

export const PILL_ORDER = [
  "business_outlook_corrections","daily_briefing","revenue_growth","crm_review","content_brand","marketing",
  "legal_finance","ai_governance","hr","client_delivery","courses","content_review","sd_report","customer_support","support_reply",
  "community_connection","community_post","social","proposals_press","travis_video_production","video_script","email","proposal","grants","grant_applications","content","other",
  "community_comment_reply","CC Post Triggers","cc_upsell_outreach","community_opportunity","acc_opportunity","ac_upsell_outreach",
];

type PillCard = { category: string; agent_name: string; source: string; platform: string | null; trigger_type?: string | null };

// Simone Laurent's lessons, Theo Nguyen's slides and Amelia Santos's course video scripts sit under
// Courses. Amelia Santos's Tuesday to Sunday scripts for social posts sit under Social Media Post. The
// card and its buttons stay as they are.
export function pillCategory(a: PillCard): string {
  if (courseCardKind(a) !== null) return "courses";
  if (a.category === "video_script" && a.source === "amelia_video_script") return "social";
  if (a.category === "division_briefing") return "revenue_growth";
  return a.category;
}

// Kwame Asante's proposals and Ingrid Larsen's press releases share the social category for filing.
export function isProposalsPressCard(a: PillCard): boolean {
  return a.category === "social" && (a.platform === "Proposal" || a.platform === "Press");
}

// Order of the cards under Social Media Post (Dec 5, 2026): the newest day is on top, and within a day
// Darius King leads, then Ravi Gupta, Amelia Santos and Nia Robinson. A card's day is the date it was
// made, Central time, so the order holds whatever time each card arrives.
const SOCIAL_AGENT_ORDER = ["Darius King", "Ravi Gupta", "Amelia Santos", "Nia Robinson"];

const centralDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" });

export function sortSocialPosts<T extends { created_at: string; agent_name: string }>(cards: T[]): T[] {
  const rank = (name: string) => {
    const i = SOCIAL_AGENT_ORDER.indexOf(name);
    return i === -1 ? SOCIAL_AGENT_ORDER.length : i;
  };
  return cards
    .map(card => ({ card, made: new Date(card.created_at) }))
    .sort((a, b) =>
      centralDay.format(b.made).localeCompare(centralDay.format(a.made)) ||
      rank(a.card.agent_name) - rank(b.card.agent_name) ||
      b.made.getTime() - a.made.getTime())
    .map(x => x.card);
}
