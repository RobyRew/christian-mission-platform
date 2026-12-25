/**
 * The actions of the administration of the resources (docs/slices/P1-08.md, rulings 18 and 20): each a form
 * of its own that posts `action` and `expected` (the resource's version as the page drew it). A post is read
 * in two steps: `parseAction` and `parseMove` take the fields the action names and refuse a value out of its
 * form before any connection is taken; `performAction` and `moveResource` of the store then act.
 *
 * `item.remove` of a PDF and `delete` remove a file or a record for good, so their first post changes
 * nothing and answers with the question, and the page draws a form that posts the same action with
 * `confirm=yes` (P-97). A removal or a deletion that would be refused is refused at the first post.
 *
 * `save` asks before it writes words that name a village, a team or a leader still a secret (docs/slices/P1-24.md,
 * rule 6): `confirm=yes` writes them, and `confirm=no` is answered by the page, which draws what was typed.
 *
 * `save` and `seasons` run in one transaction of the person (`asStaff`); the other actions change files,
 * whose functions begin their own transactions, and run on a connection outside one (./change.ts).
 */
import type { Actor } from '@platform/core/access/authorize';
import { ResourceError } from '@platform/resources/errors';
import type { Queryable } from '@platform/db/context';
import {
  type AccessLevel,
  isAccessLevel,
  isResourceLocale,
  RESOURCE_LOCALES,
  type ResourceInput,
  type ResourceLocale,
} from '@platform/resources/input';
import {
  deleteResource,
  publishResource,
  removeItem,
  setAccess,
  setItem,
  unpublishResource,
} from '@platform/resources/publish';
import {
  getResource,
  type Resource,
  type ResourceItem,
  setSeasons,
  updateResource,
} from '@platform/resources/store';
import { findSecrets } from '@platform/season/teams/secret';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import type { SecretWords } from '../panel/secret-words.ts';
import { type Faults, FieldFaults, UnknownAction, versionOf } from '../staff/form.ts';

import { changeFiles, outsideTransaction, PERMISSION } from './change.ts';
import { inputFaults, inputOf, linkFaults, seasonsFaults, TEXT_FIELDS } from './form.ts';

