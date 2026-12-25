import { createLogger } from '@platform/core/log';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../../packages/db/src/client.ts';
import { SEED_SEASONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { loadCalendarPage } from '../src/calendar.ts';
import { contentReader } from '../src/content.ts';
import { seasonReader } from '../src/season.ts';

// docs/slices/P1-S2.md, acceptance test 11: the seasons the key dates list, read as `web_ro` on a seeded
// database of the test's own, which holds besides the seeded seasons one that is announced, one in draft
// and one archived, written by the superuser.

const LONG_TIMEOUT = 60_000;

const [SEEDED] = SEED_SEASONS;

/** The days of a season as the superuser writes them and reads them back. */
interface DayRow {
  slug: string;
  registration_opens_on: string | null;
  registration_closes_on: string | null;
  training_day: string | null;
  starts_on: string | null;
  ends_on: string | null;
  evaluation_day: string | null;
  /** What the season promises (docs/slices/P1-22.md, P-297): the seeded one alone names them. */
  answers_on: string | null;
  contribution_due_on: string | null;
  travel_due_on: string | null;
}

const ANNOUNCED = 'example-autumn-2027';
const DRAFT = 'example-spring-2028';
const ARCHIVED = 'example-winter-2026';

let database: MigratedDatabase;
/** The rows of the seasons, by slug. */
let rows: Map<string, DayRow>;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  rows = await withClient(database.urls.admin, async (client) => {
    // The announced season starts before the featured one, so its place comes from the featured mark.
    for (const [slug, name, state, days] of [
      [
        ANNOUNCED,
        { en: 'Example Early Season', ro: 'Sezon exemplu' },
        'announced',
        ['2027-02-01', null, '2027-06-05', '2027-06-05', '2027-06-12', null],
      ],
      [
        DRAFT,
        { en: 'Example Hidden Season' },
        'draft',
        ['2027-03-01', null, null, '2027-06-20', '2027-06-27', null],
      ],
      [
        ARCHIVED,
        { en: 'Example Finished Season' },
        'archived',
        ['2026-01-10', '2026-03-31', null, '2026-06-01', '2026-06-08', null],
      ],
    ] as const) {
      await client.query(
        `insert into season (slug, name, kind, time_zone, state, featured, registration_opens_on,
                             registration_closes_on, training_day, starts_on, ends_on, evaluation_day)
         values ($1, $2::jsonb, 'mission', 'Europe/Chisinau', $3, false, $4::date, $5::date, $6::date,
                 $7::date, $8::date, $9::date)`,
        [slug, JSON.stringify(name), state, ...days],
      );
    }
    const found = await client.query<DayRow>(
      `select slug, registration_opens_on::text, registration_closes_on::text, training_day::text,
              starts_on::text, ends_on::text, evaluation_day::text, answers_on::text,
              contribution_due_on::text, travel_due_on::text from season`,
    );
    return new Map(found.rows.map((row) => [row.slug, row]));
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** The days of the row `slug` that are given, each with its label, by day. */
function daysOf(slug: string): [string, string][] {
  const row = rows.get(slug);
  if (row === undefined) throw new Error(`no season ${slug}`);
  const labelled: [string | null, string][] = [
    [row.registration_opens_on, 'mission.date.registrationOpens'],
    [row.registration_closes_on, 'mission.date.registrationCloses'],
    [row.training_day, 'mission.date.trainingDay'],
    [row.starts_on, 'mission.date.start'],
    [row.ends_on, 'mission.date.end'],
    [row.evaluation_day, 'mission.date.evaluationDay'],
    [row.answers_on, 'mission.date.answersBy'],
    [row.contribution_due_on, 'mission.date.contributionDue'],
    [row.travel_due_on, 'mission.date.travelDue'],
  ];
  return labelled
    .filter((line): line is [string, string] => line[0] !== null)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

describe('test 11: the key dates of a seeded database, as web_ro', () => {
  test(
    'list the featured season, then the announced one, and neither the draft nor an archived season',
    async () => {
      if (SEEDED === undefined) throw new Error('The seed has no season');
      const role = await withClient(database.urls.web, async (client) => {
        const found = await client.query<{ name: string }>('select current_user as name');
        return found.rows[0]?.name;
      });
      expect(role).toBe('web_ro');
      // The seed has an archived season of its own beside the one written here.
      expect(rows.size).toBe(SEED_SEASONS.length + 3);

      const logged: string[] = [];
      const log = createLogger({ service: 'web', write: (line) => logged.push(line) });
      const seasons = seasonReader(database.urls.web, log);
      const content = contentReader(database.urls.web, log);
      const page = await loadCalendarPage({
        locale: 'ro',
        organisation: 'Example Mission',
        now: new Date('2027-06-05T12:00:00Z'),
        readers: {
          pageContent: (key) => content.pageContent(key),
          featuredSeason: () => seasons.featuredSeason(),
          publicSeasons: () => seasons.publicSeasons(),
        },
      });

      expect(page.state).toBe('published');
      if (page.state !== 'published') return;
      expect(page.seasons.map(({ slug, featured }) => [slug, featured])).toEqual([
        [SEEDED.slug, true],
        [ANNOUNCED, false],
      ]);
      expect(page.seasons.map(({ name }) => name)).toEqual([SEEDED.name['ro'], 'Sezon exemplu']);
      for (const season of page.seasons) {
        expect([season.slug, season.dates.map(({ day, label }) => [day, label])]).toEqual([
          season.slug,
          daysOf(season.slug),
        ]);
      }

      // Neither season has a start hour: 10:00 in its zone (A-16), as the view computes it.
      expect(
        page.seasons.map(
          ({ dates }) => dates.find(({ label }) => label === 'mission.date.start')?.start,
        ),
      ).toEqual([
        { instant: '2027-08-02T07:00:00.000Z', time: '10:00', zone: 'GMT+3' },
        { instant: '2027-06-05T07:00:00.000Z', time: '10:00', zone: 'GMT+3' },
      ]);
      // The moment given is the training and start day of the announced season: today is not past.
      expect(
        page.seasons.map(({ dates }) => dates.filter(({ past }) => past).map(({ day }) => day)),
      ).toEqual([['2026-11-01', '2027-05-31'], ['2027-02-01']]);
      expect(logged).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
