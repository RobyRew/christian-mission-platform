/**
 * A message to many from its first post to what became of it (docs/slices/P1-22.md, 3.7), with the loaders and the posts
 * of its pages on a migrated and seeded database, as `app_rw`: a new one is a draft with its readers, it leaves by the
 * answer of its question alone and is then read in Sent, one in the app is for a team, and whoever sends in one region
 * finds no message of the others. What the database itself keeps from whom is in packages/db/test/messages-sent.integration.test.ts.
 */
import type { Actor } from '@platform/core/access/authorize';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import { CampaignError } from '@platform/email/campaigns/errors';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import {
  askAnnouncement,
  type Asked,
  type Done,
  performAnnouncementAction,
  performCampaignAction,
  performCampaignsAction,
} from '../src/components/campaigns/actions.ts';
import { loadCompose, loadSentList, loadSentMessage } from '../src/components/campaigns/load.ts';
import { getsIt } from '../src/components/campaigns/readers.ts';
import { asStaff } from '../src/staff.ts';

const LONG_TIMEOUT = 240_000;

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const SETTINGS = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};

let database: MigratedDatabase;
let pool: pg.Pool;

const holds = (role: 'director' | 'regional_coordinator', scope: unknown): Actor =>
  ({
    person: SAM,
    secondFactor: true,
    assignments: [{ role, staff: true, scope, grants: ROLE_GRANTS[role] }],
  }) as Actor;
const director = holds('director', { type: 'org' });

const form = (entries: [string, string][]): URLSearchParams => new URLSearchParams(entries);
const WORDS: [string, string][] = [
  ['season', SEASON],
  ['language', 'en'],
  ['subject.en', 'What to bring to {season.name}'],
  ['body.en', 'Hello {name},\r\n\r\nBring a pen.'],
];
const first = (more: [string, string][] = []): Promise<Done | Asked> =>
  asStaff(pool, director, 'campaigns.send', (client) =>
    performCampaignsAction(client, {
      form: form([['action', 'save'], ['whom', 'season'], ['how', 'email'], ...WORDS, ...more]),
      settings: SETTINGS,
      locale: 'en',
    }),
  );
const answer = (id: string, entries: [string, string][]): Promise<Done | Asked> =>
  asStaff(pool, director, 'campaigns.send', (client) =>
    performCampaignAction(client, { id, form: form(entries), settings: SETTINGS, locale: 'en' }),
  );
const compose = (actor: Actor, id?: string): ReturnType<typeof loadCompose> =>
  loadCompose(pool, actor, { id, season: SEASON, language: 'en', at: 0, settings: SETTINGS });
