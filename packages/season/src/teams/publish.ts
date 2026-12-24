/**
 * Publishing a season's assignments and announcing later changes (docs/slices/P2-03.md, TEA-03). In one
 * transaction, in a context made for `teams.manage` that reaches the season: the publication is written (the
 * first time; the database then gives the roles of TEA-06), each member not yet told gets the email
 * `team.assignment_published` at their verified address in their language, and is marked told. A member
 * without a verified address is marked told too and counted, so that the board does not ask again for
 * someone no email can reach; their team page says it all the same.
 *
 * The page asks before it tells anyone (`readUntold`), and what it asked about comes back with the answer: a
 * second press, or a team changed in between, tells nobody.
 */
import { isLocale, type Locale, translate } from '@platform/i18n';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { sendTemplate, type SendSettings } from '@platform/email/templates/render';

import { refusing, TeamError } from './errors.ts';
import type { TeamFunction } from './input.ts';
import { seasonFacts } from './teams.ts';

export interface Announcement {
  /** Whether this was the first publication of the season. */
  first: boolean;
  /** The emails queued. */
  told: number;
  /** The members marked told without an email: no verified address. */
  unreachable: number;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** Whom a publication or an announcement would tell, for the question before it. */
export interface Untold {
  /** Whether it would be the first publication. */
  first: boolean;
  /**
   * The memberships it would tell: those not yet told. Once the season is published they are the rows the
   * sending reads (`team_announcements`), which leave a suspended person out; before the first publication the
   * database gives no such rows, and every member placed is among them.
   */
  members: string[];
  /** The memberships among them without a verified address; undefined before the first publication. */
  unreachable: string[] | undefined;
  /** What the question was asked about, given back with the answer (`asked`). */
  stamp: string;
}

/**
 * The moment people were last told, and who is not yet, with their team and function: a change of either is
 * another question.
 */
async function stampOf(
  client: Queryable,
  season: string,
  announcedAt: Date | undefined,
): Promise<string> {
  const [row] = rowsOf<{ digest: string }>(
    await client.query(
      `select md5(coalesce(string_agg(concat_ws(' ', id, team_id, function), ',' order by id), '')) as digest
         from team_member where season_id = $1 and notified_at is null`,
      [season],
    ),
  );
  return `${String(announcedAt?.getTime() ?? 0)}-${row?.digest ?? ''}`;
}

/**
 * Reads whom publishing would tell, in a context made for `teams.manage` that reaches the season. An archived
 * season is `archived`.
 */
export async function readUntold(client: Queryable, season: string): Promise<Untold> {
  const facts = await seasonFacts(client, season);
  if (facts.state === 'archived') throw new TeamError('archived');
  const first = facts.published === null;
  const stamp = await stampOf(client, season, facts.published?.announcedAt);
  const rows = rowsOf<{ member: string; without: boolean | null }>(
    await client.query(
      first
        ? `select id::text as member, null::boolean as without
             from team_member where season_id = $1 and notified_at is null order by id`
        : `select member::text as member, email is null as without from team_announcements($1)`,
      [season],
    ),
  );
  return {
    first,
    members: rows.map((row) => row.member),
    unreachable: first
      ? undefined
      : rows.filter((row) => row.without === true).map((row) => row.member),
    stamp,
  };
}

/** The word of a function in a language, as the email names it. */
function functionWord(locale: Locale, value: TeamFunction): string {
  return translate(locale, `teams.function.${value}`);
}

/** A season's name in a language, falling to English, then to its slug. */
function seasonName(name: Record<string, string>, locale: Locale, slug: string): string {
  return name[locale] ?? name['en'] ?? slug;
}

/**
 * Publishes the season's assignments, or announces what changed since, and gives what was done. `href` is
 * the address of a member's team page, the emails' button. An archived season is `archived`; announcing
 * with nothing published is never asked: the first call publishes. With `asked`, the stamp of the question, a
 * season told or changed since is `stale` and nothing is done; two at once wait for each other on a lock.
 */
export async function publishAssignments(
  client: Queryable,
  options: { season: string; href: string; settings: SendSettings; asked?: string },
): Promise<Announcement> {
  const { season, href, settings, asked } = options;
  if (asked !== undefined) {
    await client.query(
      `select pg_advisory_xact_lock(hashtextextended('team-publication/' || $1::text, 0))`,
      [season],
    );
  }
  const facts = await seasonFacts(client, season);
  if (facts.state === 'archived') throw new TeamError('archived');
  if (asked !== undefined) {
    const stamp = await stampOf(client, season, facts.published?.announcedAt);
    if (stamp !== asked) throw new TeamError('stale');
  }
  const first = facts.published === null;
  await refusing(() =>
    first
      ? client.query(`insert into team_publication (season_id) values ($1)`, [season])
      : client.query(
          `update team_publication set announced_at = now(), announced_by = ctx_person()
            where season_id = $1`,
          [season],
        ),
  );
  await recordChange(client, {
    action: first ? 'team_publication.publish' : 'team_publication.announce',
    entity: 'team_publication',
    entityId: season,
    fields: first ? ['published_at', 'announced_at'] : ['announced_at'],
  });

  const recipients = rowsOf<{
    member: string;
    person: string;
    given_name: string;
    locale: string;
    email: string | null;
    team_name: string;
    function: TeamFunction;
  }>(
    await client.query(
      `select member::text as member, person::text as person, given_name, locale, email, team_name,
              function
         from team_announcements($1)`,
      [season],
    ),
  );
  let told = 0;
  let unreachable = 0;
  for (const recipient of recipients) {
    if (recipient.email === null) {
      unreachable += 1;
    } else {
      const locale: Locale = isLocale(recipient.locale) ? recipient.locale : 'en';
      await sendTemplate(
        client,
        {
          key: 'team.assignment_published',
          recipient: recipient.email,
          locale,
          seasonId: season,
          values: {
            givenName: recipient.given_name,
            team: recipient.team_name,
            function: functionWord(locale, recipient.function),
            season: seasonName(facts.name, locale, facts.slug),
            organisation: settings.orgName,
          },
          action: { href },
        },
        settings,
      );
      told += 1;
    }
  }
  const members = recipients.map((recipient) => recipient.member);
  if (members.length > 0) {
    await client.query(
      `update team_member set notified_at = now() where season_id = $1 and id = any ($2::uuid[])`,
      [season, members],
    );
  }
  return { first, told, unreachable };
}
