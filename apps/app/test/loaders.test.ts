/**
 * The loaders of the middleware (docs/slices/P0-02c.md, decision 24; acceptance 38): the session, the
 * person, the actor and the second factor, each read at most once per request, in that order, only as far
 * as the guard reaches. The database's two readers are replaced here; the guard is the real one, on the
 * routes of `app`. Every value is invented.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { LogFields, Logger } from '@platform/core/log';
import { findPerson, loadActor } from '@platform/db/actor';

import { guard, type Session } from '../src/guard.ts';
import { LoaderError, requestLoaders } from '../src/loaders.ts';
import { routeOf } from '../src/routes.ts';

vi.mock('@platform/db/actor', () => ({
  findPerson: vi.fn(),
  loadActor: vi.fn(),
}));

type Input = Parameters<typeof requestLoaders>[0];

const ORIGIN = 'https://app.example.org';
const SUB = 'acct-ana-0001';
const SIGNED_IN_AT = Date.parse('2026-12-01T09:00:00.000Z');

function systemAdmin(): Actor {
  const persona = PERSONAS.find((who) => who.role === 'system_admin');
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error('The harness has no system admin.');
  return { ...actor, secondFactor: false };
}

const ADMIN = systemAdmin();

interface World {
  /** What the helper's session gives; null when signed out. */
  session: { handle: string; verifiedEmail: string | undefined } | null;
  person: string | undefined;
  actor: Actor | undefined;
  secondFactor: boolean | 'unknown';
}

/**
 * The four readers, recording in one list the order they were called in; `admits`, when given, is the
 * deployment's list (decision 32).
 */
function setUp(world: World, admits?: (sub: string) => boolean) {
  const order: string[] = [];
  const getSession = vi.fn(() => {
    order.push('session');
    return Promise.resolve(
      world.session === null
        ? null
        : {
            user: world.session,
            claims: { sub: SUB, iss: 'https://idp.example.org/oidc', aud: 'app', exp: 0, iat: 0 },
            sub: SUB,
            signedInAt: SIGNED_IN_AT,
          },
    );
  });
  const auth = { getSession, cookieName: 'sid' };
  vi.mocked(findPerson).mockImplementation(() => {
    order.push('person');
    return Promise.resolve(world.person);
  });
  vi.mocked(loadActor).mockImplementation(() => {
    order.push('actor');
    return Promise.resolve(world.actor);
  });
  const hasSecondFactor = vi.fn(() => {
    order.push('secondFactor');
    return Promise.resolve(world.secondFactor);
  });
  const factors = { hasSecondFactor, forget: vi.fn() };
  const pool = { query: vi.fn(), connect: vi.fn() };
  const request = new Request(`${ORIGIN}/admin`, { headers: { cookie: 'sid=invented' } });
  const input = {
    request,
    auth,
    pool,
    factors,
    ...(admits === undefined ? {} : { admits }),
  } as unknown as Input;
  return { order, getSession, hasSecondFactor, pool, request, loaders: requestLoaders(input) };
}

const SIGNED_IN: World = {
  session: { handle: 'ana_example', verifiedEmail: undefined },
  person: '5ca1e001-0000-4000-8000-000000000002',
  actor: ADMIN,
  secondFactor: true,
};

async function run(path: string, method: string, loaders: ReturnType<typeof requestLoaders>) {
  return guard({
    entry: routeOf(path),
    method,
    params: {},
    url: new URL(`${ORIGIN}${path}`),
    origin: 'pass',
    loaders,
  });
}

beforeEach(() => {
  vi.mocked(findPerson).mockReset();
  vi.mocked(loadActor).mockReset();
});

