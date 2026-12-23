// Rules of P2-13 (docs/hardening.md, "The rules their builders named") for the posts of the statistics and
// system pages: a post names the action `cadence` and nothing else, and a report the person does not take is
// refused before anything is written. The database client is a stand-in that keeps each statement; every id
// is invented.
import type { Actor } from '@platform/core/access/authorize';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import type { Queryable } from '@platform/db/context';
import { ReportError } from '@platform/db/reports/errors';
import { describe, expect, test } from 'vitest';

import { performReportAction } from '../src/components/reports/actions.ts';
import { UnknownAction } from '../src/components/staff/form.ts';

const PERSON = '5eed1302-0001-4000-8000-000000000001';

function actorHolding(...permissions: string[]): Actor {
  return {
    person: PERSON,
    secondFactor: true,
    assignments: [
      {
        role: 'example',
        staff: true,
        scope: { type: 'org' },
        grants: permissions.map((permission) => ({ permission, conditions: [], reach: 'scope' })),
      },
    ],
  };
}

const SYSTEM_ADMIN: Actor = {
  person: PERSON,
  secondFactor: true,
  assignments: [
    {
      role: 'system_admin',
      staff: true,
      scope: { type: 'org' },
      grants: ROLE_GRANTS.system_admin,
    },
  ],
};

function recording(): { client: Queryable; written: unknown[][] } {
  const written: unknown[][] = [];
  const client = {
    query: (text: string, values: unknown[] = []) => {
      if (text.includes('insert into report_pref')) written.push(values);
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
  } as unknown as Queryable;
  return { client, written };
}

const form = (text: string): URLSearchParams => new URLSearchParams(text);

async function outcome(work: Promise<unknown>): Promise<unknown> {
  return work.catch((error: unknown) => error);
}

describe('performReportAction', () => {
  test('sets the cadence of a report the person takes', async () => {
    const health = recording();
    expect(
      await performReportAction(
        health.client,
        SYSTEM_ADMIN,
        'health',
        form('action=cadence&cadence=weekly'),
      ),
    ).toBe('cadence');
    expect(health.written).toEqual([[PERSON, 'health', 'weekly']]);
    const statistics = recording();
    await performReportAction(
      statistics.client,
      SYSTEM_ADMIN,
      'statistics',
      form('action=cadence&cadence=off'),
    );
    expect(statistics.written).toEqual([[PERSON, 'statistics', 'off']]);
  });

  test('refuses any action other than cadence, for someone who takes the report as well', async () => {
    for (const text of [
      '',
      'cadence=weekly',
      'action=Cadence&cadence=weekly',
      'action=delete&cadence=off',
    ]) {
      const { client, written } = recording();
      expect(
        await outcome(performReportAction(client, SYSTEM_ADMIN, 'health', form(text))),
      ).toBeInstanceOf(UnknownAction);
      expect(written).toEqual([]);
    }
  });

  test('refuses a report the actor does not take, writing nothing', async () => {
    const cases: [Actor, 'health' | 'statistics'][] = [
      [actorHolding('statistics.people'), 'health'],
      [actorHolding('system.manage'), 'statistics'],
      [actorHolding(), 'health'],
      [actorHolding(), 'statistics'],
    ];
    for (const [actor, report] of cases) {
      const { client, written } = recording();
      const error = await outcome(
        performReportAction(client, actor, report, form('action=cadence&cadence=weekly')),
      );
      expect(error).toBeInstanceOf(ReportError);
      expect((error as ReportError).code).toBe('not_taken');
      expect(written).toEqual([]);
    }
  });
});
