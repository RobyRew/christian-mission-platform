/**
 * The actions of the page editor (docs/slices/P1-04.md, ruling 31): each a form of its own that posts
 * `action`, and `expected` (the draft's version) for every action but `open`. A post is read in two steps:
 * `parseAction` takes the fields every action names and refuses a value out of its form, before any
 * connection is taken; `performAction` then acts inside the page's transaction (`asStaff`). The draft is
 * changed by `saveDraft` with the whole list of blocks, built from the draft as read and the one change.
 *
 * `discard`, and `restore` while a draft exists, change nothing at their first post: they answer with the
 * question, and the page draws a form that posts the same action with `confirm=yes` (decision 14, P-97).
 * `open` and `restore` give the blocks the draft did not carry from its source (`notCarried`).
 * `publish` runs outside a transaction (./publish.ts), and so does `schedule` (./schedule.ts); `unschedule`
 * removes the page's schedule (docs/slices/P2-10.md).
 *
 * The editor reads a post within `PAGE_FORM_MAX_BYTES` (ruling 45), not within the staff pages' 64 KiB: a
 * block the library takes must reach the store through its form.
 */
import {
  BLOCK_KEY,
  BLOCK_TYPES,
  type Block,
  type BlockType,
  newBlock,
  type PageKey,
} from '@platform/content/blocks';
import { ContentError } from '@platform/content/errors';
import { cancelSchedule, scheduleFault } from '@platform/content/schedule';
import { BLOCKS_MAX_BYTES } from '@platform/content/limits';
import {
  discardDraft,
  getDraft,
  getRevision,
  type LeftOut,
  openDraft,
  type Queryable,
  restoreRevision,
  type Revision,
  saveDraft,
} from '@platform/content/store';

import { FORM_MAX_BYTES } from '../../staff.ts';
import { FieldFaults, UnknownAction, versionOf } from '../staff/form.ts';

import { controlId } from './fields.ts';
import { BlockReader } from './form.ts';
import { BlockFaults, type Fault } from './refusal.ts';
import { villageFaults } from './village.ts';

export const PAGE_ACTIONS = [
  'open',
  'save',
  'add',
  'move',
  'remove',
  'discard',
  'restore',
  'publish',
  'schedule',
  'unschedule',
] as const;

export type PageAction = (typeof PAGE_ACTIONS)[number];

/**
 * The largest post the editor reads, in bytes (ruling 45). A rich-text block at its limit in the three
 * languages is a post of more than 64 KiB, which the staff pages' cap (`FORM_MAX_BYTES`) refused with 413,
 * dropping the text typed. A form writes a byte of a value as at most three characters (`%C4`), so a block
 * of `BLOCKS_MAX_BYTES` fits three times over, with `FORM_MAX_BYTES` more for the names of the fields and
 * the action's own. The store still refuses a block above its limit as `too_large`.
 */
export const PAGE_FORM_MAX_BYTES = 3 * BLOCKS_MAX_BYTES + FORM_MAX_BYTES;

function isPageAction(value: unknown): value is PageAction {
  return typeof value === 'string' && (PAGE_ACTIONS as readonly string[]).includes(value);
}

/**
 * A post read into what the editor does. `expected` is 0 for a form without a version or with one that is
 * no whole number, which no draft has: `stale` (409), as in the season editor (ruling 46), since a text
 * that is no version names no draft the editor drew. A restore posted without a draft names none (`null`).
 */
export type ParsedAction =
  | { action: 'open' }
  | { action: 'save'; expected: number; block: string; form: URLSearchParams }
  | { action: 'add'; expected: number; type: BlockType; after: string | null }
  | { action: 'move'; expected: number; block: string; direction: 'up' | 'down' }
  | { action: 'remove'; expected: number; block: string }
  | { action: 'discard'; expected: number; confirmed: boolean }
  | { action: 'restore'; expected: number | null; number: number; confirmed: boolean }
  | { action: 'publish'; expected: number }
  | { action: 'schedule'; expected: number; at: Date }
  | { action: 'unschedule' };

/** The fields each action's form posts, beyond `action`; `save` posts the block's own fields too. */
const ACTION_FIELDS: Readonly<Record<PageAction, readonly string[]>> = {
  open: [],
  save: ['expected', 'block'],
  add: ['expected', 'type', 'after'],
  move: ['expected', 'block', 'direction'],
  remove: ['expected', 'block'],
  discard: ['expected', 'confirm'],
  restore: ['expected', 'number', 'confirm'],
  publish: ['expected'],
  schedule: ['expected', 'at'],
  unschedule: [],
};

/** A revision's number as a form writes it. */
const NUMBER = /^[1-9][0-9]{0,9}$/;

/** A moment as a `datetime-local` control posts it, read as UTC (the panel writes every time in UTC). */
const MOMENT = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})$/;

