/**
 * The rules of the newsletter confirmation page and of the actions of the saved views page (docs/hardening.md,
 * "P1-S3 and P1-S4"), against a migrated database of the file's own: what a confirmation link's page gives for
 * each request, and what a post to the views page does and is refused with. The pages themselves are not
 * drawn here. Addresses and names are invented.
 */
import { createHash, randomBytes } from 'node:crypto';

import { createLogger } from '@platform/core/log';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../../../packages/db/src/actor.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { ViewError } from '../../../packages/apply/src/staff/views.ts';
import { confirmBucket, handleConfirm, TOKEN_FIELD } from '../src/components/newsletter/confirm.ts';
import { performViewAction, viewsRefusalOf } from '../src/components/saved-views/actions.ts';
import { UnknownAction } from '../src/components/staff/form.ts';

const LONG_TIMEOUT = 120_000;
const FORM = 'application/x-www-form-urlencoded';
/** The headers of a form post: `readForm` asks for the length. */
function postHeaders(body: string): Record<string, string> {
  return { 'Content-Type': FORM, 'Content-Length': String(Buffer.byteLength(body)) };
}

const SILENT = createLogger({ service: 'app', write: () => undefined });
const NO_PROXIES = new Set<string>();

let database: MigratedDatabase;
let pool: pg.Pool;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  pool = createPool(database.urls.app, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    const [row] = rows;
    if (row === undefined) throw new Error('A value the test relies on is missing.');
    return row.value;
  });
}

/** A pending subscription with a link; its token and id. */
async function pending(email: string, expires = '1 hour'): Promise<{ token: string; id: string }> {
  const token = randomBytes(32).toString('base64url');
  const id = await adminValue<string>(
    `insert into newsletter_subscription (email, source, confirm_hash, confirm_expires_at)
     values ($1, 'box', $2, now() + $3::interval) returning id::text as value`,
    [email, createHash('sha256').update(token, 'utf8').digest(), expires],
  );
  return { token, id };
}

const confirmedAt = (id: string) =>
  adminValue<string | null>(
    `select confirmed_at::text as value from newsletter_subscription where id = $1`,
    [id],
  );

function context(
  method: 'GET' | 'POST',
  fields: Record<string, string>,
  peer = '192.0.2.10',
): Parameters<typeof handleConfirm>[0] {
  const query = new URLSearchParams(fields).toString();
  const url = new URL(
    `https://app.example.org/newsletter/confirm${method === 'GET' ? `?${query}` : ''}`,
  );
  return {
    clientAddress: peer,
    url,
    request:
      method === 'GET'
        ? new Request(url)
        : new Request(url, { method, headers: postHeaders(query), body: query }),
  };
}

const services = (use: () => pg.Pool = () => pool) => ({ pool: use, trustedProxies: NO_PROXIES });

