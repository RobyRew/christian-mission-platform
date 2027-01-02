// docs/slices/P1-02.md, part 2: acceptance tests 23, 24 and 39 and the statuses of ruling 20, as far as they are
// read without a database.
//
// - Test 23 (the route matrix of the roles screen): the guard of every route of part 2 (rulings 13, 16 and
//   25), every method, every persona of the access harness and both targets, with the outcome taken from
//   `expectedAccess` of `roles.assign` and not from `authorize`; for a session of an ordinary sign-in and for
//   one made by the step-up. A staff persona without a second factor is refused on the roles screen and
//   reaches `/account/second-factor`.
// - Test 24 (no recent sign-in): the guard refuses a grant, a change and a revocation with `recent-sign-in`
//   before the page runs, after every other check (ruling 25), and lets the reads through.
// - docs/slices/P1-23.md, section 5: the screen is Access (`/settings/access`) and, of a season, "Who runs it"
//   (`/season/roles`); the posts of both stay at the addresses of part 2, where a read leads on. What they draw is read
//   in access.render.test.ts.
// - Ruling 20: the roles screen drawn with the container API, with stand-ins of the store
//   (packages/db/src/roles.ts), of the transaction under a context and of the lookup by email: what each
//   refusal answers, that a success leaves the path with `?done=` and the assignment's id for the
//   middleware's 303, and that no sentence, address or log line carries the email.
// - Test 39 (the lookup by email): `findAccountByEmail` of src/factors.ts against a stand-in of `fetch`, and
//   the limit of a granter's lookups on the screen (ruling 17).
// - The rulings after the review of part 2 that the screen draws: people named without a handle (29), the
//   link to a season's screen by the season's name (37), the end form of an end that is no midnight of its
//   zone (38), and a refused grant drawn again with what was posted (39).
// - The open invitations (migrations/0074_invitation_resend.sql): the list drawn by masked address, its
//   forms for a recent sign-in only, and what a cancel and a resend answer, each refusal by its sentence.
//
// The integration test (roles.integration.test.ts) asks the same of the built service over HTTP.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import { ROLES } from '@platform/core/access/catalogue';
import {
  actorOf,
  expectedAccess,
  PERSONAS,
  type Persona,
  TARGET_A,
  TARGET_B,
} from '@platform/core/access/harness';
import { ORGANISATION, type Target } from '@platform/core/access/scopes';
import { METHODS } from '@platform/core/routes';
import { withContext } from '@platform/db/context';
import {
  type AssignmentView,
  changeAssignmentEnd,
  grantRole,
  listAssignments,
  revokeAssignment,
  RoleError,
} from '@platform/db/roles';
import { type MessageKey, translator } from '@platform/i18n';
import { getSeason, listSeasons, type Season } from '@platform/season/store';
import { LOGTO_ACR } from '@robyrew/astro-logto';

import {
  createInvitation,
  InvitationError,
  type InvitationView,
  listOpenInvitations,
  resendInvitation,
  revokeInvitation,
} from '@platform/db/invitations';
import { queueInvitation } from '../src/components/roles/notice.ts';
import { findAccountByEmail } from '../src/factors.ts';
import type * as Factors from '../src/factors.ts';
import { guard, type Loaders, type Outcome, type Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import RolesPage from '../src/pages/admin/roles/index.astro';
import SeasonRolesPage from '../src/pages/admin/seasons/[season]/roles.astro';
import RunsPage from '../src/pages/season/roles.astro';
import AccessPage from '../src/pages/settings/access/index.astro';
import { type Guard, type RouteEntry, ROUTES } from '../src/routes.ts';
import { loadSettings } from '../src/settings.ts';
import { RECENT_SIGN_IN_MS, SIGN_IN_FAILED_PATH, STEP_UP_PATH } from '../src/step-up.ts';

/**
 * The stand-ins of the database: a connection whose answers are set per test. It answers the person of an
 * account (`person_of_account`), whether that account's person is suspended (`account_person_suspended`), the scope of an assignment a change names and the rows of `person` the
 * screen reads for the names it draws; every other statement gets no row.
 */
const standIn = vi.hoisted(() => {
  const state: {
    /** The person `person_of_account` gives, or null for an account linked to no person. */
    person: string | null;
    /** Whether `account_person_suspended` answers that the account's person is suspended. */
    suspended: boolean;
    /** The scope of the assignment a change or a revocation names, or nothing for none. */
    scope: { scope_type: string; season_id: string | null; region_id: string | null } | undefined;
    /** The rows of `person` a read of the people's names gives, each with the account it is linked to. */
    people: { id: string; given_name: string; family_name: string; account_sub: string | null }[];
    /** The scope of the invitation a cancel or a resend names, or nothing for none. */
    invitation:
      { scope_type: string; season_id: string | null; region_id: string | null } | undefined;
    /** The rows of the frame's seasons. */
    seasons: Record<string, unknown>[];
    /** The address and the account of somebody who is chosen by their id, or nothing for one out of reach. */
    contact: { email: string; account: string | null } | undefined;
  } = {
    person: null,
    suspended: false,
    scope: undefined,
    people: [],
    invitation: undefined,
    seasons: [],
    contact: undefined,
  };
  const client = {
    query: (text: unknown, values?: unknown[]): Promise<{ rows: unknown[]; rowCount: number }> => {
      const statement = typeof text === 'string' ? text : '';
      if (statement.includes('person_of_account')) {
        return Promise.resolve({ rows: [{ id: state.person }], rowCount: 1 });
      }
      if (statement.includes('account_person_suspended')) {
        return Promise.resolve({ rows: [{ suspended: state.suspended }], rowCount: 1 });
      }
      // The frame's own reads: the person's name, and the seasons whose settings and roles they may open.
      if (statement.startsWith('select given_name, family_name from person')) {
        return Promise.resolve({
          rows: [{ given_name: 'Ana', family_name: 'Example' }],
          rowCount: 1,
        });
      }
      if (statement.includes('select id::text as id, slug, name, state, featured')) {
        return Promise.resolve({ rows: state.seasons, rowCount: state.seasons.length });
      }
      if (statement.includes('from role_assignment a where a.id') && state.scope !== undefined) {
        return Promise.resolve({ rows: [state.scope], rowCount: 1 });
      }
      if (
        statement.includes('from role_invitation i where i.id') &&
        state.invitation !== undefined
      ) {
        return Promise.resolve({ rows: [state.invitation], rowCount: 1 });
      }
      if (statement.includes('join person_contact c on c.person_id = p.id')) {
        const rows = state.contact === undefined ? [] : [state.contact];
        return Promise.resolve({ rows, rowCount: rows.length });
      }
      if (/\bfrom person p where p\.id = any\b/.test(statement)) {
        // As the database does: only the people whose ids the read names.
        const asked = Array.isArray(values?.[0]) ? (values[0] as unknown[]) : [];
        const rows = state.people.filter((row) => asked.includes(row.id));
        return Promise.resolve({ rows, rowCount: rows.length });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
    release: (): void => undefined,
  };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query: client.query,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { state, client, pool };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('@platform/db/roles', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    listAssignments: vi.fn(),
    grantRole: vi.fn(),
    changeAssignmentEnd: vi.fn(),
    revokeAssignment: vi.fn(),
    activateWaiting: vi.fn(),
  };
});

vi.mock('@platform/db/invitations', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    createInvitation: vi.fn(),
    revokeInvitation: vi.fn(),
    listOpenInvitations: vi.fn(),
    resendInvitation: vi.fn(),
  };
});

vi.mock('../src/components/roles/notice.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, queueInvitation: vi.fn() };
});

vi.mock('@platform/season/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getSeason: vi.fn(), listSeasons: vi.fn() };
});

vi.mock('../src/factors.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, findAccountByEmail: vi.fn() };
});

vi.mock('../src/database.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, appPool: () => standIn.pool };
});

const APP_ORIGIN = 'https://app.example.org';
const ORG_PATH = '/admin/roles';
const SEASON_PATTERN = '/admin/seasons/[season]/roles';
/** Where both are read, and where a post that was taken leads (docs/slices/P1-23.md, section 4). */
const ACCESS_PATH = '/settings/access';
const RUNS_PATH = '/season/roles';
const SECOND_FACTOR_PATH = '/account/second-factor';

/** Every setting of `app` with invented values. */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
};

const t = translator('en');

/** The module of the lookup as it is, for the tests of `findAccountByEmail` itself. */
type FactorsModule = typeof Factors;

/** The account the grants of this file look up, and the person it is linked to. */
const EMAIL = 'eve.example@example.org';
const EVE_ACCOUNT = 'user-eve-example';
const EVE = '5ca1e001-0000-4000-8000-0000000000e1';
/** An assignment of the organisation's screen, and the id a grant answers with. */
const ASSIGNMENT = '5eed0003-0000-4000-8000-0000000000f1';
const GRANTED = '5eed0003-0000-4000-8000-0000000000f2';

function persona(name: string): Persona {
  const found = PERSONAS.find((each) => each.name === name);
  if (found === undefined) throw new Error(`The harness has no persona named ${name}`);
  return found;
}

/**
 * A Director with a second factor, as a person of their own: the screen's limit of lookups is a granter's
 * (ruling 17), so each group of tests acts as a granter no other group uses.
 */
function granter(index: number): Actor {
  const actor = actorOf(persona('director'));
  if (actor === undefined) throw new Error('The harness has no Director');
  return {
    ...actor,
    person: `5ca1e001-0000-4000-8000-${String(900 + index).padStart(12, '0')}`,
    secondFactor: true,
  };
}

/** A session of a sign-in at `now`: with a second factor at that sign-in when `stepUp`, else of a first factor only. */
function sessionOf(actor: Actor, now: number, stepUp: boolean): Session {
  return {
    sub: `user-${actor.person}`,
    signedInAt: now,
    handle: 'example_granter',
    verifiedEmail: undefined,
    authenticatedAt: now,
    acr: stepUp ? LOGTO_ACR.mfa : LOGTO_ACR.firstFactor,
    amr: stepUp ? ['otp', 'mfa'] : ['otp'],
  };
}

