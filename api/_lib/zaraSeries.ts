// api/_lib/zaraSeries.ts
// Zara Ahmed writes the Accelerator Circle (ACC) Bi-Weekly PDF.
// The series has 20 parts, in DeAnna's order: DRU CLEAR (Clarity, Leadership, Execution, Alignment, Results),
// 5D Leadership (Self, People, Team, Organization, Visionary), 5C Cultural DNA (Communication, Connection,
// Collaboration, Coaching, Culture Transformation), AI Sales Mastery (its five pillars). After the last part
// the series starts again at DRU CLEAR, Clarity. Each PDF holds one part with two lessons.
//
// Zara writes the cover title with the lesson text. She reads the cover titles of every earlier PDF (the
// published ones in weekly_pdfs and her own earlier cards) and writes a title and lessons that are new.
// She also picks a topic from DeAnna's licensed course library, reads that topic's Training Manual and
// Instructor Guide, and writes on what connects to DeAnna's own frameworks.
//
// The Monday run (ghl-agent-trigger.ts) and the run DeAnna starts herself (twin-on-demand.ts) both use this file,
// so both work from the same order, the same earlier titles and the same format.

import { sbGet, fetchLessonSource } from './simoneCourse.js';
import { askClaude } from './claude.js';

export const ZARA_MAX_TOKENS = 4000;
export const ZARA_MODEL = 'claude-sonnet-5-5';
export const ZARA_TASK = 'acc_weekly_pdf_content';

// Cards Zara wrote before this moment belong to earlier tests and the earlier format; the order begins here.
const ZARA_SERIES_START = '2026-12-06T00:00:00Z';

// The Training Manual comes first in the source text; this keeps the reading to a size that fits comfortably.
const SOURCE_CHARS = 200000;

export type ZaraPart = { framework: string; part: string };

export const ZARA_PARTS: ZaraPart[] = [
  { framework: 'DRU CLEAR™', part: 'Clarity' },
  { framework: 'DRU CLEAR™', part: 'Leadership' },
  { framework: 'DRU CLEAR™', part: 'Execution' },
  { framework: 'DRU CLEAR™', part: 'Alignment' },
  { framework: 'DRU CLEAR™', part: 'Results' },
  { framework: '5D Leadership', part: 'Self' },
  { framework: '5D Leadership', part: 'People' },
  { framework: '5D Leadership', part: 'Team' },
  { framework: '5D Leadership', part: 'Organization' },
  { framework: '5D Leadership', part: 'Visionary' },
  { framework: '5C Cultural DNA', part: 'Communication' },
  { framework: '5C Cultural DNA', part: 'Connection' },
  { framework: '5C Cultural DNA', part: 'Collaboration' },
  { framework: '5C Cultural DNA', part: 'Coaching' },
  { framework: '5C Cultural DNA', part: 'Culture Transformation' },
  { framework: 'AI Sales Mastery', part: 'Hyper-Personalized Outreach at Scale' },
  { framework: 'AI Sales Mastery', part: "Speak Your Client's Decision Language" },
  { framework: 'AI Sales Mastery', part: 'Predict Objections Before They Happen' },
  { framework: 'AI Sales Mastery', part: 'Close with Confidence, Not Pressure' },
  { framework: 'AI Sales Mastery', part: 'Build Long-Term Client Relationships' },
];

export type ZaraSeriesState = {
  n: number;            // 1 to 20
  part: ZaraPart;
  named: boolean;       // true when DeAnna named the part in her request
  titles: string[];     // cover titles of every earlier PDF
};

