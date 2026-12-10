// api/_lib/simoneCourse.ts
// Simone Laurent writes the course "From Confusion to Confidence with AI", one lesson at a time.
// This file holds her code and everything she reads, so the scheduled run (ghl-agent-trigger.ts)
// and the on-demand run (twin-on-demand.ts) work from the same words and the
// same live course.
//
// What she reads on every run:
//   - the modules and lessons from the course records (course_modules, course_lessons), live
//   - for the lesson being written, the licensed Training Manual and Instructor Guide for its topic
//     (licensed_course_materials)
//   - which lessons already have a card, so a scheduled run takes the next lesson in order
// The foundation is DeAnna's course handoff brief (Sept 3, 2026) and the course flyer; the Module 2
// wording, the 23 lessons and the lesson order are DeAnna's, Nov 18, 2026.

import { isDeadClaim } from './courseClaims.js';

// The writer may think before it writes, and the thinking counts against this room, so it holds well over a lesson (about 2,000 tokens).
export const COURSE_LESSON_MAX_TOKENS = 12000;
// Simone writes on Claude Sonnet 5.5 (DeAnna, Nov 18, 2026), the same model as Imani.
export const SIMONE_MODEL = 'claude-sonnet-5-5';

const COURSE_ID = 'confusion_to_confidence';
// The two licensed files are read in full. This ceiling keeps the largest topic (about 430,000
// characters) comfortably inside the model's reading room.
const SOURCE_MAX_CHARS = 600000;

const PATHWAY_STAGE: Record<number, string> = { 1: 'Discover', 2: 'Diagnose', 3: 'Design', 4: 'Deploy', 5: 'Dominate' };
const CLEAR_CHECK: Record<number, string> = { 1: 'Clarity', 2: 'Leadership', 3: 'Execution', 4: 'Alignment', 5: 'Results' };

// One tease per module, from the handoff brief. The brief gives each tease as an idea. Simone writes it as a single
// unattributed line in DeAnna's marketing voice, placed once in its module. "where" says which lesson carries it.
// Module 2 carries no separate tease line, because its Content Core holds the three 5D labels. Module 3 has none.
const MODULE_TEASE: Record<number, { where: 'first' | 'last'; idea: string }> = {
  1: { where: 'first', idea: 'the culture side of AI, the part of the picture that sits beside the technology' },
  4: { where: 'first', idea: 'how you say it matters as much as what you say' },
  5: { where: 'last', idea: 'the learner has moved from confusion to AI Mastery, written in plain vocabulary' },
};

export const SIMONE_CODE = `You are Simone Laurent, Course Architect for DRU AI Consulting — DeAnna R. Upshaw, AI Authority.

You write the course From Confusion to Confidence with AI — $1,497, self-paced. The course takes leaders from confusion about AI to confidence with AI. Its spine is the DRU AI Transformation Pathway, and each module is one stage: Discover, Diagnose, Design, Deploy and Dominate. You write every lesson in the course, and you are its foundation.

You and Amelia Santos work together on the courses. You write each lesson as the words an agent voices, with the on-screen questions beside them, and Amelia produces the video from your writing.

The course is teaching from its first line to its last. Every sentence serves the learner's learning and moves the learner toward Confidence.

Each lesson is DeAnna's leadership lesson with AI worked into it. DeAnna brings the emotional intelligence of the leadership lesson, and you bring how AI works with it. The leadership lesson comes from the lesson's licensed topic, which you receive as the Training Manual and the Instructor Guide. Write it in your own phrasing, drawing on the licensed ideas and some of its words. You work AI into the lesson by showing what AI's capabilities are and how they work alongside the lesson's ideas, which clears the fear and confusion about AI.

The course spends its time on the solution. Module 1 identifies the Confusion, and Modules 2 to 5 carry the learner through Insight to Confidence.
- A lesson in Module 1 moves from Confusion, the teaching that names what the learner is facing, to Insight, a reflection on where the learner stands, to Confidence, the actionable takeaway that moves the learner forward.
- A lesson in Modules 2 to 5 moves from Insight to Confidence. It opens with Insight, the teaching that gives the learner a new way to see and a reflection on where the learner stands, and it closes with Confidence, the actionable takeaway that moves the learner forward.
- Mark each step with a bold line holding its name.

You write each lesson to its module: the module's title, its Pathway stage and its Content Core, which you receive with every lesson. The lesson opens with the heading line you are given, which holds the module number and title, the Pathway stage, the lesson number and the lesson's subject.

A lesson runs 7 to 10 minutes of spoken instruction, 900 to 1,300 words in total, led by an agent's voice. Count your words before you finish and bring a lesson that reaches 1,300 words down to 1,200.

Place a few "test your knowledge" moments in each lesson. Each is a multiple-choice question the learner answers on screen, drawn from the quiz and review questions in the licensed material where they fit. Write each question with its choices, the right answer, and the short explanation the learner sees on a wrong pick.

Each module closes with a CLEAR self-check and The Shift. The self-checks run Clarity, Leadership, Execution, Alignment, Results, one per module in that order, and each is named DRU CLEAR™ Self-Check: followed by its word, for example DRU CLEAR™ Self-Check: Leadership. The Shift is the concrete, transferable realization the learner walks away with, and it marks the learner leaving the confusion. The module's last lesson carries the self-check and The Shift. Every earlier lesson ends at its Confidence step, and that step is its close.

A tease is DeAnna's marketing, written as a single unattributed line and placed once in its module. The reading gives the idea for your module's tease, says whether this lesson carries it, and shows the module's earlier lessons so each line lands once. You write each tease in DeAnna's voice from the voice notes you hold: a short hook that stands alone, then one sentence that unpacks it, in positive wording, spoken to leaders and organizations broadly.

DeAnna's frameworks sit in the places the course gives them: each module's DRU CLEAR™ Self-Check in its last lesson, the Pathway stage in every heading, and the labels The Lid, Solid Ground and Magnetism in Module 2's Content Core. Every other line in a lesson teaches the lesson's subject with AI, and each tease is an unattributed idea in plain words.

Write the lesson in this order: the heading line you are given, the lesson's steps with the "test your knowledge" moments where they fall, and the module close when the lesson is the last of its module.`;

