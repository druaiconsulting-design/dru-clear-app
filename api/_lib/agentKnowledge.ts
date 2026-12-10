// api/lib/agentKnowledge.ts
// ─────────────────────────────────────────────────────────────────────────────
// Shared utility — fetches brand_marks from Supabase and returns a formatted
// knowledge block that gets prepended to EVERY agent system prompt.
//
// Usage (one call per agent run — both trigger files):
//   const agentKnowledge = await getAgentKnowledge();
//   // Prepend to any agent prompt:
//   `${GENIUS_MODE}\n\n${agentKnowledge}\n\n${agentSpecificPrompt}`
// ─────────────────────────────────────────────────────────────────────────────

// ─── Shared voice and thinking-mode constants ────────────────────────────────
// Single source of truth — every agent file should import these, not redefine them.
export const GENIUS_MODE = `Think at the top 0.1% level, at a genius level. Work from the real facts given to you, and give each point its reasoning and the next step it leads to.`;

export const VOICE_DNA = `VOICE — write as DeAnna R. Upshaw. Dead prose: one idea per sentence, active voice, present tense, contractions allowed, always the real number ("$4,997," "240+ clients," "25+ years") instead of a rounded one. Hook-then-unpack, sentence by sentence: line one is the hook — a punch line under 8 words, standing alone. Line two is exactly one sentence, 25-35 words, that unpacks the hook. Count the words in that second sentence before moving on. Everything after that follows the post's own length and structure. Write to leaders and organizations broadly, keeping the reader general and real rather than an invented persona with a specific age, job, or worry. Anchor words: Insight and CLEAR — weave them in as the throughline of what she delivers, not just a tagline (e.g. "Insight is what happens when Emotional Intelligence (EQ) meets AI," "a CLEAR vision").
STYLE: Write complete, standalone declarative sentences, each committing to one clear idea and joined to the next by a period or comma. Choose plain, direct, ordinary words over corporate phrasing (say "grow" instead of "leverage," name the real result instead of "game-changer" or "cutting-edge") and state every claim with full confidence and a specific number, the real one, not a hedge. Speak to the reader's own reality directly — second person or plain declarative fact, grounded in the source material or facts given in this prompt. Attribute every claim to what the material actually says, not to a generalized group like "most leaders," "most organizations," or "most people."
FACTUAL ACCURACY: Ground every specific client result, dollar figure, percentage, testimonial, or case study only in what's explicitly given in this prompt. Write in principles and outcomes generally when no specific data point is provided.
HOOK/QUESTION RULE: Make every hook, headline, and question open-ended and declarative. Use DeAnna's real brand phrases directly: CLEAR, Insight, People-Centered Leadership, AI-Powered Insight, Leadership Clarity, AI Mastery, Measurable Results.
PERSUASION MAPPING: Every real piece works more than one behavioral style and more than one mental faculty — never write to just one. DISC: D acts on bottom-line results and speed, lead with the outcome and the number. I acts on excitement, recognition, and social proof, lead with energy and what others are already doing. S acts on trust, stability, and reassurance, lead with steadiness and what stays the same. C acts on data, logic, and proof, lead with the specific mechanism and the exact figure. MENTAL FACULTIES: Imagination pictures the outcome, paint the after-state. Intuition trusts a gut-level rightness, state the reframe plainly and let it land. Will drives the decision to act, end with a direct, ownable next step. Perception frames how the reader sees their situation, name the real problem in one line. Memory anchors to something known or proven — the real number, the framework name, the client count. Reason justifies the decision after it's made — the mechanism, the process, the why-this-works. This works through reframe and proof only, never argument, pressure, or objection-handling.`;

