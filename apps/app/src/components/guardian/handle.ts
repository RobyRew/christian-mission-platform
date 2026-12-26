/**
 * What the guardian's page answers (docs/slices/P1-12.md, decision 22, part 2): `GET` draws the consent
 * asked by the link, `POST` records the guardian's answer. The page `src/pages/guardian/[token].astro`
 * calls `handleGuardian` and draws the state it gives.
 *
 * The guards, the cheapest first (P-219). The middleware has held the method and the origin (a post
 * without this service's origin is refused there, 403). Here: the token's form, before anything is read
 * (a malformed token is answered as an unusable link, with no statement sent); the C3 keys' settings
 * (otherwise 503); for a post the body (its type and size) and the limit per address (10 at once, 10 more
 * an hour); the key ring, loaded through its holder with an active key of the guardian's kind (otherwise
 * 503, ruling 31); then, under the context `guardian-consent`, the request read by the token's digest, the
 * fields, and the confirmation through `confirmGuardianConsent`. A `GET` that draws the page of a live link
 * records its read in the same transaction (`recordAccess`, subject `guardian_consent_request`, ruling 38).
 *
 * The ring is loaded before the request takes its connection for the transaction, so that the load (a
 * connection of the pool of its own) never waits for a connection this request holds. A write refused for a
 * key retired meanwhile is the one case that still loads the ring inside the transaction: the holder's
 * `withRing` (packages/apply) reloads it once, on a second connection, while the first is held.
 *
 * The link a parent agreed with is read again until the season's last day (docs/slices/P1-24.md, section 3): a `GET` of
 * it answers with the page `trip`, which says that they may ask at any time and, from the office's hour, the village.
 * Its read is recorded as that of a live link. A post on it changes nothing and is answered as an unusable link.
 *
 * An unknown, expired, superseded or otherwise used token gets one and the same answer: 410 and the unusable-link
 * page in the visitor's browser language, so the answer tells nothing of which it was. A request that can
 * be used is drawn in its own language, or in the one the visitor chose in the page's menu (`?lang=`). What is
 * recorded is named in the request's language whatever the page is drawn in (ruling 19): the form then shows
 * those words too, under their translation (`recorded`).
 *
 * A refusal is asked once more before it is written (`asking`): it uses the link up, and the button stands under
 * the one that gives consent. The question keeps what was answered, and "Go back" draws the form with it.
 *
 * Nothing of the token, its digest, the guardian's answers or the request's values reaches a log line:
 * each answer writes one line with the route's pattern, the view drawn and the status, and a failure is
 * logged by its name and code under the same pattern. The question before a refusal is logged as the form it
 * is a step of, since its own name would say what was pressed.
 */
import {
  confirmGuardianConsent,
  type GuardianView,
  type GuardianVillage,
  viewGuardianRequest,
  viewGuardianVillage,
} from '@platform/apply/guardian';
import { type KeyRingHolder, writeSealed } from '@platform/apply/keys';
import { guardianTokenHash } from '@platform/apply/token';
import { guardian } from '@platform/db/c3/guardian';
import {
  type LimitContext,
  limitKey,
  type TrustedProxies,
} from '@platform/core/http/client-address';
import { TokenBucket } from '@platform/core/http/rate-limit';
import { createLogger, type Logger } from '@platform/core/log';
import { withContext } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';
import { isLocale, LANGUAGE_PARAMETER, type Locale, resolveLocale } from '@platform/i18n';
import type pg from 'pg';

import { failureFields } from '../../database.ts';

/** The route's pattern, the only name of the route a log line carries. */
export const GUARDIAN_ROUTE = '/guardian/[token]';

/** The most bytes of a post's body; the form posts five short fields. */
export const GUARDIAN_BODY_MAX = 8_192;

/** The only content type the form posts. */
const FORM_MEDIA_TYPE = 'application/x-www-form-urlencoded';

/** The figures of decision 22: a bucket of 10 per network address, refilled at 10 an hour. */
export const GUARDIAN_LIMIT = {
  capacity: 10,
  refillPerSecond: 10 / 3600,
  maxKeys: 10_000,
} as const;