const idOf = ({ path }: Done | Asked): string => path.split('/').at(-1) ?? '';

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('a message by email', () => {
  test(
    'is a draft from its first post, named by its subject, with its readers and one of them in it',
    async () => {
      const blank = await compose(director);
      expect(blank.ways).toEqual(['email', 'app']);
      expect(blank.members).toEqual([]);
      const accepted = blank.counts?.statuses.get('accepted') ?? 0;
      expect(accepted).toBeGreaterThan(0);

      const id = idOf(await first());
      const page = await compose(director, id);
      expect(page.campaign).toMatchObject({ state: 'draft', season: SEASON, version: 2 });
      expect(page.campaign?.name).toBe(`What to bring to ${page.season?.name['en'] ?? ''}`);
      expect(page.written.whom).toBe('season');
      // The number on the chip is the number of people the draft goes to.
      expect(page.members).toHaveLength(accepted);
      const reader = page.previews.find((preview) => preview.reader !== undefined);
      expect(reader?.message?.paragraphs[0]).toBe(`Hello ${reader?.reader?.givenName ?? ''},`);
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves by the answer that names as many as it reaches, and is then read and not written',
    async () => {
      const id = idOf(await first());
      const { members } = await compose(director, id);
      const reaches = String(members.filter(getsIt).length);
      const schedule: [string, string][] = [
        ['action', 'schedule'],
        ['expected', '2'],
      ];
      expect(await answer(id, schedule)).toMatchObject({ query: { ask: 'send' } });
      expect((await compose(director, id)).campaign?.state).toBe('draft');
      const yes: [string, string][] = [...schedule, ['confirm', 'yes'], ['when', 'now']];
      await expect(answer(id, [...yes, ['reaches', '0']])).rejects.toMatchObject({ code: 'stale' });
      expect((await compose(director, id)).campaign?.state).toBe('draft');
      expect(await answer(id, [...yes, ['reaches', reaches]])).toEqual({
        done: 'send',
        path: `/messages/sent/${id}`,
      });

      expect((await compose(director, id)).campaign?.state).not.toBe('draft');
      const sent = await loadSentMessage(pool, director, id, SETTINGS);
      if (sent.way !== 'email') throw new Error('The message is one in the app');
      expect(sent.sender).not.toBeNull();
      expect(sent.results).toHaveLength(members.length);
      // Whoever does not get it stands there with the reason, the others wait for their email.
      expect(sent.results.filter((each) => each.outcome === 'skipped')).toHaveLength(
        members.length - Number(reaches),
      );
      expect(sent.messages.map((each) => each.locale)).toEqual(['en']);
      expect((await loadSentList(pool, director)).campaigns.map((each) => each.id)).toContain(id);
    },
    LONG_TIMEOUT,
  );

  test(
    'of a season or of another region is not there for whoever sends in one region alone',
    async () => {
      const id = idOf(await first());
      const region = await withClient(database.urls.admin, async (client) => {
        const { rows } = await client.query<{ id: string }>('select id from region limit 1');
        return rows[0]?.id ?? '';
      });
      const coordinator = holds('regional_coordinator', { type: 'region', id: region });
      for (const read of [
        () => compose(coordinator, id),
        () => loadSentMessage(pool, coordinator, id, SETTINGS),
      ]) {
        await expect(read()).rejects.toBeInstanceOf(CampaignError);
      }
      const { campaigns, announcements } = await loadSentList(pool, coordinator);
      expect(campaigns.every((each) => each.region === region)).toBe(true);
      expect(announcements).toEqual([]);
      const page = await compose(coordinator);
      expect(page.ways).toEqual(['email']);
      expect(page.written.region).toBe(region);
      expect(page.within.map((each) => each.id)).toEqual([region]);
      expect(page.regions).toEqual([]);
      expect(page.counts).toBeDefined();
    },
    LONG_TIMEOUT,
  );
});

describe('whoever sends in several regions', () => {
  test(
    'writes to any of them, and to no other',
    async () => {
      const regions = await withClient(database.urls.admin, async (client) => {
        const { rows } = await client.query<{ id: string }>(
          'select id::text as id from region order by position, key limit 3',
        );
        return rows.map(({ id }) => id);
      });
      const [one = '', two = '', other = ''] = regions;
      expect(other).not.toBe('');
      const [assignment] = holds('regional_coordinator', { type: 'region', id: one }).assignments;
      if (assignment === undefined) throw new Error('The coordinator holds no role');
      const both: Actor = {
        ...director,
        assignments: [assignment, { ...assignment, scope: { type: 'region', id: two } } as never],
      };
      const page = await compose(both);
      expect(page.within.map((each) => each.id)).toEqual([one, two]);
      // The numbers of one region would stand beside the choice of another.
      expect(page.counts).toBeUndefined();
      const write = (region: string): Promise<Done | Asked> =>
        asStaff(pool, both, 'campaigns.send', (client) =>
          performCampaignsAction(client, {
            form: form([
              ['action', 'save'],
              ['whom', 'season'],
              ['how', 'email'],
              ['region', region],
              ...WORDS,
            ]),
            settings: SETTINGS,
            locale: 'en',
          }),
        );
      for (const region of [one, two]) {
        const draft = await compose(both, idOf(await write(region)));
        expect(draft.written.region).toBe(region);
      }
      for (const region of [other, '']) {
        await expect(write(region)).rejects.toMatchObject({ code: 'out_of_reach' });
      }
      // The office reads which region a draft of theirs is held to, and changes nothing by reading it.
      const read = await compose(director, idOf(await write(two)));
      expect(read.within.map((each) => each.id)).toEqual([two]);
      expect((await loadSentList(pool, director)).regions.get(two)).toBeDefined();
    },
    LONG_TIMEOUT,
  );
});

describe('a message in the app', () => {
  test(
    'for a team is asked about, written once, and read in Sent with its team',
    async () => {
      const typed = form([
        ['action', 'write'],
        ['whom', 'teams'],
        ['teams', NORTH],
        ['how', 'app'],
        ['language', 'en'],
        ['subject.en', 'The bus leaves at eight'],
        ['body.en', 'From the school gate.'],
      ]);
      const write = <T>(work: Parameters<typeof asStaff<T>>[3]): Promise<T> =>
        asStaff(pool, director, 'announcements.write', work);
      const question = await write((client) =>
        askAnnouncement(client, { season: SEASON, form: typed }),
      );
      expect(question).toMatchObject({ teams: true, email: false, missing: ['ro', 'es'] });
      typed.set('after', question.reach.after);
      const perform = (): Promise<Done> =>
        write((client) =>
          performAnnouncementAction(client, {
            season: SEASON,
            form: typed,
            href: 'https://app.example.org/',
            settings: SETTINGS,
          }),
        );
      const done = await perform();
      expect(done.done).toBe('write');
      const sent = await loadSentMessage(pool, director, idOf(done), SETTINGS);
      expect(sent).toMatchObject({ way: 'app', archived: false, announcement: { teams: [NORTH] } });
      const { announcements, teams } = await loadSentList(pool, director);
      expect(announcements.map((each) => each.id)).toContain(idOf(done));
      expect(teams.get(NORTH)).toBeTruthy();
      // The same question answered twice writes nothing more: the second press leads to the first message.
      expect(await perform()).toEqual(done);
      expect((await loadSentList(pool, director)).announcements).toHaveLength(announcements.length);
    },
    LONG_TIMEOUT,
  );
});