describe('the loaders of a request (acceptance 38)', () => {
  test('38: making the loaders reads nothing', () => {
    const { order } = setUp(SIGNED_IN);

    expect(order).toEqual([]);
  });

  test('38: a permission route reads the session, the person, the actor and the second factor, in order', async () => {
    const { order, loaders } = setUp(SIGNED_IN);

    const outcome = await run('/admin', 'GET', loaders);

    expect(outcome.pass).toBe(true);
    expect(order).toEqual(['session', 'person', 'actor', 'secondFactor']);
  });

  test('38: the session read is the helper session as the platform holds it', async () => {
    const { loaders, getSession, request } = setUp(SIGNED_IN);

    const session = await loaders.session();

    expect(getSession).toHaveBeenCalledWith(request);
    expect(session).toEqual({
      sub: SUB,
      signedInAt: SIGNED_IN_AT,
      handle: 'ana_example',
      verifiedEmail: undefined,
    });
  });

  test('38: the person is asked by the account id, the actor without a second factor', async () => {
    const { loaders, pool } = setUp(SIGNED_IN);

    await run('/admin', 'GET', loaders);

    expect(vi.mocked(findPerson)).toHaveBeenCalledWith(pool, SUB);
    expect(vi.mocked(loadActor)).toHaveBeenCalledWith(pool, SIGNED_IN.person, {
      secondFactor: false,
    });
  });

  test('38: each loader is called at most once per request', async () => {
    const { order, loaders, getSession, hasSecondFactor } = setUp(SIGNED_IN);

    await run('/admin', 'GET', loaders);
    await run('/admin', 'GET', loaders);
    const session = await loaders.session();
    await loaders.session();
    expect(session).toBeDefined();
    if (session === undefined) return;
    await loaders.person(SUB);
    await loaders.actor(SIGNED_IN.person ?? '');
    await loaders.secondFactor(session);

    expect(getSession).toHaveBeenCalledTimes(1);
    expect(vi.mocked(findPerson)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(loadActor)).toHaveBeenCalledTimes(1);
    expect(hasSecondFactor).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['session', 'person', 'actor', 'secondFactor']);
  });

  test('38: a session that is absent is read once and kept as absent', async () => {
    const { order, loaders, getSession } = setUp({ ...SIGNED_IN, session: null });

    const outcome = await run('/account', 'GET', loaders);
    await expect(loaders.session()).resolves.toBeUndefined();

    expect(outcome).toMatchObject({ pass: false });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['session']);
  });

  test('38: an account with no person is read once and kept as none', async () => {
    const { loaders } = setUp({ ...SIGNED_IN, person: undefined, actor: undefined });

    await expect(loaders.person(SUB)).resolves.toBeUndefined();
    await expect(loaders.person(SUB)).resolves.toBeUndefined();

    expect(vi.mocked(findPerson)).toHaveBeenCalledTimes(1);
  });

  test('38: a session route reads the session and the person, and no further', async () => {
    const { order, loaders } = setUp(SIGNED_IN);

    const outcome = await run('/account', 'GET', loaders);

    expect(outcome.pass).toBe(true);
    expect(order).toEqual(['session', 'person']);
  });

  test('38: an actor without a staff role causes no question of the second factor', async () => {
    const { order, loaders } = setUp({
      ...SIGNED_IN,
      actor: { person: ADMIN.person, secondFactor: false, assignments: [] },
    });

    const outcome = await run('/admin', 'GET', loaders);

    expect(outcome).toMatchObject({ pass: false, status: 403, error: 'forbidden' });
    expect(order).toEqual(['session', 'person', 'actor']);
  });

  test('38: a staff actor without a second factor is refused with second-factor', async () => {
    const { order, loaders } = setUp({ ...SIGNED_IN, secondFactor: false });

    const outcome = await run('/admin', 'GET', loaders);

    expect(outcome).toMatchObject({ pass: false, status: 403, error: 'second-factor' });
    expect(order).toEqual(['session', 'person', 'actor', 'secondFactor']);
  });

  test('38: an unknown second factor is refused with identity-provider-unavailable', async () => {
    const { loaders } = setUp({ ...SIGNED_IN, secondFactor: 'unknown' });

    const outcome = await run('/admin', 'GET', loaders);

    expect(outcome).toMatchObject({
      pass: false,
      status: 503,
      error: 'identity-provider-unavailable',
    });
  });

  test('38: a public route reads none of them', async () => {
    const { order, loaders, pool } = setUp(SIGNED_IN);

    expect((await run('/healthz', 'GET', loaders)).pass).toBe(true);
    expect((await run('/auth/sign-in', 'GET', loaders)).pass).toBe(true);
    expect((await run('/auth/callback', 'GET', loaders)).pass).toBe(true);

    expect(order).toEqual([]);
    expect(pool.query).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();
  });

  test('38: a webhook route reads none of them', async () => {
    const { order, loaders, pool } = setUp(SIGNED_IN);

    const outcome = await run('/hooks/idp', 'POST', loaders);

    expect(outcome.pass).toBe(true);
    expect(order).toEqual([]);
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('38: with a list, a session of an account the list leaves out is read as none (ruling 11)', async () => {
    const { order, loaders, getSession } = setUp(SIGNED_IN, (sub) => sub !== SUB);

    const outcome = await run('/account', 'GET', loaders);
    await expect(loaders.session()).resolves.toBeUndefined();

    expect(outcome).toMatchObject({ pass: false });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(order).toEqual(['session']);

    // The same session of a listed account is read.
    const listed = setUp(SIGNED_IN, (sub) => sub === SUB);
    await expect(listed.loaders.session()).resolves.toMatchObject({ sub: SUB });
  });

  test('38: an account with no person gives a session without an actor', async () => {
    const { order, loaders } = setUp({ ...SIGNED_IN, person: undefined, actor: undefined });

    const page = await run('/account', 'GET', loaders);

    expect(page.pass).toBe(true);
    if (page.pass) {
      expect(page.access.session).toMatchObject({ sub: SUB } satisfies Partial<Session>);
      expect(page.access.person).toBeUndefined();
      expect(page.access.actor).toBeUndefined();
    }

    const staff = await run('/admin', 'GET', loaders);
    expect(staff).toMatchObject({ pass: false, status: 403, error: 'forbidden' });
    expect(vi.mocked(loadActor)).not.toHaveBeenCalled();
    expect(order).toEqual(['session', 'person']);
  });
});