/** A bucket with the figures of decision 22, on the clock `now` (milliseconds; the system clock by default). */
export function guardianBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...GUARDIAN_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** The one bucket of this process. It is counted in memory only and empties at a restart. */
const GUARDIAN_BUCKET: TokenBucket = guardianBucket();

/** The four answers of the form, by the names of their fields. */
export const GUARDIAN_FIELDS = ['processing', 'rules', 'photo', 'chat'] as const;
export type GuardianField = (typeof GUARDIAN_FIELDS)[number];

/** The two answers without which no consent is given (decision 22). */
export const REQUIRED_FIELDS: readonly GuardianField[] = ['processing', 'rules'];

/** The value a ticked box and a "yes" post; a "no" posts `no`. */
export const YES = 'yes';
export const NO = 'no';

/** The field of a refusal pressed a second time, on the page that asks about it; its value is `YES`. */
export const CONFIRMED_FIELD = 'confirmed';

/** The two buttons of the form, by the value of the field `outcome` they post. */
export type GuardianOutcome = 'given' | 'declined';

/** The button that leaves the question about a refusal for the form, by the value it posts. */
export const BACK = 'back';

/** Why a field is drawn with a fault: a required box left unticked, or a choice that is not yes or no. */
export interface GuardianFault {
  field: GuardianField;
  code: 'agree' | 'choice';
}

/** What a field holds as the form draws it: a box ticked or not, a choice of yes or no, or none made. */
export interface GuardianValues {
  readonly processing: boolean;
  readonly rules: boolean;
  readonly photo: boolean | undefined;
  readonly chat: boolean | undefined;
}

/**
 * The form as it is first drawn: nothing ticked and nothing chosen. Photographs and chat came with "no" chosen
 * once, and a guardian who only ticked the two boxes had refused the chat without a word about it.
 */
const UNANSWERED: GuardianValues = Object.freeze({
  processing: false,
  rules: false,
  photo: undefined,
  chat: undefined,
});

/** What the page draws, and the status it answers with. */
export type GuardianState =
  | {
      view: 'form';
      status: 200 | 400 | 413 | 415 | 422;
      locale: Locale;
      /** The language of the request, whose words are recorded. */
      recorded: Locale;
      givenName: string;
      season: string;
      /** The season's name in each language it has: what its facts are found by (./season.ts). */
      seasonNames: Readonly<Record<string, string>>;
      values: GuardianValues;
      faults: readonly GuardianFault[];
      /** `again`: the answer could not be read, and the visitor is asked to choose a button again. */
      notice: 'again' | undefined;
    }
  | { view: 'asking'; status: 200; locale: Locale; givenName: string; values: GuardianValues }
  | {
      view: 'thanks';
      status: 200;
      locale: Locale;
      givenName: string;
      outcome: GuardianOutcome;
      /** The two choices as they were recorded; a refusal records none. */
      answers: { photo: boolean; chat: boolean } | undefined;
    }
  | {
      view: 'trip';
      status: 200;
      locale: Locale;
      givenName: string;
      season: string;
      /** The village, once the office has opened it. */
      village: string | undefined;
      /** Whether the child has opened their team themselves. */
      opened: boolean;
    }
  | { view: 'gone'; status: 410; locale: Locale }
  | { view: 'limit'; status: 429; locale: Locale; retryAfter: number }
  | { view: 'unavailable'; status: 503; locale: Locale };

/** What the page reads of the request: the page's `Astro` object holds all of it. */
export interface GuardianContext extends LimitContext {
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly locals: { readonly requestId?: string };
}

/** What the page needs of the process, each made at its first use. */
export interface GuardianServices {
  /**
   * The pool of the role `app_rw`. `DATABASE_APP_URL` is a required setting (P0-02c, part 2), so there is
   * always one; a database that does not answer is a failure of the read or of the ring's load.
   */
  pool: () => pg.Pool;
  /** The holder of the key ring; `undefined` without the C3 keys' settings. */
  keys: () => KeyRingHolder | undefined;
  /** The reverse proxies whose `X-Forwarded-For` names the client. */
  trustedProxies: TrustedProxies;
}

/** What a caller may put in place of the process's own: the tests do. */
export interface GuardianOptions {
  /** The limit's bucket; the process's one by default. */
  bucket?: TokenBucket;
  /** Where the page's lines are logged. */
  log?: Logger;
}