describe('P1-S3: the page of a confirmation link', () => {
  test(
    'GET changes nothing and asks no database: a token in form is asked to be pressed, none is incomplete',
    async () => {
      const link = await pending('get@example.org');
      const never = (): pg.Pool => {
        throw new Error('A GET reached for the database');
      };
      const asked = await handleConfirm(
        context('GET', { [TOKEN_FIELD]: link.token }),
        services(never),
        { bucket: confirmBucket(), log: SILENT },
      );
      expect(asked).toEqual({ view: 'ask', status: 200, token: link.token });
      expect(await confirmedAt(link.id)).toBeNull();
      expect(await handleConfirm(context('GET', {}), services(never))).toEqual({
        view: 'incomplete',
        status: 400,
      });
      expect(
        await handleConfirm(context('GET', { [TOKEN_FIELD]: 'short' }), services(never)),
      ).toMatchObject({
        view: 'incomplete',
        status: 400,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'POST takes the token from the body and returns 200, 410, 404 and 400 by state',
    async () => {
      const bucket = confirmBucket();
      const ok = await pending('post@example.org');
      const late = await pending('late@example.org', '-1 minute');
      const run = (fields: Record<string, string>) =>
        handleConfirm(context('POST', fields), services(), { bucket, log: SILENT });
      expect(await run({ [TOKEN_FIELD]: ok.token })).toEqual({ view: 'confirmed', status: 200 });
      expect(await confirmedAt(ok.id)).not.toBeNull();
      expect(await run({ [TOKEN_FIELD]: ok.token })).toEqual({ view: 'unknown', status: 404 });
      expect(await run({ [TOKEN_FIELD]: late.token })).toEqual({ view: 'expired', status: 410 });
      expect(await confirmedAt(late.id)).toBeNull();
      expect(await run({ [TOKEN_FIELD]: randomBytes(32).toString('base64url') })).toEqual({
        view: 'unknown',
        status: 404,
      });
      expect(await run({})).toEqual({ view: 'incomplete', status: 400 });
      expect(await run({ [TOKEN_FIELD]: 'not-a-token' })).toEqual({
        view: 'incomplete',
        status: 400,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a token in the address of a POST is not read: the body alone carries it',
    async () => {
      const link = await pending('query@example.org');
      const url = new URL(
        `https://app.example.org/newsletter/confirm?${TOKEN_FIELD}=${link.token}`,
      );
      const state = await handleConfirm(
        {
          clientAddress: '192.0.2.11',
          url,
          request: new Request(url, {
            method: 'POST',
            headers: { 'Content-Type': FORM },
            body: '',
          }),
        },
        services(),
        { bucket: confirmBucket(), log: SILENT },
      );
      expect(state.status).toBe(400);
      expect(await confirmedAt(link.id)).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'a bucket of 20 an hour per address: the 21st post is 429 with a wait, another address is not',
    async () => {
      let clock = 0;
      const bucket = confirmBucket(() => clock);
      const unknownToken = randomBytes(32).toString('base64url');
      const post = (peer: string) =>
        handleConfirm(context('POST', { [TOKEN_FIELD]: unknownToken }, peer), services(), {
          bucket,
          log: SILENT,
        });
      for (let index = 0; index < 20; index += 1) {
        expect((await post('192.0.2.20')).status).toBe(404);
      }
      const refused = await post('192.0.2.20');
      expect(refused).toMatchObject({ view: 'limit', status: 429 });
      expect(refused.status === 429 ? refused.retryAfter : 0).toBeGreaterThanOrEqual(1);
      expect((await post('192.0.2.21')).status).toBe(404);
      // 20 an hour: one more comes back after three minutes.
      clock += 3 * 60_000 + 1000;
      expect((await post('192.0.2.20')).status).toBe(404);
      expect((await post('192.0.2.20')).status).toBe(429);
    },
    LONG_TIMEOUT,
  );

  test('the database failing is 503', async () => {
    const link = await pending('down@example.org');
    const state = await handleConfirm(
      context('POST', { [TOKEN_FIELD]: link.token }, '192.0.2.30'),
      services(() => {
        throw new Error('The pool is down');
      }),
      { bucket: confirmBucket(), log: SILENT },
    );
    expect(state).toEqual({ view: 'unavailable', status: 503 });
  });
});

describe('P1-S4: a post to the views page', () => {
  async function director(): Promise<Awaited<ReturnType<typeof loadActor>>> {
    const person = await adminValue<string>(
      `insert into person (given_name, family_name, source, locale)
       values ('Dana', 'Example', 'staff', 'en') returning id::text as value`,
    );
    await adminValue<string>(
      `insert into role_assignment (person_id, role, scope_type, active)
       values ($1, 'director', 'org', true) returning id::text as value`,
      [person],
    );
    return withClient(database.urls.app, (client) =>
      loadActor(client, person, { secondFactor: true }),
    );
  }

  test(
    'each post names its action: save, change and remove are done, anything else is an unknown action',
    async () => {
      const actor = await director();
      if (actor === undefined) throw new Error('The test person has no actor');
      const form = (fields: Record<string, string>) => new URLSearchParams(fields);
      expect(
        await performViewAction(
          pool,
          actor,
          form({ action: 'save', name: 'Example open', view: 'status=submitted' }),
        ),
      ).toBe('save');
      const id = await adminValue<string>(
        `select id::text as value from saved_view where name = 'Example open'`,
      );
      expect(
        await performViewAction(
          pool,
          actor,
          form({ action: 'change', id, name: 'Example renamed', shared: 'on' }),
        ),
      ).toBe('change');
      expect(
        await adminValue<boolean>(`select shared as value from saved_view where id = $1`, [id]),
      ).toBe(true);
      expect(await performViewAction(pool, actor, form({ action: 'remove', id }))).toBe('remove');
      expect(await adminValue<number>(`select count(*)::integer as value from saved_view`)).toBe(0);
      for (const fields of [
        {},
        { action: '' },
        { action: 'delete', id },
        { name: 'Example no action' },
      ]) {
        let caught: unknown;
        try {
          await performViewAction(pool, actor, form(fields));
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(UnknownAction);
      }
      expect(await adminValue<number>(`select count(*)::integer as value from saved_view`)).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test('the refusals are 404 for not_found, 409 for taken and limit, 422 for the rest', () => {
    const where = { requestId: 'test', page: 'applications.views' };
    const status = (reason: ConstructorParameters<typeof ViewError>[0]) =>
      viewsRefusalOf(new ViewError(reason), where);
    expect(status('not_found')).toMatchObject({
      kind: 'refused',
      reason: 'not_found',
      status: 404,
    });
    expect(status('taken')).toMatchObject({ kind: 'refused', status: 409 });
    expect(status('limit')).toMatchObject({ kind: 'refused', status: 409 });
    expect(status('name')).toMatchObject({ kind: 'refused', status: 422 });
    expect(status('query')).toMatchObject({ kind: 'refused', status: 422 });
  });
});
