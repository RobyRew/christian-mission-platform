/**
 * Campaigns (docs/slices/P2-08.md; COM-02, COM-11): written, looked at, tested and scheduled by staff in a
 * context made for `campaigns.send`, whose reach the database holds (`campaign_in_reach`). Each function takes
 * the client of that context's transaction and refuses with a `CampaignError`.
 *
 * Scheduling fixes the recipients (choice 3): everyone `campaign_audience` gives, those without a verified
 * address or who stopped campaigns marked skipped; the job `campaign-delivery` sends the rest when the moment
 * comes. Going back to a draft removes them again.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import { isLocale, type Locale } from '@platform/i18n';

import { enqueue } from '../outbox.ts';
import type { TemplateSettings } from '../settings.ts';
import { CampaignError, refusing } from './errors.ts';
import {
  type CampaignTexts,
  campaignLayout,
  isStarter,
  linkOrigins,
  readCampaignSeason,
  readerValues,
  regionKeys,
  type ResolvedCampaign,
  resolveCampaign,
  type Starter,
  starterTexts,
  unknownVariables,
} from './texts.ts';

export type CampaignKind = 'campaign' | 'newsletter';
export type CampaignState = 'draft' | 'scheduled' | 'sending' | 'sent';
export type NewsletterNotice = 'announced' | 'registration_open';
/** What a notice of the newsletter tells: a season's public state, or an event (docs/slices/P4-07.md). */
export type CampaignNotice = NewsletterNotice | 'event';

/** The statuses and the roles an audience may name (`campaign_audience_form`). */
export const AUDIENCE_STATUSES = [
  'submitted',
  'in_review',
  'accepted',
  'waitlisted',
  'declined',
  'withdrawn',
] as const;
export type AudienceStatus = (typeof AUDIENCE_STATUSES)[number];
export const AUDIENCE_ROLES = [
  'applicant',
  'missionary',
  'alumni',
  'team_leader',
  'assistant_leader',
] as const;
export type AudienceRole = (typeof AUDIENCE_ROLES)[number];

/** Who a campaign is for (choice 1): every list may be empty. */
export interface Audience {
  seasons: string[];
  statuses: AudienceStatus[];
  teams: string[];
  regions: string[];
  roles: AudienceRole[];
  people: string[];
}

export const EMPTY_AUDIENCE: Audience = {
  seasons: [],
  statuses: [],
  teams: [],
  regions: [],
  roles: [],
  people: [],
};

export interface Campaign {
  id: string;
  kind: CampaignKind;
  name: string;
  season: string | null;
  seasonName: Record<string, string> | null;
  timeZone: string | null;
  region: string | null;
  audience: Audience;
  subject: CampaignTexts;
  body: CampaignTexts;
  fallback: Locale;
  starter: Starter | null;
  notice: CampaignNotice | null;
  state: CampaignState;
  scheduledAt: Date | null;
  startedAt: Date | null;
  sentAt: Date | null;
  recipients: number;
  tests: number;
  version: number;
  updatedAt: Date;
  /** The recipients by what became of their message. */
  counts: { waiting: number; queued: number; skipped: number };
}

/** The most items of an audience's list, as the table holds them. */
const MOST_ITEMS = 200;

interface Row {
  id: string;
  kind: CampaignKind;
  name: string;
  season_id: string | null;
  season_name: unknown;
  time_zone: string | null;
  region_id: string | null;
  audience: unknown;
  subject: unknown;
  body: unknown;
  fallback_locale: string;
  starter: string | null;
  notice: CampaignNotice | null;
  state: CampaignState;
  scheduled_at: Date | null;
  started_at: Date | null;
  sent_at: Date | null;
  recipients: number;
  tests: number;
  version: number;
  updated_at: Date;
  waiting: number;
  queued: number;
  skipped: number;
}

