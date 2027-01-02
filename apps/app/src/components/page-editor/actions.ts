/**
 * The actions of the page editor (docs/slices/P1-04.md, ruling 31): each a form of its own that posts
 * `action`, and `expected` (the draft's version) for every action but `open`. A post is read in two steps:
 * `parseAction` takes the fields every action names and refuses a value out of its form, before any
 * connection is taken; `performAction` then acts inside the page's transaction (`asStaff`). The draft is
 * changed by `saveDraft` with the whole list of blocks, built from the draft as read and the one change.
 *
 * `discard`, `remove`, `publish`, and `restore` while a draft exists, change nothing at their first post: they answer
 * with the question, and the page draws a form that posts the same action with `confirm=yes` (decision 14, P-97;
 * docs/slices/P1-22.md, 3.8).
 * A change of a page without a draft opens one; it and `restore` give the blocks the draft did not carry from its source
 * (`notCarried`). A change also takes the page's hour away, if it waits for one.
 * A `save` that carries the mark of its part (./base.ts) goes into the newest draft, with what somebody else changed in
 * the other parts; a part that changed itself meanwhile is a `Clash` (./refusal.ts).
 * `publish` runs outside a transaction (./publish.ts), and so does `schedule` (./schedule.ts), which the sheet before a
 * publication posts as `publish` on a day; `unschedule` removes the page's schedule (docs/slices/P2-10.md).
 *
 * The editor reads a post within `PAGE_FORM_MAX_BYTES` (ruling 45), not within the staff pages' 64 KiB: a
 * block the library takes must reach the store through its form.
 */
import {
  assetsOf,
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
  PAGE_LOCK,
  type Queryable,
  restoreRevision,
  type Revision,
  saveDraft,
} from '@platform/content/store';

import { FORM_MAX_BYTES } from '../../staff.ts';
import { FieldFaults, UnknownAction, versionOf } from '../staff/form.ts';

import { BASE, baseOf } from './base.ts';
import { controlId } from './fields.ts';
import { BlockReader } from './form.ts';
import { momentIn, zoneOf } from './moment.ts';
import { BlockFaults, Clash, type Fault } from './refusal.ts';
import { villageFaults } from './village.ts';