/** The log of this module when the caller gives none. */
const defaultLog = createLogger({ service: 'app' });

/** The essence of a content type, in lower case and without its parameters. */
function mediaType(contentType: string | null): string {
  const [essence = ''] = (contentType ?? '').split(';');
  return essence.trim().toLowerCase();
}

/**
 * The body of a form post, read up to `maxBytes`: `media_type` when its content type is not
 * `application/x-www-form-urlencoded` (nothing is read), `too_large` when it holds more than `maxBytes` (a
 * `Content-Length` above it is refused before anything is read, and a body without one is read no further
 * than the chunk that passes the limit).
 */
export async function readGuardianBody(
  request: Request,
  maxBytes: number = GUARDIAN_BODY_MAX,
): Promise<URLSearchParams | 'too_large' | 'media_type'> {
  if (mediaType(request.headers.get('content-type')) !== FORM_MEDIA_TYPE) return 'media_type';
  const declared = request.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared.trim()) > maxBytes) {
    return 'too_large';
  }
  const stream = request.body;
  if (stream === null) return new URLSearchParams();

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      // The rest is not read: the stream is cancelled, which tells its source to stop.
      await reader.cancel().catch(() => undefined);
      return 'too_large';
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new URLSearchParams(new TextDecoder().decode(bytes));
}

/** What a post says: the button chosen, the four answers as the form draws them again, and the faults. */
export interface ReadAnswers {
  outcome: GuardianOutcome | typeof BACK | undefined;
  /** Whether a refusal is pressed on the page that asks about it. */
  confirmed: boolean;
  values: GuardianValues;
  faults: GuardianFault[];
}

/**
 * The answers of a posted body. A box is ticked when it posts `yes`; photographs and chat are `yes` or
 * `no`, and a missing one is no answer. A consent given needs both required boxes ticked and both choices
 * made; a decline needs nothing else. A field posted with another value is a fault whatever the button.
 */
export function readAnswers(body: URLSearchParams): ReadAnswers {
  const posted = body.get('outcome');
  const outcome =
    posted === 'given' || posted === 'declined' || posted === BACK ? posted : undefined;
  const faults: GuardianFault[] = [];
  const values: { -readonly [Field in GuardianField]: GuardianValues[Field] } = { ...UNANSWERED };
  for (const field of GUARDIAN_FIELDS) {
    const value = body.get(field);
    if (value === YES) {
      values[field] = true;
    } else if (value === NO) {
      values[field] = false;
    } else if (value !== null) {
      faults.push({ field, code: REQUIRED_FIELDS.includes(field) ? 'agree' : 'choice' });
    }
  }
  if (outcome === 'given') {
    for (const field of GUARDIAN_FIELDS) {
      const box = REQUIRED_FIELDS.includes(field);
      const answered = box ? values[field] === true : values[field] !== undefined;
      if (!answered && !faults.some((fault) => fault.field === field)) {
        faults.push({ field, code: box ? 'agree' : 'choice' });
      }
    }
  }
  // In the order the form shows them.
  faults.sort((a, b) => GUARDIAN_FIELDS.indexOf(a.field) - GUARDIAN_FIELDS.indexOf(b.field));
  return { outcome, confirmed: body.get(CONFIRMED_FIELD) === YES, values, faults };
}

/** The season's name in `locale`, else in English, else in any language it has. */
function seasonName(names: Readonly<Record<string, string>>, locale: Locale): string {
  for (const value of [names[locale], names['en'], ...Object.values(names)]) {
    if (value !== undefined && value !== '') return value;
  }
  return '';
}

/** The language the visitor chose in the page's menu, the `?lang=` of its address. */
function chosenLocale(request: Request): Locale | undefined {
  const asked = new URL(request.url).searchParams.get(LANGUAGE_PARAMETER);
  return isLocale(asked) ? asked : undefined;
}

/**
 * The language of a page drawn for no request: the one chosen, else the browser's, never the request's
 * (decision 22).
 */
function browserLocale(request: Request): Locale {
  return resolveLocale({
    parameter: chosenLocale(request) ?? null,
    cookie: undefined,
    acceptLanguage: request.headers.get('accept-language'),
  });
}