const SELECT = `
  select c.id::text as id, c.kind, c.name, c.season_id::text as season_id, s.name as season_name,
         s.time_zone, c.region_id::text as region_id, c.audience, c.subject, c.body, c.fallback_locale,
         c.starter, c.notice, c.state, c.scheduled_at, c.started_at, c.sent_at, c.recipients, c.tests,
         c.version, c.updated_at,
         (select count(*) from campaign_recipient r where r.campaign_id = c.id and r.state = 'waiting')::int
           as waiting,
         (select count(*) from campaign_recipient r where r.campaign_id = c.id and r.state = 'queued')::int
           as queued,
         (select count(*) from campaign_recipient r where r.campaign_id = c.id and r.state = 'skipped')::int
           as skipped
    from campaign c
    left join season s on s.id = c.season_id`;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function countOf(result: unknown): number {
  const { rowCount } = result as { rowCount?: number | null };
  return typeof rowCount === 'number' ? rowCount : 0;
}

function textsOf(value: unknown): CampaignTexts {
  const texts: CampaignTexts = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return texts;
  for (const [locale, text] of Object.entries(value)) {
    if (isLocale(locale) && typeof text === 'string') texts[locale] = text;
  }
  return texts;
}

function namesOf(value: unknown): Record<string, string> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

function listOf(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function audienceOf(value: unknown): Audience {
  const object =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  return {
    seasons: listOf(object['seasons']),
    statuses: listOf(object['statuses']).filter((status): status is AudienceStatus =>
      (AUDIENCE_STATUSES as readonly string[]).includes(status),
    ),
    teams: listOf(object['teams']),
    regions: listOf(object['regions']),
    roles: listOf(object['roles']).filter((role): role is AudienceRole =>
      (AUDIENCE_ROLES as readonly string[]).includes(role),
    ),
    people: listOf(object['people']),
  };
}

function campaignOf(row: Row): Campaign {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    season: row.season_id,
    seasonName: namesOf(row.season_name),
    timeZone: row.time_zone,
    region: row.region_id,
    audience: audienceOf(row.audience),
    subject: textsOf(row.subject),
    body: textsOf(row.body),
    fallback: isLocale(row.fallback_locale) ? row.fallback_locale : 'en',
    starter: isStarter(row.starter) ? row.starter : null,
    notice: row.notice,
    state: row.state,
    scheduledAt: row.scheduled_at,
    startedAt: row.started_at,
    sentAt: row.sent_at,
    recipients: row.recipients,
    tests: row.tests,
    version: row.version,
    updatedAt: row.updated_at,
    counts: { waiting: row.waiting, queued: row.queued, skipped: row.skipped },
  };
}

/** The campaigns and notices the context reads, the newest first. */
export async function listCampaigns(client: Queryable): Promise<Campaign[]> {
  const rows = rowsOf<Row>(await client.query(`${SELECT} order by c.created_at desc, c.id`));
  return rows.map(campaignOf);
}

/** One campaign the context reads, or null. A text that is no id names none. */
export async function getCampaign(client: Queryable, id: string): Promise<Campaign | null> {
  if (!isId(id)) return null;
  const [row] = rowsOf<Row>(await client.query(`${SELECT} where c.id = $1`, [id]));
  return row === undefined ? null : campaignOf(row);
}

/** The campaign locked for a change, with the checks every change makes: there, at the version read. */
async function lockedCampaign(client: Queryable, id: string, expected: number): Promise<Campaign> {
  if (!isId(id)) throw new CampaignError('not_found');
  await client.query(`select id from campaign where id = $1 for update`, [id]);
  const campaign = await getCampaign(client, id);
  if (campaign?.kind !== 'campaign') throw new CampaignError('not_found');
  if (campaign.version !== expected) throw new CampaignError('stale');
  return campaign;
}

/** An optional id of a form: empty is none; anything else that is no id is `invalid` at `field`. */
export function readOptionalId(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (!isId(value)) throw new CampaignError('invalid', [field]);
  return value.toLowerCase();
}

