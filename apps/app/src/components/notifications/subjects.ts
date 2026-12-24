/**
 * What a notification is about, by its own words: the title of the announcement, the task, the survey or the
 * event, the name of the team, the season of the application. A list that said "New announcement" twice had to be
 * opened to learn which. Read in the person's own context, where the database gives a person what they may read
 * alone; what is not there any more, or not theirs, has no entry, and the row then says its kind.
 */
import type { Queryable } from '@platform/db/context';
import type { NotifyKind } from '@platform/email/notify/kinds';
import type { NotificationRow } from '@platform/email/notify/store';
import { readOwnEvents } from '@platform/season/events/portal';

/** A text as it is stored: written once, or in the languages it has. */
export type SubjectText = string | { en: string; ro?: string; es?: string };

export interface Subject {
  text: SubjectText;
  /** When an event starts, and the zone its hour is read in. */
  startsAt?: Date;
  timeZone?: string;
}

/** The statement that reads the words of each kind's subjects; the events are read by their calendar. */
const STATEMENTS: Readonly<Partial<Record<NotifyKind, string>>> = {
  announcement: `select id::text as id, title as text from announcement where id = any($1::uuid[])`,
  application_status: `select a.id::text as id, s.name as text
                         from application a join season s on s.id = a.season_id
                        where a.id = any($1::uuid[]) and a.person_id = ctx_person()`,
  team_published: `select team::text as id, team_name as text from own_teams()
                    where team = any($1::uuid[])`,
  task_assigned: `select id::text as id, title as text from task where id = any($1::uuid[])`,
  task_due: `select id::text as id, title as text from task where id = any($1::uuid[])`,
  survey_open: `select id::text as id, title as text from survey where id = any($1::uuid[])`,
  survey_reminder: `select id::text as id, title as text from survey where id = any($1::uuid[])`,
};

/** How long after its notice an event may start, in days: it is told of the day before (0058_more_gaps.sql). */
const EVENT_WITHIN_DAYS = 7;

function textOf(value: unknown): SubjectText | undefined {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null || !('en' in value)) return undefined;
  return typeof value.en === 'string' ? (value as { en: string }) : undefined;
}

/** The subjects of `rows`, by the id each notification names. */
export async function subjectsOf(
  client: Queryable,
  rows: readonly NotificationRow[],
): Promise<Map<string, Subject>> {
  const found = new Map<string, Subject>();
  const byStatement = new Map<string, string[]>();
  for (const row of rows) {
    const statement = STATEMENTS[row.kind];
    if (statement === undefined || row.subjectId === null) continue;
    byStatement.set(statement, [...(byStatement.get(statement) ?? []), row.subjectId]);
  }
  for (const [statement, ids] of byStatement) {
    const result = (await client.query(statement, [[...new Set(ids)]])) as {
      rows: { id: string; text: unknown }[];
    };
    for (const row of result.rows) {
      const text = textOf(row.text);
      if (text !== undefined) found.set(row.id, { text });
    }
  }
  const told = rows
    .filter((row) => row.kind === 'event_reminder')
    .map((row) => row.createdAt.getTime());
  if (told.length > 0) {
    const events = await readOwnEvents(client, {
      from: new Date(Math.min(...told)),
      to: new Date(Math.max(...told) + EVENT_WITHIN_DAYS * 86_400_000),
    });
    for (const event of events) {
      found.set(event.id, {
        text: event.title,
        startsAt: event.startsAt,
        timeZone: event.timeZone,
      });
    }
  }
  return found;
}
