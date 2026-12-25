/**
 * What the pages of campaigns, announcements, the newsletter and the unsubscribe link read
 * (docs/slices/P2-08.md), each in one transaction under the context of the permission its route was guarded
 * by: `campaigns.send` for the campaigns, `announcements.write` for a season's announcements,
 * `newsletter.manage` for the subscribers, the system context `mail-unsubscribe` for a link. The rules are
 * `@platform/email/campaigns/*`; nothing here decides access beyond saying which seasons and regions a form
 * offers, which the database holds again at the post.
 */
import { type Actor, plainContext } from '@platform/core/access/authorize';
import { type Announcement, listAnnouncements } from '@platform/email/campaigns/announcements';
import {
  type AudienceMember,
  type AudienceTeam,
  type Campaign,
  type CampaignPreview,
  getCampaign,
  listCampaigns,
  namesSecret,
  ownAddress,
  type Pickable,
  previewCampaign,
  readAudienceMembers,
  readAudienceTeams,
  readPickable,
} from '@platform/email/campaigns/campaigns';
import { CampaignError } from '@platform/email/campaigns/errors';
import { listSubscribers, type Subscribers } from '@platform/email/campaigns/newsletter';
import { type UnsubscribeView, viewUnsubscribe } from '@platform/email/campaigns/unsubscribe';
import type { TemplateSettings } from '@platform/email/settings';
import { withContext, type Queryable } from '@platform/db/context';
import { type Locale, LOCALES } from '@platform/i18n';
import { findSecrets, type SecretName } from '@platform/season/teams/secret';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';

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

/** Where the actor sends campaigns: the organisation, some seasons, some regions. */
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

export interface CampaignsPage {
  campaigns: Campaign[];
  seasons: SeasonChoice[];
  regions: RegionChoice[];
}

/** The campaigns and notices the actor reads, and what the form of a new one offers. */
export async function loadCampaigns(pool: pg.Pool, actor: Actor): Promise<CampaignsPage> {
  return asStaff(pool, actor, 'campaigns.send', async (client) => ({
    campaigns: await listCampaigns(client),
    seasons: await seasonsOf(client),
    regions: await regionsOf(client),
  }));
}

/** What keeps a draft from being sent, or is asked about before it is (docs/slices/P1-24.md, rule 6). */
export interface CampaignSecrets {
  /** It is for a team that is still a secret: nobody gets it before the team is open. */
  team: boolean;
  /** The villages, teams and leaders its words name that are still a secret. */
  names: SecretName[];
}

async function secretsOf(
  client: Queryable,
  campaign: Campaign,
  teams: readonly AudienceTeam[],
): Promise<CampaignSecrets> {
  if (campaign.state !== 'draft') return { team: false, names: [] };
  return {
    team: namesSecret(campaign.audience, teams),
    names: await findSecrets(client, campaign.season, [
      ...LOCALES.map((locale) => campaign.subject[locale]),
      ...LOCALES.map((locale) => campaign.body[locale]),
    ]),
  };
}

export interface CampaignPage {
  campaign: Campaign;
  secrets: CampaignSecrets;
  seasons: SeasonChoice[];
  regions: RegionChoice[];
  teams: AudienceTeam[];
  people: Pickable[];
  members: AudienceMember[];
  /** The message in each language it is written in, its markers filled in as the preview fills them. */
  messages: { locale: Locale; subject: string; paragraphs: readonly string[] }[];
}

/**
 * The messages of a campaign as a reader of its own region gets them, one for each language it is written in,
 * with the name of whoever reads the page in the place of the reader's, as the preview has it.
 */
async function messagesOf(
  client: Queryable,
  campaign: Campaign,
  region: string | null,
  settings: TemplateSettings,
): Promise<CampaignPage['messages']> {
  const messages: CampaignPage['messages'] = [];
  const name = (await ownAddress(client))?.givenName ?? null;
  for (const locale of LOCALES) {
    if ((campaign.subject[locale] ?? '') === '') continue;
    const { resolved } = await previewCampaign(client, {
      campaign,
      locale,
      region,
      name,
      settings,
    });
    if (resolved?.locale !== locale) continue;
    messages.push({ locale, subject: resolved.subject, paragraphs: resolved.paragraphs });
  }
  return messages;
}