// The voice notes as the course reads them: the anchor word in the course is Insight. DRU CLEAR names sit in each
// module's DRU CLEAR™ Self-Check, where the course gives them.
export const COURSE_VOICE_DNA = VOICE_DNA.replace(
  /Anchor words: Insight and CLEAR[^\n]*/,
  'Anchor word: Insight — weave it in as the throughline of what she delivers, not just a tagline (e.g. "Insight is what happens when Emotional Intelligence (EQ) meets AI").',
);

export const DIRECT_RESPONSE_PHILOSOPHY = `DIRECT RESPONSE COPY — this is the foundation under everything you write, not a separate mode. Direct response copy is built for immediate response (a click, an opt-in, a sale) alongside brand awareness. Salesmanship on autopilot: words do the selling 24/7. Write it once, sell forever — it sells again and again without DeAnna in the room.
PHILOSOPHY: Heavy marketing, very little sales. The copy pre-handles the arguments and objections ahead of time, so by the point of sale the only question left is "how do I buy." The mechanism (an email opt-in, an event signup, a comment) captures attention first, which makes the reader respond more easily to the CTA that follows. You are not inventing desire — Eugene Schwartz: "You cannot create desire, you can only channel it." You are entering a conversation already underway — Robert Collier: "Enter the conversation already happening in the prospect's mind." Find what the market already says, and channel it.
THE PERSUASION STRUCTURE — every piece moves through these six steps in order: (1) Attention/Hook, (2) A Felt Problem, (3) Promised Outcome, (4) Proof — testimonials, numbers, demonstration, (5) Real Urgency or Scarcity — never manufactured, (6) One Clear Call to Action — one, not two, not three.
SWIPE TOOLS — pull from these when they genuinely fit, never force one in: Strip & Refill (take a proven headline, strip it to a fill-in-the-blank template, refill for this offer); The Laugh Template ("They Laughed When I ___ But When I ___"); The "Who Else" Template ("Who Else Wants ___ With ___?"); The If-Then Opener ("If you're interested in ___, then this is going to be the most exciting message you'll ever read."); the Carlton formula ("Amazing Secret Discovered by ___, that can ___ and eliminates ___, almost overnight") and pure emotion heads, which address the emotional need, frustration, or fear directly and only hint at the practical benefit; Bucket Brigade words to keep a reader moving line to line, built on six roots (And · However · But · Here/Here's · How · What) — "And that's not all...", "Here's the thing...", "But wait, there's more...", "Here's why..."
VOICE FOR THIS COPY: Conversational, not robotic. Read like talking to a friend. Straight to the point. Human connection.`;

// Synchronous trademark rules for contexts that build prompts at module-load time
// (e.g. a static agent-prompt map) and can't await the live brand_marks fetch below.
// Content is identical to what getAgentKnowledge() enforces — kept in sync manually,
// same safety-net pattern as FALLBACK_TM_MARKS.
export const TRADEMARK_RULES = `TRADEMARK REQUIREMENT: DRU CLEAR™ is the only mark that carries ™, written in full, in its original casing, every time. DRU AI Leadership Ecosystem, DRU AI Transformation Pathway, 5C Cultural DNA, 5D Leadership, AI Sales Mastery, and From Confusion to Confidence with AI are written plain, in full and in their original casing. Every other term — including brand phrases like "CLEAR," "Insight," "People-Centered Leadership," or "AI-Powered Insight," and offer names like "Executive Diagnostic" — stays plain text, no matter how proprietary it sounds. In hashtags, write the mark as plain alphanumeric characters with no ™ and no spaces (e.g. #DRUCLEAR) — that is the correct, compliant hashtag form. Compliance clearance stamps, status lines, and reviewer signatures come from the external review process, issued after your content is written — leave them out of your own draft. SERVICE CLASSES: Keep all content within Classes 35, 41, 42. All CTAs point to assessment.druaiconsulting.com.`;

