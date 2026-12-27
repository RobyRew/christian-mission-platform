/**
 * The contributions that wait on Today (docs/slices/P1-22.md, 3.6): how many people still have to pay in each season,
 * and the first of them by name with the sum, each marked paid from their row. Both run in the context of
 * `contributions.set`, so whoever may not mark a contribution sees neither figure nor word, and both ask the condition
 * the chip To pay of the page asks. The reader's own is not among them: another marks it.
 */
import { EXPORT_IDS } from '@platform/apply/staff/export';
import type { Money } from '@platform/apply/trip/contributions';

import type { Queryable, SeasonCount } from './counts.ts';
import { type Named, SHOWN } from './rows.ts';

/** Accepted, of whom a sum is asked that is above nothing and has not come, and not the reader. */
export const TO_COME = `c.state = 'pending' and coalesce(c.amount_minor, c.cost_minor, 0) > 0
        and c.person is distinct from ctx_person()`;

/** Somebody who still has to pay, as their row says it. */
export interface Owing extends Named {
  id: string;
  sum: Money;
  /** The version "Mark paid" is made against; null while the contribution has no row. */
  version: number | null;
}

export interface OwingRows {
  people: Owing[];
  /** The applications one reminder names, as many as it takes. */
  applications: string[];
}

export async function contributionsToCome(client: Queryable): Promise<SeasonCount[]> {
  const { rows } = await client.query(
    `select s.id::text as season, count(*)::integer as count
       from season s
      cross join lateral contribution_list(s.id) c
      where s.state <> 'archived' and ${TO_COME}
      group by s.id`,
    [],
  );
  return (rows as SeasonCount[]).filter(({ count }) => count > 0);
}

/** By name, as the page has them. */
export async function contributionRows(client: Queryable, season: string): Promise<OwingRows> {
  const { rows } = await client.query(
    `select c.application::text as id, c.given_name as "givenName", c.family_name as "familyName",
            coalesce(c.amount_minor, c.cost_minor)::text as "amountMinor",
            case when c.amount_minor is null then c.cost_currency else c.currency end as currency, c.version
       from contribution_list($1) c
      where ${TO_COME}
      order by c.family_name, c.given_name, c.application`,
    [season],
  );
  const people = rows as (Named & {
    id: string;
    /** `pg` reads a bigint as text. */
    amountMinor: string;
    currency: string;
    version: number | null;
  })[];
  return {
    people: people.slice(0, SHOWN).map(({ amountMinor, currency, ...person }) => ({
      ...person,
      sum: { amountMinor: Number(amountMinor), currency },
    })),
    applications: people.map(({ id }) => id).slice(0, EXPORT_IDS),
  };
}
