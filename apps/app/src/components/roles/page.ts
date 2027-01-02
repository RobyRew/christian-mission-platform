/**
 * The request of Access or of "Who runs it" (docs/slices/P1-02.md, part 2, rulings 15, 20, 21 and 25;
 * docs/slices/P1-23.md, section 5): a post runs its action and leaves the redirect in
 * `locals.seeOther`; a refused post is drawn again with its status; a read lists the assignments. The posts have an
 * address of their own, where a read leads on to the screen, but for a form that is held for it.
 *
 * A post the screen refuses (403, 409, 422) is drawn again with the values it was posted with, so that a
 * granter types nothing twice (ruling 39 after the review of part 2); the email stays in its field and in
 * no address. A failure of the server (500), and a form the page could not read, draw the forms empty.
 *
 * The guard asks every post for a recent sign-in (`recent: true` in the manifest). The forms are drawn without one:
 * a post whose sign-in is old is held through the second step (src/held-form.ts) and drawn again with its values, under
 * the question and after it.
 */
import { tooManyRequests } from '@platform/core/http/rate-limit';
import { createLogger } from '@platform/core/log';
import type { AstroGlobal } from 'astro';

import { findAccountByEmail } from '../../factors.ts';
import { readForm, type StaffRequest } from '../../staff.ts';
import { heldForm } from '../../held-form.ts';
import { postedValues, type Values } from '../staff/form.ts';

import { act, postedOf } from './actions.ts';
import { loadScreen, nameOf, type ScreenData } from './load.ts';
import { LookupLimited } from './lookup.ts';
import { ledOn, type Screen, screenAddress, showsAll } from './paths.ts';
import { type Posted, type Refusal, refusalOf } from './refusal.ts';

const log = createLogger({ service: 'app' });

/**
 * The refusals whose form is drawn again with its values: the screen's own, 403, 409 and 422, and those of
 * an invitation's resend.
 */
const KEEPS_VALUES: ReadonlySet<Refusal['kind']> = new Set([
  'invalid',
  'conflict',
  'forbidden',
  'invitation',
]);

/** What a roles page draws, once its post, if any, has run. */
export type RolesPage =
  /** The post succeeded: the middleware answers 303 to `locals.seeOther`. */
  | { kind: 'redirect' }
  /** The lookup's limit refused the post: the page answers this. */
  | { kind: 'answer'; response: Response }
  | {
      kind: 'draw';
      /** Absent when the screen could not be read: drawn by the refusal alone. */
      data: ScreenData | undefined;
      refusal: Refusal | undefined;
      /** The form of a refused post, and the values it was posted with. */
      posted: Posted | undefined;
      values: Values;
      /** The moment the page was drawn at, for the state of each assignment. */
      now: Date;
    };

/**
 * Runs the request of a roles page for `screen`, and sets the answer's status of a refusal. `season` is the one in hand
 * on the organisation's screen; `posts` says that this is the address the acts are posted to.
 */
export async function rolesPage(
  astro: Pick<AstroGlobal, 'cookies' | 'locals' | 'request' | 'response' | 'routePattern' | 'url'>,
  staff: StaffRequest,
  screen: Screen,
  page: string,
  { season, posts = false }: { season?: string | undefined; posts?: boolean } = {},
): Promise<RolesPage> {
  const where = { requestId: astro.locals.requestId, page };
  const { actor } = staff;
  let refusal: Refusal | undefined;
  let posted: Posted | undefined;
  let values: Values = {};

  if (astro.request.method === 'POST') {
    let form: URLSearchParams | undefined;
    try {
      form = await readForm(astro.request);
      posted = postedOf(form);
      const { pool } = astro.locals.services();
      const { settings } = astro.locals;
      const reader = { ...settings.idp.reader, logger: log };
      const done = await act(form, posted, {
        screen,
        actor,
        pool,
        settings,
        log,
        locale: staff.locale,
        findAccount: (email) => findAccountByEmail(reader, email),
      });
      astro.locals.seeOther = screenAddress(screen, astro.url, { done: done.done, id: done.id });
      return { kind: 'redirect' };
    } catch (error) {
      if (error instanceof LookupLimited) {
        return { kind: 'answer', response: tooManyRequests(error.retryAfterSeconds) };
      }
      refusal = refusalOf(error, posted, where);
      if (form !== undefined && KEEPS_VALUES.has(refusal.kind)) values = postedValues(form);
    }
  }

  const held = await heldForm(astro);
  if (held !== undefined) {
    try {
      posted = postedOf(held.fields);
      values = postedValues(held.fields);
    } catch {
      // A post that named no action of the screen has no form to draw.
    }
  } else if (posts && astro.request.method !== 'POST') {
    astro.locals.seeOther = ledOn(screen, astro.url);
    return { kind: 'redirect' };
  }

  let data: ScreenData | undefined;
  if (refusal?.kind !== 'failed') {
    try {
      const { pool } = astro.locals.services();
      data = await loadScreen(pool, actor, screen, { all: showsAll(astro.url), season });
      const { person = '' } = values;
      if (person !== '' && !data.people.has(person)) {
        const name = await nameOf(pool, actor, person);
        if (name !== undefined)
          data = { ...data, people: new Map([...data.people, [person, name]]) };
      }
    } catch (error) {
      refusal = refusalOf(error, undefined, where);
    }
  }
  if (refusal !== undefined) astro.response.status = refusal.status;
  const now = new Date();
  return {
    kind: 'draw',
    data,
    refusal,
    posted,
    values,
    now,
  };
}
