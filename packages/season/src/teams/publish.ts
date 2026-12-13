/**
 * Publishing a season's assignments and announcing later changes (docs/slices/P2-03.md, TEA-03). In one
 * transaction, in a context made for `teams.manage` that reaches the season: the publication is written (the
 * first time; the database then gives the roles of TEA-06), each member not yet told gets the email
 * `team.assignment_published` at their verified address in their language, and is marked told. A member
 * without a verified address is marked told too and counted, so that the board does not ask again for
 * someone no email can reach; their team page says it all the same.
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
 * with nothing published is never asked: the first call publishes.
 */
export async function publishAssignments(
  client: Queryable,
  options: { season: string; href: string; settings: SendSettings },
): Promise<Announcement> {
  const { season, href, settings } = options;
  const facts = await seasonFacts(client, season);
  if (facts.state === 'archived') throw new TeamError('archived');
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