/** The lists of an audience's form: ids for seasons, teams, regions and people; known words for the others. */
export function readAudience(
  given: Readonly<Record<keyof Audience, readonly unknown[]>>,
): Audience {
  const faults: string[] = [];
  const ids = (field: keyof Audience): string[] => {
    const values = [...new Set(given[field])];
    if (values.length > MOST_ITEMS || values.some((value) => !isId(value))) faults.push(field);
    return values.filter((value): value is string => isId(value)).map((id) => id.toLowerCase());
  };
  const words = <W extends string>(field: keyof Audience, known: readonly W[]): W[] => {
    const values = [...new Set(given[field])];
    if (values.some((value) => !(known as readonly unknown[]).includes(value))) faults.push(field);
    return values.filter((value): value is W => (known as readonly unknown[]).includes(value));
  };
  const audience: Audience = {
    seasons: ids('seasons'),
    statuses: words('statuses', AUDIENCE_STATUSES),
    teams: ids('teams'),
    regions: ids('regions'),
    roles: words('roles', AUDIENCE_ROLES),
    people: ids('people'),
  };
  if (faults.length > 0) throw new CampaignError('invalid', faults);
  return audience;
}

/** An audience as the table keeps it: the lists that are not empty. */
function audienceJson(audience: Audience): string {
  return JSON.stringify(
    Object.fromEntries(
      (Object.entries(audience) as [string, readonly string[]][]).filter(
        ([, list]) => list.length > 0,
      ),
    ),
  );
}

/**
 * A new draft: a name, its season and region (each optional), and the words of a starter template when one is
 * named. Its id. A season or region outside the context's reach is `out_of_reach`.
 */
export async function createCampaign(
  client: Queryable,
  input: { name: string; season: string | null; region: string | null; starter: Starter | null },
): Promise<string> {
  const words = input.starter === null ? { subject: {}, body: {} } : starterTexts(input.starter);
  const [row] = rowsOf<{ id: string }>(
    await refusing(async () =>
      client.query(
        `insert into campaign (name, season_id, region_id, subject, body, starter)
         values ($1, $2, $3, $4, $5, $6) returning id::text as id`,
        [
          input.name,
          input.season,
          input.region,
          JSON.stringify(words.subject),
          JSON.stringify(words.body),
          input.starter,
        ],
      ),
    ),
  );
  if (row === undefined) throw new CampaignError('out_of_reach');
  await recordChange(client, {
    action: 'campaign.create',
    entity: 'campaign',
    entityId: row.id,
    fields: ['name', 'season_id', 'region_id', 'subject', 'body', 'starter'],
  });
  return row.id;
}

/** What a draft's form saves. */
export interface CampaignInput {
  name: string;
  season: string | null;
  region: string | null;
  audience: Audience;
  subject: CampaignTexts;
  body: CampaignTexts;
  fallback: Locale;
}

/**
 * Saves a draft read at `expected`. A text that names a variable the campaign cannot fill is
 * `unknown_variable` with its field (`subject`, `body`); a campaign no longer a draft is `not_draft`.
 */
export async function saveCampaign(
  client: Queryable,
  input: { id: string; expected: number; values: CampaignInput },
): Promise<void> {
  const campaign = await lockedCampaign(client, input.id, input.expected);
  if (campaign.state !== 'draft') throw new CampaignError('not_draft');
  const { values } = input;
  const regions = await regionKeys(client);
  const unknown = [
    ...(unknownVariables(values.subject, regions).length > 0 ? ['subject'] : []),
    ...(unknownVariables(values.body, regions).length > 0 ? ['body'] : []),
  ];
  if (unknown.length > 0) throw new CampaignError('unknown_variable', unknown);
  const result = await refusing(async () =>
    client.query(
      `update campaign
          set name = $2, season_id = $3, region_id = $4, audience = $5::jsonb, subject = $6::jsonb,
              body = $7::jsonb, fallback_locale = $8, version = version + 1, updated_at = now()
        where id = $1 and version = $9`,
      [
        campaign.id,
        values.name,
        values.season,
        values.region,
        audienceJson(values.audience),
        JSON.stringify(values.subject),
        JSON.stringify(values.body),
        values.fallback,
        input.expected,
      ],
    ),
  );
  // Row security answers a row moved out of reach with no row changed.
  if (countOf(result) !== 1) throw new CampaignError('out_of_reach');
  await recordChange(client, {
    action: 'campaign.save',
    entity: 'campaign',
    entityId: campaign.id,
    fields: ['name', 'season_id', 'region_id', 'audience', 'subject', 'body', 'fallback_locale'],
  });
}