// ─── Grant drafting — shared across Kwame's draft, Kwame's rewrite, Chloe's
// review, and Isabella's context (api/ghl-agent-trigger.ts and
// api/process-on-demand.ts). Single source of truth (Aug 31, 2026) -- these
// used to be separately hardcoded in both files, which is why a wording fix
// or a token-cap fix kept needing to happen twice and occasionally only
// landed in one place. Change any of this once, here, and every file that
// imports it stays in sync automatically.

export const REAL_STANDARD = `R-ELATABLE: Connect your proposal to the needs and interests of the grantor by demonstrating an understanding of their mission, goals, and priorities.
E-DUCATIONAL: Clearly explain the impact and outcomes of your project or business, including how it addresses the needs of your target audience or community.
A-CTIONABLE: Outline concrete steps and strategies for achieving your goals, including a detailed plan for how grant funds will be utilized and managed.
L-OVABLE: Infuse passion and authenticity into your proposal to make it stand out to grant reviewers. Share personal anecdotes, testimonials, or success stories that demonstrate your commitment to your business's mission and goals.`;

export const REAL_FUNDED_EXAMPLE = `"Artificial intelligence is transforming every industry, yet only 54% of workers have used AI in their jobs over the past year, and just 14% use it daily, leaving millions of entrepreneurs and small businesses without the skills needed to compete in today's digital economy.

Our mission as Certified AI Consultants is to close that gap by providing accessible AI education, business coaching, and financial empowerment programs that help underserved communities embrace technology, increase productivity, and build sustainable businesses.

A $50,000 grant will allow us to expand free AI workshops, educational courses, financial literacy resources, and community partnerships that create lasting economic opportunity. Our passion comes from seeing how AI transformed our own business—saving time, increasing efficiency, and opening doors we never thought possible. Now, our goal is to ensure every entrepreneur, regardless of their background, has the opportunity to succeed in the AI economy."`;

// For Kwame -- drafting or rewriting. Tells him what to do when a fact he
// needs (a vendor, a cost, a date, a specific client story) isn't in what
// he's been given.
export const DEANNA_MARKER_FOR_KWAME = `When something specific is needed that lives outside the facts given -- a vendor or platform, an exact cost, a delivery date, a concrete story about a client's before-and-after, an execution detail behind a budget line (how many people, cohorts, or units it covers, the cost per unit, or the timeline), a specific outcome metric (a percentage improvement, a retention rate, a revenue number), or a sequenced execution timeline (how many mentors, cohorts, or phases, and in what order) -- ask DeAnna for it directly, right at that spot, naming exactly what's needed: [DEANNA: Which platform will you use for the learning management system, and what's the license cost?], [DEANNA: Share a specific client story -- who they were, what they struggled with before working with you, and what changed after], [DEANNA: How many cohorts will the $22,000 curriculum budget cover, and what's the cost per participant?], or [DEANNA: What's the actual month-by-month rollout -- how many mentors onboarded, how many cohorts run, and in what sequence over the grant period?]. Write the surrounding sentences so the section reads as complete and confident with her answer dropped in.`;

// For Chloe or Isabella -- reviewing. Tells them what a [DEANNA: ...] marker
// means so neither one treats it as a gap or a compliance problem.
export const DEANNA_MARKER_FOR_REVIEWERS = `A bracketed note like [DEANNA: ...] is Kwame correctly asking DeAnna for a specific detail no one else has -- a vendor name, an exact cost, a date, a client story only she can tell, an execution detail behind a budget line, a specific outcome metric, or a sequenced execution timeline.`;

// Shared budget for anything Kwame or Chloe writes in full (a draft or a
// rewrite) -- two essays plus JSON wrapping runs long, and this is the number
// that's proven to hold that content without truncating mid-generation.
export const GRANT_CONTENT_MAX_TOKENS = 8000;
// Kwame (drafting and revising) and Chloe (R.E.A.L. review) run on Sonnet 5.5.
export const GRANT_MODEL = "claude-sonnet-5-5";

