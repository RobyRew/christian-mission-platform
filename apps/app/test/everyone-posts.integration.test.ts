/**
 * All people from the pages down to a migrated database (docs/slices/P1-23.md, sections 4 and 7;
 * src/components/people/directory): the list a reader opens and the words of a search in its address, the invitations of
 * the ticked rows, the message begun to them, and the file of the export. What the database says of each is in
 * packages/apply/test/everyone.integration.test.ts. The applications are written with the helpers of
 * packages/apply/test. Every name is invented.
 */
import { createPool } from '@platform/db/client';
import { getCampaign } from '@platform/email/campaigns/campaigns';
import { translator } from '@platform/i18n';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  accessDuring,
  actorNow,
  type Places,
  seasonIn,
  seedApplication,
  seedRegions,
  seedStaff,
  type StaffSeason,
} from '../../../packages/apply/test/staff-support.ts';
import {
  adminCount,
  adminRow,
  adminRows,
  dayIn,
  insertDefinition,
  LONG_TIMEOUT,
  makeWorld,
  standardQuestions,
  type World,
  ZONE,
} from '../../../packages/apply/test/support.ts';
import { makeFile, readExportPost } from '../src/components/people/directory/export.ts';
import { sealFind } from '../src/components/people/directory/find.ts';
import { beginMessage, inviteAll } from '../src/components/people/directory/invite.ts';
import { type EveryoneScreen, readScreen } from '../src/components/people/directory/load.ts';
import { teamOf } from '../src/components/people/directory/words.ts';
import { type AppSettings, loadSettings } from '../src/settings.ts';
import { asStaff } from '../src/staff.ts';

let world: World;
let pool: pg.Pool;
let settings: AppSettings;
let places: Places;
let season: StaffSeason;
/** Applied to no season that stands, and came to the one before. */
let mara: string;
let ines: string;
let oana: string;
const staff = new Map<string, string>();

const locals = (): App.Locals =>
  ({
    requestId: 'req-example',
    settings,
    services: () => ({ pool }),
  }) as unknown as App.Locals;

const actorOf = (reader: string) => actorNow(world, staff.get(reader) ?? '');

async function open(reader: string, query = ''): Promise<EveryoneScreen> {
  return readScreen({
    locals: locals(),
    actor: await actorOf(reader),
    url: new URL(`/everyone${query}`, 'https://app.example.org'),
  });
}

const namesOf = ({ page }: EveryoneScreen): string[] =>
  page.rows.map((row) => (row.kind === 'person' ? row.givenName : row.address));

/** The season of the year before, over and archived. */
async function seasonBefore(): Promise<StaffSeason> {
  const startsOn = await dayIn(world, ZONE, -300);
  const { id } = await adminRow<{ id: string }>(
    world,
    `insert into season (slug, name, kind, time_zone, state, starts_on, ends_on,
                         registration_opens_on, registration_closes_on)
     values ('example-before', '{"en": "Example Before"}', 'mission', $1, 'archived',
             $2::date, $2::date + 10, $2::date - 90, $2::date - 9)
     returning id::text as id`,
    [ZONE, startsOn],
  );
  return { id, startsOn, definition: await insertDefinition(world, id, 1, standardQuestions()) };
}

