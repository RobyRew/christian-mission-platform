/**
 * The posts of the subjects of the contact form (docs/slices/P1-23.md, section 5; docs/slices/P1-09.md, decisions 3, 4
 * and 18, ruling 28), each a form with an `action`: `add` with a new subject's fields, `save` with the `key` and the
 * version (`expected`) of the one it changes. The buttons of a row's form say in `do` what else they do: `up` and `down`
 * save it and move it by one, `remove` takes it away, and `restore` puts back the one that was just taken away, under the
 * key it had.
 *
 * Nobody is asked for a key or a place in the order: a new subject has its key out of its English name and stands last.
 * The fields are checked one by one with the store's own check (`checkInput`), which names the first fault of a whole
 * route only, so that a person hears of every field at fault at once. What needs the database (an addressee who does not
 * hold the inbox) is refused by the store.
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
import { foldText } from '@platform/db/search';

import { keyOf } from '../lists/key.ts';
import { askedFor } from '../lists/posts.ts';
import { FieldFaults, UnknownAction, versionOf } from '../staff/form.ts';

/** The most characters of a key, and the highest place in the order (packages/contact/src/routes.ts). */
const KEY_MOST = 40;
const LAST = 99;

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
  const { addressedPerson, addressedRole } = input;
  if (refusedFor({ addressedPerson, addressedRole }) !== undefined) {
    faults.set('addressee', 'addressee');
  }
  const listed = refusedFor({ key: input.key, listed: input.listed });
  if (listed === 'listed' || listed === 'unlisted') faults.set('listed', listed);
  return faults;
}

/** The subject a form posts: what is asked there, and the key and the place that nobody is asked for. */
function inputOf(form: URLSearchParams, known: Pick<RouteInput, 'key' | 'position'>): RouteInput {
  return {
    ...known,
    label: labelOf(form),
    ...addresseeOf(form.get('addressee') ?? ''),
    listed: form.get('listed') === 'yes',
  };
}

type RouteAction = 'add' | 'save' | 'up' | 'down' | 'remove' | 'restore';
const ACTIONS: ReadonlySet<string> = new Set<RouteAction>([
  'add',
  'save',
  'up',
  'down',
  'remove',
  'restore',
]);

/** What a post asks for, or `UnknownAction` (400). */
export function routeActionOf(form: URLSearchParams): RouteAction {
  const asked = askedFor(form);
  if (asked === null || !ACTIONS.has(asked)) throw new UnknownAction();
  return asked as RouteAction;
}

/** What a post did: to which subject, by its key, and whether its row stays open; or the one it took away. */
export type RouteOutcome =
  { done: 'add' | 'save' | 'restore'; key: string; again: boolean } | { removed: Route };

/** Refuses fields at fault, each with its code. */
function sound(input: RouteInput, builtIn: boolean): RouteInput {
  const faults = faultsOf(input, builtIn);
  if (faults.size > 0) throw new FieldFaults(faults);
  return input;
}

/** The one every place somebody proposes comes by: the form never offers it, so it has no place in the order. */
export const PLACES_ROUTE = 'location';

/** Whether somebody chooses if the form offers it: the general one always is, and the one of the places never. */
export const hasBox = (route: Pick<Route, 'key'> | undefined): boolean =>
  route?.key !== 'general' && route?.key !== PLACES_ROUTE;

/** The place after the last one, where there is one left. */
const after = (routes: readonly Route[]): number =>
  Math.min(LAST, Math.max(-1, ...routes.map(({ position }) => position)) + 1);

/**
 * Moves the subject `key` by one, past its neighbour: the two trade their places, or every one is numbered anew when the
 * two had one number. The first is moved no further up and the last no further down.
 */
async function moveRoute(client: Queryable, key: string, by: 1 | -1): Promise<void> {
  const routes = (await listRoutes(client)).filter((route) => route.key !== PLACES_ROUTE);
  const from = routes.findIndex((route) => route.key === key);
  const route = routes[from];
  const other = routes[from + by];
  if (route === undefined || other === undefined) return;
  const placed = (each: Route, position: number): Promise<Route> =>
    saveRoute(client, { ...each, position, expected: each.version });
  if (route.position !== other.position) {
    await placed(route, other.position);
    await placed(other, route.position);
    return;
  }
  const order = routes.map((each) => (each === route ? other : each === other ? route : each));
  for (const [position, each] of order.entries()) {
    if (each.position !== position) await placed(each, position);
  }
}

/**
 * Runs the action a form posts, inside the page's transaction. A form that names no subject is `not_found` before its
 * fields are read, as no form of the page is drawn for it.
 */
export async function performRouteAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<RouteOutcome> {
  const action = routeActionOf(form);
  // A move writes two subjects or all of them. Two people who move neighbours at once would each hold the one the other
  // waits for, so a move takes them all first, in one order, and the second reads what the first left.
  if (action === 'up' || action === 'down') {
    await client.query(`select key from contact_route order by key for update`);
  }
  const routes = await listRoutes(client);
  if (action === 'add') {
    const keys = routes.map(({ key }) => key);
    const english = foldText(form.get('label.en') ?? '');
    const key = keyOf(english, keys, { between: '_', longest: KEY_MOST });
    const input = sound(inputOf(form, { key, position: after(routes) }), false);
    if (routes.some(({ label }) => label !== null && foldText(label.en) === english)) {
      throw new FieldFaults(new Map([['label.en', 'exists']]));
    }
    await saveRoute(client, input);
    return { done: 'add', key, again: false };
  }
  const key = form.get('key') ?? '';
  if (action === 'restore') {
    const typed = form.get('position') ?? '';
    const position = /^[0-9]{1,2}$/.test(typed) ? Number(typed) : after(routes);
    const input = sound(inputOf(form, { key, position }), false);
    // Undo pressed twice: the subject is back already, and stays as it is.
    const there = routes.find((each) => each.key === key);
    if (there?.label?.en !== undefined && there.label.en === input.label?.en) {
      return { done: 'restore', key, again: false };
    }
    await saveRoute(client, input);
    return { done: 'restore', key, again: false };
  }
  const route = routes.find((each) => each.key === key);
  if (route === undefined) throw new RouteError('not_found');
  const expected = versionOf(form) ?? 0;
  if (action === 'remove') {
    await removeRoute(client, { key, expected });
    return { removed: route };
  }
  const { builtIn, position } = route;
  await saveRoute(client, { ...sound(inputOf(form, { key, position }), builtIn), expected });
  if (action !== 'save') await moveRoute(client, key, action === 'up' ? -1 : 1);
  return { done: 'save', key, again: action !== 'save' };
}
