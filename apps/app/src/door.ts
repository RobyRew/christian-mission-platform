/**
 * What the app's one address, `/`, draws (docs/slices/P1-23.md, section 2). The answer is made from the guards that
 * exist, each asked of its own route as if that address had been opened; none is loosened for it, and what is drawn is
 * handed exactly what its own guard gives. In this order:
 *
 * - without a session: the application of whoever holds an applicant's pass, by the guard of `/applications`, else the
 *   card that leads to the sign-in. An address to come back to asks for a session, so with one the card is drawn
 *   whatever pass the browser holds;
 * - with a session: the page the address names to come back to, if it names one;
 * - the office's Today, by the guard of `/admin`. Somebody whose only role of staff is Team Leader passes that guard
 *   too, and has nothing there (docs/slices/P1-22.md, repair 44, `opensPanel`): theirs is the other Today, with the day
 *   at camp and their team;
 * - for a role of staff that is held back by the second sign-in step, the question of that step, once a sign-in;
 * - else the Today of whoever goes, by the guard of `/home`. Where a role is held back, it says so in one line.
 *
 * The middleware asks it (./middleware.ts) and draws the page without changing the address.
 */
import type { AstroCookies } from 'astro';

import {
  APPLICATIONS_PATH,
  LIST_PARAMETER,
  SEASON_PARAMETER,
} from './components/application/paths.ts';
import { DOOR_PATH, OFFICE_TODAY, OWN_TODAY } from './components/door/paths.ts';
import { RETURN_PARAMETER, returnOf } from './components/second-factor/words.ts';
import { withQuery } from './components/staff/paths.ts';
import { type Access, guard, type Loaders, type Outcome, type Session } from './guard.ts';
import { opensPanel } from './portal/nav.ts';
import { type RouteEntry, routeOf } from './routes.ts';
import type { AppSettings } from './settings.ts';
import { isOwnPath } from './staff.ts';

/** What holds a role of staff back: no second step in this session, a role that waits for one, or no answer. */
export type StepBack = 'missing' | 'waits' | 'unknown';

export type Door =
  /** Nobody is known: the card. */
  | { opens: 'card' }
  /** The question of the second step. */
  | { opens: 'step'; access: Access }
  /** A page of the app, drawn here; `step` is what its one line says. */
  | {
      opens: 'page';
      pattern: typeof OFFICE_TODAY | typeof OWN_TODAY | typeof APPLICATIONS_PATH;
      access: Access;
      step: StepBack | undefined;
    }
  /** Another address of the app. */
  | { opens: 'way'; path: string }
  /** "Not now": the question is not asked again in this sign-in. */
  | { opens: 'later'; path: string; signedInAt: number };

/** The parameter of the card's quiet link, and its one value. */
export const STEP_PARAMETER = 'step';
export const STEP_LATER = 'later';

/** The address of "Not now". */
export function laterAddress(url: URL): string {
  return withQuery(DOOR_PATH, url, { [STEP_PARAMETER]: STEP_LATER });
}

const LATER_COOKIE = 'step-later';

type Origin = Pick<AppSettings, 'secure'>;

function laterName(settings: Origin): string {
  return settings.secure ? `__Host-${LATER_COOKIE}` : LATER_COOKIE;
}

/**
 * Whether the question was put off in this sign-in: the cookie holds the moment the session signed in, so the next
 * sign-in asks again. It says nothing a guard reads.
 */
export function wasPutOff(
  cookies: Pick<AstroCookies, 'get'>,
  settings: Origin,
  session: Pick<Session, 'signedInAt'>,
): boolean {
  return cookies.get(laterName(settings))?.value === String(session.signedInAt);
}

/** Keeps "Not now" until the browser is closed or somebody signs in again. */
export function putOff(
  cookies: Pick<AstroCookies, 'set'>,
  settings: Origin,
  signedInAt: number,
): void {
  cookies.set(laterName(settings), String(signedInAt), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: settings.secure,
  });
}

/** The address of the door with the parameters of `url` but `without`. */
function startOf(url: URL, ...without: string[]): string {
  const query = new URLSearchParams(url.search);
  for (const name of without) query.delete(name);
  const rest = query.toString();
  return rest === '' ? DOOR_PATH : `${DOOR_PATH}?${rest}`;
}