/**
 * Whether the holder's ring loads and holds an active key of the guardian's kind, the key a post's evidence
 * is sealed under. A ring that does not load (a stored key of the master key's id does not unwrap, or the
 * database does not answer) or holds no such key is logged by the failure's name and code.
 */
async function ringReady(holder: KeyRingHolder, log: Logger): Promise<boolean> {
  try {
    const ring = await holder.ring();
    ring.active(guardian.kind);
    return true;
  } catch (error) {
    log.error('guardian page failed', { work: 'keys', ...failureFields(error) });
    return false;
  }
}

/**
 * The request read by the token's digest, on the connection of a transaction under `guardian-consent`. The
 * page of a live link shows the application's given name and season, so its read is recorded in the same
 * transaction (ruling 38: `recordAccess`, subject `guardian_consent_request`, filter `{ request }`, one
 * row). A link that cannot be used shows nothing of the application and records nothing.
 */
async function viewRecorded(
  client: Parameters<typeof viewGuardianRequest>[0],
  hash: Uint8Array,
): Promise<GuardianView | null> {
  const view = await viewGuardianRequest(client, hash);
  if (view?.live === true) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'guardian_consent_request',
      filter: { request: view.request },
      rowCount: 1,
    });
  }
  return view;
}

/** What the link of a parent who agreed still shows, its read recorded in the same transaction as above. */
async function villageRecorded(
  client: Parameters<typeof viewGuardianVillage>[0],
  hash: Uint8Array,
): Promise<GuardianVillage | null> {
  const view = await viewGuardianVillage(client, hash);
  if (view !== null) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'guardian_consent_request',
      filter: { request: view.request },
      rowCount: 1,
    });
  }
  return view;
}

/**
 * Runs the guards of the guardian's page on a request and gives what the page draws. `method` is the
 * request's method; the middleware passes only `GET`, `HEAD` and `POST` to the page. Each answer writes one
 * line: the route's pattern, the view drawn and its status.
 */
export async function handleGuardian(
  context: GuardianContext,
  services: GuardianServices,
  options: GuardianOptions = {},
): Promise<GuardianState> {
  const requestId = context.locals.requestId;
  const log = (options.log ?? defaultLog).child({
    route: GUARDIAN_ROUTE,
    method: context.request.method,
    ...(requestId === undefined ? {} : { requestId }),
  });
  const state = await answer(context, services, options.bucket ?? GUARDIAN_BUCKET, log);
  const fields = { answer: state.view === 'asking' ? 'form' : state.view, status: state.status };
  if (state.status === 503) log.warn('guardian page', fields);
  else log.info('guardian page', fields);
  return state;
}

/** What the form shows of a live request, in the language chosen or its own. */
function formOf(
  view: GuardianView,
  request: Request,
): Pick<
  Extract<GuardianState, { view: 'form' }>,
  'view' | 'locale' | 'recorded' | 'givenName' | 'season' | 'seasonNames'
> {
  const locale = chosenLocale(request) ?? view.locale;
  return {
    view: 'form',
    locale,
    recorded: view.locale,
    givenName: view.givenName,
    season: seasonName(view.seasonName, locale),
    seasonNames: view.seasonName,
  };
}