// DeAnna names a part by its framework and the part, for example "5C Coaching" or "DRU CLEAR Execution".
// The five AI Sales Mastery pillars are unique phrases, so they are found on their own.
const FRAMEWORK_PATTERNS: Array<{ framework: string; alias: string; filler: string }> = [
  { framework: 'DRU CLEAR™', alias: 'dru\\s*clear', filler: '' },
  { framework: '5D Leadership', alias: '5\\s*d', filler: '(?:leadership\\s*)?' },
  { framework: '5C Cultural DNA', alias: '5\\s*c', filler: '(?:cultural\\s*dna\\s*)?' },
  { framework: 'AI Sales Mastery', alias: '(?:ai\\s*)?sales\\s*mastery', filler: '' },
];
const PART_PATTERNS: Array<{ part: string; key: string }> = [
  { part: 'Culture Transformation', key: 'culture\\s*transformation' },
  { part: 'Communication', key: 'communication' },
  { part: 'Connection', key: 'connection' },
  { part: 'Collaboration', key: 'collaboration' },
  { part: 'Coaching', key: 'coaching' },
  { part: 'Clarity', key: 'clarity' },
  { part: 'Leadership', key: 'leadership' },
  { part: 'Execution', key: 'execution' },
  { part: 'Alignment', key: 'alignment' },
  { part: 'Results', key: 'results' },
  { part: 'Self', key: 'self' },
  { part: 'People', key: 'people' },
  { part: 'Team', key: 'team' },
  { part: 'Organization', key: 'organi[sz]ation' },
  { part: 'Visionary', key: 'visionary' },
];
const PILLAR_PATTERNS: Array<{ part: string; key: string }> = [
  { part: 'Hyper-Personalized Outreach at Scale', key: 'hyper[\\s-]*personali[sz]ed\\s*outreach' },
  { part: "Speak Your Client's Decision Language", key: 'decision\\s*language' },
  { part: 'Predict Objections Before They Happen', key: 'predict\\s*objections' },
  { part: 'Close with Confidence, Not Pressure', key: 'close\\s*with\\s*confidence' },
  { part: 'Build Long-Term Client Relationships', key: 'long[\\s-]*term\\s*client' },
];

export function findNamedPart(text: string): number | null {
  const t = String(text ?? '').toLowerCase();
  for (const p of PILLAR_PATTERNS) {
    if (new RegExp(p.key).test(t)) return ZARA_PARTS.findIndex(z => z.part === p.part) + 1;
  }
  for (const f of FRAMEWORK_PATTERNS) {
    for (const p of PART_PATTERNS) {
      const re = new RegExp(`\\b${f.alias}\\b™?[\\s:,\\-–—>]*${f.filler}[\\s:,\\-–—>]*\\b${p.key}\\b`);
      if (!re.test(t)) continue;
      const idx = ZARA_PARTS.findIndex(z => z.framework === f.framework && z.part === p.part);
      if (idx >= 0) return idx + 1;
    }
  }
  return null;
}

// Where the series stands: the part after the one on Zara's latest card, or the part DeAnna named.
// A card DeAnna rejected does not count, so that part is written again.
export async function getZaraSeriesState(task: string | null): Promise<ZaraSeriesState> {
  const cards = await sbGet(
    `approvals?agent_name=eq.${encodeURIComponent('Zara Ahmed')}&trigger_type=eq.${ZARA_TASK}&status=neq.rejected&created_at=gte.${ZARA_SERIES_START}&select=output,created_at&order=created_at.desc`
  );
  let last: number | null = null;
  for (const c of cards) {
    const m = /Series part:\s*(\d+)\s*of\s*20/i.exec(String(c.output ?? ''));
    if (m) { last = Number(m[1]); break; }
  }
  const next = last !== null ? (last % ZARA_PARTS.length) + 1 : (cards.length % ZARA_PARTS.length) + 1;
  const named = task ? findNamedPart(task) : null;
  const n = named ?? next;

  const published = await sbGet('weekly_pdfs?select=title&order=created_at.asc');
  const titles: string[] = [];
  for (const r of published) { const t = String(r.title ?? '').trim(); if (t) titles.push(t); }
  for (const c of [...cards].reverse()) {
    const m = /^\s*Cover title:\s*(.+)$/im.exec(String(c.output ?? ''));
    if (m && m[1].trim()) titles.push(m[1].trim());
  }
  return { n, part: ZARA_PARTS[n - 1], named: named !== null, titles };
}