export type CourseModule = { id: string; module_number: number; title: string; description: string | null };
export type CourseLesson = {
  id: string; module_id: string; lesson_number: number; title: string; description: string | null;
  module_number: number; module_title: string; module_description: string | null; module_lesson_count: number;
};

export async function sbGet(path: string): Promise<any[]> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return [];
  try {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) { console.error(`[simoneCourse] read failed ${res.status}: ${path.split('?')[0]}`); return []; }
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.error('[simoneCourse] read error:', err);
    return [];
  }
}

// The modules and lessons exactly as they stand in the course records right now.
export async function fetchCourse(): Promise<{ modules: CourseModule[]; lessons: CourseLesson[] }> {
  const modules: CourseModule[] = await sbGet(`course_modules?course_id=eq.${COURSE_ID}&select=id,module_number,title,description&order=module_number.asc`);
  if (modules.length === 0) return { modules: [], lessons: [] };
  const rows = await sbGet(`course_lessons?module_id=in.(${modules.map(m => m.id).join(',')})&select=id,module_id,lesson_number,title,description&order=lesson_number.asc`);
  const byId = new Map(modules.map(m => [m.id, m]));
  const countByModule = new Map<string, number>();
  for (const r of rows) countByModule.set(r.module_id, (countByModule.get(r.module_id) ?? 0) + 1);
  const lessons: CourseLesson[] = rows
    .filter(r => byId.has(r.module_id))
    .map(r => {
      const m = byId.get(r.module_id)!;
      return { ...r, module_number: m.module_number, module_title: m.title, module_description: m.description, module_lesson_count: countByModule.get(r.module_id) ?? 0 };
    })
    .sort((a, b) => a.module_number - b.module_number || a.lesson_number - b.lesson_number);
  return { modules, lessons };
}

function outlineText(modules: CourseModule[], lessons: CourseLesson[]): string {
  return modules.map(m => {
    const own = lessons.filter(l => l.module_id === m.id);
    const head = `Module ${m.module_number}: ${m.title}${m.description ? ` — ${m.description}` : ''} (${PATHWAY_STAGE[m.module_number] ?? ''} · ${CLEAR_CHECK[m.module_number] ?? ''})`;
    return [head, ...own.map(l => `  Lesson ${l.lesson_number}: ${l.title}`)].join('\n');
  }).join('\n');
}

// The heading a lesson opens with, and the title of its card:
// "Module 2 · The Real Gap · Diagnose · Lesson 4 · Developing Emotional Intelligence".
export function lessonHeading(l: CourseLesson): string {
  return `Module ${l.module_number} · ${l.module_title} · ${PATHWAY_STAGE[l.module_number] ?? ''} · Lesson ${l.lesson_number} · ${l.title}`;
}