/**
 * The moment of a schedule, read as UTC; `null` for a text out of its form or a day the calendar lacks.
 * Seconds are not taken: the control posts minutes.
 */
export function momentOf(text: string): Date | null {
  const match = MOMENT.exec(text);
  if (match === null) return null;
  const [, y = '', mo = '', d = '', h = '', mi = ''] = match;
  const at = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi)));
  // A day such as 31 April rolls into May: the parts read back differ.
  if (
    at.getUTCFullYear() !== Number(y) ||
    at.getUTCMonth() !== Number(mo) - 1 ||
    at.getUTCDate() !== Number(d) ||
    at.getUTCHours() !== Number(h)
  ) {
    return null;
  }
  return at;
}

/**
 * The action a form posts. Throws `UnknownAction` for a post that names no action of the page, and
 * `FieldFaults` for a field the action does not take or a value out of its form (`format`).
 */
export function parseAction(form: URLSearchParams): ParsedAction {
  const action = form.get('action');
  if (!isPageAction(action)) throw new UnknownAction();
  const faults = new Map<string, string>();
  if (action !== 'save') {
    const allowed = new Set(['action', ...ACTION_FIELDS[action]]);
    for (const name of form.keys()) if (!allowed.has(name)) faults.set(name, 'format');
  }
  const value = (name: string): string => form.get(name) ?? '';
  const blockKey = (): string => {
    const key = value('block');
    if (!BLOCK_KEY.test(key)) faults.set('block', 'format');
    return key;
  };
  const confirmed = (): boolean => {
    const confirm = value('confirm');
    if (confirm !== '' && confirm !== 'yes') faults.set('confirm', 'format');
    return confirm === 'yes';
  };
  const expected = versionOf(form) ?? 0;

  let parsed: ParsedAction;
  switch (action) {
    case 'open':
      parsed = { action };
      break;
    case 'save':
      parsed = { action, expected, block: blockKey(), form };
      break;
    case 'add': {
      const type = value('type');
      const after = value('after');
      if (!(BLOCK_TYPES as readonly string[]).includes(type)) faults.set('type', 'format');
      if (after !== '' && !BLOCK_KEY.test(after)) faults.set('after', 'format');
      parsed = {
        action,
        expected,
        type: BLOCK_TYPES.find((known) => known === type) ?? 'rich_text',
        after: after === '' ? null : after,
      };
      break;
    }
    case 'move': {
      const direction = value('direction');
      if (direction !== 'up' && direction !== 'down') faults.set('direction', 'format');
      parsed = {
        action,
        expected,
        block: blockKey(),
        direction: direction === 'down' ? 'down' : 'up',
      };
      break;
    }
    case 'remove':
      parsed = { action, expected, block: blockKey() };
      break;
    case 'discard':
      parsed = { action, expected, confirmed: confirmed() };
      break;
    case 'restore': {
      const number = value('number');
      if (!NUMBER.test(number)) faults.set('number', 'format');
      parsed = {
        action,
        expected: value('expected') === '' ? null : expected,
        number: NUMBER.test(number) ? Number(number) : 0,
        confirmed: confirmed(),
      };
      break;
    }
    case 'publish':
      parsed = { action, expected };
      break;
    case 'schedule': {
      const at = momentOf(value('at'));
      if (at === null) faults.set('at', 'format');
      else {
        const fault = scheduleFault(at, new Date());
        if (fault !== null) faults.set('at', fault);
      }
      parsed = { action, expected, at: at ?? new Date(0) };
      break;
    }
    case 'unschedule':
      parsed = { action };
      break;
  }
  if (faults.size > 0) throw new FieldFaults(faults);
  return parsed;
}

/** What an action did: the line to show after the redirect, or the question to ask before it acts. */
export type Outcome =
  | {
      done: Exclude<PageAction, 'publish' | 'schedule'>;
      notCarried: readonly LeftOut[];
      /** The block an `add` made, or whose item was moved: the editor comes back with it open. */
      block?: string;
      /** The control the editor comes back to. */
      at?: string;
    }
  | { confirm: 'discard' }
  | { confirm: 'restore'; number: number };

/** The draft of the page, compared with the version the form was drawn with. */
async function draftAt(client: Queryable, key: PageKey, expected: number): Promise<Revision> {
  const draft = await getDraft(client, key);
  if (draft === null) throw new ContentError('no_draft');
  if (draft.version !== expected) throw new ContentError('stale');
  return draft;
}

/** The place of the block `block` in the draft; a key the draft does not hold is `not_found`. */
function placeOf(blocks: readonly Block[], block: string): number {
  const index = blocks.findIndex((candidate) => candidate.key === block);
  if (index < 0) throw new ContentError('not_found');
  return index;
}

