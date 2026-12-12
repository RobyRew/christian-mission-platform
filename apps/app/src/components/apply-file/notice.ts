/**
 * What the file of a question is told with (docs/slices/P1-12.md, part 3, decision 28 and ruling 48): the
 * outcomes the endpoint sends back to the step, the addresses it sends them in, and the words of each.
 * Pure, so that it is read without a database or a page.
 *
 * An outcome travels in the address of the step, since an endpoint draws no page: `?file=<outcome>` with
 * `question=<key>`, and the fragment of the question's own part, where the browser lands and puts the focus.
 * An address holds codes and keys only, never a file's name. A refusal carries the version its form was
 * posted with as well (`expected`), which the form is drawn again with (ruling 69).
 */
import type { MessageKey } from '@platform/i18n';
import { QUESTION_KEY, type FileKind } from '@platform/forms/definition';

import { withQuery } from '../staff/paths.ts';

/** What was done. */
export const FILE_DONE = ['added', 'removed'] as const;

/**
 * Why nothing was done: no file chosen; a file of another kind, or above the size of its kind; a required
 * answer of a sent application, which is replaced and not removed; another version of the application; a
 * form that is of another account or could not be read, was posted too soon after it was drawn, or too long
 * after; the account's address, which another person holds.
 */
export const FILE_REFUSED = [
  'empty',
  'type',
  'size',
  'required',
  'stale',
  'token',
  'fast',
  'old',
  'held',
] as const;

export type FileDone = (typeof FILE_DONE)[number];
export type FileRefused = (typeof FILE_REFUSED)[number];
export type FileOutcome = FileDone | FileRefused;

/** The words of each outcome. */
export const OUTCOME_TEXT = {
  added: 'applyFile.done.added',
  removed: 'applyFile.done.removed',
  empty: 'applyFile.refused.empty',
  type: 'applyFile.refused.type',
  size: 'applyFile.refused.size',
  required: 'applyFile.refused.required',
  stale: 'applyFile.refused.stale',
  token: 'applyFile.refused.token',
  fast: 'applyFile.refused.fast',
  old: 'applyFile.refused.old',
  held: 'applyFile.refused.held',
} as const satisfies Record<FileOutcome, MessageKey>;

/** The names of the parameters of the step's address that carry an outcome. */
const OUTCOME_PARAMETER = 'file';
const QUESTION_PARAMETER = 'question';
const EXPECTED_PARAMETER = 'expected';

/** A version as `outcomePath` writes it: a whole number without a sign or a leading zero. */
const VERSION = /^(?:0|[1-9][0-9]{0,8})$/;

export function isRefused(outcome: FileOutcome): outcome is FileRefused {
  return (FILE_REFUSED as readonly string[]).includes(outcome);
}

function isOutcome(value: string | null): value is FileOutcome {
  return value !== null && Object.hasOwn(OUTCOME_TEXT, value);
}

/** The id of the part of the page that holds the file of a question. */
export function partId(question: string): string {
  return `file-${question}`;
}

/** The page of a season, with the language of `url`. */
export function seasonPath(slug: string, url: URL): string {
  return withQuery(`/apply/${slug}`, url);
}

/** The step the questions are on, with the language of `url`. */
export function stepPath(slug: string, url: URL): string {
  return withQuery(`/apply/${slug}`, url, { step: 'season' });
}

/**
 * The step with an outcome of the file of `question`, at that question's part of the page. `changed` says
 * there that some questions changed, as the address after a save of a step does; `expected` is the version a
 * refused form was posted with.
 */
export function outcomePath(
  slug: string,
  url: URL,
  question: string,
  outcome: FileOutcome,
  said: { changed?: boolean; expected?: number | undefined } = {},
): string {
  const path = withQuery(`/apply/${slug}`, url, {
    step: 'season',
    [OUTCOME_PARAMETER]: outcome,
    [QUESTION_PARAMETER]: question,
    ...(said.changed === true ? { changed: '1' } : {}),
    ...(said.expected === undefined ? {} : { [EXPECTED_PARAMETER]: String(said.expected) }),
  });
  return `${path}#${partId(question)}`;
}

/** Where the forms of a file post to, with the language of `url`. */
export function postPath(slug: string, url: URL): string {
  return withQuery(`/apply/${slug}/file`, url);
}

/** The private view of a file, with the language of `url`. */
export function viewPath(slug: string, url: URL, asset: string): string {
  return withQuery(`/apply/${slug}/file/${asset}`, url);
}

/** The outcome an address holds for `question`; none when it names another question, or no outcome. */
export function outcomeFor(url: URL, question: string): FileOutcome | undefined {
  if (url.searchParams.get(QUESTION_PARAMETER) !== question) return undefined;
  const outcome = url.searchParams.get(OUTCOME_PARAMETER);
  return isOutcome(outcome) ? outcome : undefined;
}

/**
 * The version the forms of `question` are drawn with: after a refusal the one the refused form carried, when
 * the address holds it, so that the next post is refused as stale once another device saved in between
 * (ruling 69); otherwise `current`, the application's own.
 */
export function drawnVersion(url: URL, question: string, current: number): number {
  const outcome = outcomeFor(url, question);
  const carried = url.searchParams.get(EXPECTED_PARAMETER) ?? '';
  return outcome !== undefined && isRefused(outcome) && VERSION.test(carried)
    ? Number(carried)
    : current;
}

/** A posted question's key when it is in form, so that only such a text is ever written into an address. */
export function questionKeyOf(value: unknown): string | undefined {
  return typeof value === 'string' && QUESTION_KEY.test(value) ? value : undefined;
}

/** The sentence that says which files a question takes, and how large. */
export function kindsText(kinds: readonly FileKind[]): MessageKey {
  const image = kinds.includes('image');
  const pdf = kinds.includes('pdf');
  if (image && pdf) return 'applyFile.kinds.both';
  return pdf ? 'applyFile.kinds.pdf' : 'applyFile.kinds.image';
}
