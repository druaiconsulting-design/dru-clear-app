// api/_lib/courseCards.ts
// The course steps: write, check, put the card in DeAnna's Hub. Used by her approval (api/course-flow.ts),
// the morning runs (api/ghl-agent-trigger.ts) and the on-demand run (api/process-on-demand.ts).
//
// A course card always reaches her Hub. Isabella Moreno checks it and makes her corrections, and the AI
// Governance panel checks it. When either one still objects, or a check breaks, the card carries the
// reason in approvals.review_note and DeAnna decides what happens to it.
//
// Queue statuses used here ('course_writing', 'course_review') are ones the queue reviewers leave alone.

import { GENIUS_MODE, COURSE_VOICE_DNA, getCourseKnowledge, getAgentCorrections, getGoverningDocuments, noteLaneFor } from './agentKnowledge.js';
import { askClaude } from './claude.js';
import { COURSE_STALE_MS, isDeadClaim } from './courseClaims.js';
import {
  SIMONE_CODE, SIMONE_MODEL, COURSE_LESSON_MAX_TOKENS, fetchCourse, fetchLessonSource, buildCourseReading,
  lessonTask, lessonHeading, pickNextLesson, courseCardLabel, courseCardHeading, fetchEarlierLessons,
} from './simoneCourse.js';
import { lessonProblems, stepProblems, withHeading, fixRequest, wordCount, MAX_FIX_ROUNDS } from './courseChecks.js';
import {
  THEO_CODE, THEO_MODEL, THEO_COURSE_MAX_TOKENS, deckTask, fetchApprovedDecks, approvedDeckText,
  pickNextDeckLesson, buildDeckReading,
} from './theoCourse.js';
import {
  AMELIA_CODE, AMELIA_MODEL, AMELIA_COURSE_MAX_TOKENS, videoTask, fetchApprovedLessons, approvedLessonText,
  pickNextVideoLesson, buildVideoReading,
} from './ameliaCourse.js';
import { reviewWithIsabella, writeAgentCorrection } from '../cmd-isabella.js';
import { reviewWithGovernance } from '../cmd-governance.js';

const DIVISION = 'Client Delivery';
// No new correction is started after this much of the function's 300 seconds has passed.
const CORRECTION_WINDOW_MS = 180 * 1000;
// No new round with the writer is started after this much of the function's 300 seconds has passed.
const FIX_WINDOW_MS = 140 * 1000;

export type CourseAgentId = 'simone' | 'theo' | 'amelia';

export interface CourseStep {
  agentId: CourseAgentId; agentName: string; category: string; task: string;
  code: string; reading: string; model: string; maxTokens: number;
  // The automatic check on the written text: it returns the text with its heading line set and what still needs changing.
  verify?: (text: string) => { text: string; problems: string[] };
  // What the writer reads when the text goes back to her for changes (no licensed source), and what the text is called.
  fixReading?: string; kind?: 'lesson' | 'deck script' | 'video script';
}

export interface CourseRow {
  id: string; agent_id: string; agent_name: string; division: string; task: string; category: string;
  raw_output: string; priority: string; status: string; created_at: string;
  raymond_notes?: string | null;
}

export interface CourseResult {
  outcome: 'carded' | 'already_there' | 'not_written';
  task: string; csq_id?: string; approval_id?: string; review_note?: string | null;
}

export function isCourseTask(task: unknown): boolean {
  return courseCardLabel(String(task ?? '')) !== null;
}

// ─── Database ────────────────────────────────────────────────────────────────
// A failed read or write throws, so a step stops before it can write a lesson twice or lose a card.

