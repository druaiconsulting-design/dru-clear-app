// api/_lib/directToDeanna.ts
// These six agents' work goes straight to DeAnna's Hub card. It skips Isabella's
// compliance check, the governance panel and the pipeline review. Saving it with
// status 'pipeline_approved' is what lets Raymond pick it up and build the card.
// DeAnna set this list on Dec 1, 2026: her finance team and her account team.

export const DIRECT_TO_DEANNA_AGENTS: readonly string[] = [
  'Yuki Tanaka',    // Weekly Financial Report
  'Diego Reyes',    // Weekly Expense Report
  'Marcus Chen',    // Weekly Tax Strategy
  'Amara Okafor',   // Weekly Legal
  'Andre Mitchell', // SEO/SEM report
  'Hyun-Ji Kim',    // Analytics & ROI report
];

export function isDirectToDeanna(agentName: unknown): boolean {
  return DIRECT_TO_DEANNA_AGENTS.includes(String(agentName ?? '').trim());
}
