/**
 * Added by the lead after the mutation checks of part 1 (docs/slices/P1-01.md, ruling 7): the store asks
 * PostgreSQL whether it knows a time zone before it writes a season, so that a zone the platform's list holds
 * and the database's does not is refused with its field rather than by the guard. No zone of this machine's
 * list is missing from its database, so a connection that answers the question stands in for one.
 */
import { describe, expect, test } from 'vitest';

import type { Queryable } from '../../db/src/context.ts';
import { SeasonError } from '../src/errors.ts';
import { createSeason } from '../src/store.ts';

/** A connection whose database knows no time zone, and refuses any statement but that question. */
function noZones(sent: string[]): Queryable {
  return {
    query(text: string) {
      sent.push(text);
      if (text.includes('pg_timezone_names')) return Promise.resolve({ rows: [{ known: false }] });
      return Promise.reject(new Error('a statement after the question'));
    },
  };
}

describe('createSeason and a time zone the database does not know', () => {
  test('is refused as invalid naming time_zone, before anything is written', async () => {
    const sent: string[] = [];
    const error = await createSeason(noZones(sent), {
      slug: 'zone-season',
      name: { en: 'Zone Season' },
      kind: 'mission',
      timeZone: 'Europe/Bucharest',
      registrationOpensOn: null,
      registrationClosesOn: null,
      trainingDay: null,
      startsOn: null,
      endsOn: null,
      evaluationDay: null,
      startHour: null,
      trainingVenue: null,
      trainingAddress: null,
      trainingHour: null,
    }).then(
      () => undefined,
      (refused: unknown) => refused,
    );
    expect(error).toBeInstanceOf(SeasonError);
    expect([(error as SeasonError).code, (error as SeasonError).fields]).toEqual([
      'invalid',
      ['time_zone'],
    ]);
    expect(sent).toHaveLength(1);
  });
});