beforeAll(async () => {
  world = await makeWorld();
  pool = createPool(world.database.urls.app, 4);
  settings = loadSettings({
    APP_ORIGIN: 'https://app.example.org',
    APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
    IDP_ENDPOINT: 'https://id.example.org',
    IDP_APP_ID: 'example-app-id',
    IDP_APP_SECRET: 'example-app-secret-0001',
    IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
    IDP_READER_APP_ID: 'example-reader-id',
    IDP_READER_APP_SECRET: 'example-reader-secret-0001',
    WEB_ORIGIN: 'https://example.org',
    DATABASE_APP_URL: world.database.urls.app,
    ORG_NAME: 'Example Mission',
  });
  places = await seedRegions(world);
  season = await seasonIn(world, 'registration_open', 'Example Season');
  const before = await seasonBefore();
  staff.set('director', await seedStaff(world, [{ role: 'director' }], { givenName: 'Zoe' }));
  staff.set(
    'regional',
    await seedStaff(world, [{ role: 'regional_coordinator', region: places.regionA }]),
  );
  const add = async (
    givenName: string,
    of: StaffSeason,
    status: 'accepted' | 'submitted',
  ): Promise<string> =>
    (await seedApplication(world, { season: of, status, givenName, familyName: 'Exemplu' })).person;
  mara = await add('Mara', before, 'accepted');
  ines = await add('Ines', season, 'accepted');
  oana = await add('Oana', season, 'submitted');
  await adminRows(
    world,
    `with place as (insert into location (name) values ('Example Hill') returning id),
          made as (insert into team (season_id, location_id, name) select $1, id, 'Example Hill' from place returning id)
     insert into team_member (team_id, season_id, person_id) select id, $1, $2 from made`,
    [season.id, ines],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await world.database.drop();
}, LONG_TIMEOUT);

describe('the list', () => {
  test('is everybody over the years, with the season an invitation is to', async () => {
    const screen = await open('director');
    expect(namesOf(screen)).toEqual(expect.arrayContaining(['Ines', 'Mara', 'Oana']));
    expect(screen.now?.id).toBe(season.id);
    expect(screen.invites?.id).toBe(season.id);
    expect(screen.rights).toEqual({
      invite: true,
      write: true,
      export: true,
      teams: true,
      roles: true,
    });
  });

  test('knows of a team that is not told yet that somebody is placed, and nothing more', async () => {
    const screen = await open('director');
    const row = screen.page.rows.find(({ id }) => id === ines);
    if (row?.kind !== 'person') throw new Error('Ines is not there');
    expect(teamOf(row, screen)).toBe('placed');
    expect(JSON.stringify([...(screen.teams ?? [])])).not.toContain('Example Hill');
  });

  test('opens the words of the reader who searched, and for a colleague is the list without them', async () => {
    const find = sealFind(settings.sessionSecret, staff.get('director') ?? '', 'mara exemplu');
    const mine = await open('director', `?find=${find}`);
    expect([mine.search, namesOf(mine)]).toEqual(['mara exemplu', ['Mara']]);
    const other = await seedStaff(world, [{ role: 'director' }], { givenName: 'Zina' });
    staff.set('other', other);
    const theirs = await open('other', `?find=${find}`);
    expect([theirs.search, theirs.asked.find]).toEqual(['', undefined]);
    expect(theirs.page.total).toBeGreaterThan(1);
  });

  test('is read by nobody whose reach is one region', async () => {
    await expect(open('regional')).rejects.toThrow();
  });
});

describe('the invitations of the ticked rows', () => {
  const person = (id: string) => ({ kind: 'person', id }) as const;
  const written = (id: string): Promise<number> =>
    adminCount(
      world,
      `select count(*)::int as n from season_invitation where person_id = $1 and season_id = $2`,
      [id, season.id],
    );
  const mails = (): Promise<number> =>
    adminCount(world, `select count(*)::int as n from email_outbox`);

  test('go to whoever may be invited, once, and say of the others why not', async () => {
    const actor = await actorOf('director');
    const entries = [person(mara), person(oana)];
    const before = await mails();
    const first = await inviteAll(pool, actor, settings, { season: season.id, entries });
    expect(first).toEqual({ sent: 1, left: [{ entry: person(oana), reason: 'applied' }] });
    const again = await inviteAll(pool, actor, settings, { season: season.id, entries });
    expect(again.sent).toBe(0);
    expect(again.left.map(({ reason }) => reason)).toEqual(['invited', 'applied']);
    expect([await written(mara), await written(oana)]).toEqual([1, 0]);
    expect((await mails()) - before).toBe(1);
  });
});

describe('a message to the ticked rows', () => {
  test('is a draft of no season to those people, which its page opens', async () => {
    const actor = await actorOf('director');
    const id = await beginMessage(pool, actor, { people: [mara, ines], name: 'No subject' });
    const draft = await asStaff(pool, actor, 'campaigns.send', (client) => getCampaign(client, id));
    expect(draft).toMatchObject({ id, state: 'draft', season: null });
    expect([...(draft?.audience.people ?? [])].sort()).toEqual([mara, ines].sort());
  });
});

describe('the file of the ticked rows', () => {
  test('holds who they are and where they stand, no team that is a secret, and is recorded', async () => {
    const actor = await actorOf('director');
    const { seasons } = await open('director');
    const post = readExportPost(
      new URLSearchParams([
        ['item', mara],
        ['item', ines],
        ['item', `mail:${oana}`],
        ['format', 'csv'],
      ]),
    );
    const made: Awaited<ReturnType<typeof makeFile>>[] = [];
    const records = await accessDuring(world, async () => {
      made.push(
        await makeFile(pool, actor, {
          post,
          seasons,
          locale: 'en',
          t: translator('en'),
          now: new Date('2027-05-07T09:00:00Z'),
        }),
      );
    });
    const text = Buffer.from(made[0]?.bytes ?? []).toString('utf8');
    expect(made[0]?.rows).toBe(2);
    expect(text).toContain('Mara');
    expect(text).toContain('Ines');
    expect(text).not.toContain('Oana');
    expect(text).not.toContain('Example Hill');
    expect(records).toContainEqual(
      expect.objectContaining({ kind: 'export', subject: 'person', row_count: 2 }),
    );
  });
});

test('the row an invitation leaves names a person and no address', async () => {
  const row = await adminRow<Record<string, unknown>>(
    world,
    `select * from season_invitation where person_id = $1`,
    [mara],
  );
  expect(JSON.stringify(row)).not.toContain('@');
});
