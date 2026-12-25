/**
 * A person's own choice of notices (docs/slices/P1-14.md, decisions 15 and 25): the kinds their roles bring
 * them (`noticesOf` of packages/email, the rule the two jobs follow), whether each is on, and the switch of
 * one kind. Both run inside the page's transaction under the person's own context, where the policy of
 * `notification_pref` gives the person their own rows alone and the person's actor is read from their own
 * assignments. A post names a kind and the state it asks for; a kind the person does not receive, or a
 * value of another form, is a post the page does not take (`UnknownAction`, 400).
 *
 * Beside them, every person has the switch of campaign emails (docs/slices/P4-07.md, choice 6): the
 * `campaigns` choice an unsubscribe link turns off, which the person turns back on here; and the switch of the
 * reminders of their own trip (docs/slices/P1-22.md, section 6, item 2).
 */
import { type Actor } from '@platform/core/access/authorize';
import {
  campaignsOn,
  remindersOn,
  setCampaigns,
  setReminders,
} from '@platform/email/campaigns/choice';
import { normalId } from '@platform/core/access/scopes';
import {
  digestSeasonsOf,
  isNotificationKind,
  type NotificationKind,
  noticesOf,
  notificationsOf,
  seasonDigestsOf,
  setNotification,
  setSeasonDigest,
} from '@platform/email/notifications';
import type pg from 'pg';

import { loadMore } from '../portal/load.ts';
import { UnknownAction } from '../staff/form.ts';

/** The address the emails sent name; it leads to the person's own settings (pages/settings/notifications.astro). */
export const NOTIFICATIONS_PATH = '/settings/notifications';

/** A season whose daily digest the person receives, its name, and whether its digest is on. */
export interface DigestSeason {
  id: string;
  name: SeasonName;
  enabled: boolean;
}

/** A season's name in the languages it has: English always. */
export interface SeasonName {
  en: string;
  ro?: string;
  es?: string;
}

/**
 * What the page draws: each kind the person receives, in the order of the catalogue, and its state; and
 * the seasons of the digest, each with its own switch (docs/slices/P2-11.md, choice 12).
 */
export interface NoticesPage {
  kinds: { kind: NotificationKind; enabled: boolean }[];
  seasons: DigestSeason[];
  /** Whether the person receives campaign emails; absent for an account without a person. */
  campaigns?: boolean;
  /** Whether the person receives the reminders of their own trip; absent as `campaigns` is. */
  reminders?: boolean;
}

/**
 * The person's actor with the second factor the session has, read as the portal reads it (`loadMore` of
 * components/portal/load.ts, which the middleware gives the request's factor), with a staff role's
 * assignments left out unless that factor is `true`. `noticesOf` and `digestSeasonsOf` read an actor as the
 * jobs do, as if it had a second factor, so a staff role counts there only through this.
 *
 * docs/hardening.md, review H4, P2-15.1 and its second round: the actor was read with `secondFactor: true`
 * whatever the session held, so a person whose session had no second factor, or whose factor the provider
 * could not answer, was listed and could switch the notices of a staff role and read the names of the seasons
 * of its digest, as the portal read the team's travel and money before the first round.
 */
async function actorOf(client: pg.PoolClient, person: string): Promise<Actor | undefined> {
  const { actor } = await loadMore(client, person);
  if (actor === undefined || actor.secondFactor) return actor;
  return { ...actor, assignments: actor.assignments.filter((assignment) => !assignment.staff) };
}

/** The kinds the person's roles bring them, as the jobs read the roles. */
async function kindsOf(client: pg.PoolClient, person: string): Promise<NotificationKind[]> {
  const actor = await actorOf(client, person);
  return actor === undefined ? [] : noticesOf(actor);
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The seasons whose digest the person's roles bring them: the seasons that are not archived, newest first,
 * where the person reads every application, with their names.
 */
async function digestSeasons(
  client: pg.PoolClient,
  person: string,
): Promise<{ id: string; name: SeasonName }[]> {
  const actor = await actorOf(client, person);
  if (actor === undefined) return [];
  const seasons = rowsOf<{ id: string; name: SeasonName }>(
    await client.query(
      `select id::text as id, name from season
        where state <> 'archived'
        order by starts_on desc nulls last, id`,
    ),
  );
  const open = new Set(
    digestSeasonsOf(
      actor,
      seasons.map((season) => season.id),
    ),
  );
  return seasons.filter((season) => open.has(season.id));
}

/** The person's notices and whether each is on, and the seasons of the digest. */
export async function loadNotices(client: pg.PoolClient, person: string): Promise<NoticesPage> {
  const campaigns = await campaignsOn(client, person);
  const reminders = await remindersOn(client, person);
  const kinds = await kindsOf(client, person);
  if (kinds.length === 0) return { kinds: [], seasons: [], campaigns, reminders };
  const choices = await notificationsOf(client, person);
  let seasons: DigestSeason[] = [];
  if (kinds.includes('application_digest')) {
    const chosen = await seasonDigestsOf(client, person);
    seasons = (await digestSeasons(client, person)).map((season) => ({
      ...season,
      enabled: chosen.get(season.id) ?? true,
    }));
  }
  return {
    kinds: kinds.map((kind) => ({ kind, enabled: choices[kind] })),
    seasons,
    campaigns,
    reminders,
  };
}

/** The emails every person switches themselves, whatever their roles. */
type OwnEmail = 'campaigns' | 'trip_reminder';

function isOwnEmail(kind: string | null): kind is OwnEmail {
  return kind === 'campaigns' || kind === 'trip_reminder';
}

/** A post of the page: the kind, the season for one season's digest, and the state asked for. */
export interface NoticeChoice {
  kind: NotificationKind | OwnEmail;
  season?: string;
  enabled: boolean;
}

/**
 * The choice a form posts: `kind`, `enabled` as `true` or `false`, and for one season's digest the id of
 * the season in `season`.
 */
export function choiceOf(form: URLSearchParams): NoticeChoice {
  const kind = form.get('kind');
  const enabled = form.get('enabled');
  if (
    (!isNotificationKind(kind) && !isOwnEmail(kind)) ||
    (enabled !== 'true' && enabled !== 'false')
  ) {
    throw new UnknownAction();
  }
  const text = form.get('season');
  if (text === null) return { kind, enabled: enabled === 'true' };
  const season = normalId(text);
  if (season === undefined || kind !== 'application_digest') throw new UnknownAction();
  return { kind, season, enabled: enabled === 'true' };
}

/**
 * Switches one of the person's notices, or the digest of one season they receive, on or off, and gives the
 * choice made.
 */
export async function switchNotice(
  client: pg.PoolClient,
  person: string,
  form: URLSearchParams,
): Promise<NoticeChoice> {
  const choice = choiceOf(form);
  if (isOwnEmail(choice.kind)) {
    const set = choice.kind === 'campaigns' ? setCampaigns : setReminders;
    await set(client, person, choice.enabled);
    return choice;
  }
  const kind = choice.kind;
  if (!(await kindsOf(client, person)).includes(kind)) throw new UnknownAction();
  if (choice.season === undefined) {
    await setNotification(client, person, kind, choice.enabled);
    return choice;
  }
  const { season } = choice;
  if (!(await digestSeasons(client, person)).some((each) => each.id === season)) {
    throw new UnknownAction();
  }
  await setSeasonDigest(client, person, season, choice.enabled);
  return choice;
}
