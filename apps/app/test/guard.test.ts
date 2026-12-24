import { describe, expect, test } from 'vitest';

import { type Actor, type Assignment } from '@platform/core/access/authorize';
import {
  type Condition,
  type PermissionKey,
  PERMISSION_KEYS,
  type RoleKey,
  ROLE_KEYS,
  ROLES,
} from '@platform/core/access/catalogue';
import { actorOf, PERSONAS, PLACES, type Persona } from '@platform/core/access/harness';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import { ORGANISATION, type Scope, type Target } from '@platform/core/access/scopes';
import type { OriginAnswer } from '@platform/core/http/origin-check';
import { IDENTITY_PATHS } from '@platform/core/identity';

import { type Loaders, type Outcome, type Session, guard, refusal } from '../src/guard.ts';
import { type Guard, type Params, type RouteEntry, seasonTarget } from '../src/routes.ts';

// What each loader was asked, so that "reads nothing", "not called" and "asked once" are asserted.
interface Calls {
  session: number;
  person: string[];
  pass: number;
  actor: string[];
  secondFactor: Session[];
}

interface Answers {
  session?: Session | undefined;
  person?: string | undefined;
  pass?: string | undefined;
  actor?: Actor | undefined;
  secondFactor?: boolean | 'unknown';
}

function counting(answers: Answers): { loaders: Loaders; calls: Calls } {
  const calls: Calls = { session: 0, person: [], pass: 0, actor: [], secondFactor: [] };
  const loaders: Loaders = {
    session: () => {
      calls.session += 1;
      return Promise.resolve(answers.session);
    },
    person: (sub) => {
      calls.person.push(sub);
      return Promise.resolve(answers.person);
    },
    pass: () => {
      calls.pass += 1;
      return Promise.resolve(answers.pass);
    },
    actor: (person) => {
      calls.actor.push(person);
      return Promise.resolve(answers.actor);
    },
    secondFactor: (session) => {
      calls.secondFactor.push(session);
      return Promise.resolve(answers.secondFactor ?? false);
    },
  };
  return { loaders, calls };
}

function throwing(): Loaders {
  const fail = (): never => {
    throw new Error('A loader was read.');
  };
  return { session: fail, person: fail, pass: fail, actor: fail, secondFactor: fail };
}

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 0,
  handle: 'example',
  verifiedEmail: undefined,
};
const PUBLIC: Guard = { kind: 'public' };
const WEBHOOK: Guard = { kind: 'webhook' };
const SESSION_GUARD: Guard = { kind: 'session' };

function permission(
  key: PermissionKey,
  target: (params: Params) => Target | undefined,
  holds?: readonly Condition[],
): Guard {
  return holds === undefined
    ? { kind: 'permission', permission: key, target }
    : { kind: 'permission', permission: key, target, holds };
}

const organisation = (): Target => ORGANISATION;

// A target of a season named by a parameter, read through normalId as a route does.
// The function the manifest's own routes use, so that what a request's parameter becomes is tested here
// as it is served.
const seasonOf = seasonTarget('season');

function entryOf(methods: RouteEntry['methods'], page?: boolean): RouteEntry {
  return page === undefined ? { methods } : { methods, page };
}

const URL_OF = new URL('https://app.example.org/seasons/x/edit?tab=1&note=a b');

function run(
  entry: RouteEntry | undefined,
  loaders: Loaders,
  options: { method?: string; params?: Params; url?: URL; origin?: OriginAnswer } = {},
): Promise<Outcome> {
  return guard({
    entry,
    method: options.method ?? 'GET',
    params: options.params ?? {},
    url: options.url ?? URL_OF,
    origin: options.origin ?? 'pass',
    loaders,
  });
}

function passed(outcome: Outcome) {
  if (!outcome.pass) throw new Error(`The guard refused: ${JSON.stringify(outcome)}`);
  return outcome.access;
}

/** An outcome that did not pass, as `refusal` takes one. */
function notPassed(outcome: Outcome): Exclude<Outcome, { pass: true }> {
  if (outcome.pass) throw new Error('The guard passed.');
  return outcome;
}

function refused(outcome: Outcome): { status: number; error: string; allow?: string | undefined } {
  if (outcome.pass || !('status' in outcome)) {
    throw new Error(`The guard did not refuse with a status: ${JSON.stringify(outcome)}`);
  }
  return outcome;
}

function personaNamed(name: string): Persona {
  const found = PERSONAS.find((who) => who.name === name);
  if (found === undefined) throw new Error(`No persona is named ${name}.`);
  return found;
}

function actorNamed(name: string): Actor {
  const actor = actorOf(personaNamed(name));
  if (actor === undefined) throw new Error(`The persona ${name} has no actor.`);
  return actor;
}

