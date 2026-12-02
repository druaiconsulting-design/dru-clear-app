// api/_lib/directToDeanna.ts
// These agents' work goes straight to DeAnna's Hub card. It skips Isabella's
// compliance check, the governance panel and the pipeline review. Saving it with
// status 'pipeline_approved' is what lets Raymond pick it up and build the card.
// DeAnna set the first six on Dec 1, 2026: her finance team and her account team.
// She added the AI Governance team the same day. Raymond builds them one AI Governance card.

export const DIRECT_TO_DEANNA_AGENTS: readonly string[] = [
  'Yuki Tanaka',    // Weekly Financial Report
  'Diego Reyes',    // Weekly Expense Report
  'Marcus Chen',    // Weekly Tax Strategy
  'Amara Okafor',   // Weekly Legal
  'Andre Mitchell', // SEO/SEM report
  'Hyun-Ji Kim',    // Analytics & ROI report
  'Khalid Hassan',  // Disclaimer Writer (AI Governance)
  'Sofia Petrov',   // Privacy Policy (AI Governance)
  'James Osei',     // Contract Writer (AI Governance)
  'Mei Lin',        // Brand Protection (AI Governance)
  'Rafael Torres',  // Continuous Learning (AI Governance)
];

export function isDirectToDeanna(agentName: unknown): boolean {
  return DIRECT_TO_DEANNA_AGENTS.includes(String(agentName ?? '').trim());
}
