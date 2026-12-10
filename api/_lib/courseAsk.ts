// api/_lib/courseAsk.ts
// Ask a Question on Simone Laurent's lesson card. DeAnna talks with Simone about the lesson as it reads on
// that card, with her edits. When she asks for a rewrite, Simone writes the lesson again from the card, the
// conversation, her code, DeAnna's corrections and the lesson's licensed Training Manual and Instructor
// Guide. Isabella Moreno and the AI Governance panel check the new version, and it replaces the lesson on
// the card. The card stays pending until DeAnna presses Send to Theo.

import { GENIUS_MODE, COURSE_VOICE_DNA, getCourseKnowledge, getAgentCorrections } from './agentKnowledge.js';
import { callClaude, DailyCapReached, type ClaudeMessage } from './claude.js';
import { SIMONE_CODE, SIMONE_MODEL, fetchCourse, fetchLessonSource, buildCourseReading, lessonTask, fetchEarlierLessons } from './simoneCourse.js';
import { db, checkCourseText, type CourseRow } from './courseCards.js';

export const REWRITE_MARK = '[[rewrite]]';
const ANSWER_MAX_TOKENS = 3000;
const REWRITE_MAX_TOKENS = 12000;
// A speaker name for the Hub's own status lines in the conversation, so no words are put in Simone's mouth.
const HUB = 'Hub';

export interface Message { role: 'user' | 'agent'; agentName?: string; text: string }

export interface LessonCard {
  id: string; agent_name: string; trigger_type: string; status: string; priority: string | null;
  output: string; edited_output: string | null; context: string | null; review_note: string | null; created_at: string;
}

export interface AskResult {
  conversation: Message[];
  rewritten: boolean;
  edited_output: string | null;
  review_note: string | null;
}

export function isLessonCard(card: Pick<LessonCard, 'agent_name' | 'trigger_type'>): boolean {
  return card.agent_name === 'Simone Laurent' && /^course_lesson M\d+ L\d+ — /.test(card.trigger_type ?? '');
}

function parseConversation(context: string | null): Message[] {
  if (!context) return [];
  try { const parsed = JSON.parse(context); return Array.isArray(parsed) ? parsed.filter(m => m && typeof m.text === 'string') : []; }
  catch { return []; }
}

const transcript = (messages: Message[]): string =>
  messages.map(m => `${m.role === 'user' ? 'DeAnna' : m.agentName === HUB ? 'The Hub' : 'You'}: ${m.text}`).join('\n\n');

const asModelMessages = (messages: Message[]): ClaudeMessage[] =>
  messages.map(m => ({ role: m.role === 'user' ? 'user' as const : 'assistant' as const, content: m.agentName === HUB ? `(Hub status: ${m.text})` : m.text }));

// Saves to the card only while it is still waiting for her. Returns false when the card has moved on.
async function savePending(id: string, body: Record<string, unknown>): Promise<boolean> {
  const rows = await db(`approvals?id=eq.${encodeURIComponent(id)}&status=eq.pending&select=id`, { method: 'PATCH', body, prefer: 'return=representation' });
  return rows.length > 0;
}