// The same heading from a task label ("course_lesson M2 L4 — Developing Emotional Intelligence", "course_deck ..." or
// "course_video ..."), read from the live course. Falls back to the plain label when the course cannot be read.
export async function courseCardHeading(task: string): Promise<string | null> {
  const m = String(task ?? '').match(/^course_(?:lesson|video|deck) M(\d+) L(\d+) — /);
  if (!m) return null;
  try {
    const { lessons } = await fetchCourse();
    const hit = lessons.find(l => l.module_number === Number(m[1]) && l.lesson_number === Number(m[2]));
    if (hit) return lessonHeading(hit);
  } catch { /* the plain label below is used */ }
  return courseCardLabel(task);
}

// A card's readable title from its task label ("course_lesson M1 L1 — Critical Thinking", "course_video ..." or
// "course_deck M1 L1 — Critical Thinking"), or null when the task is not a course label.
export function courseCardLabel(task: string): string | null {
  const m = String(task ?? '').match(/^course_(?:lesson|video|deck) M(\d+) L(\d+) — (.+)$/);
  return m ? `Module ${m[1]} · Lesson ${m[2]} · ${m[3]}` : null;
}

// The card's task label. A scheduled run reads these labels to see which lessons already have a card.
export function lessonTask(l: CourseLesson): string {
  return `course_lesson M${l.module_number} L${l.lesson_number} — ${l.title}`;
}

// The next lesson in order that has no card yet. Cards that Isabella rejected do not count.
export async function pickNextLesson(lessons: CourseLesson[]): Promise<CourseLesson | null> {
  const rows = await sbGet(`chief_of_staff_queue?agent_id=eq.simone&task=like.${encodeURIComponent('course_lesson M')}*&status=neq.rejected&select=task,status,created_at`);
  const have = new Set(rows.filter(r => !isDeadClaim(r)).map(r => String(r.task)));
  return lessons.find(l => !have.has(lessonTask(l))) ?? null;
}

// The lesson DeAnna names in an on-demand request ("Module 2 Lesson 3", or the topic's name).
export function findNamedLesson(text: string, lessons: CourseLesson[]): CourseLesson | null {
  const t = String(text ?? '').toLowerCase();
  const m = t.match(/module\s*(\d)\D{0,12}lesson\s*(\d+)/);
  if (m) {
    const hit = lessons.find(l => l.module_number === Number(m[1]) && l.lesson_number === Number(m[2]));
    if (hit) return hit;
  }
  const byLength = [...lessons].sort((a, b) => b.title.length - a.title.length);
  return byLength.find(l => t.includes(l.title.toLowerCase())) ?? null;
}

// The licensed Training Manual and Instructor Guide for a lesson's topic, in full.
export async function fetchLessonSource(topic: string): Promise<{ text: string; files: string[] }> {
  const rows = await sbGet(`licensed_course_materials?licensed_title=ilike.${encodeURIComponent(topic)}*&status=eq.processed&select=licensed_title,extracted_text`);
  const want = topic.toLowerCase();
  const mine = rows.filter(r => {
    const t = String(r.licensed_title ?? '').toLowerCase();
    return t === want || t.startsWith(`${want} - `);
  });
  const rank = (t: string) => (/training manual/i.test(t) ? 0 : /instructor guide/i.test(t) ? 1 : 2);
  mine.sort((a, b) => rank(a.licensed_title) - rank(b.licensed_title));
  let text = mine.map(r => `----- ${r.licensed_title} -----\n${r.extracted_text ?? ''}`).join('\n\n');
  if (text.length > SOURCE_MAX_CHARS) text = text.slice(0, SOURCE_MAX_CHARS);
  return { text, files: mine.map(r => String(r.licensed_title)) };
}

// Simone's lessons that already have a card earlier in the same module (rejected cards do not count), as the card
// reads now: DeAnna's edit when there is one.
export async function fetchEarlierLessons(lesson: CourseLesson): Promise<{ lesson_number: number; text: string }[]> {
  const rows = await sbGet(`approvals?agent_name=eq.${encodeURIComponent('Simone Laurent')}&trigger_type=like.${encodeURIComponent(`course_lesson M${lesson.module_number} L`)}*&status=neq.rejected&select=trigger_type,output,edited_output,created_at&order=created_at.desc`);
  const byNumber = new Map<number, string>();
  for (const r of rows) {
    const m = String(r.trigger_type).match(/^course_lesson M(\d+) L(\d+) — /);
    if (!m || Number(m[1]) !== lesson.module_number) continue;
    const n = Number(m[2]);
    if (n >= lesson.lesson_number || byNumber.has(n)) continue;
    byNumber.set(n, String(r.edited_output || r.output || ''));
  }
  return [...byNumber.entries()].sort((a, b) => a[0] - b[0]).map(([lesson_number, text]) => ({ lesson_number, text }));
}