/** A logger that keeps each line it is given, with its fields. */
function keptLog(): { log: Logger; lines: { level: string; message: string; fields: unknown }[] } {
  const lines: { level: string; message: string; fields: unknown }[] = [];
  const at =
    (level: string) =>
    (message: string, fields?: LogFields): void => {
      lines.push({ level, message, fields });
    };
  const log: Logger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => log,
  };
  return { log, lines };
}

/**
 * A failure as the driver throws one: a SQLSTATE, and a message, a detail and a hint that quote the
 * database's address, a statement and the account's id, none of which may reach a line or an answer.
 */
function driverFailure(): Error {
  const failure = new Error(
    `terminating connection due to administrator command at db-hidden.example.org for ${SUB}`,
  );
  failure.name = 'DatabaseError';
  return Object.assign(failure, {
    code: '57P01',
    detail: `select person_id from account_link where sub = '${SUB}'`,
    hint: 'postgresql://app_rw:hidden-password@db-hidden.example.org/platform',
  });
}

/** What a line or an error may never hold (decision 28). */
const HIDDEN = [SUB, 'ana_example', 'db-hidden', 'hidden-password', 'account_link', 'terminating'];

describe('a loader whose read of the database fails (ruling 13, decision 28)', () => {
  test.each([
    ['person', 'person lookup failed'],
    ['actor', 'actor lookup failed'],
  ] as const)(
    'the %s read is logged by name and code, and thrown with no cause',
    async (read, message) => {
      const { log, lines } = keptLog();
      const failure = driverFailure();
      vi.mocked(findPerson).mockRejectedValue(failure);
      vi.mocked(loadActor).mockRejectedValue(failure);
      const input = {
        request: new Request(`${ORIGIN}/admin`),
        auth: { getSession: vi.fn(), cookieName: 'sid' },
        pool: { query: vi.fn(), connect: vi.fn() },
        factors: { hasSecondFactor: vi.fn(), forget: vi.fn() },
        log,
      } as unknown as Input;
      const loaders = requestLoaders(input);

      const thrown: unknown = await (
        read === 'person' ? loaders.person(SUB) : loaders.actor(SIGNED_IN.person ?? '')
      ).then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(lines).toEqual([
        { level: 'error', message, fields: { error: 'DatabaseError', code: '57P01' } },
      ]);
      expect(thrown).toBeInstanceOf(LoaderError);
      if (!(thrown instanceof Error)) return;
      expect(thrown.cause).toBeUndefined();
      expect(thrown).not.toBe(failure);
      const written = `${JSON.stringify(lines)} ${thrown.message} ${String(thrown.stack)}`;
      for (const word of HIDDEN) expect(written).not.toContain(word);
    },
  );

  test('a failure without a code is logged with a null code', async () => {
    const { log, lines } = keptLog();
    vi.mocked(findPerson).mockRejectedValue(new TypeError(`no such account ${SUB}`));
    const input = {
      request: new Request(`${ORIGIN}/account`),
      auth: { getSession: vi.fn(), cookieName: 'sid' },
      pool: { query: vi.fn(), connect: vi.fn() },
      factors: { hasSecondFactor: vi.fn(), forget: vi.fn() },
      log,
    } as unknown as Input;

    await expect(requestLoaders(input).person(SUB)).rejects.toBeInstanceOf(LoaderError);

    expect(lines).toEqual([
      {
        level: 'error',
        message: 'person lookup failed',
        fields: { error: 'TypeError', code: null },
      },
    ]);
  });
});
