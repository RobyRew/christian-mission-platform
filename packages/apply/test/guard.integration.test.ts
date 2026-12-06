/**
 * Acceptance test 18 of docs/slices/P1-12.md (decisions 4 and 23; "As built: the migrations", 6): the
 * trigger `application_guard`. No role changes `id`, `season_id` or `person_id`; the applicant's own context
 * cannot move the application to `in_review`, to `accepted` or back to `draft`, nor change the answers once
 * review has started; a version not raised by one is refused; `accepted` while `minor` without the
 * guardian's consent is refused for `app_rw`, for the owner and for a superuser, and a minor's application
 * is never inserted as accepted, by a superuser with no context either (ruling 16, `0024`).
 *
 * The staff policies that let `app_rw` and the owner update an application are P1-13's. So that the
 * trigger is what answers for those two roles, this file's database gains two policies of its own: one
 * for `app_rw` in a context made for `applications.decide`, one for the owner. They are named `guard_test_*`
 * and live only in the database this file makes and drops.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import {
  CHECK_VIOLATION,
  INSUFFICIENT_PRIVILEGE,
  LONG_TIMEOUT,
  type World,
  adminRow,
  asAdmin,
  asApp,
  asOwner,
  databaseRefusalOf,
  insertApplication,
  madeFor,
  makeWorld,
  markSubmitted,
  openSeason,
  seedPerson,
  yearsBefore,
} from './support.ts';

let world: World;
let season: { id: string; startsOn: string; definition: string };

beforeAll(async () => {
  world = await makeWorld();
  season = await openSeason(world);
  await asAdmin(world, async (client) => {
    await client.query(
      `create policy guard_test_decide_select on application for select to app_rw
         using (ctx_purpose() = 'applications.decide')`,
    );
    await client.query(
      `create policy guard_test_decide_update on application for update to app_rw
         using (ctx_purpose() = 'applications.decide') with check (ctx_purpose() = 'applications.decide')`,
    );
    await client.query(
      `create policy guard_test_owner_update on application for update to migrator using (true) with check (true)`,
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

const GUARD = 'application_guard';

interface Row extends Record<string, unknown> {
  id: string;
  season_id: string;
  person_id: string;
  status: string;
  version: number;
  core: Record<string, unknown>;
  minor: boolean;
}

function rowOf(id: string): Promise<Row> {
  return adminRow<Row>(
    world,
    'select id, season_id, person_id, status, version, core, minor from application where id = $1',
    [id],
  );
}

/** An application put in through the superuser, sent when asked; an adult unless `minor`. */
async function application(
  options: { minor?: boolean; sent?: boolean } = {},
): Promise<{ id: string; person: string }> {
  const person = await seedPerson(world);
  const birthDate = await yearsBefore(world, season.startsOn, options.minor === true ? 15 : 30);
  const id = await insertApplication(world, {
    season: season.id,
    person,
    definition: season.definition,
    core: { givenName: 'Ana', familyName: 'Example', birthDate, city: 'Satul Exemplu' },
  });
  if (options.sent !== false) await markSubmitted(world, id);
  return { id, person };
}

/** Moves an application through the superuser, with no context: the moves staff make. */
async function moveAsAdmin(id: string, status: string): Promise<void> {
  await asAdmin(world, async (client) => {
    const result = await client.query(
      `update application
          set status = $2, version = version + 1,
              withdrawn_at = case when $2 = 'withdrawn' then now() end
        where id = $1`,
      [id, status],
    );
    expect(result.rowCount).toBe(1);
  });
}

/** Runs `work` on a connection of the owner, `migrator`, with no context. */
function asMigrator<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(world.database.urls.migrator, work);
}

/** The context of staff who decide applications in the season: a person other than the applicant. */
function decider(): ReturnType<typeof madeFor> {
  return madeFor(world.staff, 'applications.decide', [season.id]);
}

/** The guardian's consent as a link writes it: both required kinds given. */
async function giveGuardianConsent(id: string, person: string): Promise<void> {
  await asAdmin(world, async (client) => {
    for (const kind of ['guardian_processing', 'guardian_rules']) {
      await client.query(
        `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by)
         values ($1, $2, $3, $4, 'en', true, 'guardian')`,
        [person, id, kind, `text:consent.${kind}@0123456789abcdef`],
      );
    }
  });
}

const ACCEPT = `update application set status = 'accepted', version = version + 1 where id = $1`;