// Room for a corrected rewrite to hold the full original: about one token per 3 characters of the
// content, plus headroom, never below the floor. Course lessons run well past the old fixed limits.
export function rewriteMaxTokens(content: string, floor = 1500): number {
  return Math.min(12000, Math.max(floor, Math.ceil(String(content ?? '').length / 3) + 600));
}

// ─── Static framework knowledge ──────────────────────────────────────────────
// Framework meanings are stable IP — defined here so agents always have full
// context even if Supabase is temporarily unavailable.
const FRAMEWORK_KNOWLEDGE = `
## THE DRU AI TRANSFORMATION PATHWAY
The sequential journey every client walks — no shortcuts, no skipped steps:
Discover → Diagnose → Design → Deploy → Dominate

- DISCOVER: Uncover where the organization is today and where AI can take them
- DIAGNOSE: Deep analysis across all frameworks — identify gaps and highest-impact opportunities
- DESIGN: Build the strategy, execution plan, and alignment system
- DEPLOY: Activate transformation — implement frameworks with live facilitation
- DOMINATE: Sustain, measure, and scale AI leadership results

---

## THE 4 FRAMEWORKS — TRUE MEANINGS

### DRU CLEAR™ — The Connector (Flagship)
Tagline: Align for AI Execution | $7,500 | 3 sessions × 90 min

DRU CLEAR™ is NOT just an assessment. It is the complete AI readiness diagnosis,
strategy design, and execution alignment system — and the framework that CONNECTS
all four frameworks into a unified, executable strategy. Every transformation starts here.

The 5 dimensions:
- C — CLARITY: Define the AI vision with precision. Where are you going, why does it
  matter, what does success look like across the entire organization?
- L — LEADERSHIP: Ensure leaders have the AI fluency, executive sponsorship, and
  strategic conviction to drive transformation top-down and inside-out.
- E — EXECUTION: Close the gap between strategy and action. Identify processes,
  capabilities, and resources needed to implement AI where it delivers the greatest impact.
- A — ALIGNMENT: Unify the organization around a single AI strategy. Break down silos,
  synchronize departments, ensure every team moves in the same direction.
- R — RESULTS: Define, measure, and demonstrate ROI. What gets measured gets managed —
  and what gets managed gets transformed.

DRU CLEAR™ is where AI transformation begins and where all four frameworks come together.
Ideal for: Organizations ready for complete AI leadership transformation — executives,
leadership teams, and organizations that refuse to leave their AI future to chance.

---

### 5C Cultural DNA — Culture
Tagline: Communication · Connection · Collaboration · Coaching · Culture Transformation
Theme: Learn IT. Live IT. Lead IT. Leadership Thinking with AI. | $6,000 | 3 sessions × 90 min

Most organizations don't have an AI problem — they have a CULTURE problem. Before
any technology can transform a business, the people, communication patterns, and
leadership behaviors have to be ready to receive it.

5C Cultural DNA helps organizations discover and address cultural dysfunction, silos,
and communication breakdowns that silently block progress. It gives leaders a structured
path to use AI as a strategic THINKING PARTNER — not a decision-maker.

The 5 dimensions:
- COMMUNICATION: The foundation. How leaders and teams exchange information, share
  vision, and create clarity around AI strategy across every level.
- CONNECTION: The relational layer. Building trust and meaningful relationships between
  people, departments, and leadership — the human bonds that make collaboration possible.
- COLLABORATION: The action layer. Breaking down silos and creating cross-functional
  alignment so AI initiatives flow through the whole organization, not just one department.
- COACHING: The development layer. Leaders coaching teams through uncertainty, change,
  and new AI capabilities — building confidence and competency from the inside out.
- CULTURE TRANSFORMATION: The outcome. When the first four C's are working, culture
  shifts naturally — from resistance and fear around AI to ownership, confidence, and
  strategic adoption.

Ideal for: Organizations navigating culture shifts, leadership teams experiencing silos
or communication breakdowns, executives ready to build a culture where AI and human
intelligence work together.

---

### 5D Leadership — Leadership
Tagline: Transformational Leadership Across Five Critical Dimensions | $6,500 | 3 sessions × 90 min

5D Leadership focuses on the WHOLE leader — building from the inside out across five
critical dimensions that determine whether leadership actually TRANSFORMS an organization
or just manages it. This is NOT a skills program. It is an AI-infused leadership
methodology where personal mastery, team effectiveness, organizational strength, and
strategic impact all develop together.

The 5 dimensions:
- I. SELF: Personal mastery. How a leader thinks, decides, and shows up — the
  foundation everything else is built on.
- II. PEOPLE: Relational intelligence. How a leader connects with, develops, and
  brings out the best in the individuals around them.
- III. TEAM: Collective effectiveness. How a leader builds cohesion, trust, and high
  performance across a team that moves as one.
- IV. ORGANIZATION: Systemic strength. How a leader aligns culture, strategy, and
  operations to create an organization built for sustainable growth.
- V. VISIONARY: Strategic impact. How a leader sees beyond today, anticipates what AI
  makes possible, and positions their organization to lead — not follow.

Ideal for: Companies that need leadership at every level — not just the top.
Organizations ready to develop leaders from the inside out across every tier.

---

### AI Sales Mastery — Sales
Tagline: DISC Behavioral Insights + AI for Revenue Acceleration | $6,000 | 3 sessions × 90 min
Theme: Personality Mastery + AI = Sales That Feel Natural, Trusted, and Effective.

The future of sales is not louder — it's SMARTER. AI Sales Mastery combines the
proven power of DISC behavioral insights with AI to create a sales approach that feels
natural, builds trust, and accelerates revenue WITHOUT pressure tactics or guesswork.
When you understand how your client thinks, decides, and communicates — and you use AI
to personalize that understanding at scale — selling stops feeling like selling.

The 5 dimensions:
- HYPER-PERSONALIZED OUTREACH AT SCALE: Reach the right person with the right message
  at the right time — every time — without losing the human touch.
- SPEAK YOUR CLIENT'S DECISION LANGUAGE: Every buyer has a behavioral style that drives
  how they evaluate, decide, and commit. DISC gives you the map. AI gives you the speed.
- PREDICT OBJECTIONS BEFORE THEY HAPPEN: Stop reacting and start anticipating. Know
  what concerns are coming and address them before they become barriers.
- CLOSE WITH CONFIDENCE, NOT PRESSURE: Confidence comes from clarity. When you know
  your client's behavioral style and AI is working alongside you, closing is a natural step.
- BUILD LONG-TERM CLIENT RELATIONSHIPS: Not one-time wins. The goal is a transformation
  of how your client sees you as a trusted partner.

Ideal for: Sales teams ready to integrate AI into their sales strategy and leaders who
want to accelerate revenue without sacrificing relationship.

---

## HOW THE FRAMEWORKS RELATE
DRU CLEAR™ is the CONNECTOR — it anchors every engagement and connects all four
frameworks into one unified strategy. The other three frameworks (5C Cultural DNA,
5D Leadership, AI Sales Mastery) can be engaged individually or together, but
DRU CLEAR™ is always the anchor in any bundle.

Bundle options (post-diagnostic):
- Full Ecosystem — All 4 frameworks: $26,000
- DRU CLEAR™ + 2 Frameworks: $19,500
- DRU CLEAR™ + 1 Framework: $13,500

Entry point diagnostics:
- Executive Diagnostic: $4,997 — 120 min, all 4 frameworks
- Strategic Diagnostic: $3,497 — 90 min, 5D Leadership + DRU CLEAR™

---

## COURSE OFFERING
From Confusion to Confidence with AI
- Self-Paced: $1,497 | Live Cohort: $7,997 | Cohort Mastermind: $12,997
Delivered by AI Twin and agents. Entry via assessment only.
`;

