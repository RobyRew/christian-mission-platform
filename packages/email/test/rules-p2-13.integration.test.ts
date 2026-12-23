/**
 * Rules of P2-13 (docs/hardening.md, "The rules their builders named") for the two report emails: who
 * `reportRecipients` returns and under which context, and which lines of the weekly email a reader is given.
 * People, addresses, choices and assignments are invented and written through the superuser; the recipients
 * are read as the worker reads them, on its role.
 */
import type { Actor, Assignment } from '@platform/core/access/authorize';
import { createPool, withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import type { ApplicationFigures } from '@platform/db/reports/statistics';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import type { ReportRecipient } from '../src/reports/recipients.ts';
import { reportRecipients } from '../src/reports/recipients.ts';
import { type WeeklyFigures, weeklyLines, weeklyMessage } from '../src/reports/weekly.ts';

const LONG_TIMEOUT = 60_000;

const person = (number: number): string =>
  `5eed1303-0001-4000-8000-${String(number).padStart(12, '0')}`;

interface Reader {
  id: string;
  role: string;
  verified?: boolean;
  /** The choices, by report. */
  prefs?: Record<string, string>;
}

const READERS: Record<string, Reader> = {
  admin: { id: person(1), role: 'system_admin' },
  adminOff: { id: person(2), role: 'system_admin', prefs: { health: 'off' } },
  adminUnverified: { id: person(3), role: 'system_admin', verified: false },
  adminWeekly: { id: person(4), role: 'system_admin', prefs: { health: 'weekly' } },
  directorOn: { id: person(5), role: 'director', prefs: { statistics: 'weekly' } },
  directorDefault: { id: person(6), role: 'director' },
  applicant: { id: person(7), role: 'editor', prefs: { health: 'daily', statistics: 'weekly' } },
};

let database: MigratedDatabase;
let worker: pg.Pool;

async function recipients(context: Context, report: 'health' | 'statistics') {
  return withContext(worker, context, (client) => reportRecipients(client, report));
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  worker = createPool(database.urls.worker, 2);
  await withClient(database.urls.admin, async (client) => {
    for (const [name, reader] of Object.entries(READERS)) {
      await client.query(
        `insert into person (id, given_name, family_name, locale, source) values ($1, $2, 'Example', 'en', 'staff')`,
        [reader.id, name],
      );
      await client.query(
        `insert into person_contact (person_id, email, verified_at) values ($1, $2, $3)`,
        [
          reader.id,
          `${name.toLowerCase()}@example.org`,
          reader.verified === false ? null : new Date(),
        ],
      );
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, starts_at, active)
         values ($1, $2, 'org', now() - interval '30 days', true)`,
        [reader.id, reader.role],
      );
      for (const [report, cadence] of Object.entries(reader.prefs ?? {})) {
        await client.query(
          `insert into report_pref (person_id, report, cadence) values ($1, $2, $3)`,
          [reader.id, report, cadence],
        );
      }
    }
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('reportRecipients', () => {
  test('returns no one outside the digest context, and the readers inside it', async () => {
    const inside = await recipients({ system: 'digest' }, 'health');
    expect(inside.length).toBeGreaterThan(0);
    for (const system of ['retention', 'mail-delivery', 'contact-alert']) {
      expect(await recipients({ system }, 'health')).toEqual([]);
      expect(await recipients({ system }, 'statistics')).toEqual([]);
    }
    expect(
      await recipients(
        {
          actor: {
            person: person(1),
            permissions: ['system.manage'],
            regions: [],
            seasons: [],
            teams: [],
          },
        },
        'health',
      ),
    ).toEqual([]);
  });

  test('drops those whose cadence is off and those with no verified address', async () => {
    const health = await recipients({ system: 'digest' }, 'health');
    const byName = new Map(health.map((each) => [each.givenName, each.cadence]));
    // System admins: the default is daily, a weekly choice is kept; off and unverified are left out.
    expect([...byName.keys()].sort()).toEqual(['admin', 'adminWeekly']);
    expect(byName.get('admin')).toBe('daily');
    expect(byName.get('adminWeekly')).toBe('weekly');
  });

  test('drops a statistics reader who has not turned the email on', async () => {
    const statistics = await recipients({ system: 'digest' }, 'statistics');
    const names = statistics.map((each) => each.givenName);
    expect(names).toContain('directorOn');
    expect(names).not.toContain('directorDefault');
    // Whoever does not take the report is never a recipient, whatever their choice.
    expect(names).not.toContain('applicant');
    expect(
      (await recipients({ system: 'digest' }, 'health')).map((each) => each.givenName),
    ).not.toContain('applicant');
  });
});

describe('the lines of the weekly statistics email', () => {
  const ALPHA = person(101);
  const BETA = person(102);
  const zeroes = {
    submitted: 0,
    in_review: 0,
    accepted: 0,
    waitlisted: 0,
    declined: 0,
    withdrawn: 0,
  };
  const figuresOf = (total: number): ApplicationFigures => ({
    total,
    status: { ...zeroes, submitted: total },
    regions: [],
    countries: [],
    ages: { under_16: 0, '16_17': 0, '18_24': 0, '25_34': 0, '35_49': 0, '50_plus': 0, unknown: 0 },
    weeks: [],
  });
  const FIGURES: WeeklyFigures = {
    seasons: [
      { id: ALPHA, name: { en: 'Alpha Camp' }, figures: figuresOf(7) },
      { id: BETA, name: { en: 'Beta Camp' }, figures: figuresOf(3) },
    ],
    regions: new Map(),
    site: { visitors: 4321, views: 8765, donate: 9 },
  };
  const SETTINGS = {
    orgName: 'Example Mission',
    allowedOrigins: ['https://app.example.org'],
    appOrigin: 'https://app.example.org',
  };

  function reader(grants: [string, Assignment['scope']][]): ReportRecipient {
    const actor: Actor = {
      person: person(200),
      secondFactor: true,
      assignments: grants.map(([permission, scope]) => ({
        role: 'example',
        staff: true,
        scope,
        grants: [{ permission, conditions: [], reach: 'scope' }],
      })),
    };
    return {
      person: actor.person,
      address: 'reader@example.org',
      locale: 'en',
      givenName: 'Reader',
      actor,
      cadence: 'weekly',
    };
  }
  const text = (lines: string[]): string => lines.join('\n');

  test('lists the seasons the reader reaches alone', () => {
    const everything = text(weeklyLines(reader([['statistics.people', { type: 'org' }]]), FIGURES));
    expect(everything).toContain('Alpha Camp');
    expect(everything).toContain('Beta Camp');
    const one = text(
      weeklyLines(reader([['statistics.people', { type: 'season', id: ALPHA }]]), FIGURES),
    );
    expect(one).toContain('Alpha Camp');
    expect(one).not.toContain('Beta Camp');
  });

  test('gives the visits and the donate presses to a holder of statistics.visits alone', () => {
    const without = weeklyLines(reader([['statistics.people', { type: 'org' }]]), FIGURES);
    const withVisits = weeklyLines(
      reader([
        ['statistics.people', { type: 'org' }],
        ['statistics.visits', { type: 'org' }],
      ]),
      FIGURES,
    );
    expect(text(without)).not.toMatch(/4,?321/);
    expect(text(withVisits)).toMatch(/4,?321/);
    expect(text(withVisits)).toMatch(/8,?765/);
    expect(withVisits.length).toBe(without.length + 2);
  });

  test('sends no message when there is no line', () => {
    const nothing = reader([['statistics.people', { type: 'season', id: person(103) }]]);
    expect(weeklyLines(nothing, FIGURES)).toEqual([]);
    expect(weeklyMessage(nothing, FIGURES, SETTINGS)).toBeUndefined();
    const reaching = reader([['statistics.people', { type: 'season', id: ALPHA }]]);
    expect(weeklyMessage(reaching, FIGURES, SETTINGS)?.recipient).toBe('reader@example.org');
    const visitsOnly = reader([['statistics.visits', { type: 'org' }]]);
    expect(weeklyMessage(visitsOnly, { ...FIGURES, seasons: [] }, SETTINGS)).toBeDefined();
  });
});
