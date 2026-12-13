/**
 * The actions of the builder (docs/slices/P1-11.md, part 2, rulings 33 to 36 and 39), each a form of its own
 * that posts `action`, and for every action but `open-draft` the draft's id (`draft`) and the time it was
 * last saved (`expected`, in milliseconds since the epoch). `performPost` runs inside the page's transaction
 * (`asStaff`):
 *
 * 1. the season of the address is read; one that is archived takes no action;
 * 2. the draft the post names is read and has to be this season's `application` draft, as the form drew it.
 *    `form_definition` has no row security, so the season in the address is compared here;
 * 3. the flat fields are read into the action, `builderActionSchema` checks it, `applyAction` changes the
 *    list, and `saveDraft` writes it against `expected`.
 *
 * `discard` and `publish` change nothing at their first post: they answer with the question, and the page
 * draws a form that posts the same action with `confirm=yes` (P-97). Publishing writes one audit entry, the
 * definition's id and no text, in the same transaction; no other action writes one.
 */
import { isId } from '@platform/core/access/scopes';
import { recordChange } from '@platform/db/records';
import { applyAction, type BuilderAction, builderActionSchema } from '@platform/forms/builder';
import {
  type FormKind,
  newKey,
  type Question,
  QUESTION_KEY,
  QUESTION_TYPES,
  questionSchema,
  type QuestionType,
} from '@platform/forms/definition';
import { FormError } from '@platform/forms/errors';
import {
  discardDraft,
  getDefinition,
  openDraft,
  publishDraft,
  saveDraft,
  type StoredDefinition,
} from '@platform/forms/store';
import { getSeason } from '@platform/season/store';
import type pg from 'pg';

import { UnknownAction } from '../staff/form.ts';

import { postedField, type PostedQuestion, readNew, readPatch } from './form.ts';
import { ADD_ID } from './paths.ts';
import { ArchivedSeason, codeOf, type Fault, type Issue, QuestionFaults } from './refusal.ts';

/**
 * The form of a season the builder edits by default (ruling 32). A survey's questions are the kind `survey`
 * of the same builder (docs/slices/P3-07.md): its page names that kind.
 */
export const KIND: FormKind = 'application';

type ActionName = BuilderAction['action'];

/** The fields each action's form posts beside `action`; `add` and `update` post a question's too. */
const ACTION_FIELDS: Readonly<Record<ActionName, readonly string[] | null>> = {
  'open-draft': [],
  add: null,
  update: null,
  move: ['draft', 'expected', 'key', 'direction'],
  remove: ['draft', 'expected', 'key'],
  discard: ['draft', 'expected', 'confirm'],
  publish: ['draft', 'expected', 'confirm'],
};

function isActionName(value: string | null): value is ActionName {
  return value !== null && Object.hasOwn(ACTION_FIELDS, value);
}

export function isQuestionType(value: string | null): value is QuestionType {
  return (QUESTION_TYPES as readonly (string | null)[]).includes(value);
}

/** What an action did: the line to show after the redirect and the question it touched, or what to ask. */
export type Outcome =
  { done: ActionName; question?: string | undefined } | { confirm: 'discard' | 'publish' };

/** The value of `expected` of a draft's forms. */
export function expectedOf(draft: StoredDefinition): string {
  return String(draft.updatedAt.getTime());
}

/** Refuses a field the action does not take, and a value out of its form, as faults of the whole form. */
function checkFields(form: URLSearchParams, action: ActionName): void {
  const names: string[] = [];
  const fields = ACTION_FIELDS[action];
  if (fields !== null) {
    const allowed = new Set(['action', ...fields]);
    for (const name of form.keys()) if (!allowed.has(name)) names.push(name);
  }
  const confirm = form.get('confirm') ?? '';
  if (confirm !== '' && confirm !== 'yes') names.push('confirm');
  if (action !== 'open-draft' && !isId(form.get('draft'))) names.push('draft');
  const keyed = action === 'update' || action === 'move' || action === 'remove';
  if (keyed && !QUESTION_KEY.test(form.get('key') ?? '')) names.push('key');
  if (names.length > 0) {
    throw new QuestionFaults(names.map((field) => ({ question: '', field, code: 'format' })));
  }
}