function assignment(role: RoleKey, scope: Scope): Assignment {
  return { role, staff: ROLES[role].staff, scope, grants: ROLE_GRANTS[role] };
}

const PERSON = '5ca1e001-0000-4000-8000-0000000000f1';

function actorWith(secondFactor: boolean, ...assignments: Assignment[]): Actor {
  return { person: PERSON, secondFactor, assignments };
}

// Permissions picked from matrix.ts:
// - seasons.manage: a staff role (coordinator, director, system admin) gives it plainly, whole organisation.
// - portal.read: a staff role gives it, and so do the non-staff missionary and assistant leader.
// - applications.read_medical: the director gives it only under application_submitted and
//   season_not_archived.
// - expenses.review: the treasurer gives it plainly, the director only under entered_by_treasurer.
// - audit.read: only the system admin and the director hold it.
const PLAIN_STAFF = 'seasons.manage';
const NON_STAFF = 'portal.read';
const CONDITIONAL = 'applications.read_medical';
const NONE_FOR_COORDINATOR = 'audit.read';

const ORG_ENTRY = entryOf({ GET: permission(PLAIN_STAFF, organisation) });
const SEASON_ENTRY = entryOf({ GET: permission(NON_STAFF, seasonOf) });

describe('a route the manifest does not name', () => {
  test('answers 404 whatever the session and reads nothing', async () => {
    for (const who of [undefined, SESSION]) {
      const { loaders, calls } = counting({
        session: who,
        person: PERSON,
        actor: actorNamed('system admin'),
      });
      const outcome = refused(await run(undefined, loaders));
      expect(outcome.status).toBe(404);
      expect(outcome.error).toBe('not-found');
      expect(calls.session).toBe(0);
      expect(calls.person).toEqual([]);
      expect(calls.actor).toEqual([]);
      expect(calls.secondFactor).toEqual([]);
    }
  });

  test('answers 404 for a method other than GET as well', async () => {
    const outcome = refused(await run(undefined, throwing(), { method: 'POST' }));
    expect(outcome.status).toBe(404);
  });
});

describe('a method the entry does not name', () => {
  const entry = entryOf({ GET: PUBLIC, POST: permission(PLAIN_STAFF, organisation) });

  test('answers 405 with Allow listing the methods it names, HEAD beside GET', async () => {
    for (const method of ['DELETE', 'PUT', 'PATCH', 'TRACE']) {
      const outcome = refused(await run(entry, throwing(), { method }));
      expect(outcome.status).toBe(405);
      expect(outcome.error).toBe('method-not-allowed');
      expect((outcome.allow ?? '').split(/\s*,\s*/).sort()).toEqual(['GET', 'HEAD', 'POST']);
    }
  });

  test('lists no HEAD where GET is not named', async () => {
    const postOnly = entryOf({ POST: SESSION_GUARD });
    const outcome = refused(await run(postOnly, throwing(), { method: 'GET' }));
    expect(outcome.status).toBe(405);
    expect(outcome.allow).toBe('POST');
  });

  test('reads nothing before it answers', async () => {
    const { loaders, calls } = counting({ session: SESSION });
    await run(entry, loaders, { method: 'DELETE' });
    expect(calls.session).toBe(0);
  });

  test('gives HEAD the guard of GET when the entry names none for HEAD', async () => {
    const open = entryOf({ GET: PUBLIC });
    expect((await run(open, throwing(), { method: 'HEAD' })).pass).toBe(true);

    const closed = entryOf({ GET: SESSION_GUARD });
    const { loaders } = counting({ session: undefined });
    expect(refused(await run(closed, loaders, { method: 'HEAD' })).status).toBe(401);
  });

  test('uses the guard of HEAD when the entry names one', async () => {
    const mixed = entryOf({ GET: SESSION_GUARD, HEAD: PUBLIC });
    expect((await run(mixed, throwing(), { method: 'HEAD' })).pass).toBe(true);
    const { loaders } = counting({ session: undefined });
    expect(refused(await run(mixed, loaders, { method: 'GET' })).status).toBe(401);
  });
});

describe('a public or webhook route', () => {
  test('passes while every loader throws, with nothing handed to the route', async () => {
    const cases: [string, Guard, string][] = [
      ['public', PUBLIC, 'GET'],
      ['public', PUBLIC, 'HEAD'],
      ['webhook', WEBHOOK, 'POST'],
    ];
    for (const [, kind, method] of cases) {
      const outcome = await run(
        entryOf({ [method === 'HEAD' ? 'GET' : method]: kind }),
        throwing(),
        {
          method,
        },
      );
      const access = passed(outcome);
      expect(access.session).toBeUndefined();
      expect(access.person).toBeUndefined();
      expect(access.actor).toBeUndefined();
      expect(access.decision).toBeUndefined();
    }
  });
});

