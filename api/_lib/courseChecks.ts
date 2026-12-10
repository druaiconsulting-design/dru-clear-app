// api/_lib/courseChecks.ts
// The automatic check on what Simone, Theo and Amelia write for the course "From Confusion to Confidence with AI".
// A written lesson, deck or script runs through these checks before it goes to Isabella Moreno and DeAnna. When a
// check finds something, the text goes back to its writer with the exact list, and the writer fixes it. What is
// still open after the writer's tries goes to DeAnna on the card, in the card's reason line.

import { lessonHeading, selfCheckName, type CourseLesson } from './simoneCourse.js';

export const LESSON_MAX_WORDS = 1300;
export const LESSON_MIN_WORDS = 900;
export const MAX_FIX_ROUNDS = 3;

export const wordCount = (text: string): number => (String(text ?? '').trim().match(/\S+/g) ?? []).length;

const bare = (line: string): string => line.replace(/[#*_`]/g, '').replace(/\s+/g, ' ').trim();

// The first line of every lesson, deck and script is the module's heading line, exactly as the course records give it.
export function withHeading(text: string, heading: string): string {
  const body = String(text ?? '').replace(/^﻿/, '').trim();
  const lines = body.split('\n');
  const first = lines.findIndex(l => l.trim() !== '');
  if (first === -1) return heading;
  if (bare(lines[first]) === heading) { lines[first] = heading; return lines.join('\n').trim(); }
  if (/^\s*[#*_]*\s*Module\s+\d+\b/i.test(lines[first])) { lines[first] = heading; return lines.join('\n').trim(); }
  return `${heading}\n\n${body}`;
}

// Sales, assessment and disclaimer lines the course never holds.
const SELLING: { re: RegExp; label: string }[] = [
  { re: /druaiconsulting\.com/i, label: 'a web link to DRU AI Consulting' },
  { re: /(book|schedule|request)\s+(a|your)\s+(free\s+)?(\w+\s+)?consultation|consultation with DRU AI/i, label: 'a consultation line' },
  { re: /informational purposes/i, label: 'the Results Disclaimer' },
  { re: /professional consulting advice/i, label: 'the Results Disclaimer' },
  { re: /self-reported responses/i, label: 'the Results Disclaimer' },
  { re: /personalized strategy/i, label: 'a personalized-strategy offer line' },
  { re: /(take|start|begin|get)\s+(the|your)\s+(free\s+)?(DRU CLEAR™?\s+)?assessment/i, label: 'an assessment call to action' },
  { re: /assessment hook|The Assessment Where/i, label: 'the assessment hook' },
  { re: /Leadership Clarity\s*·\s*AI Mastery/i, label: 'the brand line' },
];

export function sellingProblems(text: string): string[] {
  const found = new Set<string>();
  for (const { re, label } of SELLING) if (re.test(text)) found.add(label);
  return [...found].map(label => `Replace ${label} with teaching that serves the learner's Confidence, so the lesson stays teaching from first line to close.`);
}

// Module 2's Content Core labels from the course handoff brief.
const CORE_LABELS: { name: string; re: RegExp }[] = [
  { name: 'The Lid', re: /\bthe lid\b/i },
  { name: 'Solid Ground', re: /\bsolid ground\b/i },
  { name: 'Magnetism', re: /\bmagnetism\b/i },
];

// DeAnna's framework names sit where the course gives them: the module's DRU CLEAR™ Self-Check in its last lesson and,
// in Module 2, the 5D Leadership labels of its Content Core. A name anywhere else is a line the lesson can teach instead.
const FRAMEWORK_NAMES: { re: RegExp; label: string; module2Ok?: boolean }[] = [
  { re: /\bCLEAR\b/, label: 'DRU CLEAR' },
  { re: /Leadership Clarity/i, label: 'Leadership Clarity' },
  { re: /Cultural DNA|\b5C\b/i, label: '5C Cultural DNA' },
  { re: /AI Sales Mastery/i, label: 'AI Sales Mastery' },
  { re: /\b5D\b|5 Dimensions of Leadership/i, label: '5D Leadership', module2Ok: true },
];

export function frameworkProblems(text: string, lesson: CourseLesson): string[] {
  const last = lesson.lesson_number === lesson.module_lesson_count;
  const body = last ? text.split(selfCheckName(lesson.module_number)).join(' ') : text;
  const found: string[] = [];
  for (const f of FRAMEWORK_NAMES) {
    if (f.module2Ok && lesson.module_number === 2) continue;
    if (f.re.test(body)) found.push(f.label);
  }
  return found.map(label => `Replace the ${label} line with teaching on this lesson's subject. The frameworks stay in the places the course gives them: the module's ${selfCheckName(lesson.module_number)} heading in its last lesson${lesson.module_number === 2 ? ', and the Content Core labels The Lid, Solid Ground and Magnetism' : ''}.`);
}

const count = (text: string, re: RegExp): number => (text.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)) ?? []).length;

// What a written lesson still needs, from the lesson's place in its module. Empty means the lesson is ready.
export function lessonProblems(text: string, lesson: CourseLesson, earlierText = ''): string[] {
  const problems: string[] = [];
  const last = lesson.lesson_number === lesson.module_lesson_count;
  const words = wordCount(text);
  if (words > LESSON_MAX_WORDS) problems.push(`The lesson runs ${words} words. Cut at least ${words - 1200} words so it lands at 1,200 words or fewer. Keep three "test your knowledge" questions, fold the longest teaching section into fewer sentences, and trim repeated explanations and long examples. Keep the lesson's steps in their order, the module tease line where this lesson carries it, and the module close in a last lesson.`);
  if (words < LESSON_MIN_WORDS) problems.push(`The lesson runs ${words} words. Bring it to at least ${LESSON_MIN_WORDS} words, up to 1,300.`);
  problems.push(...sellingProblems(text));
  if (/\bAmelia\b|\[\s*Agent voice/i.test(text)) problems.push('Keep the lesson to the words the agent speaks and the on-screen questions. Production choices belong to Amelia.');

  const stepLine = (name: string) => new RegExp(`^[#*\\s]*${name}\\b`, 'im').test(text);
  if (lesson.module_number === 1) {
    if (!stepLine('Confusion')) problems.push('Open the lesson with its Confusion step, marked with a bold line of its name, and move to Insight and Confidence.');
  } else if (stepLine('Confusion')) {
    problems.push('Open the lesson with its Insight step, marked with a bold line of its name, and move to Confidence. The teaching that sat in Confusion goes into Insight.');
  }
  if (!stepLine('Insight')) problems.push('Mark the Insight step with a bold line of its name.');
  if (!stepLine('Confidence')) problems.push('Mark the Confidence step with a bold line of its name.');
  const selfCheck = /self-?check/i.test(text);
  const shift = /\bthe shift\b/i.test(text);
  if (last) {
    if (!text.includes(selfCheckName(lesson.module_number))) problems.push(`Close the lesson with the heading ${selfCheckName(lesson.module_number)}, written exactly like that.`);
    if (!shift) problems.push('Close the lesson with The Shift, after the self-check.');
  } else {
    if (selfCheck) problems.push(`End the lesson at its Confidence step. The self-check arrives in lesson ${lesson.module_lesson_count}, the module's last lesson.`);
    if (shift) problems.push(`End the lesson at its Confidence step. The Shift arrives in lesson ${lesson.module_lesson_count}, the module's last lesson.`);
  }

  problems.push(...frameworkProblems(text, lesson));
  if (lesson.module_number === 2 && last) {
    const module = `${earlierText}\n${text}`;
    for (const t of CORE_LABELS) if (!t.re.test(module)) problems.push(`Name ${t.name} once in this module, as real leadership content from its Content Core.`);
  }
  return problems;
}

// Decks and video scripts hold the same course rules about selling lines and take their heading from the course.
export function stepProblems(text: string, lesson: CourseLesson): string[] {
  const problems = sellingProblems(text);
  if (!text.includes(lessonHeading(lesson))) problems.push(`Open with this heading line, exactly: ${lessonHeading(lesson)}`);
  return problems;
}

export function fixRequest(kind: 'lesson' | 'deck script' | 'video script', text: string, problems: string[]): string {
  return `Here is your ${kind} as it stands. Each item below is a change it needs before it goes on. Make every change, keep everything else as written, and send back the complete ${kind} from its heading line to its end, with no notes before or after it.\n\nCHANGES NEEDED:\n${problems.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n\nYOUR ${kind.toUpperCase()}:\n${text}`;
}