/** The guards in their order, and what the page draws; failures are logged on `log`. */
async function answer(
  context: GuardianContext,
  services: GuardianServices,
  bucket: TokenBucket,
  log: Logger,
): Promise<GuardianState> {
  const { request } = context;
  const fallback = browserLocale(request);
  const gone: GuardianState = { view: 'gone', status: 410, locale: fallback };
  const unavailable: GuardianState = { view: 'unavailable', status: 503, locale: fallback };

  // The token's form, before anything is read: a malformed one is answered as an unusable link.
  const hash = guardianTokenHash(context.params['token'] ?? '');
  if (hash === undefined) return gone;

  // The pool and the holder are made at their first use; a failure to make one is answered 503. Without
  // the C3 keys' settings there is no holder, and the page cannot answer either method.
  let pool: pg.Pool;
  let keys: KeyRingHolder | undefined;
  try {
    pool = services.pool();
    keys = services.keys();
  } catch (error) {
    log.error('guardian page failed', { work: 'services', ...failureFields(error) });
    return unavailable;
  }
  if (keys === undefined) return unavailable;

  if (request.method !== 'POST') {
    // The ring before the read: a form is drawn only when a post could record its answer (ruling 31).
    if (!(await ringReady(keys, log))) return unavailable;
    try {
      const read = await withContext(pool, { system: 'guardian-consent' }, async (client) => {
        const view = await viewRecorded(client, hash);
        if (view?.live === true) return { view };
        return { trip: view === null ? null : await villageRecorded(client, hash) };
      });
      if (read.view === undefined) {
        const { trip } = read;
        if (trip === null) return gone;
        const locale = chosenLocale(request) ?? trip.locale;
        return {
          view: 'trip',
          status: 200,
          locale,
          givenName: trip.givenName,
          season: seasonName(trip.seasonName, locale),
          village: trip.village,
          opened: trip.opened,
        };
      }
      const { view } = read;
      return {
        ...formOf(view, request),
        status: 200,
        values: UNANSWERED,
        faults: [],
        notice: undefined,
      };
    } catch (error) {
      log.error('guardian page failed', { work: 'view', ...failureFields(error) });
      return unavailable;
    }
  }

  // The body: its type and its size. What could not be read is answered after the request is read, so
  // that the form is drawn again in the request's language.
  const body = await readGuardianBody(request);

  // The limit per address.
  const taken = bucket.take(limitKey(context, services.trustedProxies));
  if (!taken.allowed) {
    return {
      view: 'limit',
      status: 429,
      locale: fallback,
      retryAfter: Math.max(1, taken.retryAfterSeconds),
    };
  }

  // The ring before the transaction's connection (ruling 31): the holder keeps the ring it loads here for
  // 10 minutes, so `withRing` below takes it without a load.
  if (!(await ringReady(keys, log))) return unavailable;

  const answers =
    typeof body === 'string'
      ? { outcome: undefined, confirmed: false, values: UNANSWERED, faults: [] }
      : readAnswers(body);
  const holder = keys;
  try {
    return await withContext(pool, { system: 'guardian-consent' }, async (client) => {
      const view = await viewGuardianRequest(client, hash);
      if (view?.live !== true) return gone;
      const drawn = formOf(view, request);
      const { locale, givenName } = drawn;
      if (body === 'media_type' || body === 'too_large') {
        const status = body === 'media_type' ? 415 : 413;
        return { ...drawn, status, values: UNANSWERED, faults: [], notice: 'again' };
      }
      // A consent given without its four answers, or a field of another value: the form again with its
      // faults, and nothing written (ruling 32).
      if (answers.faults.length > 0) {
        return {
          ...drawn,
          status: 422,
          values: answers.values,
          faults: answers.faults,
          notice: undefined,
        };
      }
      const outcome = answers.outcome;
      if (outcome === undefined) {
        return { ...drawn, status: 400, values: answers.values, faults: [], notice: 'again' };
      }
      if (outcome === BACK) {
        return { ...drawn, status: 200, values: answers.values, faults: [], notice: undefined };
      }
      if (outcome === 'declined' && !answers.confirmed) {
        return { view: 'asking', status: 200, locale, givenName, values: answers.values };
      }
      const given = {
        photo: answers.values.photo === true,
        chat: answers.values.chat === true,
      };
      // The texts are named in the request's language, whose words the page showed (ruling 19). Each
      // attempt runs under a savepoint (`writeSealed` with one ring); a write refused for a key retired
      // meanwhile is tried once more by the holder with the ring loaded again (ruling 21), a load that takes
      // a second connection of the pool while this transaction holds its own.
      const recorded = await holder.withRing((ring) =>
        writeSealed(client, ring, (sealing) =>
          confirmGuardianConsent(client, sealing, {
            tokenHash: hash,
            outcome,
            answers: given,
            locale: view.locale,
          }),
        ),
      );
      if (recorded !== 'recorded') return gone;
      return {
        view: 'thanks',
        status: 200,
        locale,
        givenName,
        outcome,
        answers: outcome === 'given' ? given : undefined,
      };
    });
  } catch (error) {
    log.error('guardian page failed', { work: 'confirm', ...failureFields(error) });
    return unavailable;
  }
}