/** Removes a draft read at `expected`. */
export async function removeCampaign(
  client: Queryable,
  input: { id: string; expected: number },
): Promise<void> {
  const campaign = await lockedCampaign(client, input.id, input.expected);
  if (campaign.state !== 'draft') throw new CampaignError('not_draft');
  await refusing(async () => client.query(`delete from campaign where id = $1`, [campaign.id]));
  await recordChange(client, {
    action: 'campaign.remove',
    entity: 'campaign',
    entityId: campaign.id,
  });
}

/** Someone a campaign reaches, as the page lists them. */
export interface AudienceMember {
  person: string;
  givenName: string;
  familyName: string;
  locale: Locale;
  region: string | null;
  /** The verified address; null when the person has none. */
  email: string | null;
  optedOut: boolean;
}

/** Who a campaign reaches now (`campaign_audience`), by family name. */
export async function readAudienceMembers(
  client: Queryable,
  id: string,
): Promise<AudienceMember[]> {
  if (!isId(id)) return [];
  const rows = rowsOf<{
    person: string;
    given_name: string;
    family_name: string;
    locale: string;
    region_key: string | null;
    email: string | null;
    opted_out: boolean;
  }>(
    await client.query(
      `select person::text as person, given_name, family_name, locale, region_key, email, opted_out
         from campaign_audience($1)
        order by family_name, given_name, person`,
      [id],
    ),
  );
  // The names and addresses of an audience are a detail read of personal data (03 §5, note 6).
  await recordAccess(client, {
    kind: 'read',
    subject: 'campaign_audience',
    filter: { campaign_id: id },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    locale: isLocale(row.locale) ? row.locale : 'en',
    region: row.region_key,
    email: row.email,
    optedOut: row.opted_out,
  }));
}

/** What became of the email of one reader (`campaign_results`, 0099). */
export type Outcome = 'waiting' | 'sent' | 'returned' | 'failed' | 'skipped';

/** Why a reader was left out, as the list keeps it (`campaign_recipient_skipped`). */
export type SkipReason = 'no_address' | 'opted_out' | 'left' | 'refused' | 'unresolved';

/** One reader of a message that left, with what became of theirs. */
export interface Result {
  /** Null for a subscriber, and for somebody who is no longer here. */
  person: string | null;
  givenName: string | null;
  familyName: string | null;
  email: string | null;
  locale: Locale;
  outcome: Outcome;
  reason: SkipReason | null;
}

/**
 * The readers of a message or a notice that was scheduled, by family name, with what became of the email of each: whose
 * address sent it back, and who was left out and why. Read as the message itself is (`campaigns.send` in its reach; a
 * notice also with `newsletter.manage`).
 */
export async function readResults(client: Queryable, id: string): Promise<Result[]> {
  if (!isId(id)) return [];
  const rows = rowsOf<{
    person: string | null;
    given_name: string | null;
    family_name: string | null;
    email: string | null;
    locale: string;
    outcome: Outcome;
    reason: SkipReason | null;
  }>(
    await client.query(
      `select person::text as person, given_name, family_name, email, locale, outcome, reason
         from campaign_results($1)`,
      [id],
    ),
  );
  // The names and addresses of its readers are a detail read of personal data (03 §5, note 6).
  await recordAccess(client, {
    kind: 'read',
    subject: 'campaign_audience',
    filter: { campaign_id: id },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    email: row.email,
    locale: isLocale(row.locale) ? row.locale : 'en',
    outcome: row.outcome,
    reason: row.reason,
  }));
}