/**
 * Saves the fields of one block. Faults the page finds are refused before the store is called; a refusal
 * of the store that names fields is given back with each field as the post named it. Gives the path of the
 * item a button of a list moved, or of the list it took one out of.
 */
async function saveBlock(
  client: Queryable,
  options: {
    key: PageKey;
    expected: number;
    block: string;
    form: URLSearchParams;
    personId: string;
  },
): Promise<string | undefined> {
  const draft = await draftAt(client, options.key, options.expected);
  const index = placeOf(draft.blocks, options.block);
  const stored = draft.blocks[index];
  if (stored === undefined) throw new ContentError('not_found');
  const posted = new BlockReader(options.form).block(stored);
  if (posted.faults.size > 0) {
    throw new BlockFaults(
      [...posted.faults].map(([field, code]) => ({ block: options.block, field, code })),
    );
  }
  const blocks: unknown[] = [...draft.blocks];
  blocks[index] = posted.value;
  let saved: Revision;
  try {
    saved = await saveDraft(client, {
      key: options.key,
      blocks,
      expected: options.expected,
      personId: options.personId,
    });
  } catch (error) {
    if (error instanceof ContentError && error.code === 'invalid' && error.errors !== undefined) {
      const faults: Fault[] = error.errors.map((fault) =>
        fault.block === options.block ? { ...fault, field: posted.postedPath(fault.field) } : fault,
      );
      throw new BlockFaults(faults);
    }
    throw error;
  }
  // Thrown inside the page's transaction, so the draft stays as it was.
  const villages = await villageFaults(client, saved.blocks[index]);
  if (villages.length > 0) {
    throw new BlockFaults(
      villages.map((fault) => ({ ...fault, field: posted.postedPath(fault.field) })),
    );
  }
  return posted.arranged;
}

/** Runs one action but `publish` and `schedule` inside the page's transaction. */
export async function performAction(
  client: Queryable,
  options: {
    key: PageKey;
    action: Exclude<ParsedAction, { action: 'publish' | 'schedule' }>;
    personId: string;
  },
): Promise<Outcome> {
  const { key, action, personId } = options;
  switch (action.action) {
    case 'open': {
      const draft = await openDraft(client, { key, personId });
      return { done: 'open', notCarried: draft.notCarried };
    }
    case 'save': {
      const arranged = await saveBlock(client, {
        key,
        expected: action.expected,
        block: action.block,
        form: action.form,
        personId,
      });
      return {
        done: 'save',
        notCarried: [],
        ...(arranged === undefined
          ? {}
          : { block: action.block, at: controlId(action.block, arranged) }),
      };
    }
    case 'add': {
      const draft = await draftAt(client, key, action.expected);
      const at = action.after === null ? 0 : placeOf(draft.blocks, action.after) + 1;
      const blocks = [...draft.blocks];
      const added = newBlock(action.type);
      blocks.splice(at, 0, added);
      await saveDraft(client, { key, blocks, expected: action.expected, personId });
      return { done: 'add', notCarried: [], block: added.key };
    }
    case 'move': {
      const draft = await draftAt(client, key, action.expected);
      const index = placeOf(draft.blocks, action.block);
      const other = action.direction === 'up' ? index - 1 : index + 1;
      const moved = draft.blocks[index];
      const neighbour = draft.blocks[other];
      // A block at the edge stays where it is: the editor draws no button that would move it further.
      if (moved !== undefined && neighbour !== undefined) {
        const blocks = [...draft.blocks];
        blocks[other] = moved;
        blocks[index] = neighbour;
        await saveDraft(client, { key, blocks, expected: action.expected, personId });
      }
      return { done: 'move', notCarried: [] };
    }
    case 'remove': {
      const draft = await draftAt(client, key, action.expected);
      const index = placeOf(draft.blocks, action.block);
      const blocks = draft.blocks.filter((_, place) => place !== index);
      await saveDraft(client, { key, blocks, expected: action.expected, personId });
      return { done: 'remove', notCarried: [] };
    }
    case 'discard':
      if (!action.confirmed) {
        await draftAt(client, key, action.expected);
        return { confirm: 'discard' };
      }
      await discardDraft(client, { key, expected: action.expected });
      return { done: 'discard', notCarried: [] };
    case 'restore': {
      const revision = await getRevision(client, key, action.number);
      if (revision?.status !== 'published') throw new ContentError('not_found');
      if (!action.confirmed && (await getDraft(client, key)) !== null) {
        await draftAt(client, key, action.expected ?? 0);
        return { confirm: 'restore', number: action.number };
      }
      const draft = await restoreRevision(client, {
        key,
        number: action.number,
        expected: action.expected ?? 0,
        personId,
      });
      return { done: 'restore', notCarried: draft.notCarried };
    }
    case 'unschedule':
      if (!(await cancelSchedule(client, key))) throw new ContentError('not_found');
      return { done: 'unschedule', notCarried: [] };
  }
}