export async function db(path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<any[]> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase settings are missing');
  const res = await fetch(`${url}/rest/v1/${path}`, {
    method: init.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}`, ...(init.prefer ? { Prefer: init.prefer } : {}) },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  if (!res.ok) throw new Error(`database ${init.method ?? 'GET'} ${path.split('?')[0]} failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : [];
}

const insertRow = async (table: string, body: unknown): Promise<string> => {
  const rows = await db(table, { method: 'POST', body, prefer: 'return=representation' });
  if (!rows?.[0]?.id) throw new Error(`database insert into ${table} returned no row`);
  return rows[0].id;
};
const updateQueue = (id: string, body: unknown) => db(`chief_of_staff_queue?id=eq.${id}`, { method: 'PATCH', body, prefer: 'return=minimal' });
const removeQueue = (id: string) => db(`chief_of_staff_queue?id=eq.${id}`, { method: 'DELETE', prefer: 'return=minimal' });

// Takes the step by saving an empty row for it. Returns that row, or null when the step is already taken.
async function claim(step: CourseStep): Promise<CourseRow | null> {
  const query = `chief_of_staff_queue?agent_id=eq.${step.agentId}&task=eq.${encodeURIComponent(step.task)}&status=neq.rejected&select=id,status,created_at&order=created_at.asc,id.asc`;
  const before = await db(query);
  for (const dead of before.filter(isDeadClaim)) await removeQueue(dead.id);
  if (before.some(r => !isDeadClaim(r))) return null;
  const row = {
    agent_id: step.agentId, agent_name: step.agentName, division: DIVISION, task: step.task, category: step.category,
    raw_output: '', priority: 'normal', status: 'course_writing', retry_count: 0,
  };
  const id = await insertRow('chief_of_staff_queue', row);
  // Two requests at the same moment can both save a row. The earliest one writes.
  const after = (await db(query)).filter(r => !isDeadClaim(r));
  if (after[0] && after[0].id !== id) { await removeQueue(id); return null; }
  const saved = await db(`chief_of_staff_queue?id=eq.${id}&select=*`);
  return saved[0] as CourseRow;
}

// ─── The card ────────────────────────────────────────────────────────────────

async function findCard(row: CourseRow): Promise<string | null> {
  const rows = await db(`approvals?agent_name=eq.${encodeURIComponent(row.agent_name)}&trigger_type=eq.${encodeURIComponent(row.task)}&created_at=gte.${encodeURIComponent(row.created_at)}&select=id&limit=1`);
  return rows[0]?.id ?? null;
}

// One card per written step. The card holds the text as reviewed; the reason, when there is one, is kept
// beside it so an approved card still holds the lesson, deck or script alone.
export async function putCourseCard(row: CourseRow, content: string, reviewNote: string | null, onDemand: boolean): Promise<string> {
  const existing = await findCard(row);
  if (existing) return existing;
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
  let output = content;
  if (onDemand) {
    for (const cutoff of ['## COMPLIANCE AUDIT', 'COMPLIANCE AUDIT', '## Isabella', 'CORRECTION REQUIRED']) {
      const at = output.indexOf(cutoff);
      if (at !== -1) output = output.slice(0, at).trim();
    }
    output = output.replace(/\*\*(.*?)\*\*/g, '$1').replace(/\*(.*?)\*/g, '$1');
  }
  return insertRow('approvals', {
    source: onDemand ? 'twin_on_demand' : `${row.agent_id}_content`,
    trigger_type: row.task,
    agent_name: row.agent_name,
    agent_role: row.division,
    division: row.division,
    task_brief: `${(await courseCardHeading(row.task)) ?? courseCardLabel(row.task)} — ${onDemand ? 'On-Demand: ' : ''}${row.agent_name} | ${today}`,
    output,
    status: 'pending',
    notify_deanna: onDemand,
    priority: onDemand || row.priority === 'high' ? 'high' : 'normal',
    category: 'content_review',
    platform: null,
    review_note: reviewNote,
  });
}

// ─── Check, then card ────────────────────────────────────────────────────────

const short = (message: unknown): string => String(message instanceof Error ? message.message : message).replace(/\s+/g, ' ').slice(0, 200);

export interface CourseCheck { content: string; review: Record<string, unknown>; reasons: string[]; objection: string | null }

// Isabella Moreno's check, with her corrections, then the AI Governance panel's check, on the text in
// row.raw_output. It saves nothing: it returns the checked text, the verdicts, the reasons DeAnna is shown
// when either one objects or a check breaks, and Isabella Moreno's objection when she still has one.
export async function checkCourseText(row: CourseRow, startedAt: number): Promise<CourseCheck> {
  const reasons: string[] = [];
  const review: Record<string, unknown> = {};
  let objection: string | null = null;

  const isabella = await reviewWithIsabella(row, { deadline: startedAt + CORRECTION_WINDOW_MS });
  const content = isabella.content;
  review.raw_output = content;
  review.isabella_flags = isabella.flags;
  if (isabella.error) {
    reasons.push(`Isabella Moreno's check broke, so she has not cleared this. (${short(isabella.error)})`);
  } else if (!isabella.cleared) {
    reasons.push(`Isabella Moreno still objects: ${isabella.notes || isabella.flags}`);
    review.correction_notes = isabella.notes;
    objection = isabella.notes;
  } else {
    review.isabella_cleared_at = new Date().toISOString();
  }

  try {
    const panel = await reviewWithGovernance({ ...row, raw_output: content }, await getGoverningDocuments());
    review.governance_cleared = panel.cleared === true;
    review.governance_notes = panel.governance_notes ?? '';
    review.governance_flags = panel.flags ?? 'none';
    review.governance_cleared_at = new Date().toISOString();
    if (panel.cleared === true) {
      review.compliance_score = panel.compliance_score ?? 8;
      review.legal_notes = panel.legal_notes ?? '';
    } else {
      const flag = panel.flags && panel.flags !== 'none' ? ` (${panel.flags})` : '';
      reasons.push(`The AI Governance panel objects: ${panel.governance_notes ?? 'no detail given'}${flag}`);
    }
  } catch (error) {
    console.error(`[course] Governance check failed for ${row.task}:`, error);
    review.governance_cleared = false;
    review.governance_notes = 'Governance review failed.';
    reasons.push(`The AI Governance panel's check broke, so the panel has not cleared this. (${short(error)})`);
  }

  return { content, review, reasons, objection };
}

export async function reviewAndCard(row: CourseRow, startedAt: number, openItems: string[] = []): Promise<CourseResult> {
  const onDemand = String(row.raymond_notes ?? '').startsWith('On-demand request');
  const carded = await findCard(row);
  if (carded) {
    await updateQueue(row.id, { status: 'raymond_processed', raymond_processed: true, raymond_processed_at: new Date().toISOString(), approval_id: carded });
    return { outcome: 'carded', task: row.task, csq_id: row.id, approval_id: carded };
  }

  const { content, review, reasons, objection } = await checkCourseText(row, startedAt);
  if (objection) await writeAgentCorrection(row.agent_name, objection, row.id);

  // The checked text is saved before the card, so a card that fails to save can be finished later.
  await updateQueue(row.id, review);
  if (openItems.length > 0) reasons.unshift(`The automatic check still finds ${openItems.length === 1 ? 'this' : 'these'} after ${MAX_FIX_ROUNDS} rounds with the writer:\n${openItems.map(i => `- ${i}`).join('\n')}`);
  const note = reasons.length > 0 ? reasons.join('\n\n') : null;
  const approvalId = await putCourseCard(row, content, note, onDemand);

  await updateQueue(row.id, note
    ? { status: 'raymond_processed', raymond_processed: true, raymond_processed_at: new Date().toISOString(), approval_id: approvalId }
    : { status: 'governance_cleared', approval_id: approvalId });
  console.log(`[course] Card in the Hub: ${row.agent_name} — ${row.task}${note ? ' (with a reason for DeAnna)' : ''}`);
  return { outcome: 'carded', task: row.task, csq_id: row.id, approval_id: approvalId, review_note: note };
}

// ─── Write ───────────────────────────────────────────────────────────────────

// The writer's text for one step, then the automatic check: what it finds goes back to the writer, who makes the
// changes, before Isabella Moreno sees the text. Returns the text and whatever the check still finds after the
// writer's tries.
async function generateStepText(step: CourseStep, sourceFile: string, startedAt: number): Promise<{ text: string; openItems: string[] }> {
  const knowledge = await getCourseKnowledge();
  const corrections = await getAgentCorrections(step.agentName, noteLaneFor(step.agentName, step.task));
  let text = '';
  // A write that spends its whole room before any text arrives gets a second try.
  for (let attempt = 1; attempt <= 2 && !text.trim(); attempt++) {
    text = await askClaude(sourceFile, `${GENIUS_MODE}\n\n${knowledge}\n\n${COURSE_VOICE_DNA}\n\n${step.code}\n\n${step.reading}${corrections}`, step.maxTokens, step.model, 'medium');
    if (!text.trim()) console.error(`[course] ${step.task}: attempt ${attempt} came back without text`);
  }
  if (!text.trim()) throw new Error('no text came back');
  let openItems: string[] = [];
  if (step.verify) {
    let checked = step.verify(text);
    for (let round = 1; round <= MAX_FIX_ROUNDS && checked.problems.length > 0 && Date.now() - startedAt < FIX_WINDOW_MS; round++) {
      console.log(`[course] ${step.task}: sent back to ${step.agentName} (round ${round}, ${checked.problems.length} items, ${wordCount(checked.text)} words)`);
      try {
        const fixed = await askClaude(sourceFile, `${GENIUS_MODE}\n\n${knowledge}\n\n${COURSE_VOICE_DNA}\n\n${step.code}\n\n${step.fixReading ?? ''}${corrections}\n\n${fixRequest(step.kind ?? 'lesson', checked.text, checked.problems)}`, step.maxTokens, step.model, 'medium');
        if (!fixed.trim()) break;
        checked = step.verify(fixed);
      } catch (error) {
        console.error(`[course] ${step.agentName} could not make the changes on ${step.task}:`, error);
        break;
      }
    }
    text = checked.text;
    openItems = checked.problems;
  }
  return { text, openItems };
}

export async function writeCourseStep(step: CourseStep, sourceFile: string, startedAt: number = Date.now()): Promise<CourseResult> {
  const row = await claim(step);
  if (!row) return { outcome: 'already_there', task: step.task };
  let text = '';
  let openItems: string[] = [];
  try {
    ({ text, openItems } = await generateStepText(step, sourceFile, startedAt));
    await updateQueue(row.id, { raw_output: text, status: 'course_review' });
  } catch (error) {
    // Nothing was written, so the step is opened again for the next run.
    console.error(`[course] ${step.agentName} could not write ${step.task}:`, error);
    await removeQueue(row.id).catch(() => {});
    return { outcome: 'not_written', task: step.task };
  }
  return reviewAndCard({ ...row, raw_output: text, status: 'course_review' }, startedAt, openItems);
}

// One-time use (a route that has since been removed): Simone writes a lesson again with the current code, and the new
// lesson goes onto the lesson's existing card in the Hub in place of the old text and any edit on it.
export async function rewriteLessonOnCard(taskLabel: string, sourceFile: string, startedAt: number = Date.now()): Promise<{ ok: boolean; detail: string }> {
  const course = await fetchCourse();
  const lesson = course.lessons.find(l => lessonTask(l) === taskLabel);
  if (!lesson) return { ok: false, detail: `No lesson in the course records matches ${taskLabel}.` };
  const cards = await db(`approvals?agent_name=eq.${encodeURIComponent('Simone Laurent')}&trigger_type=eq.${encodeURIComponent(taskLabel)}&status=eq.pending&select=id&order=created_at.desc`);
  if (cards.length !== 1) return { ok: false, detail: `Expected one waiting card for ${taskLabel} and found ${cards.length}.` };
  const rows = await db(`chief_of_staff_queue?agent_id=eq.simone&task=eq.${encodeURIComponent(taskLabel)}&status=neq.rejected&select=*&order=created_at.desc&limit=1`);
  const queued = rows[0] as CourseRow | undefined;
  if (!queued) return { ok: false, detail: `No queue row found for ${taskLabel}.` };

  const step = await lessonStep(course, lesson);
  if (!step) return { ok: false, detail: `The licensed files for ${lesson.title} could not be read.` };
  const { text, openItems } = await generateStepText(step, sourceFile, startedAt);
  const { content, review, reasons, objection } = await checkCourseText({ ...queued, raw_output: text, status: 'course_review' }, startedAt);
  if (objection) await writeAgentCorrection(queued.agent_name, objection, queued.id);
  if (openItems.length > 0) reasons.unshift(`The automatic check still finds ${openItems.length === 1 ? 'this' : 'these'} after ${MAX_FIX_ROUNDS} rounds with the writer:\n${openItems.map(i => `- ${i}`).join('\n')}`);
  const note = reasons.length > 0 ? reasons.join('\n\n') : null;
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
  await updateQueue(queued.id, { ...review, raw_output: content, correction_notes: objection ?? '' });
  await db(`approvals?id=eq.${cards[0].id}&status=eq.pending`, {
    method: 'PATCH', prefer: 'return=minimal',
    body: { output: content, edited_output: null, review_note: note, task_brief: `${lessonHeading(lesson)} — ${queued.agent_name} | ${today}` },
  });
  return { ok: true, detail: `${taskLabel}: ${wordCount(content)} words${note ? ', with a reason on the card' : ''}` };
}

// A written step whose checks or card stopped part way is finished before anything new is written.
export async function finishWaitingStep(agentId: CourseAgentId, startedAt: number): Promise<CourseResult | null> {
  const before = new Date(Date.now() - COURSE_STALE_MS).toISOString();
  const rows = await db(`chief_of_staff_queue?agent_id=eq.${agentId}&status=eq.course_review&created_at=lt.${encodeURIComponent(before)}&select=*&order=created_at.asc&limit=1`);
  return rows[0] ? reviewAndCard(rows[0] as CourseRow, startedAt) : null;
}

// ─── The three steps ─────────────────────────────────────────────────────────

type Course = Awaited<ReturnType<typeof fetchCourse>>;
type Lesson = Course['lessons'][number];

async function lessonStep(course: Course, lesson: Lesson): Promise<CourseStep | null> {
  const source = await fetchLessonSource(lesson.title);
  if (!source.text) { console.error(`[course] No licensed files found for ${lesson.title}`); return null; }
  const earlier = await fetchEarlierLessons(lesson);
  const earlierText = earlier.map(e => e.text).join('\n');
  return {
    agentId: 'simone', agentName: 'Simone Laurent', category: 'course_architecture', task: lessonTask(lesson),
    code: SIMONE_CODE, reading: buildCourseReading(course.modules, course.lessons, lesson, source, earlier),
    model: SIMONE_MODEL, maxTokens: COURSE_LESSON_MAX_TOKENS,
    kind: 'lesson', fixReading: buildCourseReading(course.modules, course.lessons, lesson, null, earlier),
    verify: (text: string) => {
      const fixed = withHeading(text, lessonHeading(lesson));
      return { text: fixed, problems: lessonProblems(fixed, lesson, earlierText) };
    },
  };
}

function deckStep(course: Course, lesson: Lesson, lessonText: string): CourseStep {
  const reading = buildDeckReading(course.modules, course.lessons, lesson, lessonText);
  return {
    agentId: 'theo', agentName: 'Theo Nguyen', category: 'presentation_design', task: deckTask(lesson),
    code: THEO_CODE, reading, model: THEO_MODEL, maxTokens: THEO_COURSE_MAX_TOKENS,
    kind: 'deck script', fixReading: reading,
    verify: (text: string) => { const fixed = withHeading(text, lessonHeading(lesson)); return { text: fixed, problems: stepProblems(fixed, lesson) }; },
  };
}

function videoStep(course: Course, lesson: Lesson, lessonText: string, deckText: string): CourseStep {
  const reading = buildVideoReading(course.modules, course.lessons, lesson, lessonText, deckText);
  return {
    agentId: 'amelia', agentName: 'Amelia Santos', category: 'video_production', task: videoTask(lesson),
    code: AMELIA_CODE, reading, model: AMELIA_MODEL, maxTokens: AMELIA_COURSE_MAX_TOKENS,
    kind: 'video script', fixReading: reading,
    verify: (text: string) => { const fixed = withHeading(text, lessonHeading(lesson)); return { text: fixed, problems: stepProblems(fixed, lesson) }; },
  };
}

// What an approved card starts: an approved lesson starts its deck, an approved deck starts its video
// script. Returns null when the approved card starts nothing.
export async function stepAfterApproval(agentName: string, task: string): Promise<CourseStep | null> {
  const isLesson = agentName === 'Simone Laurent' && task.startsWith('course_lesson M');
  const isDeck = agentName === 'Theo Nguyen' && task.startsWith('course_deck M');
  if (!isLesson && !isDeck) return null;
  const course = await fetchCourse();
  const lesson = course.lessons.find(l => (isLesson ? lessonTask(l) : deckTask(l)) === task);
  if (!lesson) return null;
  const approvedLessons = await fetchApprovedLessons();
  const lessonText = approvedLessonText(lesson, approvedLessons);
  if (!lessonText) return null;
  if (isLesson) return deckStep(course, lesson, lessonText);
  const deckText = approvedDeckText(lesson, await fetchApprovedDecks());
  return deckText ? videoStep(course, lesson, lessonText, deckText) : null;
}

// The next step a morning run has for an agent: Simone Laurent's next lesson, or an approved lesson that
// Theo Nguyen or Amelia Santos has not covered yet. Null means there is nothing to write.
export async function nextMorningStep(agentId: CourseAgentId): Promise<CourseStep | null> {
  const course = await fetchCourse();
  if (agentId === 'simone') {
    const lesson = await pickNextLesson(course.lessons);
    return lesson ? lessonStep(course, lesson) : null;
  }
  const approvedLessons = await fetchApprovedLessons();
  if (agentId === 'theo') {
    const lesson = await pickNextDeckLesson(course.lessons, approvedLessons);
    return lesson ? deckStep(course, lesson, approvedLessonText(lesson, approvedLessons) ?? '') : null;
  }
  const approvedDecks = await fetchApprovedDecks();
  const lesson = await pickNextVideoLesson(course.lessons, approvedLessons, approvedDecks);
  return lesson ? videoStep(course, lesson, approvedLessonText(lesson, approvedLessons) ?? '', approvedDeckText(lesson, approvedDecks) ?? '') : null;
}

// A morning run: finish anything left part way, then write the next step when there is one.
export async function runMorningCourse(agentId: CourseAgentId, sourceFile: string): Promise<CourseResult | null> {
  const startedAt = Date.now();
  const finished = await finishWaitingStep(agentId, startedAt);
  if (finished && Date.now() - startedAt > 90 * 1000) return finished;
  const step = await nextMorningStep(agentId);
  if (!step) {
    if (!finished) console.log(`[course] ${agentId}: nothing to write this morning.`);
    return finished;
  }
  return writeCourseStep(step, sourceFile);
}
