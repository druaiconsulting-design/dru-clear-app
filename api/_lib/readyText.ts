// api/_lib/readyText.ts
// Nia Robinson's and Jaylen Brooks's cards hold the finished post or email, exactly as the reader
// sees it. This file holds the reply instructions both agents receive, and the tidy-up their text
// goes through before it is saved on a card (Dec 3, 2026).

export const POST_REPLY_INSTRUCTION =
  '\nYour reply is the finished post, exactly as readers will see it. It begins with the first line of the post and ends with its last line.';

export const ARTICLE_REPLY_INSTRUCTION =
  '\nYour reply is the finished article, exactly as readers will see it. It begins with the headline and ends with its last line.';

export const EMAIL_REPLY_FORMAT =
  'Your reply is the finished email. Its first line reads "Subject Line:" followed by the subject. After a blank line comes the email itself, exactly as the reader will see it, in plain paragraphs separated by blank lines.';

// On demand, Nia and Jaylen can be asked for any kind of piece.
export const NIA_ON_DEMAND_REPLY_INSTRUCTION =
  ' Your reply is the finished piece, exactly as readers will see it. When the piece is an email, its first line reads "Subject Line:" followed by the subject, then a blank line, then the email.';

export const JAYLEN_ON_DEMAND_REPLY_INSTRUCTION =
  ' Your reply is the finished piece, exactly as readers will see it. Each email begins with a line that reads "Subject Line:" followed by the subject, then a blank line, then the email.';

export const WRITES_READY_TEXT = ['Nia Robinson', 'Jaylen Brooks'];

// Older replies kept private notes after this line. Anything from it onward is thrown away.
const NOTES_MARKER = '===INTERNAL NOTES===';

const DIVIDER = /^\s*(?:(?:[-_*]\s*){3,}|[—–─━═=]{2,}|\*)\s*$/;
const HEADING_MARK = /^\s{0,3}#{1,6}\s+/;
const EMAIL_SECTION_LABEL = /^(?:email content|email body|email|body|content|call[ -]to[ -]action|cta)\s*:?$/i;
const TOP_LABEL = /^(?:linkedin (?:native )?(?:post|article)\b|article format\b|lead, clarity, win! newsletter\b|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday),? [a-z]+ \d{1,2},? \d{4}\b)/i;
const SUBJECT_LABEL = /^subject(?:\s+line\b\s*[:|—–-]?|\s*:)\s*(.*)$/i;

const bare = (line: string) => line.replace(HEADING_MARK, '').replace(/\*/g, '').trim();
// A label is a title line, so a line that ends like a sentence stays.
const isTopLabel = (line: string) => TOP_LABEL.test(bare(line)) && !/[.?!]$/.test(bare(line));
const isSkippable = (line: string) => !line.trim() || DIVIDER.test(line) || isTopLabel(line);

function tidy(lines: string[]): string {
  return lines
    .map(line => (DIVIDER.test(line) ? '' : line.replace(HEADING_MARK, '').trimEnd()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function dropTopLabels(lines: string[]): string[] {
  const start = lines.findIndex(line => !isSkippable(line));
  return start === -1 ? [] : lines.slice(start);
}

export function readyText(raw: string, kind: 'email' | 'post'): string {
  const notesAt = raw.indexOf(NOTES_MARKER);
  const lines = (notesAt === -1 ? raw : raw.slice(0, notesAt)).replace(/\r\n/g, '\n').split('\n');

  if (kind === 'post') return tidy(dropTopLabels(lines));

  // An email's subject sits near the top. Whatever sits above it is a heading.
  const near = lines.map((line, i) => ({ line, i })).filter(x => x.line.trim() && !DIVIDER.test(x.line)).slice(0, 6);
  const found = near.find(x => SUBJECT_LABEL.test(bare(x.line)));
  let subject = '';
  let rest = lines;
  if (found) {
    subject = bare(found.line).match(SUBJECT_LABEL)![1].trim();
    let after = found.i + 1;
    if (!subject) {
      while (after < lines.length && (!lines[after].trim() || DIVIDER.test(lines[after]))) after++;
      subject = bare(lines[after] ?? '');
      after++;
    }
    rest = lines.slice(after);
  }
  const body = tidy(dropTopLabels(rest).map(line => (EMAIL_SECTION_LABEL.test(bare(line)) ? '' : line)));
  return subject ? `Subject Line: ${subject}\n\n${body}` : body;
}