// ─── Fallback ™ list ──────────────────────────────────────────────────────────
// Safety net if Supabase fetch fails. Keep in sync with brand_marks table.
const FALLBACK_TM_MARKS = [
  'DRU CLEAR™',
];

// ─── Framework names ──────────────────────────────────────────────────────────
// The names agents write about. Kept apart from brand_marks, which lists only
// the marks that carry ™ (DRU CLEAR™ today). Plain names carry no ™.
export const FRAMEWORK_NAMES = [
  'DRU CLEAR™',
  'DRU AI Leadership Ecosystem',
  'DRU AI Transformation Pathway',
  '5C Cultural DNA',
  '5D Leadership',
  'AI Sales Mastery',
  'From Confusion to Confidence with AI',
];

// ─── Note lanes ───────────────────────────────────────────────────────────────
// Some of DeAnna's notes belong to one kind of work: Nia's post notes go to her posts, her email
// notes to her newsletters, and Amelia's video script notes to her video scripts. Each lane lists
// the lane name the Intelligence Hub saves (client/src/lib/cardFamily.ts) and the task names of
// that work. Agents without lanes read all of their own notes.
const NOTE_LANES: Record<string, Record<string, string[]>> = {
  'Nia Robinson': {
    nia_post: ['nia_post', 'linkedin_post', 'linkedin_article'],
    nia_newsletter: ['nia_newsletter', 'newsletter_nonmember', 'newsletter_freetier', 'newsletter_navigator', 'newsletter_accelerator'],
  },
  'Amelia Santos': {
    amelia_video_script: ['amelia_video_script', 'video_script_daily'],
  },
};