describe('test 18: what an application is never changes', () => {
  test.each(['id', 'season_id', 'person_id'] as const)(
    "app_rw in the person's own context holds no right to change %s",
    async (column) => {
      const { id, person } = await application();
      const other =
        column === 'person_id'
          ? await seedPerson(world)
          : column === 'season_id'
            ? (await openSeason(world)).id
            : randomUUID();
      const before = await rowOf(id);

      const refusal = await databaseRefusalOf(
        asOwner(world, person, (client) =>
          client.query(
            `update application set ${column} = $2, version = version + 1 where id = $1`,
            [id, other],
          ),
        ),
      );

      expect(refusal.code).toBe(INSUFFICIENT_PRIVILEGE);
      expect(await rowOf(id)).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test.each([
    ['the owner', 'migrator'],
    ['a superuser', 'admin'],
  ] as const)(
    '%s is refused by the guard on id, season_id and person_id',
    async (_name, role) => {
      const { id } = await application();
      const otherPerson = await seedPerson(world);
      const otherSeason = await openSeason(world);
      const before = await rowOf(id);
      const run = <T>(work: (client: Client) => Promise<T>): Promise<T> =>
        role === 'migrator' ? asMigrator(work) : asAdmin(world, work);

      for (const [column, value] of [
        ['id', randomUUID()],
        ['season_id', otherSeason.id],
        ['person_id', otherPerson],
      ] as const) {
        const refusal = await databaseRefusalOf(
          run((client) =>
            client.query(
              `update application set ${column} = $2, version = version + 1 where id = $1`,
              [id, value],
            ),
          ),
        );
        expect([column, refusal.code, refusal.constraint]).toEqual([
          column,
          CHECK_VIOLATION,
          GUARD,
        ]);
      }
      expect(await rowOf(id)).toEqual(before);

      // The positive control: the same role changes an answer of the same row.
      await run((client) =>
        client.query(
          `update application set core = core || '{"city": "Orasul Exemplu"}', version = version + 1 where id = $1`,
          [id],
        ),
      );
      expect((await rowOf(id)).core['city']).toBe('Orasul Exemplu');
    },
    LONG_TIMEOUT,
  );
});

describe("test 18: the applicant's own context", () => {
  test.each(['in_review', 'accepted', 'waitlisted', 'declined'] as const)(
    'cannot move a sent application to %s',
    async (status) => {
      const { id, person } = await application();
      const before = await rowOf(id);

      const refusal = await databaseRefusalOf(
        asOwner(world, person, (client) =>
          client.query(`update application set status = $2, version = version + 1 where id = $1`, [
            id,
            status,
          ]),
        ),
      );

      expect([refusal.code, refusal.constraint]).toEqual([CHECK_VIOLATION, GUARD]);
      expect(await rowOf(id)).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'cannot move a sent application back to draft',
    async () => {
      const { id, person } = await application();
      const before = await rowOf(id);

      const refusal = await databaseRefusalOf(
        asOwner(world, person, (client) =>
          client.query(
            `update application
                set status = 'draft', submitted_at = null, idempotency_key = null, version = version + 1
              where id = $1`,
            [id],
          ),
        ),
      );

      expect([refusal.code, refusal.constraint]).toEqual([CHECK_VIOLATION, GUARD]);
      expect((await rowOf(id)).status).toBe('submitted');
      expect(await rowOf(id)).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'changes the answers while submitted, and not once in review',
    async () => {
      const { id, person } = await application();
      const edit = (city: string) =>
        asOwner(world, person, (client) =>
          client.query(
            `update application set core = core || jsonb_build_object('city', $2::text), version = version + 1
              where id = $1`,
            [id, city],
          ),
        );

      // The positive control: while submitted the person's own edit is taken.
      await edit('Orasul Exemplu');
      expect((await rowOf(id)).core['city']).toBe('Orasul Exemplu');

      await moveAsAdmin(id, 'in_review');
      const before = await rowOf(id);

      const refusal = await databaseRefusalOf(edit('Satul Departe'));
      expect([refusal.code, refusal.constraint]).toEqual([CHECK_VIOLATION, GUARD]);

      const step = await databaseRefusalOf(
        asOwner(world, person, (client) =>
          client.query(
            `update application set step = 'review', version = version + 1 where id = $1`,
            [id],
          ),
        ),
      );
      expect([step.code, step.constraint]).toEqual([CHECK_VIOLATION, GUARD]);
      expect(await rowOf(id)).toEqual(before);
    },
    LONG_TIMEOUT,
  );
});

describe('test 18: the version rises by one at every write', () => {
  test.each([
    ['the same version', 0],
    ['a version raised by two', 2],
  ] as const)(
    "%s is refused in the person's own context and for a superuser",
    async (_name, step) => {
      const { id, person } = await application({ sent: false });
      const before = await rowOf(id);
      const statement = `update application set core = core || '{"city": "Orasul Exemplu"}', version = version + $2::int
                          where id = $1`;

      const own = await databaseRefusalOf(
        asOwner(world, person, (client) => client.query(statement, [id, step])),
      );
      expect([own.code, own.constraint]).toEqual([CHECK_VIOLATION, GUARD]);
      const admin = await databaseRefusalOf(
        asAdmin(world, (client) => client.query(statement, [id, step])),
      );
      expect([admin.code, admin.constraint]).toEqual([CHECK_VIOLATION, GUARD]);
      expect(await rowOf(id)).toEqual(before);

      // The positive control: raised by one, the same write is taken.
      await asOwner(world, person, (client) => client.query(statement, [id, 1]));
      expect(await rowOf(id)).toMatchObject({ version: before.version + 1 });
    },
    LONG_TIMEOUT,
  );
});

describe("test 18: a minor is not accepted without the guardian's consent", () => {
  const ROLES = [
    ['app_rw in a context made for applications.decide', 'app'],
    ['the owner', 'migrator'],
    ['a superuser', 'admin'],
  ] as const;

  function runAs<T>(
    role: (typeof ROLES)[number][1],
    work: (client: Client) => Promise<T>,
  ): Promise<T> {
    if (role === 'app') return asApp(world, decider(), work);
    if (role === 'migrator') return asMigrator(work);
    return asAdmin(world, work);
  }

  test.each(ROLES)(
    'for %s: refused without the consent, taken once the consent is given',
    async (_name, role) => {
      const { id, person } = await application({ minor: true });
      const before = await rowOf(id);
      expect(before.minor).toBe(true);

      const refusal = await databaseRefusalOf(runAs(role, (client) => client.query(ACCEPT, [id])));

      expect([refusal.code, refusal.constraint]).toEqual([CHECK_VIOLATION, GUARD]);
      expect(await rowOf(id)).toEqual(before);

      // The positive control: the same move by the same role, once the guardian has consented.
      await giveGuardianConsent(id, person);
      const result = await runAs(role, (client) => client.query(ACCEPT, [id]));
      expect(result.rowCount).toBe(1);
      expect((await rowOf(id)).status).toBe('accepted');
    },
    LONG_TIMEOUT,
  );

  test.each(['guardian_processing', 'guardian_rules'] as const)(
    'a consent declined since is no consent: the latest answer to %s counts',
    async (kind) => {
      const { id, person } = await application({ minor: true });
      await giveGuardianConsent(id, person);
      await asAdmin(world, (client) =>
        client.query(
          `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by, created_at)
           values ($1, $2, $3, $4, 'en', false, 'guardian', now() + interval '1 second')`,
          [person, id, kind, `text:consent.${kind}@0123456789abcdef`],
        ),
      );

      const refusal = await databaseRefusalOf(
        asAdmin(world, (client) => client.query(ACCEPT, [id])),
      );

      expect([refusal.code, refusal.constraint]).toEqual([CHECK_VIOLATION, GUARD]);
      expect((await rowOf(id)).status).toBe('submitted');
    },
    LONG_TIMEOUT,
  );

  test(
    "a superuser with no context cannot insert a minor's application as accepted; an adult's is not refused by that rule (ruling 16)",
    async () => {
      const insertAccepted = async (years: number): Promise<{ id: string; minor: boolean }[]> => {
        const person = await seedPerson(world);
        const birthDate = await yearsBefore(world, season.startsOn, years);
        return asAdmin(world, async (client) => {
          const result = await client.query<{ id: string; minor: boolean }>(
            `insert into application (season_id, person_id, form_definition_id, core, status, submitted_at,
                                      idempotency_key)
             values ($1, $2, $3, $4::jsonb, 'accepted', now(), gen_random_uuid())
             returning id, minor`,
            [
              season.id,
              person,
              season.definition,
              JSON.stringify({ givenName: 'Ana', familyName: 'Example', birthDate }),
            ],
          );
          return result.rows;
        });
      };
      const count = async (): Promise<number> =>
        Number((await adminRow<{ n: string }>(world, `select count(*) as n from application`)).n);

      const before = await count();
      // Under 18 on the season's first day: 17 years before it, the same calendar day.
      const refusal = await databaseRefusalOf(insertAccepted(17));
      expect([refusal.code, refusal.constraint]).toEqual([CHECK_VIOLATION, GUARD]);
      expect(await count()).toBe(before);

      // The control: the same statement for an adult is taken, with the row an adult's.
      const [adult] = await insertAccepted(30);
      expect(adult?.minor).toBe(false);
      expect(await count()).toBe(before + 1);
    },
    LONG_TIMEOUT,
  );

  test(
    'an adult is accepted with no guardian at all',
    async () => {
      const { id } = await application();
      const result = await asAdmin(world, (client) => client.query(ACCEPT, [id]));
      expect(result.rowCount).toBe(1);
      expect((await rowOf(id)).status).toBe('accepted');
    },
    LONG_TIMEOUT,
  );
});