// ---------------------------------------------------------------------------------------------------------
// Test 23 and test 24 at the guard
// ---------------------------------------------------------------------------------------------------------

/** The outcome reduced to what a caller sees. */
type Seen = { pass: true } | { redirect: string } | { status: number; error: string };

function seen(outcome: Outcome): Seen {
  if (outcome.pass) return { pass: true };
  if ('redirect' in outcome) return { redirect: outcome.redirect };
  return { status: outcome.status, error: outcome.error };
}

/** The routes of part 2 (rulings 13, 16 and 25), each with the target its address names. */
const PART_TWO: readonly string[] = [
  ORG_PATH,
  SEASON_PATTERN,
  SECOND_FACTOR_PATH,
  STEP_UP_PATH,
  SIGN_IN_FAILED_PATH,
];

function entryOf(pattern: string): RouteEntry {
  const entry = Object.hasOwn(ROUTES, pattern) ? ROUTES[pattern] : undefined;
  if (entry === undefined) throw new Error(`The manifest has no route ${pattern}`);
  return entry;
}

function urlOf(pattern: string, target: Target): URL {
  return new URL(`${APP_ORIGIN}${pattern.replace('[season]', target.season ?? 'none')}?from=roles`);
}

/** The target the plan gives a route of the roles screen: the organisation, or the season of its address. */
function aimOf(pattern: string, target: Target): Target {
  return pattern === SEASON_PATTERN && target.season !== undefined
    ? { season: target.season }
    : ORGANISATION;
}

/**
 * What the plan gives (decision 2, rulings 15 and 25), written from `expectedAccess` and the kinds of the
 * routes of part 2, not from the guard's entries: the roles screen is `roles.assign` at its target, its
 * posts ask for a recent sign-in after every other check, `/account/second-factor` takes a session and the
 * step-up and the failed sign-in are public. The step-up is also the button of the question "Confirm it is you"
 * (docs/slices/P1-22.md, 3.1), so it answers a post.
 */
function planned(
  pattern: string,
  method: string,
  who: Persona,
  target: Target,
  recent: boolean,
): Seen {
  const screen = pattern === ORG_PATH || pattern === SEASON_PATTERN;
  const reads = method === 'GET' || method === 'HEAD';
  const posts = screen || pattern === STEP_UP_PATH;
  const answers = reads || (posts && method === 'POST');
  if (!answers) return { status: 405, error: 'method-not-allowed' };
  if (pattern === STEP_UP_PATH || pattern === SIGN_IN_FAILED_PATH) return { pass: true };
  if (who.person === undefined) {
    if (reads) {
      return {
        redirect: `/?returnTo=${encodeURIComponent(`${urlOf(pattern, target).pathname}?from=roles`)}`,
      };
    }
    return { status: 401, error: 'unauthenticated' };
  }
  if (pattern === SECOND_FACTOR_PATH) return { pass: true };
  const permission: PermissionKey = 'roles.assign';
  const access = expectedAccess(who, permission, aimOf(pattern, target));
  if (access.allowed && access.conditions.length === 0) {
    return method === 'POST' && !recent ? { status: 403, error: 'recent-sign-in' } : { pass: true };
  }
  const staff = who.role !== undefined && ROLES[who.role].staff;
  if (staff && !who.secondFactor) {
    const withFactor = expectedAccess(
      { ...who, secondFactor: true },
      permission,
      aimOf(pattern, target),
    );
    if (withFactor.allowed && withFactor.conditions.length === 0) {
      return { status: 403, error: 'second-factor' };
    }
  }
  return { status: 403, error: 'forbidden' };
}

/**
 * Loaders that answer as the persona. A session of the step-up has a second factor at its sign-in, which
 * the guard takes as its answer (ruling 14): the middleware's loader gives true for it without asking.
 */
function loadersOf(who: Persona, stepUp: boolean, now: number): Loaders {
  const actor = actorOf(who);
  return {
    session: () =>
      Promise.resolve(
        actor === undefined ? undefined : sessionOf({ ...actor, secondFactor: false }, now, stepUp),
      ),
    person: () => Promise.resolve(who.person),
    pass: () => Promise.resolve(undefined),
    actor: () =>
      Promise.resolve(actor === undefined ? undefined : { ...actor, secondFactor: false }),
    secondFactor: () => Promise.resolve(stepUp || who.secondFactor),
  };
}

async function judge(
  pattern: string,
  method: string,
  who: Persona,
  target: Target,
  options: { stepUp: boolean; now?: number; loaders?: Partial<Loaders> },
): Promise<Outcome> {
  const now = options.now ?? 1_900_000_000_000;
  return guard({
    entry: entryOf(pattern),
    method,
    params: { season: target.season },
    url: urlOf(pattern, target),
    origin: 'pass',
    loaders: { ...loadersOf(who, options.stepUp, now), ...options.loaders },
    now,
  });
}

describe('test 23: the route matrix of the roles screen', () => {
  test('the manifest holds the routes of part 2 with the guards of rulings 13, 16 and 25', () => {
    const permission = (guardOf: Guard | undefined): unknown =>
      guardOf?.kind === 'permission'
        ? {
            permission: guardOf.permission,
            recent: guardOf.recent === true,
            organisation: guardOf.target({ season: TARGET_A.season }),
          }
        : guardOf?.kind;
    expect(permission(entryOf(ORG_PATH).methods.GET)).toEqual({
      permission: 'roles.assign',
      recent: false,
      organisation: ORGANISATION,
    });
    expect(permission(entryOf(ORG_PATH).methods.POST)).toEqual({
      permission: 'roles.assign',
      recent: true,
      organisation: ORGANISATION,
    });
    expect(permission(entryOf(SEASON_PATTERN).methods.GET)).toEqual({
      permission: 'roles.assign',
      recent: false,
      organisation: { season: TARGET_A.season },
    });
    expect(permission(entryOf(SEASON_PATTERN).methods.POST)).toEqual({
      permission: 'roles.assign',
      recent: true,
      organisation: { season: TARGET_A.season },
    });
    expect(permission(entryOf(SECOND_FACTOR_PATH).methods.GET)).toBe('session');
    expect(permission(entryOf(STEP_UP_PATH).methods.GET)).toBe('public');
    expect(permission(entryOf(SIGN_IN_FAILED_PATH).methods.GET)).toBe('public');
    expect(entryOf(ORG_PATH).page).toBe(true);
    expect(entryOf(SEASON_PATTERN).page).toBe(true);
    expect(entryOf(SECOND_FACTOR_PATH).page).toBe(true);
  });

  for (const stepUp of [false, true]) {
    test(`gives every route, method, persona and target the outcome expectedAccess gives (${stepUp ? 'a session of the step-up' : 'a session of an ordinary sign-in'})`, async () => {
      let compared = 0;
      for (const pattern of PART_TWO) {
        for (const method of METHODS) {
          for (const who of PERSONAS) {
            // A step-up gives the session a second factor, whatever the persona had before it.
            const as: Persona =
              stepUp && who.person !== undefined ? { ...who, secondFactor: true } : who;
            for (const target of [TARGET_A, TARGET_B]) {
              const outcome = seen(await judge(pattern, method, as, target, { stepUp }));
              expect(
                outcome,
                `${method} ${pattern} as ${who.name} in ${String(target.season)}`,
              ).toEqual(planned(pattern, method, as, target, stepUp));
              compared += 1;
            }
          }
        }
      }
      expect(compared).toBe(PART_TWO.length * METHODS.length * PERSONAS.length * 2);
    });
  }

  test('a staff persona without a second factor is refused on the roles screen and reaches /account/second-factor', async () => {
    const without = PERSONAS.filter(
      (who) => who.role !== undefined && ROLES[who.role].staff && !who.secondFactor,
    );
    expect(without.map((who) => who.name)).toEqual(
      expect.arrayContaining([
        'coordinator without a second factor',
        'team leader without a second factor',
      ]),
    );
    for (const who of without) {
      for (const target of [TARGET_A, TARGET_B]) {
        for (const pattern of [ORG_PATH, SEASON_PATTERN]) {
          for (const method of ['GET', 'HEAD', 'POST']) {
            const outcome = seen(await judge(pattern, method, who, target, { stepUp: false }));
            expect(outcome, `${method} ${pattern} as ${who.name}`).not.toEqual({ pass: true });
            expect(outcome).toHaveProperty('status', 403);
          }
        }
        expect(
          seen(await judge(SECOND_FACTOR_PATH, 'GET', who, target, { stepUp: false })),
        ).toEqual({
          pass: true,
        });
      }
    }
    // The Coordinator of the organisation is told that a second factor is what is missing.
    const coordinator = persona('coordinator without a second factor');
    for (const pattern of [ORG_PATH, SEASON_PATTERN]) {
      for (const method of ['GET', 'POST']) {
        expect(
          seen(await judge(pattern, method, coordinator, TARGET_A, { stepUp: false })),
        ).toEqual({
          status: 403,
          error: 'second-factor',
        });
      }
    }
  });

  test('a Coordinator of season A reads and acts on season A only, never on the organisation', async () => {
    const who = persona('coordinator of season A');
    expect(seen(await judge(SEASON_PATTERN, 'GET', who, TARGET_A, { stepUp: false }))).toEqual({
      pass: true,
    });
    expect(seen(await judge(SEASON_PATTERN, 'POST', who, TARGET_A, { stepUp: true }))).toEqual({
      pass: true,
    });
    for (const method of ['GET', 'POST']) {
      expect(seen(await judge(SEASON_PATTERN, method, who, TARGET_B, { stepUp: true }))).toEqual({
        status: 403,
        error: 'forbidden',
      });
      expect(seen(await judge(ORG_PATH, method, who, TARGET_A, { stepUp: true }))).toEqual({
        status: 403,
        error: 'forbidden',
      });
    }
  });

  test('a season named by a text that is no id is 404 before anything is read of the person', async () => {
    const outcome = await guard({
      entry: entryOf(SEASON_PATTERN),
      method: 'GET',
      params: { season: 'not-an-id' },
      url: new URL(`${APP_ORIGIN}/admin/seasons/not-an-id/roles`),
      origin: 'pass',
      loaders: {
        ...loadersOf(persona('system admin'), false, 1_900_000_000_000),
        person: () => Promise.reject(new Error('The person was read')),
      },
    });
    expect(seen(outcome)).toEqual({ status: 404, error: 'not-found' });
  });
});