/** The fields each action of a resource's page posts, beyond `action` and `expected`. */
const ACTION_FIELDS = {
  save: [...TEXT_FIELDS, 'confirm'],
  seasons: ['seasons'],
  'link.set': ['locale', 'url'],
  'item.remove': ['locale', 'confirm'],
  publish: [],
  unpublish: [],
  delete: ['confirm'],
  // docs/slices/P2-05.md: who may read it, and whether a device keeps it for reading offline.
  access: ['level', 'offline'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type ResourceAction = keyof typeof ACTION_FIELDS;

function isResourceAction(value: string | null): value is ResourceAction {
  return value !== null && Object.hasOwn(ACTION_FIELDS, value);
}

/** Refuses a post with a fault in one of its fields. */
function refuseFaults(faults: Faults): void {
  if (faults.size > 0) throw new FieldFaults(faults);
}

/** Refuses a post that holds a field its action does not take, as the page editor does (`format`). */
function refuseOthers(form: URLSearchParams, fields: readonly string[]): void {
  const allowed = new Set(['action', 'expected', ...fields]);
  const others = [...form.keys()].filter((name) => !allowed.has(name));
  refuseFaults(new Map(others.map((name) => [name, 'format'])));
}

/**
 * A post of a resource's page read into what it does. `expected` is 0 for a form without a version or with
 * one that is no whole number, which no resource has: `stale` (P1-04 ruling 46).
 */
export type ParsedAction =
  | { action: 'save'; expected: number; input: ResourceInput; confirmed: boolean }
  | { action: 'seasons'; expected: number; seasons: string[] }
  | { action: 'link.set'; expected: number; locale: ResourceLocale; url: string }
  | { action: 'item.remove'; expected: number; locale: ResourceLocale; confirmed: boolean }
  | { action: 'publish' | 'unpublish'; expected: number }
  | { action: 'delete'; expected: number; confirmed: boolean }
  | { action: 'access'; expected: number; level: AccessLevel; offline: boolean };

/** The language a form names; `format` for another value. */
function localeOf(form: URLSearchParams): ResourceLocale {
  const locale = form.get('locale');
  if (!isResourceLocale(locale)) throw new FieldFaults(new Map([['locale', 'format']]));
  return locale;
}

/** Whether a form answers the question with yes; `format` for another answer. */
function confirmedOf(form: URLSearchParams): boolean {
  const confirm = form.get('confirm') ?? '';
  if (confirm !== '' && confirm !== 'yes') {
    throw new FieldFaults(new Map([['confirm', 'format']]));
  }
  return confirm === 'yes';
}

/**
 * The action a form of a resource's page posts. Throws `UnknownAction` for a post that names no action of
 * the page, and `FieldFaults` for a field its action does not take or a value out of its form.
 */
export function parseAction(form: URLSearchParams): ParsedAction {
  const action = form.get('action');
  if (!isResourceAction(action)) throw new UnknownAction();
  refuseOthers(form, ACTION_FIELDS[action]);
  const expected = versionOf(form) ?? 0;
  switch (action) {
    case 'save': {
      const input = inputOf(form);
      refuseFaults(inputFaults(input));
      return { action, expected, input, confirmed: confirmedOf(form) };
    }
    case 'seasons': {
      const seasons = form.getAll('seasons');
      refuseFaults(seasonsFaults(seasons));
      return { action, expected, seasons };
    }
    case 'link.set': {
      const locale = localeOf(form);
      const url = form.get('url') ?? '';
      refuseFaults(linkFaults(url));
      return { action, expected, locale, url };
    }
    case 'item.remove':
      return { action, expected, locale: localeOf(form), confirmed: confirmedOf(form) };
    case 'publish':
    case 'unpublish':
      return { action, expected };
    case 'delete':
      return { action, expected, confirmed: confirmedOf(form) };
    case 'access': {
      const level = form.get('level');
      const offline = form.get('offline') ?? '';
      if (!isAccessLevel(level)) throw new FieldFaults(new Map([['access', 'format']]));
      if (offline !== '' && offline !== 'yes') {
        throw new FieldFaults(new Map([['offline', 'format']]));
      }
      return { action, expected, level, offline: offline === 'yes' };
    }
  }
}

/** The one post of the list: a resource moved one place within its kind (ruling 18). */
export interface ParsedMove {
  id: string;
  direction: 'up' | 'down';
  expected: number;
}

/** The move a form of the list posts, refused as `parseAction` refuses; the id is the store's to check. */
export function parseMove(form: URLSearchParams): ParsedMove {
  if (form.get('action') !== 'move') throw new UnknownAction();
  refuseOthers(form, ['id', 'direction']);
  const direction = form.get('direction');
  if (direction !== 'up' && direction !== 'down') {
    throw new FieldFaults(new Map([['direction', 'format']]));
  }
  return { id: form.get('id') ?? '', direction, expected: versionOf(form) ?? 0 };
}

/** What an action did, or the question to ask before it acts. */
export type Outcome =
  | { done: ResourceAction }
  | { confirm: 'delete' }
  | { confirm: 'item.remove'; locale: ResourceLocale }
  | { confirm: 'save'; secrets: SecretWords };

export interface ActionOptions {
  actor: Actor;
  /** The resource's id. */
  id: string;
  action: ParsedAction;
  requestId: string;
}

/** The resource as the page drew it: `not_found` when it is gone, `stale` when its version is another. */
async function readAt(pool: pg.Pool, options: ActionOptions): Promise<Resource> {
  const resource = await asStaff(pool, options.actor, PERMISSION, (client) =>
    getResource(client, options.id),
  );
  if (resource === null) throw new ResourceError('not_found');
  if (resource.version !== options.action.expected) throw new ResourceError('stale');
  return resource;
}

/**
 * The secret names in the words of a material, or none. A material has readers in every season, so the names are
 * those of every season; what its stored words said already was asked about when they were written.
 */
export async function materialSecrets(
  client: Queryable,
  input: Pick<ResourceInput, 'title' | 'description'>,
  stored?: Pick<Resource, 'title' | 'description' | 'access'>,
): Promise<SecretWords | undefined> {
  const texts = (of: Pick<ResourceInput, 'title' | 'description'>) => [
    ...RESOURCE_LOCALES.map((locale) => of.title[locale]),
    ...RESOURCE_LOCALES.map((locale) => of.description?.[locale]),
  ];
  const known = stored === undefined ? [] : await findSecrets(client, null, texts(stored));
  const names = (await findSecrets(client, null, texts(input))).filter(
    (found) => !known.some((said) => said.kind === found.kind && said.name === found.name),
  );
  if (names.length === 0) return undefined;
  return { names, readers: stored?.access === 'public' ? 'public' : 'people' };
}

function itemOf(resource: Resource, locale: ResourceLocale): ResourceItem | undefined {
  return resource.items.find((item) => item.locale === locale);
}

/** Runs one action of a resource's page. */
export async function performAction(pool: pg.Pool, options: ActionOptions): Promise<Outcome> {
  const { actor, id, action, requestId } = options;
  const { expected } = action;
  const files = { actor, resource: id, requestId };
  switch (action.action) {
    case 'save': {
      const secrets = await asStaff(pool, actor, PERMISSION, async (client) => {
        if (!action.confirmed) {
          const stored = await getResource(client, id);
          const found =
            stored === null ? undefined : await materialSecrets(client, action.input, stored);
          if (found !== undefined) return found;
        }
        await updateResource(client, { id, input: action.input, expected });
        return undefined;
      });
      if (secrets !== undefined) return { confirm: 'save', secrets };
      break;
    }
    case 'seasons':
      await asStaff(pool, actor, PERMISSION, (client) =>
        setSeasons(client, { id, seasons: action.seasons, expected }),
      );
      break;
    case 'link.set': {
      const { locale, url } = action;
      // A PDF is removed, with its question, before a link takes its place: `setItem` alone would replace it
      // and delete the file. The version holds what was read here until `setItem` compares it again.
      const item = itemOf(await readAt(pool, options), locale);
      if (item !== undefined && item.file !== null) {
        throw new FieldFaults(new Map([['url', 'pdf']]));
      }
      await changeFiles(pool, files, (outside) =>
        setItem({ ...outside, id, expected, locale, value: { url } }),
      );
      break;
    }
    case 'item.remove': {
      const { locale } = action;
      const resource = await readAt(pool, options);
      const item = itemOf(resource, locale);
      if (item === undefined) throw new ResourceError('not_found');
      // A song keeps its lyrics, with which it stays published (the store asks; docs/slices/P2-05.md).
      if (
        resource.publishedAt !== null &&
        resource.items.length === 1 &&
        resource.kind !== 'song'
      ) {
        throw new ResourceError('invalid', ['items']);
      }
      if (item.file !== null && !action.confirmed) return { confirm: 'item.remove', locale };
      await changeFiles(pool, files, (outside) => removeItem({ ...outside, id, expected, locale }));
      break;
    }
    case 'publish':
      await changeFiles(pool, files, (outside) => publishResource({ ...outside, id, expected }));
      break;
    case 'unpublish':
      await changeFiles(pool, files, (outside) => unpublishResource({ ...outside, id, expected }));
      break;
    case 'access': {
      const { level, offline } = action;
      await changeFiles(pool, files, (outside) =>
        setAccess({ ...outside, id, expected, input: { level, offline } }),
      );
      break;
    }
    case 'delete': {
      const resource = await readAt(pool, options);
      if (resource.publishedAt !== null) throw new ResourceError('published');
      if (!action.confirmed) return { confirm: 'delete' };
      await outsideTransaction(pool, actor, (outside) =>
        deleteResource({ ...outside, id, expected }),
      );
      break;
    }
  }
  return { done: action.action };
}