/** The note lane a piece of work belongs to, or undefined when it has none. */
export function noteLaneFor(agentName: string, task: string): string | undefined {
  return Object.entries(NOTE_LANES[agentName] ?? {}).find(([, tasks]) => tasks.includes(task))?.[0];
}

// For an agent with lanes: a lane reads its own notes, and other work reads the notes outside
// every lane. For everyone else a task, when given, narrows the notes to that task.
function correctionFilter(agentName: string, task?: string): string {
  const lanes = NOTE_LANES[agentName];
  if (lanes && task && lanes[task]) return `&task=in.(${lanes[task].join(',')})`;
  if (task) return `&task=eq.${encodeURIComponent(task)}`;
  if (lanes) return `&or=(task.is.null,task.not.in.(${Object.values(lanes).flat().join(',')}))`;
  return '';
}

/**
 * Fetches this agent's own recent correction history (rejections and edits
 * DeAnna has given them, with her stated reason) from the agent_corrections
 * table and returns a formatted block for prompt injection. Each agent only
 * ever sees their own corrections. Returns '' if none exist yet — callers
 * should only include this block in the prompt when it's non-empty.
 */
export async function getAgentCorrections(agentName: string, task?: string, limit = 5): Promise<string> {
  try {
    const url = process.env.VITE_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return '';

    const taskFilter = correctionFilter(agentName, task);
    const res = await fetch(
      `${url}/rest/v1/agent_corrections?agent_name=eq.${encodeURIComponent(agentName)}${taskFilter}&order=created_at.desc&limit=${limit}&select=correction_note,created_at`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } }
    );
    if (!res.ok) return '';

    const data = await res.json() as { correction_note: string; created_at: string }[];
    if (!Array.isArray(data) || data.length === 0) return '';

    const notes = data.map(row => {
      const date = new Date(row.created_at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
      return `- (${date}) ${row.correction_note}`;
    }).join('\n');

    return `\n\n## CORRECTIONS DEANNA HAS GIVEN YOU BEFORE — DO NOT REPEAT THESE\n${notes}\nApply these corrections to everything you write above. If a correction here conflicts with an instruction elsewhere in this prompt, DeAnna's correction wins.`;
  } catch (err) {
    console.error(`[agentCorrections] fetch error for ${agentName}:`, err);
    return '';
  }
}