/** One campaign with what its form offers and who it reaches now; `not_found` for none within reach. */
export async function loadCampaign(
  pool: pg.Pool,
  actor: Actor,
  id: string,
  settings: TemplateSettings,
): Promise<CampaignPage> {
  return asStaff(pool, actor, 'campaigns.send', async (client) => {
    const campaign = await getCampaign(client, id);
    if (campaign === null) throw new CampaignError('not_found');
    const own = campaign.kind === 'campaign';
    const regions = await regionsOf(client);
    const region = regions.find((each) => each.id === campaign.region)?.key ?? null;
    const teams = own ? await readAudienceTeams(client) : [];
    return {
      campaign,
      secrets: await secretsOf(client, campaign, teams),
      seasons: await seasonsOf(client),
      regions,
      teams,
      people: own ? await readPickable(client, campaign.id) : [],
      members: own ? await readAudienceMembers(client, campaign.id) : [],
      messages: await messagesOf(client, campaign, region, settings),
    };
  });
}

export interface PreviewPage {
  campaign: Campaign;
  secrets: CampaignSecrets;
  /** The language and the region of the reader the message is drawn for. */
  locale: Locale;
  region: string | null;
  preview: CampaignPreview;
  members: AudienceMember[];
  /** The sender's own verified address, where a test goes; null when they have none. */
  address: string | null;
  /** The regions, for the names of the reader's region to choose among. */
  regions: RegionChoice[];
}

/** The language most of `members` read; the campaign's fallback language when it reaches nobody. */
function mostRead(members: readonly AudienceMember[], fallback: Locale): Locale {
  const counts = LOCALES.map((locale) => ({
    locale,
    count: members.filter((member) => member.locale === locale).length,
  }));
  const most = counts.reduce((best, each) => (each.count > best.count ? each : best), {
    locale: fallback,
    count: 0,
  });
  return most.locale;
}

/**
 * One campaign in `locale` for a reader of `region`, named as the sender is; who it reaches now; and where a
 * test would go. Without a language the one most of its people read, without a region the campaign's own; null
 * is a reader of no region. `not_found` for a campaign out of reach or a notice of the newsletter.
 */
export async function loadPreview(
  pool: pg.Pool,
  actor: Actor,
  input: {
    id: string;
    locale: Locale | undefined;
    region: string | null | undefined;
    settings: TemplateSettings;
  },
): Promise<PreviewPage> {
  return asStaff(pool, actor, 'campaigns.send', async (client) => {
    const campaign = await getCampaign(client, input.id);
    if (campaign?.kind !== 'campaign') throw new CampaignError('not_found');
    const own = await ownAddress(client);
    const members = await readAudienceMembers(client, campaign.id);
    const regions = await regionsOf(client);
    const locale = input.locale ?? mostRead(members, campaign.fallback);
    const region =
      input.region === undefined
        ? (regions.find((each) => each.id === campaign.region)?.key ?? null)
        : input.region;
    return {
      campaign,
      secrets: await secretsOf(client, campaign, await readAudienceTeams(client)),
      locale,
      region,
      preview: await previewCampaign(client, {
        campaign,
        locale,
        region,
        name: own?.givenName ?? null,
        settings: input.settings,
      }),
      members,
      address: own?.email ?? null,
      regions,
    };
  });
}

export interface AnnouncementsPage {
  season: SeasonChoice;
  announcements: Announcement[];
}

/** A season's announcements under `announcements.write`; `not_found` for no such season. */
export async function loadAnnouncements(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<AnnouncementsPage> {
  return asStaff(pool, actor, 'announcements.write', async (client) => {
    const found = (await seasonsOf(client)).find((each) => each.id === season);
    if (found === undefined) throw new CampaignError('not_found');
    return { season: found, announcements: await listAnnouncements(client, season) };
  });
}

export interface NewsletterPage {
  subscribers: Subscribers;
  notices: Campaign[];
  seasons: SeasonChoice[];
}

/** The subscribers and the notices sent to them, under `newsletter.manage` for the organisation. */
export async function loadNewsletter(pool: pg.Pool, actor: Actor): Promise<NewsletterPage> {
  return asStaff(pool, actor, 'newsletter.manage', async (client) => ({
    subscribers: await listSubscribers(client),
    notices: (await listCampaigns(client)).filter((campaign) => campaign.kind === 'newsletter'),
    seasons: await seasonsOf(client),
  }));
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
