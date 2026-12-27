/**
 * What the pages of a message to many, of Sent, of the subscribers and of the unsubscribe link read (docs/slices/P2-08.md;
 * docs/slices/P1-22.md, 3.7), each in a transaction under the context of the permission it is read by: `campaigns.send`
 * for a message by email, `announcements.write` for one in the app, `newsletter.manage` for the subscribers, the system
 * context `mail-unsubscribe` for a link. The rules are `@platform/email/campaigns/*`; nothing here decides access beyond
 * saying which seasons and regions a form offers, which the database holds again at the post.
 */
import {
  type Actor,
  authorize,
  authorizeAnywhere,
  isPlain,
  plainContext,
} from '@platform/core/access/authorize';
import { type Queryable, withContext } from '@platform/db/context';
import {
  allAnnouncements,
  type Announcement,
  getAnnouncement,
  listAnnouncements,
  readAnnouncementTeams,
  readSender,
} from '@platform/email/campaigns/announcements';
import {
  type AudienceMember,
  type AudienceStatus,
  type Campaign,
  getCampaign,
  listCampaigns,
  namesSecret,
  ownAddress,
  type Pickable,
  previewCampaign,
  readAudienceMembers,
  readAudienceTeams,
  readChoices,
  readGroups,
  readPickable,
  readResults,
  type Result,
} from '@platform/email/campaigns/campaigns';
import { CampaignError } from '@platform/email/campaigns/errors';
import { listSubscribers, type Subscribers } from '@platform/email/campaigns/newsletter';
import {
  type CampaignTexts,
  isStarter,
  linkOrigins,
  paragraphsOf,
  readCampaignSeason,
  readerValues,
  resolveCampaign,
  starterTexts,
} from '@platform/email/campaigns/texts';
import { type UnsubscribeView, viewUnsubscribe } from '@platform/email/campaigns/unsubscribe';
import type { TemplateSettings } from '@platform/email/settings';
import { type Locale, LOCALES } from '@platform/i18n';
import { findSecrets, type SecretName } from '@platform/season/teams/secret';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { readerIn } from './readers.ts';
import { fallbackOf, type Way, type Written, writtenFrom, writtenNew } from './written.ts';

/** A season a form offers. */
export interface SeasonChoice {
  id: string;
  slug: string;
  name: Record<string, string>;
  state: string;
  timeZone: string;
}

/** A region a form offers. */
export interface RegionChoice {
  id: string;
  key: string;
  name: Record<string, string>;
}

/** Where the actor sends messages by email: the organisation, some seasons, some regions. */
export interface Reach {
  organisation: boolean;
  seasons: readonly string[];
  regions: readonly string[];
}

/** Where the actor holds `campaigns.send` plainly. */
export function campaignReach(actor: Actor): Reach {
  const context = plainContext(actor, 'campaigns.send');
  return {
    organisation: context.permissions.includes('campaigns.send'),
    seasons: context.seasons,
    regions: context.regions,
  };
}