describe('a request without a session', () => {
  const page = entryOf({ GET: SESSION_GUARD, POST: permission(PLAIN_STAFF, organisation) }, true);

  test('is redirected from a GET and a HEAD of a page to the sign-in path, returning to the address', async () => {
    for (const method of ['GET', 'HEAD']) {
      const { loaders, calls } = counting({ session: undefined });
      const outcome = await run(page, loaders, { method });
      expect(outcome.pass).toBe(false);
      if (outcome.pass || !('redirect' in outcome)) throw new Error('No redirect was given.');
      const target = new URL(outcome.redirect, 'https://app.example.org');
      expect(target.pathname).toBe(IDENTITY_PATHS.signIn);
      expect([...target.searchParams.keys()]).toEqual(['returnTo']);
      expect(target.searchParams.get('returnTo')).toBe(URL_OF.pathname + URL_OF.search);
      // One encoded value: the query of the address does not become parameters of the sign-in address.
      expect(outcome.redirect).toContain(encodeURIComponent(URL_OF.pathname + URL_OF.search));
      expect(calls.person).toEqual([]);
      expect(calls.actor).toEqual([]);
      expect(calls.secondFactor).toEqual([]);
    }
  });

  test('is answered 401 for a POST of a page', async () => {
    const { loaders, calls } = counting({ session: undefined });
    const outcome = refused(await run(page, loaders, { method: 'POST' }));
    expect(outcome.status).toBe(401);
    expect(outcome.error).toBe('unauthenticated');
    expect(calls.person).toEqual([]);
    expect(calls.actor).toEqual([]);
    expect(calls.secondFactor).toEqual([]);
  });

  test('is answered 401 for a GET of an entry that is not a page', async () => {
    const notPage = entryOf({ GET: permission(PLAIN_STAFF, organisation) });
    const { loaders, calls } = counting({ session: undefined });
    const outcome = refused(await run(notPage, loaders));
    expect(outcome.status).toBe(401);
    expect(outcome.error).toBe('unauthenticated');
    expect(calls.person).toEqual([]);
    expect(calls.actor).toEqual([]);
    expect(calls.secondFactor).toEqual([]);
  });

  test('learns nothing of what a permission route takes: an address that is no id answers as the others', async () => {
    const { loaders } = counting({ session: undefined });
    const outcome = refused(await run(SEASON_ENTRY, loaders, { params: { season: 'not-an-id' } }));
    expect(outcome.status).toBe(401);
  });
});

describe('a session route', () => {
  const entry = entryOf({ GET: SESSION_GUARD });

  test('passes for an account linked to no person, with the person undefined', async () => {
    const { loaders, calls } = counting({ session: SESSION, person: undefined });
    const access = passed(await run(entry, loaders));
    expect(access.session).toEqual(SESSION);
    expect(access.person).toBeUndefined();
    expect(calls.person).toEqual([SESSION.sub]);
  });

  test('passes for an account with a person, with the person, and reads no actor nor second factor', async () => {
    const { loaders, calls } = counting({ session: SESSION, person: PERSON });
    const access = passed(await run(entry, loaders));
    expect(access.session).toEqual(SESSION);
    expect(access.person).toBe(PERSON);
    expect(access.actor).toBeUndefined();
    expect(access.decision).toBeUndefined();
    expect(calls.actor).toEqual([]);
    expect(calls.secondFactor).toEqual([]);
  });
});

describe('a permission route', () => {
  test('refuses an account linked to no person with 403 forbidden', async () => {
    const { loaders, calls } = counting({ session: SESSION, person: undefined });
    const outcome = refused(await run(ORG_ENTRY, loaders));
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('forbidden');
    expect(calls.actor).toEqual([]);
    expect(calls.secondFactor).toEqual([]);
  });

  test('refuses a person who has no row with 403 forbidden', async () => {
    const { loaders, calls } = counting({ session: SESSION, person: PERSON, actor: undefined });
    const outcome = refused(await run(ORG_ENTRY, loaders));
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('forbidden');
    expect(calls.actor).toEqual([PERSON]);
    expect(calls.secondFactor).toEqual([]);
  });

  test('refuses a person with an actor and no role that gives the permission with 403 forbidden', async () => {
    const { loaders } = counting({
      session: SESSION,
      person: PERSON,
      actor: actorNamed('account without a role'),
      secondFactor: true,
    });
    const outcome = refused(await run(ORG_ENTRY, loaders));
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('forbidden');
  });
});