/** The people of a season, or of one region of it, a message may name one by one (`campaign_choices`, 0099). */
export async function readChoices(
  client: Queryable,
  season: string,
  region: string | null,
): Promise<Pickable[]> {
  if (!isId(season)) return [];
  const rows = rowsOf<{ person: string; given_name: string; family_name: string }>(
    await client.query(
      `select person::text as person, given_name, family_name from campaign_choices($1, $2)`,
      [season, region],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'campaign_people',
    filter: { season_id: season },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
  }));
}

/** How many people a group of a season holds: a status, those who lead a team (`leaders`), a team or a region. */
export interface GroupCount {
  kind: 'status' | 'role' | 'team' | 'region';
  value: string;
  people: number;
}

/** The groups of a season to send to, and of one region of it when `region` is given (`campaign_groups`, 0099). */
export async function readGroups(
  client: Queryable,
  season: string,
  region: string | null,
): Promise<GroupCount[]> {
  if (!isId(season)) return [];
  return rowsOf<GroupCount>(
    await client.query(`select kind, value, people from campaign_groups($1, $2)`, [season, region]),
  );
}

/** Someone a campaign may pick by hand. */
export interface Pickable {
  person: string;
  givenName: string;
  familyName: string;
}

export async function readPickable(client: Queryable, id: string): Promise<Pickable[]> {
  if (!isId(id)) return [];
  const rows = rowsOf<{ person: string; given_name: string; family_name: string }>(
    await client.query(
      `select person::text as person, given_name, family_name from campaign_people($1)`,
      [id],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'campaign_people',
    filter: { campaign_id: id },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
  }));
}

/** A team an audience may name, with its season, and whether it is out or still a secret. */
export interface AudienceTeam {
  team: string;
  season: string;
  name: string;
  out: boolean;
}

export async function readAudienceTeams(client: Queryable): Promise<AudienceTeam[]> {
  return rowsOf<AudienceTeam>(
    await client.query(
      `select team::text as team, season::text as season, name, is_out as out from campaign_teams()`,
    ),
  );
}

/** Whether `audience` names a team that is still a secret: nothing is sent to it, by nobody. */
export function namesSecret(audience: Audience, teams: readonly AudienceTeam[]): boolean {
  return teams.some((team) => !team.out && audience.teams.includes(team.team));
}

/**
 * The moment of a schedule: `now`, or a day and an hour (`YYYY-MM-DDTHH:MM`) in `zone`, from now on and within
 * a year. Anything else is `invalid` at `at`.
 */
async function momentOf(client: Queryable, at: string | null, zone: string): Promise<Date | null> {
  if (at === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) throw new CampaignError('invalid', ['at']);
  const [row] = rowsOf<{ at: Date | null; fits: boolean | null }>(
    await refusing(async () =>
      client.query(
        `select moment as at,
                moment >= now() - interval '1 minute' and moment <= now() + interval '1 year' as fits
           from (select ($1::timestamp at time zone $2) as moment) m`,
        [at, zone],
      ),
    ),
  );
  if (row?.at === null || row?.at === undefined || row.fits !== true) {
    throw new CampaignError('invalid', ['at']);
  }
  return row.at;
}

/** What stands before a schedule: the draft under its lock, its moment, its audience and how many of it get it. */
interface Ready {
  campaign: Campaign;
  /** The moment asked for; `null` for now. */
  moment: Date | null;
  members: AudienceMember[];
  reachable: number;
}

/**
 * Locks a draft read at `expected` and refuses what keeps it from going out at `at`: its state, its words
 * (`incomplete`, `unknown_variable`), its moment, and an audience of which nobody has an address and takes
 * campaigns (`no_audience`). Writes nothing.
 */