/**
 * The draft a post names, as its form drew it. A draft of another season or kind is `not-found`, as one that
 * does not exist is; one saved since is `stale`, and so is a post whose `expected` is no time. The store
 * compares the time again once it holds the row's lock.
 */
async function draftOf(
  client: pg.PoolClient,
  season: string,
  form: URLSearchParams,
  kind: FormKind,
): Promise<StoredDefinition> {
  const draft = await getDefinition(client, form.get('draft') ?? '');
  if (draft?.kind !== kind || draft.seasonId.toLowerCase() !== season) {
    throw new FormError('not-found');
  }
  if (draft.status !== 'draft') throw new FormError('not-a-draft');
  if (form.get('expected') !== expectedOf(draft)) throw new FormError('stale');
  return draft;
}

/** What a post to a question says, and how the engine's places are named again as the form names them. */
interface Reading {
  action: unknown;
  /** The key of the question, or `add`. */
  question: string;
  type: QuestionType | undefined;
  posted: PostedQuestion | undefined;
  /** The question as the action would leave it, to read what the engine says of each refused place. */
  after: (action: BuilderAction) => unknown;
}

function readingOf(form: URLSearchParams, draft: StoredDefinition, action: ActionName): Reading {
  const id = draft.id;
  const key = form.get('key') ?? '';
  if (action === 'add') {
    const type = form.get('type');
    if (!isQuestionType(type)) {
      throw new QuestionFaults([{ question: ADD_ID, field: 'type', code: 'format' }]);
    }
    const posted = readNew(form, type);
    return {
      action: { action, draft: id, type, ...posted.value },
      question: ADD_ID,
      type,
      posted,
      after: () => undefined,
    };
  }
  const stored = draft.definition.questions.find((question) => question.key === key);
  if (stored === undefined) throw new FormError('not-found');
  if (action === 'update') {
    const posted = readPatch(form, stored);
    return {
      action: { action, draft: id, key, patch: posted.value },
      question: key,
      type: stored.type,
      posted,
      after: (parsed) => {
        if (parsed.action !== 'update') return undefined;
        const { patch } = parsed;
        // A new option has no key until the action is applied: one is made here, so that its absence does
        // not hide what is wrong elsewhere.
        const options = patch.options?.map((option) => ({ key: newKey('o'), ...option }));
        const merged = { ...stored, ...patch, ...(options === undefined ? {} : { options }) };
        return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== null));
      },
    };
  }
  return {
    action: {
      action,
      draft: id,
      key,
      ...(action === 'move' ? { direction: form.get('direction') } : {}),
    },
    question: '',
    type: stored.type,
    posted: undefined,
    after: () => undefined,
  };
}

/** The faults the page found in the fields of a post. */
function foundFaults(reading: Reading): Fault[] {
  return [...(reading.posted?.faults ?? [])].map(([field, code]) => ({
    question: reading.question,
    field,
    code,
  }));
}

/** The faults of an action `builderActionSchema` refused, each named as the form names its field. */
function schemaFaults(
  reading: Reading,
  issues: readonly { path: PropertyKey[]; code?: string | undefined; message: string }[],
): Fault[] {
  return issues.map((issue) => {
    const path = issue.path.map(String);
    const place = (path[0] === 'patch' ? path.slice(1) : path).join('.');
    const code = codeOf(place, reading.type, {
      code: issue.code ?? '',
      message: issue.message,
    });
    return {
      question: reading.question,
      field: postedField(place, reading.posted?.rows ?? []),
      code,
    };
  });
}

/**
 * The faults of a list the engine refused whole. It names the places alone (`questions.2.min`), so what is
 * wrong at each is read from the schema of one question, run on the question as the action would leave it.
 */