describe('test 24: a grant, a change and a revocation without a recent sign-in', () => {
  const now = 1_900_000_000_000;

  test('are refused with recent-sign-in for every persona the permission lets through, and the reads pass', async () => {
    for (const name of ['system admin', 'director', 'coordinator of the organisation']) {
      const who = persona(name);
      for (const pattern of [ORG_PATH, SEASON_PATTERN]) {
        expect(seen(await judge(pattern, 'POST', who, TARGET_A, { stepUp: false }))).toEqual({
          status: 403,
          error: 'recent-sign-in',
        });
        expect(seen(await judge(pattern, 'GET', who, TARGET_A, { stepUp: false }))).toEqual({
          pass: true,
        });
        expect(seen(await judge(pattern, 'POST', who, TARGET_A, { stepUp: true }))).toEqual({
          pass: true,
        });
      }
    }
  });

  test('a step-up older than the recent window is refused, one at its edge passes', async () => {
    const who = persona('system admin');
    const actor = actorOf(who);
    if (actor === undefined) throw new Error('The harness has no System Admin');
    for (const [age, expected] of [
      [RECENT_SIGN_IN_MS, { pass: true }],
      [RECENT_SIGN_IN_MS + 1, { status: 403, error: 'recent-sign-in' }],
    ] as const) {
      const session = sessionOf(actor, now - age, true);
      const outcome = await judge(ORG_PATH, 'POST', who, TARGET_A, {
        stepUp: true,
        now,
        loaders: { session: () => Promise.resolve(session) },
      });
      expect(seen(outcome), `a step-up ${String(age)} ms old`).toEqual(expected);
    }
  });

  test('come after every other check: whoever may not act is told so, not told to step up', async () => {
    for (const name of [
      'editor',
      'missionary of season A',
      'treasurer of the organisation',
      'account without a role',
    ]) {
      expect(
        seen(await judge(ORG_PATH, 'POST', persona(name), TARGET_A, { stepUp: false })),
      ).toEqual({
        status: 403,
        error: 'forbidden',
      });
    }
    expect(
      seen(
        await judge(ORG_PATH, 'POST', persona('coordinator without a second factor'), TARGET_A, {
          stepUp: false,
        }),
      ),
    ).toEqual({ status: 403, error: 'second-factor' });
    // The origin check comes before the session is read.
    const outcome = await guard({
      entry: entryOf(ORG_PATH),
      method: 'POST',
      params: {},
      url: urlOf(ORG_PATH, TARGET_A),
      origin: 'origin',
      loaders: loadersOf(persona('system admin'), true, now),
      now,
    });
    expect(seen(outcome)).toEqual({ status: 403, error: 'origin' });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The screen, drawn
// ---------------------------------------------------------------------------------------------------------

/** The seasons the stand-in store gives: season A of the harness. */
const SEASON_A: Season = {
  id: TARGET_A.season ?? '',
  slug: 'example-season-a',
  name: { en: 'Example Season A' },
  kind: 'summer',
  timeZone: 'Europe/Madrid',
  featured: true,
  state: 'registration_open',
  autoAdvance: false,
  version: 1,
  registrationOpensOn: null,
  registrationClosesOn: null,
  trainingDay: null,
  startsOn: null,
  endsOn: null,
  evaluationDay: null,
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
  startHour: null,
  trainingVenue: null,
  trainingAddress: null,
  trainingHour: null,
  startsAt: null,
  hero: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
} as unknown as Season;

/** The same season as the frame reads it. */
const FRAME_ROW = {
  id: SEASON_A.id,
  slug: SEASON_A.slug,
  name: SEASON_A.name,
  state: SEASON_A.state,
  featured: SEASON_A.featured,
  today: '2026-12-26',
};

/** One assignment the list shows: an Editor of the organisation, changed by the Director. */
function assignmentOf(scope: AssignmentView['scope']): AssignmentView {
  return {
    id: ASSIGNMENT,
    person: EVE,
    role: 'editor',
    scope,
    startsAt: new Date('2026-12-01T00:00:00.000Z'),
    endsAt: null,
    revokedAt: null,
    active: true,
    givenName: 'Eve',
    familyName: 'Example',
    grantedBy: null,
    revokedBy: null,
    reason: null,
    waiting: false,
    delegatedFrom: null,
    permission: null,
    rests: false,
  };
}

/** The log lines written while a test runs (packages/core/src/log.ts writes to the standard output). */
let lines: string[] = [];

beforeEach(() => {
  lines = [];
  standIn.state.person = EVE;
  standIn.state.suspended = false;
  standIn.state.scope = { scope_type: 'org', season_id: null, region_id: null };
  standIn.state.people = [];
  standIn.state.seasons = [FRAME_ROW];
  standIn.state.contact = undefined;
  standIn.state.invitation = { scope_type: 'org', season_id: null, region_id: null };
  vi.mocked(listOpenInvitations).mockResolvedValue([]);
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => work(standIn.client)) as unknown as typeof withContext);
  vi.mocked(listAssignments).mockResolvedValue([assignmentOf({ type: 'org' })]);
  vi.mocked(listSeasons).mockResolvedValue([SEASON_A]);
  vi.mocked(getSeason).mockImplementation((_client, id) =>
    Promise.resolve(id === SEASON_A.id ? SEASON_A : null),
  );
  vi.mocked(findAccountByEmail).mockResolvedValue({ sub: EVE_ACCOUNT, secondFactor: true });
  vi.mocked(grantRole).mockResolvedValue({ id: GRANTED, active: true });
  vi.mocked(changeAssignmentEnd).mockResolvedValue(undefined);
  vi.mocked(revokeAssignment).mockResolvedValue(undefined);
  const write = process.stdout.write.bind(process.stdout);
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown, ...rest: unknown[]) => {
    const text =
      typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8');
    lines.push(text);
    return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
  });
});

afterEach(() => {
  vi.mocked(revokeInvitation).mockReset();
  vi.mocked(resendInvitation).mockReset();
  vi.mocked(findAccountByEmail).mockReset();
  vi.mocked(grantRole).mockReset();
  vi.mocked(changeAssignmentEnd).mockReset();
  vi.mocked(revokeAssignment).mockReset();
});

interface Drawn {
  status: number;
  headers: Headers;
  body: string;
  /** The path the page left for the middleware's 303, if any. */
  seeOther: string | undefined;
}

/**
 * The answer of the organisation's screen, or of season A's: a read of it at its address, or, with a `body`, the post at
 * the address of its acts. `old` reads that address.
 */
async function draw(options: {
  actor: Actor;
  season?: string;
  body?: URLSearchParams | string;
  stepUp?: boolean;
  query?: string;
  old?: boolean;
}): Promise<Drawn> {
  const { season } = options;
  const acts = options.body !== undefined || options.old === true;
  const [page, path] = acts
    ? season === undefined
      ? ([RolesPage, ORG_PATH] as const)
      : ([SeasonRolesPage, `/admin/seasons/${season}/roles`] as const)
    : season === undefined
      ? ([AccessPage, ACCESS_PATH] as const)
      : ([RunsPage, RUNS_PATH] as const);
  const url = new URL(`${path}${options.query ?? ''}`, APP_ORIGIN);
  if (!acts && season !== undefined) url.searchParams.set('season', season);
  const headers = new Headers({ 'accept-language': 'en' });
  let init: RequestInit = { method: 'GET', headers };
  if (options.body !== undefined) {
    const text = options.body.toString();
    headers.set('content-type', 'application/x-www-form-urlencoded');
    headers.set('content-length', String(Buffer.byteLength(text, 'utf8')));
    headers.set('origin', APP_ORIGIN);
    init = { method: 'POST', headers, body: text };
  }
  const session = sessionOf(options.actor, Date.now(), options.stepUp ?? true);
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session, person: options.actor.person, actor: options.actor, decision: undefined },
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(url, init),
    locals,
    partial: false,
    ...(acts && season !== undefined ? { params: { season } } : {}),
  });
  return {
    status: response.status,
    headers: response.headers,
    body: await response.text(),
    seeOther: locals.seeOther,
  };
}

function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

/** The text of the page's alert (`role="alert"`); empty when there is none. */
function alertOf(markup: string): string {
  const found = /<(\w+)\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/\1>/i.exec(markup);
  return found === null ? '' : textOf(found[2] ?? '');
}

/** The fault drawn beside a field: the element `<id>-fault`, which the field names in `aria-describedby`. */
function faultOf(markup: string, id: string): string | undefined {
  const field = new RegExp(`<(?:input|select|textarea)\\b[^>]*\\bid="${id}"[^>]*>`, 'i').exec(
    markup,
  )?.[0];
  // The roles stand as choices in a field set of their own, with the fault under them.
  const choices = new RegExp(
    `<fieldset\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</fieldset>`,
    'i',
  ).exec(markup)?.[1];
  if (choices !== undefined) {
    const said = /<p\b[^>]*class="se-fault"[^>]*>([\s\S]*?)<\/p>/.exec(choices)?.[1];
    return said === undefined ? undefined : textOf(said);
  }
  if (!field?.includes('aria-invalid="true"')) return undefined;
  const described = /aria-describedby="([^"]*)"/.exec(field)?.[1] ?? '';
  if (!described.split(' ').includes(`${id}-fault`)) return undefined;
  const fault = new RegExp(`<(\\w+)\\b[^>]*\\bid="${id}-fault"[^>]*>([\\s\\S]*?)</\\1>`, 'i').exec(
    markup,
  );
  return fault === null ? undefined : textOf(fault[2] ?? '');
}