async function readyToGo(
  client: Queryable,
  input: { id: string; expected: number; at: string | null },
): Promise<Ready> {
  const campaign = await lockedCampaign(client, input.id, input.expected);
  if (campaign.state !== 'draft') throw new CampaignError('not_draft');
  const missing = [
    ...(campaign.subject[campaign.fallback] === undefined ? ['subject'] : []),
    ...(campaign.body[campaign.fallback] === undefined ? ['body'] : []),
  ];
  if (missing.length > 0) throw new CampaignError('incomplete', missing);
  const regions = await regionKeys(client);
  const unknown = [
    ...(unknownVariables(campaign.subject, regions).length > 0 ? ['subject'] : []),
    ...(unknownVariables(campaign.body, regions).length > 0 ? ['body'] : []),
  ];
  if (unknown.length > 0) throw new CampaignError('unknown_variable', unknown);
  const moment = await momentOf(client, input.at, campaign.timeZone ?? 'UTC');
  // Before the count: nobody is counted through such a team, and "nobody" would not be the reason.
  if (campaign.audience.teams.length > 0) {
    if (namesSecret(campaign.audience, await readAudienceTeams(client))) {
      throw new CampaignError('secret_team', ['teams']);
    }
  }

  const members = await readAudienceMembers(client, campaign.id);
  const reachable = members.filter((member) => member.email !== null && !member.optedOut).length;
  if (reachable === 0) throw new CampaignError('no_audience');
  return { campaign, moment, members, reachable };
}

/**
 * How many a draft read at `expected` would be sent to at `at`, for the question before its schedule: refused as
 * the schedule itself would be, and nothing is written.
 */
export async function checkSchedule(
  client: Queryable,
  input: { id: string; expected: number; at: string | null },
): Promise<{ recipients: number; reachable: number }> {
  const { members, reachable } = await readyToGo(client, input);
  return { recipients: members.length, reachable };
}

/**
 * Schedules a draft read at `expected`, for `at` (a moment in the campaign's season's zone, or now when null):
 * its words checked (`incomplete`, `unknown_variable`), its recipients fixed (`no_audience` when none of them
 * has an address and takes campaigns), its state `scheduled`. Gives how many will be sent to.
 */
export async function scheduleCampaign(
  client: Queryable,
  input: { id: string; expected: number; at: string | null },
): Promise<{ recipients: number; reachable: number }> {
  const { campaign, moment, members, reachable } = await readyToGo(client, input);
  await refusing(async () =>
    client.query(
      `insert into campaign_recipient
         (campaign_id, person_id, email, locale, region_key, given_name, state, skipped)
       select $1, a.person, a.email, a.locale, a.region_key, a.given_name,
              case when a.email is null or a.opted_out then 'skipped' else 'waiting' end,
              case when a.email is null then 'no_address' when a.opted_out then 'opted_out' end
         from campaign_audience($1) a`,
      [campaign.id],
    ),
  );
  const result = await refusing(async () =>
    client.query(
      `update campaign
          set state = 'scheduled', scheduled_at = coalesce($2::timestamptz, now()),
              scheduled_by = ctx_person(), recipients = $3, version = version + 1, updated_at = now()
        where id = $1 and state = 'draft'`,
      [campaign.id, moment?.toISOString() ?? null, members.length],
    ),
  );
  if (countOf(result) !== 1) throw new CampaignError('not_draft');
  await recordChange(client, {
    action: 'campaign.schedule',
    entity: 'campaign',
    entityId: campaign.id,
    fields: ['state', 'scheduled_at', 'scheduled_by', 'recipients'],
  });
  return { recipients: members.length, reachable };
}

/** Takes a scheduled campaign read at `expected` back to a draft, its recipients removed. */
export async function unscheduleCampaign(
  client: Queryable,
  input: { id: string; expected: number },
): Promise<void> {
  const campaign = await lockedCampaign(client, input.id, input.expected);
  if (campaign.state !== 'scheduled') throw new CampaignError('not_scheduled');
  await refusing(async () =>
    client.query(`delete from campaign_recipient where campaign_id = $1`, [campaign.id]),
  );
  await refusing(async () =>
    client.query(
      `update campaign
          set state = 'draft', scheduled_at = null, scheduled_by = null, recipients = 0,
              version = version + 1, updated_at = now()
        where id = $1 and state = 'scheduled'`,
      [campaign.id],
    ),
  );
  await recordChange(client, {
    action: 'campaign.unschedule',
    entity: 'campaign',
    entityId: campaign.id,
    fields: ['state', 'scheduled_at', 'scheduled_by', 'recipients'],
  });
}