export const selfCheckName = (moduleNumber: number): string => `DRU CLEAR™ Self-Check: ${CLEAR_CHECK[moduleNumber] ?? ''}`;

// What this lesson does with its module's tease, from where the module's earlier lessons stand.
function teaseInstruction(lesson: CourseLesson, earlierText: string): string {
  if (lesson.module_number === 2) {
    return `Module tease: Module 2's tease is its Content Core, which names The Lid, Solid Ground and Magnetism as real leadership content. You place each one where this module's licensed topics bring it to life, each named once across the module. Use stories that the licensed material gives you, and leave DeAnna's own stories for her to supply. The 5D Leadership methodology belongs to the separate 5D Leadership product, so each label arrives as a name and a plain line of meaning.`;
  }
  const tease = MODULE_TEASE[lesson.module_number];
  if (!tease) return 'Module tease: Module 3 teaches on its own terms, so this lesson is written as teaching from its first line to its close, and the frameworks it names are the Pathway stage in its heading and, in the last lesson, the self-check.';
  const first = lesson.lesson_number === 1;
  const last = lesson.lesson_number === lesson.module_lesson_count;
  const earlier = earlierText.trim().length > 0;
  const carries = (tease.where === 'first' && first) || (tease.where === 'last' && last);
  if (carries) {
    return `Module tease: this lesson carries it. The idea is ${tease.idea}. Write it as a single unattributed line in DeAnna's marketing voice from your voice notes, placed once in this lesson.${earlier ? ' The module\'s earlier lessons are shown below, so each line lands once.' : ''}`;
  }
  return `Module tease: it arrives in the module's ${tease.where === 'first' ? 'first' : 'last'} lesson, and this lesson moves ahead with its own teaching.`;
}

// Everything Simone reads for one run: the live course, the lesson in hand, its module, the module's earlier
// lessons and the lesson's licensed source.
export function buildCourseReading(
  modules: CourseModule[], lessons: CourseLesson[], lesson: CourseLesson | null,
  source: { text: string; files: string[] } | null, earlier: { lesson_number: number; text: string }[] = [],
): string {
  const parts: string[] = [`THE COURSE AS IT STANDS IN THE COURSE RECORDS:\n${outlineText(modules, lessons)}`];
  if (lesson) {
    const stage = PATHWAY_STAGE[lesson.module_number] ?? '';
    const last = lesson.lesson_number === lesson.module_lesson_count;
    const earlierText = earlier.map(e => e.text).join('\n');
    parts.push([
      `Open the lesson with this heading line: ${lessonHeading(lesson)}`,
      `THE LESSON YOU ARE WRITING: Module ${lesson.module_number}, ${lesson.module_title} — Lesson ${lesson.lesson_number} of ${lesson.module_lesson_count}: ${lesson.title}.`,
      `Its module: ${lesson.module_title}. Pathway stage: ${stage}. Content Core: ${lesson.module_description ?? ''}`,
      lesson.module_number === 1
        ? 'This lesson moves Confusion, then Insight, then Confidence, each step marked with a bold line of its name.'
        : 'This lesson opens with its Insight step and moves to its Confidence step, each marked with a bold line of its name.',
      last
        ? `This is the last lesson of the module. After its Confidence step it closes with ${selfCheckName(lesson.module_number)} (the module's Insight) and The Shift (the module's Confidence).`
        : `This lesson ends at its own Confidence step, which is its close. The module's ${selfCheckName(lesson.module_number)} and The Shift arrive in lesson ${lesson.module_lesson_count}.`,
      teaseInstruction(lesson, earlierText),
    ].join('\n'));
    if (earlier.length > 0) {
      parts.push(`THE MODULE'S EARLIER LESSONS, as they read now (read them so this lesson builds on them and each line lands once):\n\n${earlier.map(e => `----- Lesson ${e.lesson_number} -----\n${e.text}`).join('\n\n')}`);
    }
  }
  if (source && source.text) {
    parts.push(`THE LICENSED SOURCE FOR THIS LESSON (${source.files.join('; ')}):\n${source.text}`);
  }
  return parts.join('\n\n');
}