/** The ways the actor may send in a season: by email, in the app, or both. */
export function waysOf(actor: Actor, season: string | undefined): Way[] {
  const reach = campaignReach(actor);
  return [
    ...(reach.organisation ||
    reach.regions.length > 0 ||
    (season !== undefined && reach.seasons.includes(season))
      ? (['email'] as const)
      : []),
    ...(season !== undefined && isPlain(authorize(actor, 'announcements.write', { season }))
      ? (['app'] as const)
      : []),
  ];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function namesOf(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/** Every season, the latest start first. */
async function seasonsOf(client: Queryable): Promise<SeasonChoice[]> {
  return rowsOf<{ id: string; slug: string; name: unknown; state: string; time_zone: string }>(
    await client.query(
      `select id::text as id, slug, name, state, time_zone from season
        order by starts_on desc nulls last, slug`,
    ),
  ).map((row) => ({
    id: row.id,
    slug: row.slug,
    name: namesOf(row.name),
    state: row.state,
    timeZone: row.time_zone,
  }));
}

/** Every region, in its order. */
async function regionsOf(client: Queryable): Promise<RegionChoice[]> {
  return rowsOf<{ id: string; key: string; name: unknown }>(
    await client.query(`select id::text as id, key, name from region order by position, key`),
  ).map((row) => ({ id: row.id, key: row.key, name: namesOf(row.name) }));
}

/* ---- A message that is being written ---------------------------------------------------------------------- */

/** A team to choose: how many people it has, unless it is still a secret. */
export interface TeamChoice {
  team: string;
  name: string;
  season: string;
  out: boolean;
  people: number | null;
}

/** How many people each choice of "To whom" holds; none where the message is of no season, or not by email. */
export interface Counts {
  leaders: number;
  statuses: ReadonlyMap<AudienceStatus, number>;
}

/** What keeps a draft from being sent, or is asked about before it is (docs/slices/P1-24.md, rule 6). */
export interface CampaignSecrets {
  /** It is for a team that is still a secret: nobody gets it before the team is open. */
  team: boolean;
  /** The villages, teams and leaders its words name that are still a secret. */
  names: SecretName[];
}

/** The message as somebody of one language reads it. */
export interface Preview {
  /** The language of the reader. */
  locale: Locale;
  /** Who reads it; nobody before the message is kept, or when nobody it goes to reads in this language. */
  reader: AudienceMember | undefined;
  /** The message, in the language its words come from; nothing before it is written in one. */
  message: { locale: Locale; subject: string; paragraphs: readonly string[] } | undefined;
  /** What stands in the place of each marker, for the page to draw what is typed. */
  values: Readonly<Record<string, string>>;
}

/** A message whose words a new one may start from. */
export interface Earlier {
  id: string;
  title: string;
  at: Date;
}

export interface ComposePage {
  /** The draft as it is stored; none before the first save, and for a message in the app. */
  campaign: Campaign | undefined;
  written: Written;
  season: SeasonChoice | undefined;
  ways: readonly Way[];
  /** The seasons and the regions "Someone else" chooses among, and the ones the sender may name. */
  seasons: SeasonChoice[];
  regions: RegionChoice[];
  /**
   * The regions the whole message is held to one of: those of whoever sends in regions alone, or the one a draft of
   * theirs has. None for a message to the whole season.
   */
  within: RegionChoice[];
  teams: TeamChoice[];
  people: Pickable[];
  counts: Counts | undefined;
  /** Who the draft goes to, as it is stored. */
  members: AudienceMember[];
  secrets: CampaignSecrets;
  previews: Preview[];
  earlier: Earlier[];
}

async function secretsOf(
  client: Queryable,
  campaign: Campaign | undefined,
  teams: readonly TeamChoice[],
): Promise<CampaignSecrets> {
  if (campaign?.state !== 'draft') return { team: false, names: [] };
  return {
    team: namesSecret(campaign.audience, teams),
    names: await findSecrets(client, campaign.season, [
      ...LOCALES.map((locale) => campaign.subject[locale]),
      ...LOCALES.map((locale) => campaign.body[locale]),
    ]),
  };
}

/** The words of a form that hold something, as the store keeps them. */
function textsOf(words: Written['subject']): CampaignTexts {
  const held = LOCALES.filter((locale) => words[locale] !== '');
  return Object.fromEntries(held.map((locale) => [locale, words[locale]]));
}

/**
 * The message as one reader of each language gets it: somebody it goes to, `at` places after the first in the language
 * in sight, or the sender themselves before it goes to anybody. A marker without a value stays as it was written.
 */
async function previewsOf(
  client: Queryable,
  options: {
    written: Written;
    members: readonly AudienceMember[];
    region: string | null;
    at: number;
    settings: TemplateSettings;
  },
): Promise<Preview[]> {
  const { written, members, region, at, settings } = options;
  const season = written.season === null ? null : await readCampaignSeason(client, written.season);
  const sender = (await ownAddress(client))?.givenName ?? null;
  return LOCALES.map((locale) => {
    const reader = readerIn(members, locale, locale === written.language ? at : 0);
    const values = readerValues({
      season,
      locale,
      region: reader?.region ?? region,
      name: reader?.givenName ?? sender,
      origins: linkOrigins(settings),
    });
    const resolved = resolveCampaign({
      subject: textsOf(written.subject),
      body: textsOf(written.body),
      fallback: fallbackOf(written),
      locale,
      values,
      lenient: true,
    });
    return {
      locale,
      reader,
      message: resolved ?? undefined,
      values: Object.fromEntries(values),
    };
  });
}

/** The most messages "Start from an earlier one" offers. */
const EARLIER = 8;

/** What a message in the app shows its reader: no marker is filled in it. */
function plainPreviews(written: Written): Preview[] {
  const [first] = LOCALES.filter((locale) => written.subject[locale] !== '');
  return LOCALES.map((locale) => {
    const own = written.subject[locale] === '' ? first : locale;
    return {
      locale,
      reader: undefined,
      message:
        own === undefined
          ? undefined
          : {
              locale: own,
              subject: written.subject[own],
              paragraphs: paragraphsOf(written.body[own]),
            },
      values: {},
    };
  });
}

/** The words a new message starts from: a starter's, or those of an earlier message the actor may read. */
async function wordsFrom(
  pool: pg.Pool,
  actor: Actor,
  from: string,
): Promise<{ subject: CampaignTexts; body: CampaignTexts } | undefined> {
  if (isStarter(from)) return starterTexts(from);
  if (authorizeAnywhere(actor, 'campaigns.send').allowed) {
    const campaign = await asStaff(pool, actor, 'campaigns.send', (client) =>
      getCampaign(client, from),
    );
    if (campaign !== null) return { subject: campaign.subject, body: campaign.body };
  }
  if (!authorizeAnywhere(actor, 'announcements.write').allowed) return undefined;
  const announcement = await asStaff(pool, actor, 'announcements.write', (client) =>
    getAnnouncement(client, from),
  );
  return announcement === null
    ? undefined
    : { subject: announcement.title, body: announcement.body };
}

/** Nothing is written in the app of an archived season any more. */
const waysIn = (
  ways: readonly Way[],
  id: string | null,
  seasons: readonly SeasonChoice[],
): readonly Way[] =>
  seasons.find((season) => season.id === id)?.state === 'archived'
    ? ways.filter((way) => way !== 'app')
    : ways;

/** What a page of a message is read for: a draft, a new one, or one that was posted and refused. */
export interface ComposeInput {
  /** The id of the draft. */
  id?: string | undefined;
  /** The season of a new message: the one in the frame. */
  season: string | undefined;
  /** What was posted, drawn again instead of what is stored. */
  posted?: Written | undefined;
  /** What a new message starts from. */
  from?: string | undefined;
  /** The language its fields begin in, and which of its readers is shown. */
  language: Locale;
  shown?: Locale | undefined;
  at: number;
  /** The ways a new message begins with; every one the actor has for a season is offered. */
  ways?: readonly Way[] | undefined;
  settings: TemplateSettings;
}

/** A message in the app alone, for somebody who sends no email: its season and the teams of it. */
async function composeInApp(pool: pg.Pool, actor: Actor, written: Written): Promise<ComposePage> {
  return asStaff(pool, actor, 'announcements.write', async (client) => {
    const id = written.season;
    const seasons = await seasonsOf(client);
    return {
      campaign: undefined,
      written,
      season: seasons.find((season) => season.id === id),
      ways: waysIn(['app'], id, seasons),
      seasons,
      regions: [],
      within: [],
      teams:
        id === null
          ? []
          : (await readAnnouncementTeams(client, id)).map((team) => ({ ...team, season: id })),
      people: [],
      counts: undefined,
      members: [],
      secrets: { team: false, names: [] },
      previews: plainPreviews(written),
      earlier: [],
    };
  });
}

/**
 * A message that is being written, with what its form offers and who it goes to now. `not_found` for a draft out of
 * reach; a message that left is given with its state, for its page to lead on to.
 */
export async function loadCompose(
  pool: pg.Pool,
  actor: Actor,
  input: ComposeInput,
): Promise<ComposePage> {
  const { id, posted, from, settings } = input;
  const words =
    posted !== undefined || from === undefined ? undefined : await wordsFrom(pool, actor, from);
  const reach = campaignReach(actor);
  const offered = waysOf(actor, input.season);
  /** Where neither is theirs the form is one of an email, and the store answers its post. */
  const ways: readonly Way[] = offered.length === 0 ? ['email'] : offered;
  /** Whoever sends in regions alone sends to one of them. */
  const inRegions = (season: string | null): boolean =>
    !reach.organisation &&
    reach.regions.length > 0 &&
    (season === null || !reach.seasons.includes(season));
  const fresh =
    posted ??
    writtenNew({
      season: input.season ?? null,
      region: inRegions(input.season ?? null) ? (reach.regions[0] ?? null) : null,
      ways: input.ways ?? ways.slice(0, 1),
      language: input.language,
      words,
    });
  if (id === undefined && !ways.includes('email')) {
    return composeInApp(pool, actor, { ...fresh, ways });
  }
  return asStaff(pool, actor, 'campaigns.send', async (client) => {
    const campaign = id === undefined ? undefined : await getCampaign(client, id);
    if (campaign === null || (campaign !== undefined && campaign.kind !== 'campaign')) {
      throw new CampaignError('not_found');
    }
    const written = posted ?? (campaign === undefined ? fresh : writtenFrom(campaign, input.shown));
    const seasons = await seasonsOf(client);
    const regions = await regionsOf(client);
    const within = regions.filter(
      (region) =>
        region.id === written.region ||
        (inRegions(written.season) && reach.regions.includes(region.id)),
    );
    const groups =
      written.season === null ? [] : await readGroups(client, written.season, written.region);
    const count = (kind: string, value: string): number | undefined =>
      groups.find((group) => group.kind === kind && group.value === value)?.people;
    const teams = (await readAudienceTeams(client))
      .filter(
        (team) =>
          written.season === null ||
          team.season === written.season ||
          written.audience.seasons.includes(team.season) ||
          written.audience.teams.includes(team.team),
      )
      .map((team) => ({ ...team, people: team.out ? (count('team', team.team) ?? 0) : null }));
    const members = campaign === undefined ? [] : await readAudienceMembers(client, campaign.id);
    return {
      campaign,
      written,
      season: seasons.find((season) => season.id === written.season),
      ways: campaign === undefined ? waysIn(ways, written.season, seasons) : ['email'],
      seasons: seasons.filter(
        (season) =>
          reach.organisation || reach.regions.length > 0 || reach.seasons.includes(season.id),
      ),
      // Held to one region already, "Someone else" chooses among no other.
      regions: regions.filter(
        (region) => within.length === 0 || written.audience.regions.includes(region.id),
      ),
      within,
      teams,
      people:
        campaign !== undefined
          ? await readPickable(client, campaign.id)
          : written.season === null
            ? []
            : await readChoices(client, written.season, written.region),
      counts:
        // Between several regions the numbers would be those of the one that was chosen when the page was read.
        written.season === null || within.length > 1
          ? undefined
          : {
              leaders: count('role', 'leaders') ?? 0,
              statuses: new Map(
                groups
                  .filter((group) => group.kind === 'status')
                  .map((group) => [group.value as AudienceStatus, group.people]),
              ),
            },
      members,
      secrets: await secretsOf(client, campaign, teams),
      previews: await previewsOf(client, {
        written,
        members,
        region: regions.find((region) => region.id === written.region)?.key ?? null,
        at: input.at,
        settings,
      }),
      earlier:
        campaign === undefined
          ? (await listCampaigns(client))
              .filter((each) => each.kind === 'campaign' && each.sentAt !== null)
              .slice(0, EARLIER)
              .map((each) => ({ id: each.id, title: each.name, at: each.sentAt ?? each.updatedAt }))
          : [],
    };
  });
}

/* ---- What was sent ------------------------------------------------------------------------------------------ */

export interface SentList {
  campaigns: Campaign[];
  announcements: Announcement[];
  /** The names of the teams and of the regions the rows are for, by id. */
  teams: ReadonlyMap<string, string>;
  regions: ReadonlyMap<string, Readonly<Record<string, string>>>;
}

/** Every message the actor reads in the office, by email and in the app, each under its own permission. */
export async function loadSentList(pool: pg.Pool, actor: Actor): Promise<SentList> {
  const { campaigns, teams, regions } = await asStaff(
    pool,
    actor,
    'campaigns.send',
    async (client) => ({
      campaigns: await listCampaigns(client),
      teams: await readAudienceTeams(client),
      regions: await regionsOf(client),
    }),
  );
  return {
    campaigns,
    announcements: authorizeAnywhere(actor, 'announcements.write').allowed
      ? await asStaff(pool, actor, 'announcements.write', allAnnouncements)
      : [],
    teams: new Map(teams.map((team) => [team.team, team.name])),
    regions: new Map(regions.map((region) => [region.id, region.name])),
  };
}

/** One message that left, or waits for its day. */
export type SentMessage =
  | {
      way: 'email';
      campaign: Campaign;
      /** Who sent it; nobody for what the site sends by itself. */
      sender: string | null;
      results: Result[];
      /** What it said, one for each language it is written in, as somebody of its own region reads it. */
      messages: { locale: Locale; subject: string; paragraphs: readonly string[] }[];
    }
  | {
      way: 'app';
      announcement: Announcement;
      sender: string | null;
      messages: { locale: Locale; subject: string; paragraphs: readonly string[] }[];
      /** The season is archived: nothing in it is taken away any more. */
      archived: boolean;
    };

/** What a message by email said, with the name of whoever reads the page in the place of the reader's. */
async function messagesOf(
  client: Queryable,
  campaign: Campaign,
  settings: TemplateSettings,
): Promise<{ locale: Locale; subject: string; paragraphs: readonly string[] }[]> {
  const name = (await ownAddress(client))?.givenName ?? null;
  const region =
    campaign.region === null
      ? null
      : ((await regionsOf(client)).find((each) => each.id === campaign.region)?.key ?? null);
  const messages: { locale: Locale; subject: string; paragraphs: readonly string[] }[] = [];
  for (const locale of LOCALES) {
    if ((campaign.subject[locale] ?? '') === '') continue;
    const { resolved } = await previewCampaign(client, {
      campaign,
      locale,
      region,
      name,
      settings,
    });
    if (resolved?.locale === locale) messages.push(resolved);
  }
  return messages;
}

/** The message of `id`, under the permission of the way it went; `not_found` for none the actor reads. */
export async function loadSentMessage(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  settings: TemplateSettings,
): Promise<SentMessage> {
  const byEmail = await asStaff(pool, actor, 'campaigns.send', async (client) => {
    const campaign = await getCampaign(client, id);
    if (campaign === null) return undefined;
    // A draft has gone to nobody: its page is another one, and nobody is named for the way there.
    const drafted = campaign.state === 'draft';
    return {
      way: 'email' as const,
      campaign,
      sender: await readSender(client, id),
      results: drafted ? [] : await readResults(client, id),
      messages: await messagesOf(client, campaign, settings),
    };
  });
  if (byEmail !== undefined) return byEmail;
  if (!authorizeAnywhere(actor, 'announcements.write').allowed)
    throw new CampaignError('not_found');
  return asStaff(pool, actor, 'announcements.write', async (client) => {
    const announcement = await getAnnouncement(client, id);
    if (announcement === null) throw new CampaignError('not_found');
    const seasons = await seasonsOf(client);
    return {
      way: 'app' as const,
      announcement,
      sender: await readSender(client, id),
      archived: seasons.find((season) => season.id === announcement.season)?.state === 'archived',
      messages: LOCALES.flatMap((locale) => {
        const subject = announcement.title[locale];
        return subject === undefined
          ? []
          : [
              {
                locale,
                subject,
                paragraphs: paragraphsOf(announcement.body[locale] ?? announcement.body.en),
              },
            ];
      }),
    };
  });
}

/** What was sent in the app in one season, for whoever writes there and sends no email. */
export async function loadAnnouncements(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<{ season: SeasonChoice; announcements: Announcement[] }> {
  return asStaff(pool, actor, 'announcements.write', async (client) => {
    const found = (await seasonsOf(client)).find((each) => each.id === season);
    if (found === undefined) throw new CampaignError('not_found');
    return { season: found, announcements: await listAnnouncements(client, season) };
  });
}

/* ---- The subscribers, and the link that stops the emails ---------------------------------------------------- */

/** The subscribers, under `newsletter.manage` for the organisation. */
export async function loadSubscribers(pool: pg.Pool, actor: Actor): Promise<Subscribers> {
  return asStaff(pool, actor, 'newsletter.manage', listSubscribers);
}

/** What the token of a link stops, under `mail-unsubscribe`; undefined for one no message carried. */
export async function loadUnsubscribe(
  pool: pg.Pool,
  token: string,
): Promise<UnsubscribeView | undefined> {
  return withContext(pool, { system: 'mail-unsubscribe' }, (client) =>
    viewUnsubscribe(client, token),
  );
}