function grantBody(changes: Record<string, string> = {}): URLSearchParams {
  return new URLSearchParams({
    action: 'grant',
    email: EMAIL,
    role: 'editor',
    long: 'always',
    end: '',
    reason: '',
    ...changes,
  });
}

/** "Until a day", which is asked of a role that is given for good and for a season alike, with a season in hand. */
const UNTIL = { role: 'treasurer', long: 'day', season: TARGET_A.season ?? '' };

const endBody = (): URLSearchParams =>
  new URLSearchParams({ action: 'end', id: ASSIGNMENT, end: '2030-01-01' });
const revokeBody = (): URLSearchParams => new URLSearchParams({ action: 'revoke', id: ASSIGNMENT });

/** Whether a text carries the email, as typed or as an address would encode it. */
function carriesEmail(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes(EMAIL) || lower.includes(encodeURIComponent(EMAIL).toLowerCase());
}

describe('ruling 20: post, redirect, get, and the statuses', () => {
  // A post without a recent sign-in is refused by the guard (test 24) and held through the question of the second step
  // (src/held-form.ts), so nobody is asked for it before there is something to do.
  test('the forms are drawn whatever the age of the sign-in, and post to the address of the acts', async () => {
    const actor = granter(1);
    for (const stepUp of [true, false]) {
      const give = await draw({ actor, stepUp, query: '?give=1' });
      expect(give.status).toBe(200);
      expect(give.body).toMatch(
        /<form\b[^>]*action="\/admin\/roles"[^>]*>[\s\S]*name="action" value="grant"/,
      );
      const open = await draw({ actor, stepUp, query: `?open=${ASSIGNMENT}` });
      expect(open.body).toMatch(/name="action" value="end"/);
      expect(open.body).toMatch(/name="action" value="revoke"/);
    }
  });

  test('a read of the address of the acts leads on to the screen, and keeps its question', async () => {
    const actor = granter(1);
    expect((await draw({ actor, old: true, query: '?all=1' })).seeOther).toBe(
      `${ACCESS_PATH}?all=1`,
    );
    expect((await draw({ actor, old: true, season: SEASON_A.id })).seeOther).toBe(
      `${RUNS_PATH}?season=${SEASON_A.id}`,
    );
  });

  test('a grant, a change of the end and a revocation that succeed leave the path with ?done= and the id, and no email', async () => {
    const actor = granter(2);
    const grant = await draw({ actor, body: grantBody() });
    expect(grant.status).toBe(200);
    const granted = new URL(grant.seeOther ?? '/nowhere', APP_ORIGIN);
    expect(granted.pathname).toBe(ACCESS_PATH);
    // `grantUnsent` when `role.waiting` could not be queued (ruling 26); the stand-in database queues nothing.
    expect(['grant', 'grantWaiting', 'grantUnsent']).toContain(granted.searchParams.get('done'));
    expect(granted.searchParams.get('id')).toBe(GRANTED);
    expect(carriesEmail(grant.seeOther ?? '')).toBe(false);
    expect(vi.mocked(findAccountByEmail)).toHaveBeenCalledTimes(1);
    const [, , request] = vi.mocked(grantRole).mock.calls[0] ?? [];
    expect(request).toMatchObject({
      role: 'editor',
      scope: { type: 'org' },
      to: EVE,
      secondFactor: true,
    });

    const end = await draw({ actor, body: endBody() });
    expect(end.seeOther).toBe(`${ACCESS_PATH}?done=end&id=${ASSIGNMENT}`);
    const revoke = await draw({ actor, body: revokeBody() });
    expect(revoke.seeOther).toBe(`${ACCESS_PATH}?done=revoke&id=${ASSIGNMENT}`);
  });

  test('a grant on the season screen leaves that screen with ?done=', async () => {
    const actor = granter(3);
    standIn.state.scope = { scope_type: 'season', season_id: SEASON_A.id, region_id: null };
    vi.mocked(listAssignments).mockResolvedValue([
      assignmentOf({ type: 'season', id: SEASON_A.id }),
    ]);
    const acts = `/admin/seasons/${SEASON_A.id}/roles`;
    const drawn = await draw({ actor, season: SEASON_A.id, query: '?give=1' });
    expect(drawn.status).toBe(200);
    expect(drawn.body).toContain(`action="${acts}"`);
    const grant = await draw({
      actor,
      season: SEASON_A.id,
      body: grantBody({ role: 'treasurer', scope: `season:${SEASON_A.id}` }),
    });
    const granted = new URL(grant.seeOther ?? '/nowhere', APP_ORIGIN);
    expect(granted.pathname).toBe(RUNS_PATH);
    expect(granted.searchParams.get('season')).toBe(SEASON_A.id);
    expect(['grant', 'grantWaiting', 'grantUnsent']).toContain(granted.searchParams.get('done'));
    expect(granted.searchParams.get('id')).toBe(GRANTED);
    const [, , request] = vi.mocked(grantRole).mock.calls[0] ?? [];
    expect(request).toMatchObject({
      role: 'treasurer',
      scope: { type: 'season', id: SEASON_A.id },
    });
    const revoke = await draw({ actor, season: SEASON_A.id, body: revokeBody() });
    expect(revoke.seeOther).toBe(`${RUNS_PATH}?season=${SEASON_A.id}&done=revoke&id=${ASSIGNMENT}`);
    // A season's screen grants in its own season only: the organisation is out of its form.
    const elsewhere = await draw({
      actor,
      season: SEASON_A.id,
      body: grantBody({ role: 'treasurer', scope: 'org' }),
    });
    expect(elsewhere.status).toBe(422);
    expect(alertOf(elsewhere.body)).toContain(t('roles.fault.scope'));
  });

  const STATUS: readonly (readonly [string, number])[] = [
    ['already-held', 409],
    ['last-system-admin', 409],
    ['ended', 409],
    ['self', 403],
    ['automatic', 403],
    ['not-in-table', 403],
    ['scope-not-stored', 403],
    ['second-factor', 403],
  ];

  const SENTENCE: Readonly<Record<string, MessageKey>> = {
    'already-held': 'roles.refused.alreadyHeld',
    'last-system-admin': 'roles.refused.lastSystemAdmin',
    ended: 'roles.refused.ended',
    self: 'roles.refused.self',
    automatic: 'roles.refused.automatic',
    'not-in-table': 'roles.refused.notInTable',
    'scope-not-stored': 'roles.refused.scopeNotStored',
    'second-factor': 'roles.refused.secondFactor',
  };

  for (const [reason, status] of STATUS) {
    test(`${reason} is ${String(status)} with its sentence, for a grant, a change and a revocation, and names no email`, async () => {
      const actor = granter(10 + STATUS.findIndex(([each]) => each === reason));
      const refuse = (): Promise<never> => Promise.reject(new RoleError(reason as never));
      vi.mocked(grantRole).mockImplementation(refuse);
      vi.mocked(changeAssignmentEnd).mockImplementation(refuse);
      vi.mocked(revokeAssignment).mockImplementation(refuse);
      for (const [action, body] of [
        ['grant', grantBody()],
        ['end', endBody()],
        ['revoke', revokeBody()],
      ] as const) {
        const drawn = await draw({ actor, body });
        expect(drawn.status, `${action} refused with ${reason}`).toBe(status);
        expect(drawn.seeOther, `${action} refused with ${reason}`).toBeUndefined();
        const alert = alertOf(drawn.body);
        const key = SENTENCE[reason];
        if (key === undefined) throw new Error(`No sentence for ${reason}`);
        expect(alert, `${action} refused with ${reason}`).toContain(t(key));
        expect(carriesEmail(alert)).toBe(false);
      }
    });
  }

  test('suspended (0076, a grant to a suspended person) is 409 with its sentence and names no email', async () => {
    const actor = granter(37);
    vi.mocked(grantRole).mockRejectedValue(new RoleError('suspended'));
    const drawn = await draw({ actor, body: grantBody() });
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    const alert = alertOf(drawn.body);
    expect(alert).toContain(t('roles.refused.suspended'));
    expect(carriesEmail(alert)).toBe(false);
  });

  test("the address of a suspended person's account (0078) is answered the same, and nobody is invited or granted to", async () => {
    const actor = granter(38);
    standIn.state.person = null;
    standIn.state.suspended = true;
    const drawn = await draw({ actor, body: grantBody() });
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    const alert = alertOf(drawn.body);
    expect(alert).toContain(t('roles.refused.suspended'));
    expect(carriesEmail(alert)).toBe(false);
    expect(vi.mocked(createInvitation)).not.toHaveBeenCalled();
    expect(vi.mocked(queueInvitation)).not.toHaveBeenCalled();
    expect(vi.mocked(grantRole)).not.toHaveBeenCalled();
  });

  test('an assignment that does not exist is 404, whether the screen or the store finds none', async () => {
    const actor = granter(20);
    standIn.state.scope = undefined;
    for (const body of [endBody(), revokeBody()]) {
      const drawn = await draw({ actor, body });
      expect(drawn.status).toBe(404);
      expect(alertOf(drawn.body)).toContain(t('roles.refused.notFound'));
    }
    expect(vi.mocked(changeAssignmentEnd)).not.toHaveBeenCalled();
    expect(vi.mocked(revokeAssignment)).not.toHaveBeenCalled();
    standIn.state.scope = { scope_type: 'org', season_id: null, region_id: null };
    vi.mocked(revokeAssignment).mockRejectedValue(new RoleError('not-found'));
    expect((await draw({ actor, body: revokeBody() })).status).toBe(404);
    const noId = await draw({
      actor,
      body: new URLSearchParams({ action: 'revoke', id: 'not-an-id' }),
    });
    expect(noId.status).toBe(404);
  });

  test('a post naming an assignment of another scope than its screen is 404 and changes nothing (ruling 25)', async () => {
    const actor = granter(21);
    standIn.state.scope = { scope_type: 'season', season_id: SEASON_A.id, region_id: null };
    for (const body of [endBody(), revokeBody()]) {
      expect((await draw({ actor, body })).status).toBe(404);
    }
    standIn.state.scope = { scope_type: 'org', season_id: null, region_id: null };
    for (const body of [endBody(), revokeBody()]) {
      expect((await draw({ actor, season: SEASON_A.id, body })).status).toBe(404);
    }
    expect(vi.mocked(changeAssignmentEnd)).not.toHaveBeenCalled();
    expect(vi.mocked(revokeAssignment)).not.toHaveBeenCalled();
  });

  test('person-unknown is 422 with its sentence beside the email field, from the store', async () => {
    const actor = granter(22);
    const sentence = t('roles.fault.personUnknown');
    standIn.state.person = EVE;
    vi.mocked(grantRole).mockRejectedValue(new RoleError('person-unknown'));
    const stored = await draw({ actor, body: grantBody() });
    expect(stored.status).toBe(422);
    expect(faultOf(stored.body, 'grant-email')).toBe(sentence);
    expect(stored.seeOther).toBeUndefined();
    expect(carriesEmail(alertOf(stored.body))).toBe(false);
  });

  test('a field out of its form is 422 with its fault beside the field, and nothing is looked up or granted', async () => {
    const actor = granter(23);
    const cases: readonly (readonly [Record<string, string>, string, MessageKey])[] = [
      [{ email: '', person: '' }, 'grant-person', 'roles.fault.who'],
      [{ email: 'not an address' }, 'grant-email', 'roles.fault.email'],
      [{ role: 'missionary' }, 'grant-role', 'roles.fault.role'],
      [{ role: 'no_such_role' }, 'grant-role', 'roles.fault.role'],
      [{ scope: 'team' }, 'grant-long', 'roles.fault.scope'],
      [{ ...UNTIL, end: 'tomorrow' }, 'grant-end', 'roles.fault.day'],
      [{ ...UNTIL, end: '' }, 'grant-end', 'roles.fault.day'],
      [{ ...UNTIL, end: '2020-01-01' }, 'grant-end', 'roles.fault.end'],
      [{ reason: 'x'.repeat(501) }, 'grant-reason', 'roles.fault.reason'],
    ];
    for (const [changes, field, key] of cases) {
      const drawn = await draw({ actor, body: grantBody(changes) });
      expect(drawn.status, JSON.stringify(changes)).toBe(422);
      expect(faultOf(drawn.body, field), JSON.stringify(changes)).toBe(t(key));
      expect(alertOf(drawn.body)).toContain(t('roles.refused.invalid'));
    }
    expect(vi.mocked(grantRole)).not.toHaveBeenCalled();
    const end = await draw({
      actor,
      body: new URLSearchParams({ action: 'end', id: ASSIGNMENT, end: '2020-01-01' }),
    });
    expect(end.status).toBe(422);
    expect(vi.mocked(changeAssignmentEnd)).not.toHaveBeenCalled();
  });

  // docs/slices/P1-23.md, section 5: "only this season, always, or until a day".
  test('how long decides the place and the end: this season alone, for good, or until a day', async () => {
    const actor = granter(120);
    const given = async (changes: Record<string, string>): Promise<unknown> => {
      vi.mocked(grantRole).mockClear();
      const drawn = await draw({ actor, body: grantBody({ role: 'treasurer', ...changes }) });
      expect(drawn.seeOther, JSON.stringify(changes)).toBeDefined();
      const { scope, endsAt } = vi.mocked(grantRole).mock.calls[0]?.[2] ?? {};
      return { scope, endsAt: endsAt?.toISOString() ?? null };
    };
    const season = SEASON_A.id;
    expect(await given({ long: 'season', season })).toEqual({
      scope: { type: 'season', id: season },
      endsAt: null,
    });
    // A day left in the field that its choice hides is left aside.
    expect(await given({ long: 'always', season, end: '2020-01-01' })).toEqual({
      scope: { type: 'org' },
      endsAt: null,
    });
    expect(await given({ long: 'day', season, end: '2099-01-01' })).toEqual({
      scope: { type: 'org' },
      endsAt: '2099-01-02T00:00:00.000Z',
    });
  });

  test('a role asked for one season is never given for good: with a season that is gone the form is refused', async () => {
    const actor = granter(121);
    for (const season of ['', '5eed0001-0000-4000-8000-00000000ffff']) {
      const drawn = await draw({
        actor,
        body: grantBody({ role: 'treasurer', long: 'season', season }),
      });
      expect(drawn.status).toBe(422);
      // The question at fault is how long: there is no field of a place on the sheet.
      expect(faultOf(drawn.body, 'grant-long')).toBe(t('roles.fault.long'));
    }
    expect(vi.mocked(grantRole)).not.toHaveBeenCalled();
    expect(vi.mocked(createInvitation)).not.toHaveBeenCalled();
  });

  test('somebody chosen is given the role by the address known here, and nobody else ever is', async () => {
    const actor = granter(122);
    const body = grantBody({ person: EVE, email: '' });
    standIn.state.contact = { email: EMAIL, account: 'account-of-eve' };
    expect((await draw({ actor, body })).seeOther).toBeDefined();
    expect(vi.mocked(findAccountByEmail).mock.calls.at(-1)?.[1]).toBe(EMAIL);
    expect(vi.mocked(grantRole).mock.calls.at(-1)?.[2]).toMatchObject({ to: EVE });

    vi.mocked(grantRole).mockClear();
    // The address leads to somebody else's account, and to nobody within reach.
    standIn.state.person = GRANTED;
    const other = await draw({ actor, body });
    expect(other.status).toBe(422);
    expect(faultOf(other.body, 'grant-person')).toBe(t('roles.fault.noAddress'));
    standIn.state.contact = undefined;
    const unknown = await draw({ actor, body });
    expect(faultOf(unknown.body, 'grant-person')).toBe(t('roles.fault.noAddress'));
    expect(vi.mocked(grantRole)).not.toHaveBeenCalled();
    expect(vi.mocked(createInvitation)).not.toHaveBeenCalled();
  });

  test('an end the store refuses with end is 422 beside the end field', async () => {
    const actor = granter(24);
    vi.mocked(grantRole).mockRejectedValue(new RoleError('end'));
    const drawn = await draw({ actor, body: grantBody({ ...UNTIL, end: '2099-01-01' }) });
    expect(drawn.status).toBe(422);
    expect(faultOf(drawn.body, 'grant-end')).toBe(t('roles.fault.end'));
  });

  test('any other failure is 500, logged by its name and code and never by its message', async () => {
    const actor = granter(25);
    const failure = Object.assign(new Error(`connection lost while granting to ${EMAIL}`), {
      code: '57P01',
    });
    vi.mocked(grantRole).mockRejectedValue(failure);
    vi.mocked(revokeAssignment).mockRejectedValue(failure);
    for (const body of [grantBody(), revokeBody()]) {
      const drawn = await draw({ actor, body });
      expect(drawn.status).toBe(500);
      expect(drawn.body).not.toContain('connection lost');
    }
    const logged = lines.join('');
    expect(logged).toContain('57P01');
    expect(logged).not.toContain('connection lost');
    expect(carriesEmail(logged)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The rulings after the review of part 2 that the screen draws: 29, 37, 38 and 39
// ---------------------------------------------------------------------------------------------------------

/** The value a field of the markup holds: an input's `value`, a select's chosen option, or the choice of a field set. */
function valueOf(markup: string, id: string): string | undefined {
  const choices = new RegExp(
    `<fieldset\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</fieldset>`,
    'i',
  ).exec(markup)?.[1];
  if (choices !== undefined) {
    const checked = [...choices.matchAll(/<input\b[^>]*>/gi)]
      .map(([input]) => input)
      .find((input) => /\schecked(?=[\s>/=])/.test(input));
    return /\bvalue="([^"]*)"/.exec(checked ?? '')?.[1];
  }
  const input = new RegExp(`<input\\b[^>]*\\bid="${id}"[^>]*>`, 'i').exec(markup)?.[0];
  if (input !== undefined) {
    const value = /\bvalue="([^"]*)"/.exec(input)?.[1];
    return value === undefined ? '' : decoded(value);
  }
  const select = new RegExp(`<select\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</select>`, 'i').exec(
    markup,
  )?.[1];
  if (select === undefined) return undefined;
  const chosen = /<option\b(?=[^>]*\bselected\b)[^>]*\bvalue="([^"]*)"/i.exec(select)?.[1];
  return chosen === undefined ? undefined : decoded(chosen);
}