export async function askAboutLesson(card: LessonCard, question: string, startedAt: number): Promise<AskResult> {
  const current = String(card.edited_output || card.output || '');
  const conversation: Message[] = [...parseConversation(card.context), { role: 'user', text: question }];
  // Her message is saved first, so it stays on the card whatever happens next.
  await savePending(card.id, { context: JSON.stringify(conversation) });

  const finish = async (message: Message, change: { edited_output?: string; review_note?: string | null } = {}): Promise<AskResult> => {
    const done = [...conversation, message];
    // A new version goes on only when the card still reads as it did when the rewrite began.
    if (change.edited_output !== undefined) {
      const now = (await db(`approvals?id=eq.${encodeURIComponent(card.id)}&select=edited_output`))[0];
      if (now && (now.edited_output ?? null) !== (card.edited_output ?? null)) {
        return unchanged('The card was edited while the new version was being written, so your edit stays on the card.');
      }
    }
    const saved = await savePending(card.id, { ...change, context: JSON.stringify(done) });
    const rewritten = saved && change.edited_output !== undefined;
    return {
      conversation: saved ? done : [...conversation, { role: 'agent', agentName: HUB, text: 'This card was no longer waiting for you, so it is unchanged.' }],
      rewritten,
      edited_output: rewritten ? change.edited_output! : card.edited_output,
      review_note: rewritten ? change.review_note ?? null : card.review_note,
    };
  };
  const unchanged = (text: string) => finish({ role: 'agent', agentName: HUB, text });

  try {
    const knowledge = await getCourseKnowledge();
    const corrections = await getAgentCorrections('Simone Laurent');
    const first = await callClaude({
      sourceFile: 'course-ask', model: SIMONE_MODEL, maxTokens: ANSWER_MAX_TOKENS,
      system: `${GENIUS_MODE}\n\n${knowledge}\n\n${COURSE_VOICE_DNA}\n\n${SIMONE_CODE}${corrections}\n\nDeAnna is reading your lesson card in her Hub and is talking with you about it. When her latest message asks you to rewrite or change the lesson, or agrees to a change the two of you discussed, your whole reply is ${REWRITE_MARK} and the Hub then has you write the new version. When her latest message asks a question or talks something through, answer her directly.\n\nTHE LESSON AS IT READS ON HER CARD:\n${current}`,
      messages: asModelMessages(conversation),
    });
    const reply = first.text.trim();
    if (!reply) return unchanged('No reply came back. Please send your message again.');
    if (!reply.includes(REWRITE_MARK)) return finish({ role: 'agent', agentName: 'Simone Laurent', text: reply });

    const course = await fetchCourse();
    const lesson = course.lessons.find(l => lessonTask(l) === card.trigger_type);
    const source = lesson ? await fetchLessonSource(lesson.title) : null;
    if (!lesson || !source?.text) return unchanged("This lesson's course record or licensed files could not be read, so the card is unchanged.");

    const written = await callClaude({
      sourceFile: 'course-ask', model: SIMONE_MODEL, maxTokens: REWRITE_MAX_TOKENS,
      messages: [{ role: 'user', content: `${GENIUS_MODE}\n\n${knowledge}\n\n${COURSE_VOICE_DNA}\n\n${SIMONE_CODE}\n\n${buildCourseReading(course.modules, course.lessons, lesson, source, await fetchEarlierLessons(lesson))}${corrections}\n\nTHE LESSON AS IT READS ON DEANNA'S CARD:\n${current}\n\nYOUR CONVERSATION WITH DEANNA ABOUT THIS LESSON:\n${transcript(conversation)}\n\nRewrite the lesson with the changes DeAnna asks for in this conversation, and keep the rest as it reads on her card. Reply with the whole lesson exactly as it should read on the card, starting with its heading line.` }],
    });
    const draft = written.text.trim();
    if (!draft || written.stopReason === 'max_tokens') return unchanged('The new version did not come back whole, so the card is unchanged. Please ask again.');

    const row: CourseRow = {
      id: card.id, agent_id: 'simone', agent_name: 'Simone Laurent', division: 'Client Delivery', task: card.trigger_type,
      category: 'course_architecture', raw_output: draft, priority: card.priority ?? 'normal', status: 'course_review', created_at: card.created_at,
    };
    const check = await checkCourseText(row, startedAt);
    // Isabella Moreno's objection goes to Simone's corrections, tied to this card.
    if (check.objection) {
      await db('agent_corrections', { method: 'POST', body: { agent_name: 'Simone Laurent', correction_note: check.objection, source: 'isabella_hard_reject', approval_id: card.id }, prefer: 'return=minimal' })
        .catch(error => console.error('[course-ask] The objection was not saved to corrections:', error));
    }
    const note = check.reasons.length > 0 ? check.reasons.join('\n\n') : null;
    return finish(
      { role: 'agent', agentName: HUB, text: note ? 'The new version is on the card, with the reason at the top.' : 'The new version is on the card.' },
      { edited_output: check.content, review_note: note },
    );
  } catch (error) {
    console.error(`[course-ask] ${card.trigger_type}:`, error);
    return unchanged(error instanceof DailyCapReached
      ? "Today's spending limit is used up, so the card is unchanged. Please ask again tomorrow."
      : 'Something went wrong and the card is unchanged. Please send your message again.');
  }
}