describe('a season named by a parameter', () => {
  const missionary = actorNamed('missionary of season A');

  function asMissionary() {
    return counting({ session: SESSION, person: missionary.person, actor: missionary });
  }

  test('answers 404 when it is not an id', async () => {
    for (const season of ['', 'not-an-id', '5ca1e000-0000-4000-8000', `${PLACES.seasonA}x`]) {
      const { loaders } = asMissionary();
      const outcome = refused(await run(SEASON_ENTRY, loaders, { params: { season } }));
      expect(outcome.status).toBe(404);
      expect(outcome.error).toBe('not-found');
    }
  });

  test('answers 404 when the parameter is missing, since the target names nothing', async () => {
    const { loaders } = asMissionary();
    expect(refused(await run(SEASON_ENTRY, loaders, { params: {} })).status).toBe(404);
  });

  test('passes an id in capitals through normalId, so the target names it in lower case', async () => {
    const { loaders } = asMissionary();
    const season = PLACES.seasonA.toUpperCase();
    expect(season).not.toBe(PLACES.seasonA);
    passed(await run(SEASON_ENTRY, loaders, { params: { season } }));
  });

  test('answers 404 for a target that names a scope out of form, whatever function gave it', async () => {
    const { loaders } = asMissionary();
    for (const season of [PLACES.seasonA.toUpperCase(), 'summer', '']) {
      const entry = entryOf({ GET: permission(NON_STAFF, () => ({ season })) });
      expect(refused(await run(entry, loaders)).status, season).toBe(404);
    }
    const team = entryOf({ GET: permission(NON_STAFF, () => ({ team: 'the-first' })) });
    expect(refused(await run(team, loaders)).status).toBe(404);
  });

  test('refuses a role held in another season with 403 forbidden', async () => {
    const { loaders } = asMissionary();
    const outcome = refused(
      await run(SEASON_ENTRY, loaders, { params: { season: PLACES.seasonB } }),
    );
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('forbidden');
  });

  test('hands the route a decision for the season that was asked for', async () => {
    const { loaders } = asMissionary();
    const access = passed(await run(SEASON_ENTRY, loaders, { params: { season: PLACES.seasonA } }));
    expect(access.decision?.allowed).toBe(true);
    expect(access.decision?.alternatives.map((way) => way.role)).toEqual(['missionary']);
  });
});