/** The addresses the markup draws: every `href` and every form's `action`. */
function addressesOf(markup: string): string[] {
  return [...markup.matchAll(/\b(?:href|action)="([^"]*)"/gi)].map((found) =>
    decoded(found[1] ?? ''),
  );
}

/** The lists of people of the markup, in their order. */
function lists(markup: string): string[] {
  return [...markup.matchAll(/<ul\b[^>]*class="ro-people[^>]*>([\s\S]*?)<\/ul>/g)].map(
    ([, list]) => list ?? '',
  );
}

/** The links of the markup to `path`, with any query, by their text. */
function linksTo(markup: string, path: string): string[] {
  const links: string[] = [];
  for (const link of markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /\bhref="([^"]*)"/.exec(link[1] ?? '')?.[1];
    if (href === undefined) continue;
    if (new URL(decoded(href), APP_ORIGIN).pathname !== path) continue;
    links.push(textOf(link[2] ?? ''));
  }
  return links;
}

describe('the rulings after the review of part 2, drawn', () => {
  test('ruling 29: the holder, the granter and the revoker are named by their names, and no part of an account id is drawn', async () => {
    const actor = granter(30);
    const gil = '5ca1e001-0000-4000-8000-0000000000e2';
    const ron = '5ca1e001-0000-4000-8000-0000000000e3';
    const accounts = ['zq8xw4vk7jp2', 'mb3tr9ycx6hd', 'kf7gn2wqz5ub'];
    standIn.state.people = [
      { id: EVE, given_name: 'Eve', family_name: 'Example', account_sub: accounts[0] ?? null },
      { id: gil, given_name: 'Gil', family_name: 'Granter', account_sub: accounts[1] ?? null },
      { id: ron, given_name: 'Ron', family_name: 'Revoker', account_sub: accounts[2] ?? null },
    ];
    vi.mocked(listAssignments).mockResolvedValue([
      {
        ...assignmentOf({ type: 'org' }),
        grantedBy: gil,
        revokedBy: ron,
        revokedAt: new Date('2026-12-05T10:00:00.000Z'),
        active: false,
      },
      { ...assignmentOf({ type: 'org' }), id: GRANTED, role: 'treasurer', grantedBy: gil },
    ]);
    const drawn = await draw({ actor, query: '?all=1' });
    expect(drawn.status).toBe(200);
    const [office = '', over = ''] = lists(drawn.body);
    expect(textOf(office)).toContain('Eve Example');
    expect(textOf(over)).toContain('Eve Example');
    expect(textOf(over)).toContain('Ron Revoker');
    const sheet = await draw({ actor, query: `?all=1&open=${GRANTED}` });
    expect(textOf(sheet.body)).toContain('Gil Granter');
    // No handle is drawn, and no five characters running of any account's id, in the text or the markup.
    for (const list of [office, over]) expect(textOf(list)).not.toMatch(/@\S/);
    for (const account of accounts) {
      for (let start = 0; start + 5 <= account.length; start += 1) {
        const part = account.slice(start, start + 5);
        expect(drawn.body.toLowerCase(), `a part of ${account}`).not.toContain(part);
        expect(sheet.body.toLowerCase(), `a part of ${account}`).not.toContain(part);
      }
    }
  });

  test('ruling 37: an assignment of a season, on the organisation’s screen, stands under the season’s name with the way to its screen', async () => {
    const actor = granter(31);
    const unseen = '5eed0001-0000-4000-8000-00000000ffff';
    vi.mocked(listSeasons).mockResolvedValue([
      { ...SEASON_A, name: { en: 'Example Season A', ro: 'Sezonul exemplu A' } },
    ]);
    vi.mocked(listAssignments).mockResolvedValue([
      assignmentOf({ type: 'season', id: SEASON_A.id }),
      { ...assignmentOf({ type: 'season', id: unseen }), id: GRANTED },
    ]);
    for (const [locale, name] of [
      ['en', 'Example Season A'],
      ['ro', 'Sezonul exemplu A'],
      ['es', 'Example Season A'],
    ] as const) {
      const said = translator(locale);
      const drawn = await draw({ actor, query: `?lang=${locale}` });
      expect(drawn.status).toBe(200);
      expect(textOf(drawn.body), locale).toContain(said('access.only', { season: name }));
      expect(linksTo(drawn.body, RUNS_PATH), locale).toContain(said('access.seasonSettings'));
      // The role leads to its sheet there, and one of a season the person cannot see is not drawn.
      expect(linksTo(drawn.body, RUNS_PATH), locale).toContain(said('roles.role.editor'));
      expect(drawn.body, locale).not.toContain(unseen);
    }
  });

  test('ruling 38: an end that is no midnight of the season’s zone is drawn in the end form as the day it falls in', async () => {
    const actor = granter(32);
    // The first moment of 2031-07-01 in Europe/Bucharest: 23:00 of 2031-06-30 in Europe/Madrid, the zone of
    // season A now, as if the season's zone had changed after the end was set.
    const end = new Date('2031-06-30T21:00:00.000Z');
    vi.mocked(listAssignments).mockResolvedValue([
      { ...assignmentOf({ type: 'season', id: SEASON_A.id }), role: 'treasurer', endsAt: end },
    ]);
    const open = `?open=${ASSIGNMENT}`;
    const drawn = await draw({ actor, season: SEASON_A.id, query: open });
    expect(drawn.status).toBe(200);
    expect(valueOf(drawn.body, 'held-end')).toBe('2031-06-30');
    // The list says the same day.
    expect(textOf(drawn.body)).toContain(t('access.until', { day: '30 Jun 2031' }));

    // An end at a midnight of the zone is drawn as its last day, as before.
    vi.mocked(listAssignments).mockResolvedValue([
      {
        ...assignmentOf({ type: 'season', id: SEASON_A.id }),
        role: 'treasurer',
        endsAt: new Date('2031-06-30T22:00:00.000Z'),
      },
    ]);
    const boundary = await draw({ actor, season: SEASON_A.id, query: open });
    expect(valueOf(boundary.body, 'held-end')).toBe('2031-06-30');

    // Saving the day the form holds sets the end to the first moment of the next day in Madrid.
    standIn.state.scope = { scope_type: 'season', season_id: SEASON_A.id, region_id: null };
    const saved = await draw({
      actor,
      season: SEASON_A.id,
      body: new URLSearchParams({ action: 'end', id: ASSIGNMENT, end: '2031-06-30' }),
    });
    expect(saved.seeOther).toBe(`${RUNS_PATH}?season=${SEASON_A.id}&done=end&id=${ASSIGNMENT}`);
    const [, , request] = vi.mocked(changeAssignmentEnd).mock.calls[0] ?? [];
    expect(request?.endsAt?.toISOString()).toBe('2031-06-30T22:00:00.000Z');
  });

  const REFUSED: readonly (readonly [string, number])[] = [
    ['already-held', 409],
    ['not-in-table', 403],
    ['second-factor', 403],
  ];

  test('ruling 39: a grant refused with 403, 409 or 422 is drawn again with what was posted, the email in its field only', async () => {
    const actor = granter(33);
    const posted = grantBody({ ...UNTIL, end: '2031-03-31', reason: 'Example reason' });
    const expectKept = (drawn: Drawn, label: string): void => {
      expect(valueOf(drawn.body, 'grant-email'), label).toBe(EMAIL);
      expect(valueOf(drawn.body, 'grant-role'), label).toBe('treasurer');
      expect(valueOf(drawn.body, 'grant-long'), label).toBe('day');
      expect(valueOf(drawn.body, 'grant-end'), label).toBe('2031-03-31');
      expect(valueOf(drawn.body, 'grant-reason'), label).toBe('Example reason');
      for (const address of addressesOf(drawn.body)) {
        expect(carriesEmail(address), `${label}: ${address}`).toBe(false);
      }
    };
    for (const [reason, status] of REFUSED) {
      vi.mocked(grantRole).mockRejectedValue(new RoleError(reason as never));
      const drawn = await draw({ actor, body: posted });
      expect(drawn.status, reason).toBe(status);
      expectKept(drawn, reason);
    }
    vi.mocked(grantRole).mockRejectedValue(new RoleError('person-unknown'));
    const unknown = await draw({ actor, body: posted });
    expect(unknown.status).toBe(422);
    expectKept(unknown, 'person-unknown');
  });

  test('ruling 39: a grant that fails on the server (500) draws no value it was posted with', async () => {
    const actor = granter(34);
    vi.mocked(grantRole).mockRejectedValue(
      Object.assign(new Error('connection lost'), { code: '57P01' }),
    );
    const drawn = await draw({
      actor,
      body: grantBody({ ...UNTIL, end: '2031-03-31', reason: 'Example reason' }),
    });
    expect(drawn.status).toBe(500);
    expect(carriesEmail(drawn.body)).toBe(false);
    expect(drawn.body).not.toContain('Example reason');
    expect(drawn.body).not.toContain('2031-03-31');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 39: the lookup by email
// ---------------------------------------------------------------------------------------------------------

describe('test 39: the lookup by email', () => {
  const real = async (): Promise<typeof findAccountByEmail> =>
    (await vi.importActual<FactorsModule>('../src/factors.ts')).findAccountByEmail;

  const OPTIONS = {
    endpoint: 'https://id.example.org',
    appId: 'example-reader-id',
    appSecret: 'example-reader-secret-0001',
    resource: 'https://id.example.org/api',
  };

  interface Account {
    id: string;
    primaryEmail: string | null;
    factors: { type: string; createdAt: string }[];
  }

  /**
   * A stand-in of the provider's token endpoint and Management API. Its search finds every account whose
   * primary email holds the searched text without case, whatever the mode: a provider that matched a part
   * of an address is one the code has to hold to the exact address itself.
   */
  function provider(accounts: readonly Account[]): { urls: URL[] } {
    const urls: URL[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: URL | string) => {
        const url = new URL(input.toString());
        urls.push(url);
        const reply = (status: number, body: unknown): Response =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        if (url.pathname === '/oidc/token') {
          return Promise.resolve(reply(200, { access_token: 'example-token', expires_in: 3600 }));
        }
        if (url.pathname === '/api/users') {
          const wanted = (url.searchParams.get('search.primaryEmail') ?? '').toLowerCase();
          return Promise.resolve(
            reply(
              200,
              accounts
                .filter((account) => (account.primaryEmail ?? '').toLowerCase().includes(wanted))
                .map(({ id, primaryEmail }) => ({ id, primaryEmail })),
            ),
          );
        }
        const factors = /^\/api\/users\/([^/]+)\/mfa-verifications$/.exec(url.pathname);
        const account = accounts.find((each) => each.id === decodeURIComponent(factors?.[1] ?? ''));
        if (account !== undefined) return Promise.resolve(reply(200, account.factors));
        return Promise.resolve(reply(404, { code: 'entity.not_exists_with_id' }));
      }),
    );
    return { urls };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const TOTP = [{ type: 'Totp', createdAt: '2020-01-01T00:00:00.000Z' }];

  test('asks for the exact address, finds it without case, and reads its factors', async () => {
    const find = await real();
    const { urls } = provider([
      { id: 'user-eve', primaryEmail: 'Eve.Example@Example.org', factors: TOTP },
      { id: 'user-ada', primaryEmail: 'ada@example.org', factors: [] },
    ]);
    const log = vi.fn();
    const logger = { debug: log, info: log, warn: log, error: log, child: () => logger };
    expect(await find({ ...OPTIONS, logger }, 'EVE.EXAMPLE@example.ORG')).toEqual({
      sub: 'user-eve',
      secondFactor: true,
    });
    expect(await find({ ...OPTIONS, logger }, 'ada@example.org')).toEqual({
      sub: 'user-ada',
      secondFactor: false,
    });
    const searches = urls.filter((url) => url.pathname === '/api/users');
    expect(searches).toHaveLength(2);
    for (const search of searches)
      expect(search.searchParams.get('mode.primaryEmail')).toBe('exact');
  });

  test('a part of an address, more than one account, and none are not found, and the log line holds a count, never the email', async () => {
    const find = await real();
    provider([
      { id: 'user-eve', primaryEmail: EMAIL, factors: TOTP },
      { id: 'user-twin-1', primaryEmail: 'twin@example.org', factors: TOTP },
      { id: 'user-twin-2', primaryEmail: 'TWIN@example.org', factors: [] },
    ]);
    const written: unknown[][] = [];
    const record = (...args: unknown[]): void => {
      written.push(args);
    };
    const logger = {
      debug: record,
      info: record,
      warn: record,
      error: record,
      child: () => logger,
    };
    expect(await find({ ...OPTIONS, logger }, 've.example@example.org')).toBeNull();
    expect(await find({ ...OPTIONS, logger }, 'twin@example.org')).toBeNull();
    expect(await find({ ...OPTIONS, logger }, 'nobody@example.org')).toBeNull();
    expect(written.length).toBeGreaterThanOrEqual(3);
    const text = JSON.stringify(written);
    expect(text).not.toContain('@');
    expect(written.map(([, fields]) => fields)).toEqual(
      expect.arrayContaining([{ count: 0 }, { count: 2 }]),
    );
  });

  test('a provider that does not answer is an error that names no email', async () => {
    const find = await real();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('{}', { status: 503 }))),
    );
    const failure: unknown = await find(OPTIONS, EMAIL).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(carriesEmail((failure as Error).message)).toBe(false);
    vi.stubGlobal(
      'fetch',
      vi.fn((input: URL | string) =>
        Promise.resolve(
          new URL(input.toString()).pathname === '/oidc/token'
            ? new Response(JSON.stringify({ access_token: 'example-token', expires_in: 60 }), {
                status: 200,
              })
            : new Response('not json', { status: 500 }),
        ),
      ),
    );
    const second: unknown = await find(OPTIONS, EMAIL).catch((error: unknown) => error);
    expect(second).toBeInstanceOf(Error);
    expect(carriesEmail((second as Error).message)).toBe(false);
  });

  test('an address no account uses, or whose account has no person, is invited, and nothing is granted', async () => {
    const made = { id: SEASON_A.id, token: 'A'.repeat(43), expiresAt: new Date() };
    vi.mocked(createInvitation).mockResolvedValue(made);
    vi.mocked(queueInvitation).mockResolvedValue('queued');
    vi.mocked(findAccountByEmail).mockResolvedValueOnce(null);
    const unknown = await draw({ actor: granter(130), body: grantBody() });
    standIn.state.person = null;
    const unlinked = await draw({ actor: granter(132), body: grantBody() });
    for (const drawn of [unknown, unlinked]) {
      expect(drawn.seeOther).toContain('done=invited');
      expect(carriesEmail(drawn.seeOther ?? '')).toBe(false);
    }
    expect(vi.mocked(createInvitation)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(grantRole)).not.toHaveBeenCalled();
    expect(vi.mocked(revokeInvitation)).not.toHaveBeenCalled();
  });

  test('an invitation whose message is not queued is closed again, and the screen says so', async () => {
    const made = { id: SEASON_A.id, token: 'A'.repeat(43), expiresAt: new Date() };
    vi.mocked(createInvitation).mockResolvedValue(made);
    vi.mocked(queueInvitation).mockRejectedValue(new Error('refused'));
    vi.mocked(findAccountByEmail).mockResolvedValue(null);
    const drawn = await draw({ actor: granter(133), body: grantBody() });
    expect(drawn.status).toBe(422);
    expect(faultOf(drawn.body, 'grant-email')).toBe(t('roles.fault.inviteUnsent'));
    expect(vi.mocked(revokeInvitation).mock.calls[0]?.[2]).toBe(made.id);
  });

  test('the screen hands the lookup the address without case and without blanks around it', async () => {
    const actor = granter(31);
    await draw({ actor, body: grantBody({ email: `  ${EMAIL.toUpperCase()} ` }) });
    const [, asked] = vi.mocked(findAccountByEmail).mock.calls[0] ?? [];
    expect(asked?.toLowerCase()).toBe(EMAIL);
    expect(asked?.trim()).toBe(asked);
  });

  test('a granter is limited to 30 lookups: the next is 429 with Retry-After, and nothing is looked up or granted', async () => {
    const actor = granter(32);
    vi.mocked(findAccountByEmail).mockResolvedValue(null);
    for (let lookup = 1; lookup <= 30; lookup += 1) {
      const drawn = await draw({ actor, body: grantBody() });
      expect(drawn.status, `lookup ${String(lookup)}`).toBe(422);
    }
    expect(vi.mocked(findAccountByEmail)).toHaveBeenCalledTimes(30);
    const refused = await draw({ actor, body: grantBody() });
    expect(refused.status).toBe(429);
    const retry = Number(refused.headers.get('retry-after'));
    expect(
      Number.isInteger(retry) && retry > 0 && retry <= 600,
      `Retry-After ${String(retry)}`,
    ).toBe(true);
    expect(vi.mocked(findAccountByEmail)).toHaveBeenCalledTimes(30);
    expect(vi.mocked(grantRole)).not.toHaveBeenCalled();
    expect(carriesEmail(refused.body)).toBe(false);
    // Another granter is not held by this one's limit.
    const other = await draw({ actor: granter(33), body: grantBody() });
    expect(other.status).toBe(422);
    // A change and a revocation look nothing up and are not held by the limit.
    expect((await draw({ actor, body: revokeBody() })).seeOther).toBe(
      `${ACCESS_PATH}?done=revoke&id=${ASSIGNMENT}`,
    );
  });

  test('no log line and no address of the screen carries the email', async () => {
    const actor = granter(34);
    const answers: Drawn[] = [];
    answers.push(await draw({ actor, body: grantBody() }));
    vi.mocked(findAccountByEmail).mockResolvedValue(null);
    answers.push(await draw({ actor, body: grantBody() }));
    vi.mocked(findAccountByEmail).mockResolvedValue({ sub: EVE_ACCOUNT, secondFactor: false });
    vi.mocked(grantRole).mockResolvedValue({ id: GRANTED, active: false });
    answers.push(await draw({ actor, body: grantBody() }));
    for (const answer of answers) {
      expect(carriesEmail(answer.seeOther ?? '')).toBe(false);
      expect(carriesEmail(answer.headers.get('location') ?? '')).toBe(false);
      for (const match of answer.body.matchAll(/\b(?:href|action)="([^"]*)"/g)) {
        expect(carriesEmail(decoded(match[1] ?? ''))).toBe(false);
      }
    }
    expect(carriesEmail(lines.join(''))).toBe(false);
  });
});