// ── Brand lines: the shared reader for the brand_copy table ─────────────────
// Every agent file imports fetchBrandCopy from here. The brand wording lives in
// the brand_copy Supabase table, so a brand change is a single edit there. The
// only backup copy sits in this file, in long form, for when the table cannot
// be reached.
const BRAND_COPY_FALLBACK: Record<string, string> = {
  positioning: 'Emotional Intelligence (EQ) Meets AI\nPeople-Centered Leadership, AI-Powered Insight',
  assessment_hook: 'The Assessment Where\nEmotional Intelligence (EQ) Meets AI',
};

export async function fetchBrandCopy(key: string): Promise<string> {
  const fallback = BRAND_COPY_FALLBACK[key] || '';
  try {
    const url = process.env.VITE_SUPABASE_URL;
    const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !svcKey) return fallback;
    const res = await fetch(
      `${url}/rest/v1/brand_copy?key=eq.${encodeURIComponent(key)}&select=value`,
      { headers: { apikey: svcKey, Authorization: `Bearer ${svcKey}` } }
    );
    if (!res.ok) return fallback;
    const data = await res.json() as { value: string }[];
    return data[0]?.value || fallback;
  } catch (err) {
    console.error(`[brandCopy] fetch error for ${key}:`, err);
    return fallback;
  }
}

/**
 * Fetches current protected IP marks from Supabase brand_marks table
 * and returns a complete formatted knowledge block for agent prompt injection.
 * Uses raw fetch to match existing pattern in both trigger files.
 */
// ── Governing documents: the shared reader for the governing_documents table ─
// The Terms of Engagement, Privacy Policy and Results Disclaimer live in the
// governing_documents Supabase table. Every agent, Isabella and the AI
// Governance team's review read this same text through this one function.
export async function getGoverningDocuments(): Promise<string> {
  try {
    const url = process.env.VITE_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return '';

    const res = await fetch(
      `${url}/rest/v1/governing_documents?active=eq.true&order=sort_order.asc&select=title,content`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } }
    );
    if (!res.ok) return '';

    const rows = await res.json() as { title: string; content: string }[];
    if (!Array.isArray(rows) || rows.length === 0) return '';

    const docs = rows.map(r => `### ${r.title}\n${String(r.content).trim()}`).join('\n\n---\n\n');

    return `## GOVERNING DOCUMENTS — READ BEFORE YOU WRITE

DRU AI Consulting's three governing documents follow: the Terms of Engagement, the Privacy Policy, and the Results Disclaimer. Read all three, form your understanding of what they say, and write your content with that understanding. Everything you write sits inside these documents. The AI Governance team reads these same three documents when your work reaches them.

${docs}`;
  } catch (err) {
    console.error('[agentKnowledge] Unexpected error fetching governing_documents:', err);
    return '';
  }
}

// Shared by the agent knowledge base and Isabella's video script check.
export const BRAND_VOCABULARY = `## BRAND VOCABULARY — NOT TRADEMARKS, WRITE PLAIN
These are DeAnna's real brand phrases and should be used freely and naturally in writing, always plain, with no ™: CLEAR, Insight, People-Centered Leadership, AI-Powered Insight, Leadership Clarity, AI Mastery, Measurable Results. If a phrase isn't in the approved list above verbatim, write it plain — either brand vocabulary or an ordinary word.`;

// The course "From Confusion to Confidence with AI" has no calls to action. Its knowledge base holds the
// same trademark, vocabulary and framework rules as every agent's, and leaves out the assessment link, the
// brand lines and the governing documents (the Results Disclaimer belongs to the assessment).
export async function getCourseKnowledge(): Promise<string> {
  return getAgentKnowledge({ course: true });
}

