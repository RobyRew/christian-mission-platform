/**
 * How many people of a season arrive on which day and at which hour (docs/slices/P1-23.md, picture 33), for the office's
 * calendar: in a context made for `applications.read`, under which the office's travel stands. It names nobody and no
 * place, so nothing is recorded of it, as of the other counts; the page of the arrivals records its reading. Raw SQL
 * with bound values only.
 */
import type { Queryable } from '@platform/db/context';

/** How many arrive together; the hour is null for those who have said none. */
export interface ArrivalCount {
  day: string;
  hour: string | null;
  count: number;
}

/** The arrivals of the accepted between the days `from` and `to`, both of them included, soonest first. */
export async function countArrivals(
  client: Queryable,
  { season, from, to }: { season: string; from: string; to: string },
): Promise<ArrivalCount[]> {
  const { rows } = (await client.query(
    `select to_char(t.arrival_on, 'YYYY-MM-DD') as day, to_char(t.arrival_time, 'HH24:MI') as hour,
            count(*)::integer as count
       from travel_details t
       join application a on a.id = t.application_id
      where t.season_id = $1::uuid and a.status = 'accepted' and t.arrival_on between $2::date and $3::date
      group by t.arrival_on, t.arrival_time
      order by t.arrival_on, t.arrival_time nulls last`,
    [season, from, to],
  )) as { rows: ArrivalCount[] };
  return rows;
}