export interface DoorQuestion {
  url: URL;
  loaders: Loaders;
  /** Whether a role of staff of the person has begun and waits for the second step, in no archived season. */
  waits: (person: string) => Promise<boolean>;
  /** Whether "Not now" was pressed in this sign-in. */
  putOff: (session: Session) => boolean;
}

export async function openDoor({ url, loaders, waits, putOff }: DoorQuestion): Promise<Door> {
  const ask = (pattern: string): Promise<Outcome> =>
    guard({ entry: routeOf(pattern), method: 'GET', params: {}, url, origin: 'pass', loaders });
  const back = returnOf(url);
  const session = await loaders.session();
  if (session === undefined) {
    if (back !== undefined || (await loaders.pass()) === undefined) return { opens: 'card' };
    const own = await ask(APPLICATIONS_PATH);
    return own.pass
      ? { opens: 'page', pattern: APPLICATIONS_PATH, access: own.access, step: undefined }
      : { opens: 'card' };
  }
  if (back !== undefined) return { opens: 'way', path: back };
  if (url.searchParams.get(STEP_PARAMETER) === STEP_LATER) {
    return {
      opens: 'later',
      path: startOf(url, STEP_PARAMETER),
      signedInAt: session.signedInAt,
    };
  }

  const office = await ask(OFFICE_TODAY);
  if (office.pass && opensPanel(office.access.actor)) {
    return { opens: 'page', pattern: OFFICE_TODAY, access: office.access, step: undefined };
  }
  const own = await ask(OWN_TODAY);
  // Any session passes the guard of the person's own Today; a guard that asked for more would leave the card.
  if (!own.pass) return { opens: 'card' };
  const step = await stepBack(office, own.access, waits);
  if ((step === 'missing' || step === 'waits') && !putOff(session)) {
    return { opens: 'step', access: own.access };
  }
  return { opens: 'page', pattern: OWN_TODAY, access: own.access, step };
}

/** What the guard of the office's Today was missing, when it was the second step alone. */
async function stepBack(
  office: Outcome,
  access: Access,
  waits: DoorQuestion['waits'],
): Promise<StepBack | undefined> {
  const { person } = access;
  if (!office.pass && 'error' in office) {
    if (office.error === 'second-factor') return 'missing';
    if (office.error === 'identity-provider-unavailable') return 'unknown';
  }
  return person !== undefined && (await waits(person)) ? 'waits' : undefined;
}

/**
 * The address of the card for a browser whose post found no session, with the page to come back to: the address of the
 * post where it is a page that is read, else the page of this service (`origin`) the form stood on, which the browser
 * names in `referrer`. A post that has no page of its own would answer 405 to whoever came back to it.
 */
export function endedAddress(a: {
  url: URL;
  entry: RouteEntry | undefined;
  referrer: string | null;
  origin: string;
}): string {
  const { url, entry, referrer, origin } = a;
  let back: string | undefined;
  if (entry?.page === true && entry.methods.GET !== undefined) back = url.pathname + url.search;
  else if (referrer !== null && URL.canParse(referrer)) {
    const page = new URL(referrer);
    if (page.origin === origin) back = page.pathname + page.search;
  }
  return back === undefined || back === DOOR_PATH || !isOwnPath(back)
    ? withQuery(DOOR_PATH, url)
    : `${DOOR_PATH}?${RETURN_PARAMETER}=${encodeURIComponent(back)}`;
}

/** The addresses the app started at before it had one: each leads to `/` once its own guard has passed. */
const STARTS: ReadonlySet<string> = new Set([OWN_TODAY, OFFICE_TODAY, '/more', '/admin/more']);

/** The parameters with which a signed-in person still opens the list of applications. */
const NAMES_AN_APPLICATION = [SEASON_PARAMETER, LIST_PARAMETER, 'empty'] as const;

/**
 * Where a read of an address of before leads, or nothing for any other. Every parameter goes with it: the season and
 * the language, and the ones that say what was just done and which row is open. The list of applications is the first
 * page of somebody with a pass, and leads here for somebody signed in; an address of an email that names a season, and
 * a browser that holds a pass beside the session, which the page offers to tie together, open it as before.
 */
export function startInstead(pattern: string, url: URL, access: Access): string | undefined {
  if (STARTS.has(pattern)) return startOf(url);
  if (pattern !== APPLICATIONS_PATH) return undefined;
  if (access.session === undefined || access.pass !== undefined) return undefined;
  return NAMES_AN_APPLICATION.some((name) => url.searchParams.has(name)) ? undefined : startOf(url);
}