// The mutation check of part 2 found these rules held by no test: a season's screen takes no assignment of
// another season (ruling 25), and the grant form names the zone its last day is read in (ruling 19).
describe('the rules the mutation check of part 2 found untested', () => {
  test("a post on a season's screen naming an assignment of another season is 404 and changes nothing (ruling 25)", async () => {
    const actor = granter(35);
    const seasonB = '5ca1e001-0000-4000-8000-0000000000b2';
    standIn.state.scope = { scope_type: 'season', season_id: seasonB, region_id: null };
    for (const body of [endBody(), revokeBody()]) {
      expect((await draw({ actor, season: SEASON_A.id, body })).status).toBe(404);
    }
    expect(vi.mocked(changeAssignmentEnd)).not.toHaveBeenCalled();
    expect(vi.mocked(revokeAssignment)).not.toHaveBeenCalled();
    // The same post naming an assignment of season A passes the screen's check of the scope.
    standIn.state.scope = { scope_type: 'season', season_id: SEASON_A.id, region_id: null };
    const revoked = await draw({ actor, season: SEASON_A.id, body: revokeBody() });
    expect(revoked.seeOther).toBe(
      `${RUNS_PATH}?season=${SEASON_A.id}&done=revoke&id=${ASSIGNMENT}`,
    );
    expect(vi.mocked(revokeAssignment)).toHaveBeenCalledTimes(1);
  });

  test("the last day of a season's role is read by the clock of the season, and the organisation's by UTC (ruling 19)", async () => {
    const actor = granter(36);
    const ends = async (season: string | undefined): Promise<string | undefined> => {
      vi.mocked(changeAssignmentEnd).mockClear();
      standIn.state.scope =
        season === undefined
          ? { scope_type: 'org', season_id: null, region_id: null }
          : { scope_type: 'season', season_id: season, region_id: null };
      await draw({ actor, ...(season === undefined ? {} : { season }), body: endBody() });
      return vi.mocked(changeAssignmentEnd).mock.calls[0]?.[2].endsAt?.toISOString();
    };
    expect(await ends(SEASON_A.id)).toBe('2030-01-01T23:00:00.000Z');
    expect(await ends(undefined)).toBe('2030-01-02T00:00:00.000Z');
  });
});