export const PAGE_ACTIONS = [
  'open',
  'save',
  'add',
  'move',
  'place',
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
  | {
      action: 'save';
      expected: number | null;
      /** The mark of the part as its form was drawn; without one, only the version drawn is saved over. */
      base: string | null;
      /** The part is kept over what somebody else saved of it meanwhile (./clash.ts). */
      keep: boolean;
      block: string;
      form: URLSearchParams;
    }
  | { action: 'add'; expected: number | null; type: BlockType; after: string | null }
  | { action: 'move'; expected: number | null; block: string; direction: 'up' | 'down' }
  | {
      action: 'place';
      expected: number | null;
      block: string;
      beside: string;
      /** Without one the part takes the place of the other: after it from above, before it from below. */
      side: 'before' | 'after' | undefined;
    }
  | { action: 'remove'; expected: number | null; block: string; confirmed: boolean }
  | { action: 'discard'; expected: number; confirmed: boolean }
  | { action: 'restore'; expected: number | null; number: number; confirmed: boolean }
  | { action: 'publish'; expected: number; confirmed: boolean }
  | { action: 'schedule'; expected: number; at: Date }
  | { action: 'unschedule' };

/** The fields each action's form posts, beyond `action`; `save` posts the block's own fields too. */
const ACTION_FIELDS: Readonly<Record<PageAction, readonly string[]>> = {
  open: [],
  save: ['expected', 'block'],
  add: ['expected', 'type', 'after'],
  move: ['expected', 'block', 'direction'],
  place: ['expected', 'block', 'beside', 'side'],
  remove: ['expected', 'block', 'confirm'],
  discard: ['expected', 'confirm'],
  restore: ['expected', 'number', 'confirm'],
  publish: ['expected', 'confirm', 'when', 'at', 'zone'],
  schedule: ['expected', 'at', 'zone'],
  unschedule: [],
};

/** The mark of a part, `null` for a form without one or with a text that is none. */
export function baseIn(text: string | null): string | null {
  return text !== null && BASE.test(text) ? text : null;
}

/** A revision's number as a form writes it. */
const NUMBER = /^[1-9][0-9]{0,9}$/;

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
  /** A key of a part in the field `name`. */
  const keyIn = (name: string): string => {
    const key = value(name);
    if (!BLOCK_KEY.test(key)) faults.set(name, 'format');
    return key;
  };
  const blockKey = (): string => keyIn('block');
  const confirmed = (): boolean => {
    const confirm = value('confirm');
    if (confirm !== '' && confirm !== 'yes') faults.set('confirm', 'format');
    return confirm === 'yes';
  };
  const expected = versionOf(form) ?? 0;
  /** The version a change is made to; none where the page had no draft, and the change then opens one. */
  const drawn = form.get('expected') === '' ? null : expected;
  /** The moment the post names, in the zone it was typed in. */
  const moment = (): Date => {
    const at = momentIn(value('at'), zoneOf(form.get('zone')));
    const fault = at === null ? 'format' : scheduleFault(at, new Date());
    if (fault !== null) faults.set('at', fault);
    return at ?? new Date(0);
  };

  let parsed: ParsedAction;
  switch (action) {
    case 'open':
      parsed = { action };
      break;
    case 'save':
      parsed = {
        action,
        expected: drawn,
        base: baseIn(form.get('base')),
        keep: value('keep') === 'yours',
        block: blockKey(),
        form,
      };
      break;
    case 'add': {
      const type = value('type');
      const after = value('after');
      if (!(BLOCK_TYPES as readonly string[]).includes(type)) faults.set('type', 'format');
      if (after !== '' && !BLOCK_KEY.test(after)) faults.set('after', 'format');
      parsed = {
        action,
        expected: drawn,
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
        expected: drawn,
        block: blockKey(),
        direction: direction === 'down' ? 'down' : 'up',
      };
      break;
    }
    case 'place': {
      const side = (['before', 'after'] as const).find((each) => each === value('side'));
      if (side === undefined && form.has('side')) faults.set('side', 'format');
      parsed = {
        action,
        expected: drawn,
        block: blockKey(),
        beside: keyIn('beside'),
        side,
      };
      break;
    }
    case 'remove':
      parsed = { action, expected: drawn, block: blockKey(), confirmed: confirmed() };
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
    case 'publish': {
      // The sheet before a page is published asks when: now, or on a day, which is a schedule.
      const when = value('when');
      if (!['', 'now', 'day'].includes(when)) faults.set('when', 'format');
      const sure = confirmed();
      parsed =
        when === 'day' && sure
          ? { action: 'schedule', expected, at: moment() }
          : { action, expected, confirmed: sure };
      break;
    }
    case 'schedule':
      parsed = { action, expected, at: moment() };
      break;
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
      done: Exclude<PageAction, 'publish' | 'schedule' | 'place'>;
      notCarried: readonly LeftOut[];
      /** The block an `add` made, or whose item was moved: the editor comes back with it open. */
      block?: string;
      /** The control the editor comes back to. */
      at?: string;
      /** The draft as a save left it, for the answer to what is saved as it is typed. */
      saved?: Revision;
    }
  | { confirm: 'discard' }
  | { confirm: 'remove'; block: string }
  | { confirm: 'restore'; number: number };

/** The draft a change is made to, and what it could not carry from the page when the change opened it. */
export interface Changing {
  draft: Revision;
  notCarried: readonly LeftOut[];
}

/** The draft of the page, compared with the version the form was drawn with. */
async function draftAt(client: Queryable, key: PageKey, expected: number): Promise<Revision> {
  const draft = await getDraft(client, key);
  if (draft === null) throw new ContentError('no_draft');
  if (draft.version !== expected) throw new ContentError('stale');
  return draft;
}

/**
 * The draft a change is made to. Writing on a page without one opens it: whoever writes is asked for nothing first. A
 * draft somebody else opened meanwhile is `stale`.
 */
async function draftFor(
  client: Queryable,
  input: { key: PageKey; expected: number | null; personId: string },
): Promise<Changing> {
  const { key, expected, personId } = input;
  if (expected !== null) return { draft: await draftAt(client, key, expected), notCarried: [] };
  if ((await getDraft(client, key)) !== null) throw new ContentError('stale');
  const { notCarried, ...draft } = await openDraft(client, { key, personId });
  return { draft, notCarried };
}

/**
 * The draft a part is saved into. A part that is still as its form was drawn is saved whatever somebody else wrote in
 * the others, which are taken in; one that changed meanwhile is a `Clash`, and nothing is written.
 *
 * The page's lock is taken before the draft is read. Two people who stop typing at one moment in two parts read the same
 * version otherwise, and the store refuses the second as `stale`, although nobody wrote in its part.
 */
export async function draftToSave(
  client: Queryable,
  input: {
    key: PageKey;
    expected: number | null;
    base: string | null;
    block: string;
    personId: string;
  },
): Promise<Changing> {
  const { key, expected, base, personId } = input;
  if (base === null) return draftFor(client, input);
  await client.query(PAGE_LOCK, [key]);
  const draft = await getDraft(client, key);
  if (draft === null && expected !== null) throw new ContentError('no_draft');
  const { notCarried, ...opened } =
    draft === null
      ? await openDraft(client, { key, personId })
      : { ...draft, notCarried: [] as LeftOut[] };
  const held = opened.blocks.find((block) => block.key === input.block);
  if (held === undefined) throw new ContentError('not_found');
  if (baseOf(held) !== base) throw new Clash(held);
  return { draft: opened, notCarried };
}

/** The pictures the page has had, and those of the part as it is now: the ones a part that is kept may name. */
async function picturesOf(
  client: Queryable,
  key: PageKey,
  held: Block,
): Promise<ReadonlySet<string>> {
  const { rows } = await client.query(
    `select distinct m.asset_id as id from page_revision_media m
       join page_revision r on r.id = m.revision_id
       join page p on p.id = r.page_id
      where p.key = $1`,
    [key],
  );
  return new Set(
    [...assetsOf([held]), ...rows.map((row) => (row as { id: string }).id)].map((id) =>
      id.toLowerCase(),
    ),
  );
}

/** Writes the draft, and takes its hour away: what was to go out then is no longer what stands there. */
export async function writeDraft(
  client: Queryable,
  input: { key: PageKey; blocks: unknown; expected: number; personId: string },
): Promise<Revision> {
  const saved = await saveDraft(client, input);
  await cancelSchedule(client, input.key);
  return saved;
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
    expected: number | null;
    base: string | null;
    keep: boolean;
    block: string;
    form: URLSearchParams;
    personId: string;
  },
): Promise<{ arranged: string | undefined; saved: Revision; notCarried: readonly LeftOut[] }> {
  const { draft, notCarried } = await draftToSave(client, options);
  const index = placeOf(draft.blocks, options.block);
  const stored = draft.blocks[index];
  if (stored === undefined) throw new ContentError('not_found');
  const posted = new BlockReader(
    options.form,
    options.keep ? await picturesOf(client, options.key, stored) : undefined,
  ).block(stored);
  if (posted.faults.size > 0) {
    throw new BlockFaults(
      [...posted.faults].map(([field, code]) => ({ block: options.block, field, code })),
    );
  }
  const blocks: unknown[] = [...draft.blocks];
  blocks[index] = posted.value;
  let saved: Revision;
  try {
    saved = await writeDraft(client, {
      key: options.key,
      blocks,
      expected: draft.version,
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
  return { arranged: posted.arranged, saved, notCarried };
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
      const { arranged, saved, notCarried } = await saveBlock(client, { key, personId, ...action });
      return {
        done: 'save',
        notCarried,
        block: action.block,
        saved,
        ...(arranged === undefined ? {} : { at: controlId(action.block, arranged) }),
      };
    }
    case 'add': {
      const { expected } = action;
      const { draft, notCarried } = await draftFor(client, { key, expected, personId });
      const at = action.after === null ? 0 : placeOf(draft.blocks, action.after) + 1;
      const blocks = [...draft.blocks];
      const added = newBlock(action.type);
      blocks.splice(at, 0, added);
      await writeDraft(client, { key, blocks, expected: draft.version, personId });
      return { done: 'add', notCarried, block: added.key };
    }
    case 'move': {
      const { expected } = action;
      const { draft, notCarried } = await draftFor(client, { key, expected, personId });
      const index = placeOf(draft.blocks, action.block);
      const other = action.direction === 'up' ? index - 1 : index + 1;
      const moved = draft.blocks[index];
      const neighbour = draft.blocks[other];
      // A block at the edge stays where it is: the editor draws no button that would move it further.
      if (moved !== undefined && neighbour !== undefined) {
        const blocks = [...draft.blocks];
        blocks[other] = moved;
        blocks[index] = neighbour;
        await writeDraft(client, { key, blocks, expected: draft.version, personId });
      }
      return { done: 'move', notCarried, block: action.block };
    }
    case 'place': {
      const { expected } = action;
      const { draft, notCarried } = await draftFor(client, { key, expected, personId });
      const from = placeOf(draft.blocks, action.block);
      const moved = draft.blocks[from];
      const side =
        action.side ?? (placeOf(draft.blocks, action.beside) > from ? 'after' : 'before');
      // A part put beside itself stays where it is.
      if (moved !== undefined && action.beside !== action.block) {
        const blocks = draft.blocks.filter((block) => block !== moved);
        const at = placeOf(blocks, action.beside) + (side === 'after' ? 1 : 0);
        blocks.splice(at, 0, moved);
        await writeDraft(client, { key, blocks, expected: draft.version, personId });
      }
      return { done: 'move', notCarried, block: action.block };
    }
    case 'remove': {
      const { expected } = action;
      if (!action.confirmed) return { confirm: 'remove', block: action.block };
      const { draft, notCarried } = await draftFor(client, { key, expected, personId });
      const index = placeOf(draft.blocks, action.block);
      const blocks = draft.blocks.filter((_, place) => place !== index);
      await writeDraft(client, { key, blocks, expected: draft.version, personId });
      return { done: 'remove', notCarried };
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
      await cancelSchedule(client, key);
      return { done: 'restore', notCarried: draft.notCarried };
    }
    case 'unschedule':
      if (!(await cancelSchedule(client, key))) throw new ContentError('not_found');
      return { done: 'unschedule', notCarried: [] };
  }
}