// Zara chooses the licensed course topic that connects most closely to the part, then the full Training Manual
// and Instructor Guide for that topic are read for her.
export async function fetchZaraSource(s: ZaraSeriesState): Promise<{ topic: string; text: string } | null> {
  const rows = await sbGet('licensed_course_materials?status=eq.processed&select=licensed_title');
  const topics = Array.from(new Set(rows.map(r => String(r.licensed_title ?? '').split(' - ')[0].trim()).filter(Boolean))).sort();
  if (topics.length === 0) return null;
  let picked: string | null = null;
  try {
    const reply = await askClaude(
      'zara-series',
      `You are Zara Ahmed, Content Architect for DRU AI Consulting — DeAnna R. Upshaw, AI Authority. You are about to write the Accelerator Circle Bi-Weekly PDF on ${s.part.framework}, ${s.part.part}. DeAnna's licensed course library holds these topics:\n${topics.map(t => `- ${t}`).join('\n')}\n\nChoose the topic whose material connects most closely to ${s.part.framework}, ${s.part.part}, so you can write on it in DeAnna's own frameworks. Reply with the topic name exactly as listed.`,
      60,
      ZARA_MODEL
    );
    const answer = reply.replace(/^[-\s"']+|["'\s.]+$/g, '').toLowerCase();
    picked = topics.find(t => t.toLowerCase() === answer) ?? topics.find(t => answer.includes(t.toLowerCase())) ?? null;
  } catch (err) {
    console.error('[zara-series] topic choice failed:', err);
  }
  if (!picked) return null;
  const src = await fetchLessonSource(picked);
  if (!src.text) return null;
  return { topic: picked, text: src.text.slice(0, SOURCE_CHARS) };
}

// The words that go into Zara's instructions for this edition, for the Monday run and the run DeAnna starts.
export function buildZaraSeriesBlock(s: ZaraSeriesState, source: { topic: string; text: string } | null): string {
  const out: string[] = [];
  out.push(
    `This edition: part ${s.n} of 20 in the Accelerator Circle series, ${s.part.framework}, ${s.part.part}. The 20 parts run through DRU CLEAR™ (Clarity, Leadership, Execution, Alignment, Results), 5D Leadership (Self, People, Team, Organization, Visionary), 5C Cultural DNA (Communication, Connection, Collaboration, Coaching, Culture Transformation) and AI Sales Mastery (its five pillars); after the last part the series starts again at DRU CLEAR™, Clarity. This PDF holds 2 lessons, both written inside ${s.part.framework}, ${s.part.part}.`
  );
  out.push(
    `Open your output with these two lines, then a blank line, then the lessons:\nSeries part: ${s.n} of 20\nCover title: [the title you write for this PDF, naming its lesson focus in a few words, the way earlier cover titles do]`
  );
  out.push(
    s.titles.length > 0
      ? `Earlier cover titles (every PDF so far):\n${s.titles.map(t => `- ${t}`).join('\n')}\nWrite a cover title that differs from each one above, and choose lessons that bring teaching those titles have not covered.`
      : 'This is the first PDF in the series.'
  );
  if (source) {
    out.push(
      `Source material: DeAnna's licensed course library, topic "${source.topic}" (Training Manual and Instructor Guide, in full below). Read it and find what connects to ${s.part.framework}, ${s.part.part}. Write every lesson in DeAnna's voice and from DeAnna's own frameworks; the library gives you ideas, and the words, examples and stories are yours, fresh and brought up to date with AI woven in.\n\n----- ${source.topic} -----\n${source.text}\n----- end of source material -----`
    );
  }
  return out.join('\n\n');
}

// The page-by-page format, shared by the Monday run and the run DeAnna starts.
export const ZARA_LESSON_FORMAT = `Lesson pages — write 2 lessons, numbered LESSON 1 and LESSON 2. Each lesson holds these sections, in this order:

LESSON [N] — a short headline naming the lesson (this becomes the page title)

INSIGHT — the core teaching. Deep, specific, rooted inside the framework part above. This is where the strategic depth lives.

WHAT IT LOOKS LIKE IN PRACTICE — a concrete second-person scene (a named moment, a Thursday meeting, a real interaction) showing the Insight in action. Specific and human.

BE PROACTIVE — a concrete, forward-moving practice tied to the Insight, written in the same elevated, affirmative voice.

THIS WEEK'S ACTION — 3 short one-line steps, each a single doable action a member can complete this week.

REFLECTION — one powerful question that makes the member pause and answer for themselves.

The page layout adds the Rate Yourself scale between INSIGHT and WHAT IT LOOKS LIKE IN PRACTICE, so your text moves straight from one to the other.`;

// The last page of the PDF, named "What It Looks Like When You Put It All Together" and built in the order of the
// last page of "5 Leadership AI Lessons to Take Initiative Part 2". The page layout puts "Bring It to the Circle" in
// the top bar and adds the write-in lines and the QR code.
export const ZARA_SUMMARY_PAGE = `Last page — What It Looks Like When You Put It All Together. The page layout places "Bring It to the Circle" in the top bar, so your text starts with the title. The last page holds these parts, in this order:

Title — the cover title.

Subtitle — What It Looks Like When You Put It All Together

Opening — a short paragraph that draws the two lessons together into one direction.

Lesson lines — one line per lesson, in the form "Lesson N: Headline." followed by one or two sentences that carry the lesson's heart.

WHAT IT LOOKS LIKE IN PRACTICE — a short second-person scene looking ahead, showing the two lessons working together.

BE PROACTIVE — two or three sentences that point the member toward the one lesson that resonated most.

THIS WEEK'S ACTION — 3 short one-line steps for reviewing the lessons, choosing one and sharing it in the Accelerator Circle.

REFLECTION — one question that looks across both lessons.

Closing lines — Want to continue on your DRU AI Transformation Pathway journey with a custom-made, just-for-you roadmap? Click here frameworks.druaiconsulting.com
`;

// The example PDF Zara sees: the text of "5 Leadership AI Lessons to Take Initiative Part 2" (PDF #6), with the page
// headers, footers and date left to the layout. It shows the shape, length and voice of the format.
export const ZARA_EXAMPLE_PDF = `Example of the ACC Bi-Weekly PDF format — the text of "5 Leadership AI Lessons to Take Initiative Part 2". Let its shape guide you: the order of the parts, the length of each part, the voice, and how short the action steps are. Your PDF is built fresh from this edition's framework part and source material, so its title, lessons, scenes and words are your own. Your PDF carries 2 lessons numbered LESSON 1 and LESSON 2 (the example's two lessons are numbered 4 and 5 because it is the second half of a five-lesson series), and your last page lists your 2 lessons (the example's last page lists all five).

----- example: cover -----
5 Leadership AI Lessons to Take Initiative
Part 2
Take Initiative > Activity > Advantage
Two of the five strategies that distinguish successful leaders who use AI to compound strengths — with action steps and reflection prompts built in.

----- example: lesson page -----
LESSON 4
Strategy & Activity Compounding

INSIGHT
When an organization develops a comprehensive AI strategy and employs it, it achieves significant collaboration and gains a competitive advantage. The key lies in how AI is approached and integrated into the organization's objectives.

A compound strategy can be achieved when:
1. AI initiatives are intentionally aligned with the organization's strategic priorities.
2. They have clearly defined ownership.
3. They develop cumulatively over time.
4. They lead to results that are significantly amplified.

The capability matures into a reliable, scalable, and sustainable asset for the organization. This is the distinction that the DRU AI Transformation Pathway endeavors to establish.

Adoption is a starting point, not a destination. The question is whether you're building toward something deliberate.

WHAT IT LOOKS LIKE IN PRACTICE
You systematically review the AI activities within your organization, both through formal procedures and informal observations. The findings are unexpected: three individuals are utilizing AI for meeting summaries, while a member of the marketing team employs it for content drafting. These activities are isolated, lacking integration with each other or with your primary objectives. Rather than discontinuing these efforts, a more effective approach is to map out these initiatives, establish meaningful connections, and develop a strategic pathway towards deliberate and coordinated AI utilization. This exemplifies leadership in harnessing AI effectively.

BE PROACTIVE
Establish a purposeful trajectory from your current position to your desired destination. Integrate AI initiatives with your strategic priorities, designate explicit responsibilities, and establish milestones that indicate your progress.

THIS WEEK'S ACTION
- Audit what AI activity is already happening in your org — formally or informally.
- Map it against your top three priorities.
- Anything that doesn't connect is distraction. The rest is your foundation.

REFLECTION
Would you be able to articulate your AI strategy in a single sentence, if requested?

----- example: second lesson page -----
LESSON 5
Leaders Learning & Winning With AI

INSIGHT
Leadership with AI necessitates leaders who comprehend the capabilities involved at a strategic leadership level. They must be able to ask pertinent questions, assess appropriate investments, and establish an organizational culture where learning is expected at all tiers, beginning with top management.

When leaders first invest in their own AI literacy, something shifts. Decisions stop being either rubber-stamped or blocked. Real judgment enters the room. The organization gains a leader who can tell the difference between what's possible and what's hype.

Everything Rises and Falls on Leadership. AI literacy is no exception.

WHAT IT LOOKS LIKE IN PRACTICE
A leader dedicates an hour every day to utilizing an AI tool on an authentic task. This task constitutes a genuine component of her actual work. They are notably surprised by its capabilities. Additionally, they are surprised by the areas where it produces inaccuracies. Both observations are valuable. They depart with specific questions they would not have previously contemplated — and with a markedly altered perception of what being AI-ready signifies for their team.

BE PROACTIVE
Begin by enhancing your personal understanding of AI. Dedicate time to engaging with the available tools. Observe their capabilities and limitations carefully. Pose the questions you have been hesitant to ask. Currently, the leading innovators are those who demonstrate the greatest curiosity and honesty.

THIS WEEK'S ACTION
- Spend at least 60 minutes using an AI tool on a task.
- Notice exactly where it surprises you.
- Bring that observation into the Accelerator Circle.

REFLECTION
Is there an AI-related question you've been hesitant to ask because it feels outside your comfort zone?

----- example: last page -----
The 5 Leadership AI Lessons to Take to Initiative
What It Looks Like When You Put It All Together

Leadership with AI isn't a single decision. It's a direction — one you build through a series of moves that compound on each other over time.

Lesson 1: Clarity Comes from Starting, Jump In! Clarity arises from careful planning and decisive action. A single pilot program will impart considerable knowledge. Allocate sufficient time to implement one.
Lesson 2: When You Own An AI Strategy, Everything Changes. Lead the pathway. See the possibilities, enjoy the journey.
Lesson 3: Establish the Foundation for AI Development. Leaders who foster an environment conducive to growth and cultivate a culture of open dialogue are prepared to elevate the organization to a higher level.
Lesson 4: Strategy & Activity Compounding. When an organization develops a comprehensive AI strategy and employs it, it achieves significant collaboration and gains a competitive advantage.
Lesson 5: Leaders Learning & Winning with AI. Stay curious, learn, take action, dominate, and win.

WHAT IT LOOKS LIKE IN PRACTICE
Eighteen months from now, you will reflect on this week as the moment when you chose to lead differently with AI — not because you had all the answers, but because you selected the path that resonated most and took the initial step. This is the typical beginning of Leadership with AI.

BE PROACTIVE
Select the most resonant action, execute the corresponding step, and incorporate your insights into the Circle. Subsequently, choose the next action. The leaders who achieve the greatest progress are the ones who took the initial step.

THIS WEEK'S ACTION
- Review all lessons and select the urgent one.
- Write down the specific action you will take this week.
- Share it in the Accelerator Circle.

REFLECTION
Looking at all five lessons together — which one would have the biggest impact on how your organization works with AI?

Want to continue on your DRU AI Transformation Pathway journey with a custom-made, just-for-you roadmap? Click here
frameworks.druaiconsulting.com
----- end of example -----`;