/** A campaign resolved for a reader of one language and region, as the preview and the test draw it. */
export interface CampaignPreview {
  resolved: ResolvedCampaign | undefined;
  /** The region keys the season has costs or contacts for, to choose the reader's region among. */
  regions: string[];
}

/**
 * The campaign in `locale` for a reader of `region` named `name` (the sender's own name in the preview), with
 * every variable that has no value left as written and named.
 */
export async function previewCampaign(
  client: Queryable,
  input: {
    campaign: Campaign;
    locale: Locale;
    region: string | null;
    name: string | null;
    settings: TemplateSettings;
  },
): Promise<CampaignPreview> {
  const { campaign } = input;
  const season =
    campaign.season === null ? null : await readCampaignSeason(client, campaign.season);
  const values = readerValues({
    season,
    locale: input.locale,
    region: input.region,
    name: input.name,
    origins: linkOrigins(input.settings),
  });
  const resolved =
    resolveCampaign({
      subject: campaign.subject,
      body: campaign.body,
      fallback: campaign.fallback,
      locale: input.locale,
      values,
      lenient: true,
    }) ?? undefined;
  const regions =
    season === null
      ? []
      : [
          ...new Set([
            ...season.facts.costs.map((cost) => cost.region),
            ...(season.facts.contacts ?? []).map((contact) => contact.region),
          ]),
        ];
  return { resolved, regions };
}

/** The sender's own verified address and given name, in their own row. */
export async function ownAddress(
  client: Queryable,
): Promise<{ email: string; givenName: string } | null> {
  const [row] = rowsOf<{ email: string; given_name: string }>(
    await client.query(
      `select c.email, p.given_name
         from person p join person_contact c on c.person_id = p.id and c.verified_at is not null
        where p.id = ctx_person()`,
    ),
  );
  return row === undefined ? null : { email: row.email, givenName: row.given_name };
}

/**
 * Sends the campaign in `locale` for a reader of `region` to the sender's own verified address (choice 5):
 * `transactional`, kind `campaign.test`, no unsubscribe link, variables without a value left as written. At
 * most 20 a campaign (`too_many_tests`); a sender without an address is `no_address`.
 */
export async function testCampaign(
  client: Queryable,
  input: { id: string; locale: Locale; region: string | null; settings: TemplateSettings },
): Promise<void> {
  if (!isId(input.id)) throw new CampaignError('not_found');
  await client.query(`select id from campaign where id = $1 for update`, [input.id]);
  const campaign = await getCampaign(client, input.id);
  if (campaign?.kind !== 'campaign') throw new CampaignError('not_found');
  if (campaign.state !== 'draft' && campaign.state !== 'scheduled') {
    throw new CampaignError('not_draft');
  }
  if (campaign.tests >= 20) throw new CampaignError('too_many_tests');
  const own = await ownAddress(client);
  if (own === null) throw new CampaignError('no_address');
  const { resolved } = await previewCampaign(client, {
    campaign,
    locale: input.locale,
    region: input.region,
    name: own.givenName,
    settings: input.settings,
  });
  if (resolved === undefined) throw new CampaignError('incomplete');
  const layout = campaignLayout({ resolved, settings: input.settings });
  await enqueue(client, {
    priority: 'transactional',
    kind: 'campaign.test',
    recipient: own.email,
    locale: resolved.locale,
    subject: resolved.subject,
    text: layout.text,
    html: layout.html,
  });
  await refusing(async () =>
    client.query(`update campaign set tests = tests + 1 where id = $1`, [campaign.id]),
  );
  await recordChange(client, {
    action: 'campaign.test',
    entity: 'campaign',
    entityId: campaign.id,
    fields: ['tests'],
  });
}