describe('a request that changes something and does not come from a page of this service', () => {
  // docs/slices/P0-10.md, decision 5 and acceptance test 10. The answers of the origin check that are
  // not a pass: no origin sent, another origin, another host.
  const FAILED: OriginAnswer[] = ['no-origin', 'origin', 'host'];
  const PLAIN = 'seasons.manage';

  test('is refused with 403 origin on a public, a session and a permission route, and nothing is read', async () => {
    const entries = [
      entryOf({ POST: PUBLIC }),
      entryOf({ POST: SESSION_GUARD }),
      entryOf({ POST: permission(PLAIN, organisation) }),
      entryOf({ DELETE: permission(PLAIN, seasonOf) }),
    ];
    for (const entry of entries) {
      for (const origin of FAILED) {
        const method = Object.keys(entry.methods)[0] ?? 'POST';
        const outcome = refused(await run(entry, throwing(), { method, origin }));
        expect(outcome, `${method} ${origin}`).toEqual({
          pass: false,
          status: 403,
          error: 'origin',
        });
      }
    }
  });

  test('passes a webhook route, which no browser calls and which checks its sender itself', async () => {
    const entry = entryOf({ POST: { kind: 'webhook' } });
    for (const origin of FAILED) {
      passed(await run(entry, throwing(), { method: 'POST', origin }));
    }
  });

  test('is still a 404 on a route that is not listed and a 405 for a method that is not named', async () => {
    for (const origin of FAILED) {
      expect(refused(await run(undefined, throwing(), { method: 'POST', origin })).status).toBe(
        404,
      );
      const outcome = refused(
        await run(entryOf({ GET: PUBLIC }), throwing(), { method: 'POST', origin }),
      );
      expect(outcome.status).toBe(405);
    }
  });

  test('is answered by refusal() as 403 with the one word and no-store', async () => {
    const outcome = await run(entryOf({ POST: PUBLIC }), throwing(), {
      method: 'POST',
      origin: 'origin',
    });
    const response = refusal(notPassed(outcome));
    expect(response.status).toBe(403);
    expect(response.headers.get('cache-control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({ error: 'origin' });
  });
});

describe('the address a page reader comes back to after the sign-in', () => {
  const page = entryOf({ GET: SESSION_GUARD }, true);

  async function redirectOf(address: string): Promise<string> {
    const outcome = await run(page, counting({ session: undefined }).loaders, {
      url: new URL(address),
    });
    if (outcome.pass || !('redirect' in outcome)) throw new Error('The guard did not redirect.');
    return outcome.redirect;
  }

  test('is the path and query of the request, when the path begins with one slash', async () => {
    expect(await redirectOf('https://app.example.org/account?tab=2')).toBe(
      `${IDENTITY_PATHS.signIn}?returnTo=${encodeURIComponent('/account?tab=2')}`,
    );
    expect(await redirectOf('https://app.example.org/')).toBe(
      `${IDENTITY_PATHS.signIn}?returnTo=${encodeURIComponent('/')}`,
    );
  });

  test('is left out when a browser would read the path as another host', async () => {
    // Two slashes, and a slash and a backslash, begin an address on another host.
    for (const address of [
      'https://app.example.org//elsewhere.example/account',
      'https://app.example.org/\\elsewhere.example/account',
      'https://app.example.org///elsewhere.example',
    ]) {
      expect(await redirectOf(address), address).toBe(IDENTITY_PATHS.signIn);
    }
  });
});

describe('a staff actor without a second factor', () => {
  test('is refused with 403 second-factor a permission its role gives', async () => {
    const actor = actorNamed('coordinator without a second factor');
    const { loaders } = counting({
      session: SESSION,
      person: actor.person,
      actor,
      secondFactor: false,
    });
    const outcome = refused(await run(ORG_ENTRY, loaders));
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('second-factor');
  });

  test('is refused with 403 forbidden a permission its role does not give', async () => {
    const actor = actorNamed('coordinator without a second factor');
    const { loaders } = counting({
      session: SESSION,
      person: actor.person,
      actor,
      secondFactor: false,
    });
    const entry = entryOf({ GET: permission(NONE_FOR_COORDINATOR, organisation) });
    const outcome = refused(await run(entry, loaders));
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('forbidden');
  });

  test('is refused with 403 forbidden where a second factor would open only a way the entry does not hold', async () => {
    // A Treasurer reaches the contact inbox only for the messages addressed to them.
    const treasurer = actorWith(false, assignment('treasurer', { type: 'org' }));
    const answers = { session: SESSION, person: PERSON, actor: treasurer, secondFactor: false };
    const closed = entryOf({ GET: permission('inbox.manage', organisation) });
    const outcome = refused(await run(closed, counting(answers).loaders));
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('forbidden');

    // Where the entry holds the condition, the factor is all that is missing.
    const holding = entryOf({
      GET: permission('inbox.manage', organisation, ['addressed_to_actor']),
    });
    const told = refused(await run(holding, counting(answers).loaders));
    expect(told.status).toBe(403);
    expect(told.error).toBe('second-factor');

    // And when the factor cannot be learnt, only that second case is the identity provider's to answer.
    const unknown = { ...answers, secondFactor: 'unknown' as const };
    expect(refused(await run(closed, counting(unknown).loaders)).error).toBe('forbidden');
    expect(refused(await run(holding, counting(unknown).loaders)).error).toBe(
      'identity-provider-unavailable',
    );
  });

  test('passes where the same role has a second factor', async () => {
    const actor = actorNamed('coordinator of the organisation');
    const { loaders } = counting({
      session: SESSION,
      person: actor.person,
      actor,
      secondFactor: true,
    });
    passed(await run(ORG_ENTRY, loaders));
  });

  test('is refused with 403 second-factor for a team leader of the season, and passes with one', async () => {
    const params = { season: PLACES.seasonA };
    const leader = actorNamed('team leader without a second factor');
    const without = counting({
      session: SESSION,
      person: leader.person,
      actor: leader,
      secondFactor: false,
    });
    const outcome = refused(await run(SEASON_ENTRY, without.loaders, { params }));
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('second-factor');

    const withFactor = counting({
      session: SESSION,
      person: leader.person,
      actor: leader,
      secondFactor: true,
    });
    passed(await run(SEASON_ENTRY, withFactor.loaders, { params }));
  });
});

describe('a way held under conditions', () => {
  const directorOnly = actorWith(true, assignment('director', { type: 'org' }));
  const bothDirectorAndAdmin = actorWith(
    true,
    assignment('director', { type: 'org' }),
    assignment('system_admin', { type: 'org' }),
  );

  function entryHolding(holds?: readonly Condition[]): RouteEntry {
    return entryOf({ GET: permission(CONDITIONAL, organisation, holds) });
  }

  test('is closed when the entry holds none of its conditions', async () => {
    const { loaders } = counting({
      session: SESSION,
      person: PERSON,
      actor: directorOnly,
      secondFactor: true,
    });
    const outcome = refused(await run(entryHolding(), loaders));
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('forbidden');
  });

  test('is closed when the entry holds only some of the conditions of the way', async () => {
    const { loaders } = counting({
      session: SESSION,
      person: PERSON,
      actor: directorOnly,
      secondFactor: true,
    });
    const outcome = refused(await run(entryHolding(['application_submitted']), loaders));
    expect(outcome.status).toBe(403);
    expect(outcome.error).toBe('forbidden');
  });

  test("is closed when the entry holds conditions that are not the way's", async () => {
    const { loaders } = counting({
      session: SESSION,
      person: PERSON,
      actor: directorOnly,
      secondFactor: true,
    });
    const outcome = refused(await run(entryHolding(['minors_only']), loaders));
    expect(outcome.status).toBe(403);
  });

  test('passes when the entry holds every condition of the way', async () => {
    const { loaders } = counting({
      session: SESSION,
      person: PERSON,
      actor: directorOnly,
      secondFactor: true,
    });
    const holds: Condition[] = ['application_submitted', 'season_not_archived'];
    const access = passed(await run(entryHolding(holds), loaders));
    expect(access.decision?.alternatives.map((way) => way.role)).toEqual(['director']);
  });

  test('hands on only the ways whose conditions are all held', async () => {
    const { loaders } = counting({
      session: SESSION,
      person: PERSON,
      actor: bothDirectorAndAdmin,
      secondFactor: true,
    });
    const holds: Condition[] = ['application_submitted', 'season_not_archived'];
    const access = passed(await run(entryHolding(holds), loaders));
    // The System Admin's way goes through the reason step, which the entry does not hold.
    expect(access.decision?.alternatives.map((way) => way.role)).toEqual(['director']);
    for (const way of access.decision?.alternatives ?? []) {
      expect(way.conditions.every((condition) => holds.includes(condition))).toBe(true);
    }
  });

  test('keeps the plain way and drops the conditional one when the entry holds nothing', async () => {
    const reviewer = actorWith(
      true,
      assignment('treasurer', { type: 'org' }),
      assignment('director', { type: 'org' }),
    );
    const entry = entryOf({ GET: permission('expenses.review', organisation) });
    const { loaders } = counting({
      session: SESSION,
      person: PERSON,
      actor: reviewer,
      secondFactor: true,
    });
    const access = passed(await run(entry, loaders));
    expect(access.decision?.alternatives.map((way) => way.role)).toEqual(['treasurer']);
    for (const way of access.decision?.alternatives ?? []) expect(way.conditions).toEqual([]);

    const holding = entryOf({
      GET: permission('expenses.review', organisation, ['entered_by_treasurer']),
    });
    const both = counting({
      session: SESSION,
      person: PERSON,
      actor: reviewer,
      secondFactor: true,
    });
    const wide = passed(await run(holding, both.loaders));
    expect(wide.decision?.alternatives.map((way) => way.role).sort()).toEqual([
      'director',
      'treasurer',
    ]);
  });
});

describe('the second factor', () => {
  const staffAndMissionary = actorWith(
    false,
    assignment('coordinator', { type: 'org' }),
    assignment('missionary', { type: 'season', id: PLACES.seasonA }),
  );

  test('is not asked for an actor without a staff assignment', async () => {
    const actor = actorNamed('missionary of season A');
    const { loaders, calls } = counting({
      session: SESSION,
      person: actor.person,
      actor,
      secondFactor: true,
    });
    await run(SEASON_ENTRY, loaders, { params: { season: PLACES.seasonA } });
    expect(calls.secondFactor).toEqual([]);

    const applicant = actorNamed('applicant of season A');
    const other = counting({
      session: SESSION,
      person: applicant.person,
      actor: applicant,
      secondFactor: true,
    });
    await run(ORG_ENTRY, other.loaders);
    expect(other.calls.secondFactor).toEqual([]);
  });

  test('is asked once, for the session, for an actor with a staff assignment', async () => {
    const { loaders, calls } = counting({
      session: SESSION,
      person: PERSON,
      actor: staffAndMissionary,
      secondFactor: true,
    });
    await run(ORG_ENTRY, loaders);
    expect(calls.secondFactor).toEqual([SESSION]);
  });

  test('is asked once for an actor with two staff assignments', async () => {
    const actor = actorWith(
      false,
      assignment('coordinator', { type: 'org' }),
      assignment('treasurer', { type: 'org' }),
    );
    const { loaders, calls } = counting({
      session: SESSION,
      person: PERSON,
      actor,
      secondFactor: false,
    });
    await run(ORG_ENTRY, loaders);
    expect(calls.secondFactor.length).toBe(1);
  });

  describe('when it cannot be learnt', () => {
    function unknown() {
      return counting({
        session: SESSION,
        person: PERSON,
        actor: staffAndMissionary,
        secondFactor: 'unknown',
      });
    }

    test('lets through a permission a role of the actor that is not staff gives, with only those ways', async () => {
      const { loaders, calls } = unknown();
      // In season A, where the actor is a missionary: the way of that role is the one that is left.
      const access = passed(
        await run(SEASON_ENTRY, loaders, { params: { season: PLACES.seasonA } }),
      );
      expect(calls.secondFactor.length).toBe(1);
      expect(access.decision?.alternatives.map((way) => way.role)).toEqual(['missionary']);
    });

    test('answers 503 for a permission only a staff role gives', async () => {
      const { loaders } = unknown();
      const outcome = refused(await run(ORG_ENTRY, loaders));
      expect(outcome.status).toBe(503);
      expect(outcome.error).toBe('identity-provider-unavailable');
    });

    test('answers 403 for a permission no role of the actor gives', async () => {
      const { loaders } = unknown();
      const entry = entryOf({ GET: permission(NONE_FOR_COORDINATOR, organisation) });
      const outcome = refused(await run(entry, loaders));
      expect(outcome.status).toBe(403);
      expect(outcome.error).toBe('forbidden');
    });
  });
});

describe('the actor handed to a route', () => {
  test('carries the second factor of the session when it is there', async () => {
    const loaded = actorOf(personaNamed('coordinator without a second factor'));
    if (loaded === undefined) throw new Error('No actor.');
    expect(loaded.secondFactor).toBe(false);
    const { loaders } = counting({
      session: SESSION,
      person: loaded.person,
      actor: loaded,
      secondFactor: true,
    });
    const access = passed(await run(ORG_ENTRY, loaders));
    expect(access.actor?.secondFactor).toBe(true);
    expect(access.actor?.person).toBe(loaded.person);
    expect(access.person).toBe(loaded.person);
    expect(access.session).toEqual(SESSION);
  });

  test('carries no second factor when the session has none', async () => {
    // A permission a non-staff role gives, so that the route passes without the factor.
    const actor = actorWith(
      false,
      assignment('coordinator', { type: 'org' }),
      assignment('missionary', { type: 'org' }),
    );
    const { loaders } = counting({ session: SESSION, person: PERSON, actor, secondFactor: false });
    const entry = entryOf({ GET: permission(NON_STAFF, organisation) });
    const access = passed(await run(entry, loaders));
    expect(access.actor?.secondFactor).toBe(false);
  });

  test('carries the second factor of the session even when the loaded actor says the opposite', async () => {
    const loaded = actorWith(
      true,
      assignment('missionary', { type: 'season', id: PLACES.seasonA }),
    );
    const { loaders } = counting({
      session: SESSION,
      person: PERSON,
      actor: loaded,
      secondFactor: false,
    });
    const access = passed(await run(SEASON_ENTRY, loaders, { params: { season: PLACES.seasonA } }));
    // No staff assignment: the factor is not asked, and the actor carries none.
    expect(access.actor?.secondFactor).toBe(false);
  });
});

describe('every refusal the guard can give', () => {
  async function allRefusals(): Promise<Outcome[]> {
    const outcomes: Outcome[] = [];
    outcomes.push(await run(undefined, throwing()));
    outcomes.push(await run(entryOf({ GET: PUBLIC }), throwing(), { method: 'DELETE' }));
    outcomes.push(
      await run(entryOf({ POST: SESSION_GUARD }), counting({ session: undefined }).loaders, {
        method: 'POST',
      }),
    );
    const coordinator = actorNamed('coordinator of the organisation');
    outcomes.push(
      await run(
        entryOf({ GET: permission(NONE_FOR_COORDINATOR, organisation) }),
        counting({
          session: SESSION,
          person: coordinator.person,
          actor: coordinator,
          secondFactor: true,
        }).loaders,
      ),
    );
    const noFactor = actorNamed('coordinator without a second factor');
    outcomes.push(
      await run(
        ORG_ENTRY,
        counting({
          session: SESSION,
          person: noFactor.person,
          actor: noFactor,
          secondFactor: false,
        }).loaders,
      ),
    );
    const mixed = actorWith(false, assignment('coordinator', { type: 'org' }));
    outcomes.push(
      await run(
        ORG_ENTRY,
        counting({ session: SESSION, person: PERSON, actor: mixed, secondFactor: 'unknown' })
          .loaders,
      ),
    );
    outcomes.push(
      await run(
        SEASON_ENTRY,
        counting({ session: SESSION, person: PERSON, actor: mixed }).loaders,
        {
          params: { season: 'x' },
        },
      ),
    );
    return outcomes;
  }

  test('covers all six words', async () => {
    const words = (await allRefusals()).map((outcome) => refused(outcome).error).sort();
    expect(new Set(words)).toEqual(
      new Set([
        'not-found',
        'method-not-allowed',
        'unauthenticated',
        'forbidden',
        'second-factor',
        'identity-provider-unavailable',
      ]),
    );
  });

  test('is answered with the status of its outcome, no-store and a body of the one key error', async () => {
    for (const outcome of await allRefusals()) {
      const given = refused(outcome);
      const response = refusal(notPassed(outcome));
      expect(response.status).toBe(given.status);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const body: unknown = await response.json();
      expect(body).toEqual({ error: given.error });
      expect(Object.keys(body as object)).toEqual(['error']);
    }
  });

  test('carries Allow on a 405 and on no other', async () => {
    for (const outcome of await allRefusals()) {
      const given = refused(outcome);
      const response = refusal(notPassed(outcome));
      if (given.status === 405) expect(response.headers.get('allow')).toBe(given.allow);
      else expect(response.headers.get('allow')).toBeNull();
    }
  });

  test('names no permission, no role, no person and no place', async () => {
    const forbidden = [
      ...PERMISSION_KEYS,
      ...ROLE_KEYS,
      ...ROLE_KEYS.map((role) => ROLES[role].name),
      PERSON,
      ...Object.values(PLACES),
      SESSION.sub,
    ];
    for (const outcome of await allRefusals()) {
      const text = await refusal(notPassed(outcome)).text();
      for (const word of forbidden) expect(text).not.toContain(word);
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
    }
  });

  test('is a 303 to the sign-in path for the redirect', async () => {
    const outcome = await run(
      entryOf({ GET: SESSION_GUARD }, true),
      counting({ session: undefined }).loaders,
    );
    const response = refusal(notPassed(outcome));
    expect(response.status).toBe(303);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    const location = response.headers.get('location') ?? '';
    expect(new URL(location, 'https://app.example.org').pathname).toBe(IDENTITY_PATHS.signIn);
  });
});

// docs/slices/P1-02.md, part 2, ruling 15: a route may ask for a recent sign-in with a second factor.
describe('a recent sign-in with a second factor (P1-02 ruling 15)', () => {
  const NOW = Date.UTC(2026, 11, 11, 12, 0, 0);
  const MINUTE = 60_000;
  const RECENT: Guard = {
    kind: 'permission',
    permission: 'roles.assign',
    target: organisation,
    recent: true,
  };
  const READ: Guard = { kind: 'permission', permission: 'roles.assign', target: organisation };
  const entry = entryOf({ GET: READ, POST: RECENT });
  const admin = personaNamed('system admin');

  function judged(session: Session, method = 'POST', now = NOW): Promise<Outcome> {
    const { loaders } = counting({
      session,
      person: admin.person,
      actor: actorNamed('system admin'),
      secondFactor: true,
    });
    return guard({
      entry,
      method,
      params: {},
      url: URL_OF,
      origin: 'pass',
      loaders,
      now,
    });
  }
  const stepped = (at: number): Session => ({
    ...SESSION,
    authenticatedAt: at,
    acr: 'urn:logto:acr:mfa',
    amr: ['otp', 'mfa'],
  });

  test('a session the step-up made a minute ago passes the post', async () => {
    expect((await judged(stepped(NOW - MINUTE))).pass).toBe(true);
  });

  test('one made fifteen minutes ago passes, sixteen minutes ago is refused with recent-sign-in', async () => {
    expect((await judged(stepped(NOW - 15 * MINUTE))).pass).toBe(true);
    expect(await judged(stepped(NOW - 16 * MINUTE))).toEqual({
      pass: false,
      status: 403,
      error: 'recent-sign-in',
    });
  });

  test('an authentication without a second factor, or without its time, is refused', async () => {
    const firstFactor: Session = {
      ...stepped(NOW - MINUTE),
      acr: 'urn:logto:acr:1fa',
      amr: ['otp'],
    };
    expect(await judged(firstFactor)).toMatchObject({ pass: false, error: 'recent-sign-in' });
    const noMethod: Session = { ...stepped(NOW - MINUTE), amr: ['otp'] };
    expect(await judged(noMethod)).toMatchObject({ pass: false, error: 'recent-sign-in' });
    expect(await judged(SESSION)).toMatchObject({ pass: false, error: 'recent-sign-in' });
    const future: Session = stepped(NOW + MINUTE);
    expect(await judged(future)).toMatchObject({ pass: false, error: 'recent-sign-in' });
  });

  test('a method of the route that asks for none passes with an old sign-in', async () => {
    expect((await judged(SESSION, 'GET')).pass).toBe(true);
  });

  test('a refusal of the permission stands before the question of the sign-in', async () => {
    const { loaders } = counting({
      session: stepped(NOW - 16 * MINUTE),
      person: personaNamed('editor').person,
      actor: actorNamed('editor'),
      secondFactor: true,
    });
    const outcome = await guard({
      entry,
      method: 'POST',
      params: {},
      url: URL_OF,
      origin: 'pass',
      loaders,
      now: NOW,
    });
    expect(outcome).toMatchObject({ pass: false, status: 403, error: 'forbidden' });
  });
});
