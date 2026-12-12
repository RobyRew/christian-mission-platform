/**
 * The posts of the routes' page (docs/slices/P1-09.md, decisions 3, 4 and 18, ruling 28), each a form with
 * an `action`: `add` with a new route's fields, `save` with the `key` and the version (`expected`) of the
 * route it changes, and `remove` with the same two, which changes nothing at its first post: it answers with
 * the question, and the page draws a form that posts it again with `confirm=yes`.
 *
 * The fields are checked one by one with the store's own check (`checkInput`), which names the first fault
 * of a whole route only, so that a person hears of every field at fault at once. What needs the database (an
 * addressee who does not hold the inbox, a key already taken) is refused by the store.
 */
import {
  checkInput,
  listRoutes,
  removeRoute,
  type Route,
  RouteError,
  type RouteErrorReason,
  type RouteInput,
  saveRoute,
} from '@platform/contact/routes';
import type { Queryable } from '@platform/db/context';

import { FieldFaults, UnknownAction, versionOf } from '../staff/form.ts';

/** How the `addressee` field names a person or a role. */
const PERSON = 'person:';
const ROLE = 'role:';

/** The value of a person, or of a role, in the `addressee` field. */
export function personValue(person: string): string {
  return `${PERSON}${person}`;
}
export function roleValue(role: string): string {
  return `${ROLE}${role}`;
}

/** The value of a route's addressee in the `addressee` field. */
export function addresseeValue(route: Pick<Route, 'addressedPerson' | 'addressedRole'>): string {
  if (route.addressedPerson !== null) return personValue(route.addressedPerson);
  return route.addressedRole === null ? '' : roleValue(route.addressedRole);
}

function addresseeOf(text: string): Pick<RouteInput, 'addressedPerson' | 'addressedRole'> {
  if (text.startsWith(PERSON)) {
    return { addressedPerson: text.slice(PERSON.length), addressedRole: null };
  }
  if (text.startsWith(ROLE)) {
    return { addressedPerson: null, addressedRole: text.slice(ROLE.length) };
  }
  return { addressedPerson: null, addressedRole: null };
}

/** The label typed, or `null` when the three fields are blank. */
function labelOf(form: URLSearchParams): RouteInput['label'] {
  const value = (language: string): string => form.get(`label.${language}`) ?? '';
  const [en, ro, es] = [value('en'), value('ro'), value('es')];
  return [en, ro, es].every((text) => text.trim() === '') ? null : { en, ro, es };
}

/** A route `checkInput` takes, in which one field at a time is replaced by the one posted. */
const SOUND: RouteInput = {
  key: 'sound',
  label: { en: 'Sound' },
  addressedPerson: null,
  addressedRole: 'sound',
  listed: true,
  position: 0,
};

/** Why the store's check refuses `SOUND` with these fields in place of its own, or `undefined`. */
function refusedFor(fields: Partial<RouteInput>): RouteErrorReason | undefined {
  try {
    checkInput({ ...SOUND, ...fields });
    return undefined;
  } catch (error) {
    if (error instanceof RouteError) return error.reason;
    throw error;
  }
}

/** The faults of a route's fields, by the field's name in the form. */
function faultsOf(input: RouteInput, builtIn: boolean): Map<string, string> {
  const faults = new Map<string, string>();
  if (refusedFor({ key: input.key }) === 'invalid') faults.set('key', 'key');
  const { label } = input;
  if (label === null) {
    if (!builtIn) faults.set('label.en', 'label');
  } else {
    if (refusedFor({ label: { en: label.en } }) !== undefined) faults.set('label.en', 'label');
    for (const language of ['ro', 'es'] as const) {
      const text = label[language] ?? '';
      if (refusedFor({ label: { en: 'Sound', [language]: text } }) !== undefined) {
        faults.set(`label.${language}`, 'translation');
      }
    }
  }
  const { addressedPerson, addressedRole, position } = input;
  if (refusedFor({ addressedPerson, addressedRole }) !== undefined) {
    faults.set('addressee', 'addressee');
  }
  const listed = refusedFor({ key: input.key, listed: input.listed });
  if (listed === 'listed' || listed === 'unlisted') faults.set('listed', listed);
  if (refusedFor({ position }) !== undefined) faults.set('position', 'position');
  return faults;
}

/** The route a form posts, its fields as typed. */
function inputOf(form: URLSearchParams): RouteInput {
  const position = (form.get('position') ?? '').trim();
  return {
    key: (form.get('key') ?? '').trim(),
    label: labelOf(form),
    ...addresseeOf(form.get('addressee') ?? ''),
    listed: form.get('listed') === 'yes',
    position: /^[0-9]{1,2}$/.test(position) ? Number(position) : Number.NaN,
  };
}

/** What a post did: the action for the line after the redirect, or the route a removal asks about. */
export type RouteOutcome = { done: 'add' | 'save' | 'remove' } | { confirm: Route };

/** The route this key names; a key that names none is `not_found`. */
async function routeNamed(client: Queryable, key: string): Promise<Route> {
  const route = (await listRoutes(client)).find((each) => each.key === key);
  if (route === undefined) throw new RouteError('not_found');
  return route;
}

/** A post of one of the three actions, or `UnknownAction` (400). */
export function routeActionOf(form: URLSearchParams): 'add' | 'save' | 'remove' {
  const action = form.get('action');
  if (action === 'add' || action === 'save' || action === 'remove') return action;
  throw new UnknownAction();
}

/**
 * Runs the action a form posts, inside the page's transaction. A route's own form that names no route is
 * `not_found` before its fields are read, as no form of the page is drawn for it.
 */
export async function performRouteAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<RouteOutcome> {
  const action = routeActionOf(form);
  if (action === 'add') {
    const input = inputOf(form);
    const faults = faultsOf(input, false);
    if (faults.size > 0) throw new FieldFaults(faults);
    await saveRoute(client, input);
    return { done: 'add' };
  }
  const expected = versionOf(form) ?? 0;
  const route = await routeNamed(client, form.get('key') ?? '');
  if (action === 'save') {
    const input = inputOf(form);
    const faults = faultsOf(input, route.builtIn);
    if (faults.size > 0) throw new FieldFaults(faults);
    await saveRoute(client, { ...input, expected });
    return { done: 'save' };
  }
  if (form.get('confirm') !== 'yes') {
    if (route.version !== expected) throw new RouteError('stale');
    if (route.builtIn) throw new RouteError('built_in');
    return { confirm: route };
  }
  await removeRoute(client, { key: route.key, expected });
  return { done: 'remove' };
}