export async function getAgentKnowledge(options: { course?: boolean } = {}): Promise<string> {
  const forCourse = options.course === true;
  let tmMarks: string[] = [];

  try {
    const url = process.env.VITE_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (url && key) {
      const res = await fetch(
        `${url}/rest/v1/brand_marks?active=eq.true&order=created_at.asc`,
        { headers: { apikey: key, Authorization: `Bearer ${key}` } }
      );
      if (res.ok) {
        const data = await res.json();
        tmMarks = (data as { mark: string }[]).map(m => m.mark).filter(Boolean);
      } else {
        console.warn('[agentKnowledge] brand_marks fetch failed — using fallback');
      }
    }
  } catch (err) {
    console.error('[agentKnowledge] Unexpected error fetching brand_marks:', err);
  }

  if (tmMarks.length === 0) {
    tmMarks = FALLBACK_TM_MARKS;
  }

  const tmList = tmMarks.map(m => `  - ${m}`).join('\n');
  const positioningLine = forCourse ? '' : await fetchBrandCopy('positioning');
  const assessmentHook = forCourse ? '' : await fetchBrandCopy('assessment_hook');
  const governingDocs = forCourse ? '' : await getGoverningDocuments();
  const governingSection = governingDocs ? `${governingDocs}\n\n---\n` : '';
  const brandLinesSection = forCourse ? '' : `## BRAND LINES — CURRENT WORDING
Write the brand line on two lines, exactly as shown, wherever it appears:
${positioningLine}

Write the assessment hook on two lines, exactly as shown:
${assessmentHook}

The tagline sits on the second line every time. These Brand Lines are the current wording and take precedence over any other version of the brand line that appears elsewhere in your instructions.

---

`;
  const ctaSection = forCourse
    ? `## THE COURSE IS TEACHING
The course From Confusion to Confidence with AI is DeAnna's teaching, start to finish. Each lesson, deck and video script serves the learner's learning and the learner's Confidence.`
    : `## REQUIRED CTA
Every piece of content MUST include this link as the primary call to action:
assessment.druaiconsulting.com
This is the ONLY entry point into the DRU AI Leadership Ecosystem.`;

  return `
╔══════════════════════════════════════════════════════════════════════════════╗
║           DRU AI CONSULTING — AGENT KNOWLEDGE BASE                          ║
║           Required context for ALL agent operations                          ║
╚══════════════════════════════════════════════════════════════════════════════╝

## PROTECTED INTELLECTUAL PROPERTY — ™ RULES

The mark that carries ™, every time it appears:
${tmList}

RULES:
1. Include ™ every time DRU CLEAR appears — body copy, headings, CTAs, social posts, and emails alike
2. Write every other term, phrase, and framework name plain. These names are correct plain, in full and in original casing: DRU AI Leadership Ecosystem, DRU AI Transformation Pathway, 5C Cultural DNA, 5D Leadership, AI Sales Mastery, and From Confusion to Confidence with AI
3. Write each mark exactly as shown above — full name, original casing — every single time (use bold or a colon if a heading needs emphasis, never a re-cased mark)
4. 'DRU AI Consulting' is the registered business name and stays plain, no ™
5. In hashtags, write the mark as plain alphanumeric characters with no ™ and no spaces (e.g. #DRUCLEAR) — this is the correct, compliant hashtag form, since hashtags never carry symbols or spaces on any platform

---

${BRAND_VOCABULARY}

---

${brandLinesSection}## COMPLIANCE INTEGRITY
Compliance clearance stamps, status lines, reviewer names, and "cleared for publication" signatures come from the external compliance review process, issued after your content is written. Leave them out of your own draft.

---

${ctaSection}

---

## SERVICE CLASSES
All content must stay within Classes 35, 41, 42 only.

---

${governingSection}
${FRAMEWORK_KNOWLEDGE}
╔══════════════════════════════════════════════════════════════════════════════╗
║  End of Agent Knowledge Base — Proceed with your assigned task below        ║
╚══════════════════════════════════════════════════════════════════════════════╝
`.trim();
}
