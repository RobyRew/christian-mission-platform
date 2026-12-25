/**
 * What a season promises to whoever applied, as the paragraphs of an email (docs/slices/P1-22.md, P-297): by
 * which day the answer comes, when their application has arrived; by which days the contribution and the travel
 * details are due, when it is accepted. A day the season does not name has no sentence, and neither has one that
 * has gone by in the season's own zone: a late answer asks for nothing by yesterday.
 */
import type { Queryable } from '@platform/db/context';
import { formatDate } from '@platform/forms/format';
import { type Locale, type MessageKey, translate } from '@platform/i18n';

type Day = 'answers' | 'contribution' | 'travel';

/** The days each message names, in their order; the others name none. */
const DAYS: Readonly<Record<string, readonly Day[]>> = {
  'application.received': ['answers'],
  'application.accepted': ['contribution', 'travel'],
};

const SENTENCES: Readonly<Record<Day, MessageKey>> = {
  answers: 'email.application.promise.answers',
  contribution: 'email.application.promise.contribution',
  travel: 'email.application.promise.travel',
};

/** The paragraphs that follow the words of the message `key` about an application of `season`. */
export async function promisesOf(
  client: Queryable,
  a: { key: string; season: string; locale: Locale },
): Promise<string[]> {
  const days = DAYS[a.key] ?? [];
  if (days.length === 0) return [];
  const { rows } = (await client.query(
    `select case when s.answers_on >= t.today then s.answers_on::text end as answers,
            case when s.contribution_due_on >= t.today then s.contribution_due_on::text end as contribution,
            case when s.travel_due_on >= t.today then s.travel_due_on::text end as travel
       from season s
      cross join lateral (select (now() at time zone s.time_zone)::date as today) t
      where s.id = $1`,
    [a.season],
  )) as { rows: Record<Day, string | null>[] };
  const [season] = rows;
  return days.flatMap((name) => {
    const day = season?.[name] ?? null;
    if (day === null) return [];
    return [translate(a.locale, SENTENCES[name], { day: formatDate(day, a.locale) })];
  });
}
