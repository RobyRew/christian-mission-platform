/**
 * The season's plan saved at once, the cash its leaders carry, and the team that is closed with who received the cash
 * that came back (docs/slices/P1-22.md, 3.6 and "What the database has to learn", item 7; migration 0097). Asked as the
 * service asks it, as `app_rw` in a context, on a seeded database of its own; rows it starts from are written as the
 * superuser. Names are invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type ActorContext, withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { allocationField, type PlanChange, readBudget, savePlan } from '../src/finance/budget.ts';
import { FinanceError } from '../src/finance/errors.ts';
import {
  closeReconciliation,
  confirmReconciliation,
  listCashReceivers,
  readLedger,
  reviewReconciliation,
} from '../src/finance/reconciliation.ts';
import { readAuthorsAsked, readCarried } from '../src/finance/summary.ts';

const LONG_TIMEOUT = 90_000;

let database: MigratedDatabase;
let season: string;
let hill: string;
let river: string;
let kind: string;
let people: string[];

async function admin<T = unknown>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

/** People of the season without a team, and with no role that hands cash out, by what each is in this file. */
const PEOPLE = ['leader', 'planner', 'reviewer', 'closer', 'receiver'] as const;
function who(name: (typeof PEOPLE)[number]): string {
  const found = people[PEOPLE.indexOf(name)];
  if (found === undefined) throw new Error('No such person');
  return found;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  const [found] = await admin<{ season: string; hill: string; river: string; kind: string }>(
    `select s.id::text as season, h.id::text as hill, r.id::text as river,
            (select id::text from expense_category order by position limit 1) as kind
       from season s
       join team h on h.season_id = s.id and h.name = 'Example Hill'
       join lateral (select id from team where season_id = s.id and id <> h.id order by name limit 1) r on true
      where s.slug = 'summer-camps-2027'`,
  );
  if (found === undefined) throw new Error('The seed gives no season with two teams');
  ({ season, hill, river, kind } = found);
  people = (
    await admin<{ id: string }>(
      `select a.person_id::text as id from application a
        where a.season_id = $1 and a.status = 'accepted'
          and not exists (select from team_member m where m.season_id = $1 and m.person_id = a.person_id)
          and not exists (select from role_assignment r join role_permission p on p.role = r.role
                           where r.person_id = a.person_id and p.permission = 'advances.record')
        order by a.person_id limit $2`,
      [season, PEOPLE.length],
    )
  ).map((row) => row.id);
  if (people.length < PEOPLE.length) throw new Error('The seed gives too few free applicants');
  await admin(
    `insert into team_member (team_id, season_id, person_id, function, opened_at, opened_how)
     values ($1, $2, $3, 'leader', now(), 'pressed')`,
    [hill, season, who('leader')],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, season_id)
     values ($1, 'treasurer', 'season', $2)`,
    [who('receiver'), season],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

function holding(name: (typeof PEOPLE)[number], permissions: string[]): { actor: ActorContext } {
  return {
    actor: { person: who(name), permissions, regions: [], seasons: [], teams: [], conditions: [] },
  };
}

function asApp<T>(
  context: { actor: ActorContext },
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return withClient(database.urls.app, (client: Client) => withContext(client, context, work));
}

async function refusalOf(work: Promise<unknown>): Promise<[string, readonly string[]] | null> {
  try {
    await work;
    return null;
  } catch (error) {
    if (error instanceof FinanceError) return [error.code, error.fields ?? []];
    throw error;
  }
}

describe('savePlan writes the whole plan or nothing of it', () => {
  const planner = () => holding('planner', ['budgets.set']);
  const read = () => asApp(planner(), (client) => readBudget(client, season));
  const save = (plan: Partial<PlanChange>) =>
    asApp(planner(), (client) =>
      savePlan(client, {
        season,
        currency: 'USD',
        totalMinor: 100_000,
        note: null,
        reason: null,
        expected: null,
        allocations: [],
        lines: [],
        ...plan,
      }),
    );
  const sums = async (): Promise<Record<string, number>> => {
    const now = await read();
    return Object.fromEntries([
      ['total', now.budget?.totalMinor ?? 0],
      ...now.allocations.map((each) => [allocationField(each.team), each.amountMinor] as const),
      ...now.lines.map((each) => ['kind', each.amountMinor] as const),
    ]);
  };
  const HILL = () => allocationField(hill);
  const RIVER = () => allocationField(river);

  beforeEach(async () => {
    for (const table of ['budget_line', 'allocation', 'budget']) {
      await admin(`delete from ${table} where season_id = $1`, [season]);
    }
    await save({
      allocations: [
        { team: hill, amountMinor: 60_000, expected: null },
        { team: river, amountMinor: 30_000, expected: null },
        { team: null, amountMinor: null, expected: null },
      ],
      lines: [{ category: kind, amountMinor: 20_000, expected: null }],
    });
  });

  test('the first plan writes the season, the teams and the kinds, and an empty sum nothing', async () => {
    expect(await sums()).toEqual({
      total: 100_000,
      [HILL()]: 60_000,
      [RIVER()]: 30_000,
      kind: 20_000,
    });
  });

  test('what one team loses another may have, though the season’s sum falls too', async () => {
    // Written in the order of the form, the second team would pass the season's sum before the first gives anything up.
    await save({
      totalMinor: 90_000,
      expected: 1,
      allocations: [
        { team: river, amountMinor: 80_000, expected: 1 },
        { team: hill, amountMinor: 10_000, expected: 1 },
      ],
    });
    expect(await sums()).toMatchObject({
      total: 90_000,
      [HILL()]: 10_000,
      [RIVER()]: 80_000,
    });
  });

  test('more for the teams than the season has asks for the reason, writes nothing, and goes through with it', async () => {
    const before = await sums();
    const more: Partial<PlanChange> = {
      expected: 1,
      allocations: [
        { team: hill, amountMinor: 50_000, expected: 1 },
        { team: river, amountMinor: 70_000, expected: 1 },
      ],
    };
    expect(await refusalOf(save(more))).toEqual(['over_budget', ['reason']]);
    expect(await sums()).toEqual(before);
    await save({ ...more, reason: 'Example: a gift is on its way' });
    expect(await sums()).toMatchObject({ [HILL()]: 50_000, [RIVER()]: 70_000 });
  });

  test('a sum changed since it was read is stale, and the sums before it are not written either', async () => {
    const before = await sums();
    const refused = save({
      expected: 1,
      allocations: [
        { team: hill, amountMinor: 50_000, expected: 1 },
        { team: river, amountMinor: 40_000, expected: 7 },
      ],
    });
    expect(await refusalOf(refused)).toEqual(['stale', []]);
    expect(await sums()).toEqual(before);
  });

  test('a sum that says what is set already keeps who set it, and one that was set cannot be emptied', async () => {
    const [one] = (await read()).allocations.filter((each) => each.team === hill);
    // Read long ago, and still the same sum: nobody's work is undone.
    await save({
      expected: 1,
      note: 'Example: for the summer',
      allocations: [{ team: hill, amountMinor: 60_000, expected: 9 }],
    });
    const [other] = (await read()).allocations.filter((each) => each.team === hill);
    expect(other).toEqual(one);
    expect(
      await refusalOf(
        save({ expected: 2, allocations: [{ team: hill, amountMinor: null, expected: 1 }] }),
      ),
    ).toEqual(['invalid', [HILL()]]);
    // Read as not set, and set by somebody else meanwhile: it is that which is said, and not a fault in what was typed.
    expect(
      await refusalOf(
        save({ expected: 2, allocations: [{ team: hill, amountMinor: null, expected: null }] }),
      ),
    ).toEqual(['stale', []]);
  });

  test('a season out of reach has no plan to save, nor has a season a team of another', async () => {
    const before = await sums();
    const [elsewhere] = await admin<{ season: string; team: string }>(
      `with far as (
         insert into season (slug, name, time_zone)
         values ('example-far', '{"en": "Example Far Season"}', 'Europe/Chisinau') returning id
       )
       insert into team (season_id, location_id, name)
       select far.id, t.location_id, 'Example Far Hill' from far, team t where t.id = $1
       returning season_id::text as season, id::text as team`,
      [hill],
    );
    if (elsewhere === undefined) throw new Error('No other season was made');
    const of = (asked: string, seasons: string[]) =>
      asApp(
        { actor: { ...holding('planner', []).actor, seasons, purpose: 'budgets.set' } },
        (client) =>
          savePlan(client, {
            season: asked,
            currency: 'USD',
            totalMinor: 500_000,
            note: null,
            reason: null,
            expected: 1,
            allocations: [{ team: hill, amountMinor: 1, expected: 1 }],
            lines: [],
          }),
      );
    // One out of reach is answered as one that never was.
    const never = '5eed0009-0000-4000-8000-000000000099';
    const refused = await refusalOf(of(season, [elsewhere.season]));
    expect(refused).not.toBeNull();
    expect(refused).toEqual(await refusalOf(of(never, [elsewhere.season])));
    expect(
      (
        await refusalOf(
          save({
            expected: 1,
            allocations: [{ team: elsewhere.team, amountMinor: 100, expected: null }],
          }),
        )
      )?.[0],
    ).toBe('not_found');
    expect(await sums()).toEqual(before);
    // The same planner, in the season that is theirs, is let through.
    expect(await refusalOf(of(season, [season]))).toBeNull();
  });
});

describe('a team is closed with who received the cash that came back', () => {
  const DAY = '2026-07-20';

  async function expense(author: string, state: string, minor: number, paid: string) {
    const [row] = await admin<{ id: string }>(
      `insert into expense (season_id, team_id, author_id, state) values ($1, $2, $3, $4)
       returning id::text as id`,
      [season, hill, author, state],
    );
    await admin(
      `insert into expense_revision
         (expense_id, number, amount_minor, currency, spent_on, category_id, merchant, document, paid_from, note, written_by)
       values ($1, 1, $2, 'MDL', '2026-07-05', $3, 'Example Shop', 'fiscal_receipt', $4, null, $5)`,
      [row?.id, minor, kind, paid, author],
    );
    return row?.id;
  }

  const reads = () => holding('reviewer', ['money.view', 'expenses.review']);
  /** The seed's own teams carry cash too: only this file's is counted. */
  const carried = async () =>
    (await asApp(reads(), (client) => readCarried(client, season))).filter(
      (each) => each.team === hill,
    );

  beforeAll(async () => {
    await admin(
      `insert into cash_advance (season_id, team_id, leader_id, amount_minor, currency, handed_on, handed_by, confirmed_at, voided_at, voided_by)
       values ($1, $2, $3, 100000, 'MDL', '2026-07-01', $4, now(), null, null),
              ($1, $2, $3, 5000, 'EUR', '2026-07-01', $4, null, null, null),
              ($1, $2, $3, 70000, 'MDL', '2026-07-01', $4, null, now(), $4)`,
      [season, hill, who('leader'), who('receiver')],
    );
    await expense(who('leader'), 'accepted', 30_000, 'advance');
    await expense(who('leader'), 'rejected', 9000, 'advance');
    await expense(who('leader'), 'accepted', 2000, 'own');
  }, LONG_TIMEOUT);

  test('the leaders carry what was handed and not taken back, less what was paid from it and not rejected', async () => {
    const held = [
      { team: hill, money: { amountMinor: 5000, currency: 'EUR' } },
      { team: hill, money: { amountMinor: 70_000, currency: 'MDL' } },
    ];
    expect(await carried()).toEqual(held);
    // One not sent yet is in no other sum of the season, and its cash is with the leader still.
    const draft = await expense(who('leader'), 'draft', 8000, 'advance');
    expect(await carried()).toEqual(held);
    await admin(`update expense set state = 'submitted' where id = $1`, [draft]);
    expect((await carried())[1]?.money.amountMinor).toBe(62_000);
    await admin(`update expense set state = 'rejected' where id = $1`, [draft]);
  });

  test('says who has a question to answer or a draft to send', async () => {
    const asked = await expense(who('leader'), 'queried', 1000, 'advance');
    const waits = await asApp(reads(), (client) => readAuthorsAsked(client, season));
    expect(waits.filter((each) => each.team === hill)).toEqual([
      { team: hill, author: who('leader'), state: 'queried', count: 1 },
    ]);
    await admin(`update expense set state = 'rejected' where id = $1`, [asked]);
  });

  test('is closed only with the receiver and the day, keeps both, and carries nothing after it', async () => {
    await admin(
      `update cash_advance set confirmed_at = now() where team_id = $1 and confirmed_at is null and voided_at is null`,
      [hill],
    );
    await asApp(
      { actor: { person: who('leader'), permissions: [], regions: [], seasons: [], teams: [] } },
      (client) => confirmReconciliation(client, { team: hill, expected: null }),
    );
    const version = async (): Promise<number> => {
      const held = await asApp(reads(), (client) => readLedger(client, hill));
      return held.reconciliation?.version ?? 0;
    };
    const first = await version();
    await asApp(holding('reviewer', ['expenses.review']), (client) =>
      reviewReconciliation(client, { team: hill, expected: first, note: null }),
    );
    const expected = await version();
    const close = (cash: { by: string; on: string } | null) =>
      asApp(holding('closer', ['reconciliation.close']), (client) =>
        closeReconciliation(client, { team: hill, expected, cash }),
      );
    const receivers = await asApp(holding('closer', ['reconciliation.close']), (client) =>
      listCashReceivers(client, season),
    );
    expect(receivers.map((each) => each.id)).toContain(who('receiver'));
    expect(receivers.map((each) => each.id)).not.toContain(who('planner'));

    expect((await refusalOf(close(null)))?.[0]).toBe('invalid');
    expect(await refusalOf(close({ by: who('planner'), on: DAY }))).toEqual([
      'invalid',
      ['receivedBy'],
    ]);
    expect(await refusalOf(close({ by: who('receiver'), on: '2999-01-01' }))).toEqual([
      'invalid',
      ['receivedOn'],
    ]);
    expect(await carried()).toHaveLength(2);

    await close({ by: who('receiver'), on: DAY });
    const held = await asApp(reads(), (client) => readLedger(client, hill));
    expect(held.reconciliation).toMatchObject({
      state: 'closed',
      closedBy: who('closer'),
      cashReceivedBy: who('receiver'),
      cashReceivedOn: DAY,
    });
    expect(await carried()).toEqual([]);
    const [audit] = await admin<{ fields: string[] }>(
      `select fields from audit_event
        where action = 'team_reconciliation.close' and entity_id = $1`,
      [hill],
    );
    expect(audit?.fields).toEqual(['state', 'cash_received_by', 'cash_received_on']);
  });
});
