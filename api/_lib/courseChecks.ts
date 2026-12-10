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

const TEASE_LABELS: { name: string; re: RegExp }[] = [
  { name: 'The Lid', re: /\bthe lid\b/gi },
  { name: 'Solid Ground', re: /\bsolid ground\b/gi },
  { name: 'Magnetism', re: /\bmagnetism\b/gi },
];

const count = (text: string, re: RegExp): number => (text.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)) ?? []).length;

// What a written lesson still needs, from the lesson's place in its module. Empty means the lesson is ready.
export function lessonProblems(text: string, lesson: CourseLesson, earlierText = ''): string[] {
  const problems: string[] = [];
  const last = lesson.lesson_number === lesson.module_lesson_count;
  const words = wordCount(text);
  if (words > LESSON_MAX_WORDS) problems.push(`The lesson runs ${words} words. Cut at least ${words - 1200} words so it lands at 1,200 words or fewer. Trim repeated explanations and long examples, and keep every part of the Confusion, Insight and Confidence arc, the module tease line and the "test your knowledge" moments.`);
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

  const m = lesson.module_number;
  if (m === 1) {
    const here = count(text, /culture problem/i);
    if (here > 1) problems.push('The line about the culture problem appears more than once. Keep it once.');
    if (here > 0 && /culture problem/i.test(earlierText)) problems.push('The line about the culture problem sits in an earlier lesson of this module. Keep it there and let this lesson move ahead with its own teaching.');
    if (here === 0 && lesson.lesson_number === 1) problems.push('Place the module tease once, as a single unattributed line: "Most organizations don\'t have an AI problem — they have a culture problem."');
  }
  if (m === 4) {
    const re = /matters as much as what you say/i;
    if (count(text, re) > 1) problems.push('The line "how you say it matters as much as what you say" appears more than once. Keep it once.');
    if (re.test(text) && re.test(earlierText)) problems.push('The line "how you say it matters as much as what you say" sits in an earlier lesson of this module. Keep it there and let this lesson move ahead with its own teaching.');
    if (!re.test(text) && lesson.lesson_number === 1) problems.push('Place the module tease once, as a single plain line: how you say it matters as much as what you say.');
  }
  if (m === 2) {
    for (const t of TEASE_LABELS) {
      const here = count(text, t.re);
      if (!last && here > 0) problems.push(`Save ${t.name} for lesson ${lesson.module_lesson_count}, the module's last lesson, where the three 5D Leadership labels are named once each.`);
      if (last && here > 1) problems.push(`${t.name} appears ${here} times. Name it once, in a single line.`);
      if (last && here === 0 && !new RegExp(t.re.source, 'i').test(earlierText)) problems.push(`Name ${t.name} once, in a single line, as real leadership content.`);
      if (last && here > 0 && new RegExp(t.re.source, 'i').test(earlierText)) problems.push(`${t.name} sits in an earlier lesson of this module. Keep it there and let this lesson move ahead with its own teaching.`);
    }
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