// ---------------------------------------------------------------------------------------------------------
// The open invitations
// ---------------------------------------------------------------------------------------------------------

describe('the open invitations, drawn and posted', () => {
  const INVITATION = '5eed0003-0000-4000-8000-0000000000a1';
  const SEASON_INVITATION = '5eed0003-0000-4000-8000-0000000000a2';
  const RESENT = '5eed0003-0000-4000-8000-0000000000a3';
  /** The address an invitation of this file went to; never drawn, and never kept by the screen. */
  const SENT_TO = 'rosa.example@example.org';

  function invitationOf(id: string, scope: InvitationView['scope']): InvitationView {
    return {
      id,
      masked: 'r…@example.org',
      role: scope.type === 'org' ? 'editor' : 'treasurer',
      scope,
      endsAt: null,
      invitedBy: '5ca1e001-0000-4000-8000-0000000000d1',
      inviterGivenName: 'Ana',
      inviterFamilyName: 'Example',
      createdAt: new Date('2026-12-10T08:00:00.000Z'),
      expiresAt: new Date('2026-12-17T08:00:00.000Z'),
    };
  }

  const cancelBody = (id = INVITATION): URLSearchParams =>
    new URLSearchParams({ action: 'cancel', id });
  const resendBody = (email = SENT_TO, id = INVITATION): URLSearchParams =>
    new URLSearchParams({ action: 'resend', id, email });

  /** The markup of one invitation of the list, by its id. */
  function itemOf(markup: string, id: string): string {
    const start = markup.indexOf(`id="invited-${id}"`);
    if (start < 0) return '';
    const open = markup.lastIndexOf('<li', start);
    const end = markup.indexOf('</li>', start);
    return markup.slice(open, end);
  }

  test('the list draws each open invitation by its masked address and its role, and its sheet who sent it and until when it opens', async () => {
    vi.mocked(listOpenInvitations).mockResolvedValue([
      invitationOf(INVITATION, { type: 'org' }),
      invitationOf(SEASON_INVITATION, { type: 'season', id: SEASON_A.id }),
    ]);
    const drawn = await draw({ actor: granter(140) });
    expect(drawn.status).toBe(200);
    const item = itemOf(drawn.body, INVITATION);
    expect(textOf(item).replaceAll(' ', '')).toContain('r…@example.org');
    expect(textOf(item)).toContain(t('access.invited', { day: '17 Dec 2026' }));
    expect(textOf(item)).toContain(t('roles.role.editor'));
    expect(item).not.toContain('<form');
    // One of a season, on the organisation's screen, opens on that season's screen.
    expect(linksTo(itemOf(drawn.body, SEASON_INVITATION), RUNS_PATH)).toEqual([
      t('roles.role.treasurer'),
    ]);
    expect(drawn.body).not.toContain('rosa.example');

    const { body } = await draw({ actor: granter(140), query: `?open=${INVITATION}` });
    const sheet = textOf(
      body.slice(body.indexOf(`id="invitation-${INVITATION}"`), body.indexOf('ro-access')),
    );
    expect(sheet).toContain(`${t('access.fact.invitedBy')} Ana Example`);
    expect(sheet).toContain(`${t('access.fact.opens')} 17 Dec 2026`);
    expect(body).toMatch(/name="action" value="resend"/);
    expect(body).toMatch(/name="action" value="cancel"/);
    expect(body).not.toContain('rosa.example');
    // One of a season has no sheet on the organisation's screen: its acts are the season's.
    const elsewhere = await draw({ actor: granter(140), query: `?open=${SEASON_INVITATION}` });
    expect(elsewhere.body).not.toMatch(/name="action" value="cancel"/);
    // The list is read under the actor, of every scope here and of its season on a season's screen.
    expect(vi.mocked(listOpenInvitations).mock.calls[0]?.[2]).toEqual({});
    vi.mocked(listOpenInvitations).mockClear();
    await draw({ actor: granter(141), season: SEASON_A.id });
    expect(vi.mocked(listOpenInvitations).mock.calls[0]?.[2]).toEqual({ season: SEASON_A.id });
  });

  test('a cancel and a resend that succeed leave the path with ?done= and the id, and no email', async () => {
    const actor = granter(144);
    vi.mocked(revokeInvitation).mockResolvedValue(undefined);
    const cancelled = await draw({ actor, body: cancelBody() });
    expect(cancelled.seeOther).toBe(`${ACCESS_PATH}?done=inviteCancelled&id=${INVITATION}`);
    expect(vi.mocked(revokeInvitation).mock.calls[0]?.[2]).toBe(INVITATION);

    vi.mocked(queueInvitation).mockResolvedValue('queued');
    vi.mocked(resendInvitation).mockImplementation(async (client, _actor, _request, queue) => {
      const made = {
        id: RESENT,
        token: 'B'.repeat(43),
        expiresAt: new Date(),
        role: 'editor',
        scope: { type: 'org' } as const,
      };
      await queue(client as never, made);
      return made;
    });
    const resent = await draw({ actor, body: resendBody(`  ${SENT_TO.toUpperCase()} `) });
    expect(resent.seeOther).toBe(`${ACCESS_PATH}?done=inviteResent&id=${RESENT}`);
    expect(resent.seeOther).not.toContain('rosa');
    const [, , request] = vi.mocked(resendInvitation).mock.calls[0] ?? [];
    expect(request).toMatchObject({ id: INVITATION, address: SENT_TO });
    expect(request?.addressKey).toHaveLength(32);
    expect(vi.mocked(queueInvitation).mock.calls.at(-1)?.[1]).toMatchObject({
      recipient: SENT_TO,
      role: 'editor',
      token: 'B'.repeat(43),
    });
    const done = await draw({ actor, query: '?done=inviteResent' });
    expect(textOf(done.body)).toContain(t('roles.done.inviteResent'));
  });

  test('a resend to another address is 422 beside its email field, the typed address kept, the kept one never named', async () => {
    vi.mocked(listOpenInvitations).mockResolvedValue([invitationOf(INVITATION, { type: 'org' })]);
    vi.mocked(resendInvitation).mockRejectedValue(new InvitationError('address'));
    const drawn = await draw({
      actor: granter(145),
      body: resendBody('other.example@example.org'),
    });
    expect(drawn.status).toBe(422);
    expect(faultOf(drawn.body, 'invited-email')).toBe(t('roles.fault.inviteAddress'));
    expect(valueOf(drawn.body, 'invited-email')).toBe('other.example@example.org');
    expect(alertOf(drawn.body)).toContain(t('access.sameAddress'));
    expect(drawn.body).not.toContain('rosa.example');
    const blank = await draw({ actor: granter(146), body: resendBody('not an address') });
    expect(blank.status).toBe(422);
    expect(faultOf(blank.body, 'invited-email')).toBe(t('roles.fault.email'));
    expect(vi.mocked(resendInvitation)).toHaveBeenCalledTimes(1);
  });

  // docs/hardening.md, review H6, P1-S5.3: each resend compares an address, and takes a token of the
  // granter's lookups first, so tries of a wrong address run out.
  test('a granter has 30 resends in the lookups limit: the next is 429 and the store is not asked', async () => {
    const actor = granter(170);
    vi.mocked(resendInvitation).mockRejectedValue(new InvitationError('address'));
    for (let attempt = 1; attempt <= 30; attempt += 1) {
      const drawn = await draw({ actor, body: resendBody(`guess-${String(attempt)}@example.org`) });
      expect(drawn.status, `attempt ${String(attempt)}`).toBe(422);
    }
    expect(vi.mocked(resendInvitation)).toHaveBeenCalledTimes(30);
    const refused = await draw({ actor, body: resendBody('guess-once-more@example.org') });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(vi.mocked(resendInvitation)).toHaveBeenCalledTimes(30);
    // Another granter is not held by it.
    expect((await draw({ actor: granter(171), body: resendBody() })).status).toBe(422);
  });

  const REFUSALS: readonly (readonly [string, Error, 'cancel' | 'resend', number, MessageKey])[] = [
    ['too soon', new InvitationError('soon'), 'resend', 409, 'roles.refused.inviteSoon'],
    ['closed', new InvitationError('closed'), 'resend', 404, 'roles.refused.inviteClosed'],
    ['closed', new InvitationError('closed'), 'cancel', 404, 'roles.refused.inviteClosed'],
    ['last day over', new RoleError('end'), 'resend', 409, 'roles.refused.inviteEnded'],
    ['not in the table', new RoleError('not-in-table'), 'resend', 403, 'roles.refused.notInTable'],
    ['not in the table', new RoleError('not-in-table'), 'cancel', 403, 'roles.refused.notInTable'],
  ];

  for (const [name, error, action, status, key] of REFUSALS) {
    test(`a ${action} refused as ${name} is ${String(status)} with its sentence`, async () => {
      vi.mocked(resendInvitation).mockRejectedValue(error);
      vi.mocked(revokeInvitation).mockRejectedValue(error);
      const drawn = await draw({
        actor: granter(150 + REFUSALS.findIndex((each) => each[1] === error)),
        body: action === 'cancel' ? cancelBody() : resendBody(),
      });
      expect(drawn.status).toBe(status);
      expect(drawn.seeOther).toBeUndefined();
      expect(alertOf(drawn.body)).toBe(t(key));
      expect(carriesEmail(drawn.body)).toBe(false);
      expect(drawn.body).not.toContain('rosa.example');
    });
  }

  test('an invitation of another screen, or none, is 404 and the store is not asked', async () => {
    const actor = granter(160);
    standIn.state.invitation = { scope_type: 'season', season_id: SEASON_A.id, region_id: null };
    for (const body of [cancelBody(), resendBody()]) {
      const drawn = await draw({ actor, body });
      expect(drawn.status).toBe(404);
      expect(alertOf(drawn.body)).toBe(t('roles.refused.inviteClosed'));
    }
    standIn.state.invitation = { scope_type: 'org', season_id: null, region_id: null };
    for (const body of [cancelBody(), resendBody()]) {
      expect((await draw({ actor, season: SEASON_A.id, body })).status).toBe(404);
    }
    standIn.state.invitation = undefined;
    expect((await draw({ actor, body: cancelBody() })).status).toBe(404);
    expect((await draw({ actor, body: cancelBody('not-an-id') })).status).toBe(404);
    expect(vi.mocked(revokeInvitation)).not.toHaveBeenCalled();
    expect(vi.mocked(resendInvitation)).not.toHaveBeenCalled();
  });
});