function listFaults(
  error: FormError,
  questions: readonly Question[],
  reading: Reading | undefined,
  after: unknown,
): Fault[] {
  const issues = new Map<string, Issue>();
  if (after !== undefined) {
    const checked = questionSchema.safeParse(after);
    for (const issue of checked.success ? [] : checked.error.issues) {
      issues.set(issue.path.map(String).join('.'), { code: issue.code, message: issue.message });
    }
  }
  return error.paths.map((path) => {
    const match = /^questions\.([0-9]+)(?:\.(.+))?$/.exec(path);
    if (match === null) {
      const code = path === 'questions' ? 'question_count' : codeOf(path, undefined, undefined);
      return { question: '', field: path, code };
    }
    const key = questions[Number(match[1])]?.key ?? ADD_ID;
    const place = match[2] ?? '';
    if (place === '') return { question: key, field: '', code: 'invalid' };
    const own = key === reading?.question;
    return {
      question: key,
      field: own ? postedField(place, reading.posted?.rows ?? []) : place,
      code: codeOf(place, own ? reading.type : undefined, own ? issues.get(place) : undefined),
    };
  });
}

/** `add`, `update`, `move` and `remove`: the draft's list changed by one action and saved. */
async function change(
  client: pg.PoolClient,
  form: URLSearchParams,
  draft: StoredDefinition,
  name: ActionName,
): Promise<Outcome> {
  const { questions } = draft.definition;
  const reading = readingOf(form, draft, name);
  const parsed = builderActionSchema.safeParse(reading.action);
  const found = foundFaults(reading);
  if (!parsed.success || found.length > 0) {
    const faulty = new Set(found.map((fault) => fault.field));
    const refused = parsed.success ? [] : schemaFaults(reading, parsed.error.issues);
    throw new QuestionFaults([...found, ...refused.filter((fault) => !faulty.has(fault.field))]);
  }
  const action = parsed.data;
  try {
    const changed = applyAction(questions, action);
    await saveDraft(client, {
      id: draft.id,
      definition: { questions: changed },
      expected: draft.updatedAt,
    });
    if (action.action === 'add') return { done: name, question: changed.at(-1)?.key };
    if (action.action === 'update' || action.action === 'move') {
      return { done: name, question: action.key };
    }
    return { done: name };
  } catch (error) {
    if (error instanceof FormError && error.code === 'invalid') {
      throw new QuestionFaults(listFaults(error, questions, reading, reading.after(action)));
    }
    throw error;
  }
}

/**
 * Publishes the draft, and records it in the same transaction (ruling 39, decision 16). A draft the engine
 * refuses, such as one saved before a limit changed, is answered with the questions at fault.
 */
async function publish(
  client: pg.PoolClient,
  draft: StoredDefinition,
  personId: string,
): Promise<Outcome> {
  try {
    const published = await publishDraft(client, {
      id: draft.id,
      personId,
      expected: draft.updatedAt,
    });
    await recordChange(client, {
      action: 'form_definition.publish',
      entity: 'form_definition',
      entityId: published.id,
    });
    return { done: 'publish' };
  } catch (error) {
    if (error instanceof FormError && error.code === 'invalid') {
      const faults = listFaults(error, draft.definition.questions, undefined, undefined);
      throw new QuestionFaults(faults);
    }
    throw error;
  }
}

/**
 * Runs the action a form posts on the questions of `season` of `kind` (the application's when left out),
 * inside the page's transaction.
 */
export async function performPost(
  client: pg.PoolClient,
  options: { season: string; form: URLSearchParams; personId: string; kind?: FormKind },
): Promise<Outcome> {
  const { season: id, form, personId, kind = KIND } = options;
  const season = await getSeason(client, id);
  if (season === null) throw new FormError('not-found');
  if (season.state === 'archived') throw new ArchivedSeason();
  const name = form.get('action');
  if (!isActionName(name)) throw new UnknownAction();
  checkFields(form, name);
  if (name === 'open-draft') {
    await openDraft(client, { seasonId: id, kind, personId });
    return { done: name };
  }
  const draft = await draftOf(client, id, form, kind);
  if (name === 'discard' || name === 'publish') {
    if (form.get('confirm') !== 'yes') return { confirm: name };
    if (name === 'publish') return publish(client, draft, personId);
    await discardDraft(client, draft.id, draft.updatedAt);
    return { done: name };
  }
  return change(client, form, draft, name);
}
