/**
 * What the pages of messages to many read before they are drawn (docs/slices/P1-23.md, sections 4 and 9;
 * docs/slices/P1-22.md, 3.7): Sent, with one message beside it, and the page a message is written on. The short addresses
 * and those the forms are posted to, when a post is refused, read the same.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Announcement } from '@platform/email/campaigns/announcements';
import type { Campaign } from '@platform/email/campaigns/campaigns';
import { isLocale, type Locale } from '@platform/i18n';

import { templateSettings } from '../../mail.ts';
import { placeOf } from '../../panel/nav.ts';
import { type FrameSeason, panelFrame } from '../../panel/season.ts';
import { withQuery } from '../staff/paths.ts';
import { everyParameter, everySeason } from '../surveys/view.ts';
import {
  type ComposePage,
  loadCompose,
  loadSentList,
  loadSentMessage,
  type SentMessage,
} from './load.ts';
import {
  DRAFT_PATTERN,
  draftPath,
  FROM_PARAMETER,
  HOW_PARAMETER,
  LANGUAGE_FIELD,
  NEW_MESSAGE_PATH,
  readerAt,
  SENT_PATH,
  SENT_PATTERN,
  sentPath,
} from './paths.ts';
import type { Refusal } from './refusal.ts';
import type { Names } from './words.ts';
import { isWay, type Written } from './written.ts';

/** A row of Sent: a message by email with its state, or one in the app, which left when it was written. */
export type SentItem =
  | { way: 'email'; id: string; at: Date; waits: boolean; campaign: Campaign }
  | { way: 'app'; id: string; at: Date; waits: false; announcement: Announcement };

export interface SentScreenList {
  /** What was not sent yet, the last one written first, and what left, the newest first. */
  waiting: readonly SentItem[];
  sent: readonly SentItem[];
  /** The names of the teams and of the regions they are for, by id. */
  names: Names;
  /** Whether every season's are drawn, and whether another season has more than this one. */
  every: boolean;
  others: boolean;
  /** The season in the frame; none before there is one. */
  season: FrameSeason | undefined;
  /** It is another than the one shown unasked: the links say it. */
  carried: boolean;
}

const itemOfCampaign = (campaign: Campaign): SentItem => {
  const waits = campaign.state === 'draft' || campaign.state === 'scheduled';
  return {
    way: 'email',
    id: campaign.id,
    at: waits ? campaign.updatedAt : (campaign.sentAt ?? campaign.startedAt ?? campaign.updatedAt),
    waits,
    campaign,
  };
};

const itemOfAnnouncement = (announcement: Announcement): SentItem => ({
  way: 'app',
  id: announcement.id,
  at: announcement.createdAt,
  waits: false,
  announcement,
});

const seasonOf = (item: SentItem): string | null =>
  item.way === 'email' ? item.campaign.season : item.announcement.season;

/** The links of the list, and of what is opened from it, keep the season of the frame and whether every season's are drawn. */
export function listPath(
  list: Pick<SentScreenList, 'every' | 'season' | 'carried'>,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  const { every, season, carried } = list;
  return withQuery(SENT_PATH, url, {
    ...(season !== undefined && carried ? { season: season.id } : {}),
    ...everyParameter(every),
    ...parameters,
  });
}

/** Where a row leads: a draft is gone on with, everything else is read. */
export function rowPath(
  item: Pick<SentItem, 'id'> & { campaign?: Campaign },
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  const path = item.campaign?.state === 'draft' ? draftPath(item.id) : sentPath(item.id);
  return withQuery(path, url, { ...everyParameter(everySeason(url)), ...parameters });
}

async function listOf(
  locals: App.Locals,
  actor: Actor,
  place: { pattern: string; path: string; params: Readonly<Record<string, string>> },
  url: URL,
): Promise<SentScreenList> {
  const { season, carried } = await panelFrame(
    locals,
    actor,
    placeOf(place.pattern, place.path, place.params),
    url,
  );
  const { campaigns, announcements, teams, regions } = await loadSentList(
    locals.services().pool,
    actor,
  );
  const items = [...campaigns.map(itemOfCampaign), ...announcements.map(itemOfAnnouncement)].sort(
    (one, other) => other.at.getTime() - one.at.getTime(),
  );
  // What is of no season is the organisation's, and is found whichever season is in the frame.
  const own = items.filter(
    (item) => season === undefined || [null, season.id].includes(seasonOf(item)),
  );
  const every = everySeason(url);
  const drawn = every ? items : own;
  return {
    waiting: drawn.filter((item) => item.waits),
    sent: drawn.filter((item) => !item.waits),
    names: { teams, regions },
    every,
    others: own.length < items.length,
    season,
    carried,
  };
}

/** The list with nothing open. */
export async function readSentList(
  locals: App.Locals,
  actor: Actor,
  url: URL,
): Promise<SentScreenList> {
  return listOf(locals, actor, { pattern: SENT_PATH, path: SENT_PATH, params: {} }, url);
}

export interface SentScreen {
  message: SentMessage;
  list: SentScreenList;
  /** The language its words are shown in, when the address names one it is written in. */
  language: Locale | undefined;
}

/** The language an address names for the words of a message. */
export function languageAt(url: URL): Locale | undefined {
  const named = url.searchParams.get(LANGUAGE_FIELD);
  return isLocale(named) ? named : undefined;
}

/** One message with the list beside it; refuses with `not_found` one the actor does not reach. */
export async function readSentScreen(
  locals: App.Locals,
  actor: Actor,
  id: string,
  url: URL,
): Promise<SentScreen> {
  const message = await loadSentMessage(
    locals.services().pool,
    actor,
    id,
    templateSettings(locals.settings),
  );
  const list = await listOf(
    locals,
    actor,
    { pattern: SENT_PATTERN, path: sentPath(id), params: { campaign: id } },
    url,
  );
  const named = languageAt(url);
  return {
    message,
    list,
    language: message.messages.find((each) => each.locale === named)?.locale,
  };
}

/** The language of the field a refusal names, so that the field is in sight: `subject.ro`. */
function languageAtFault(refusal: Refusal | undefined): Locale | undefined {
  if (refusal?.kind !== 'refused') return undefined;
  return refusal.fields.map((field) => field.split('.')[1]).find(isLocale);
}

/**
 * The page a message is written on: a new one, of the season in the frame, a draft, or what a refused post held. The
 * frame of a page that is posted to is the one of the page it stands for.
 */
export async function readCompose(
  locals: App.Locals,
  actor: Actor,
  options: {
    url: URL;
    locale: Locale;
    id?: string | undefined;
    /** The season an address of before names, for whoever writes in the app alone. */
    season?: string | undefined;
    posted?: Written | undefined;
    refusal?: Refusal | undefined;
  },
): Promise<ComposePage> {
  const { url, locale, id, posted, refusal } = options;
  const place =
    id === undefined
      ? placeOf(NEW_MESSAGE_PATH, NEW_MESSAGE_PATH, {})
      : placeOf(DRAFT_PATTERN, draftPath(id), { campaign: id });
  const season = options.season ?? (await panelFrame(locals, actor, place, url)).season?.id;
  const how = url.searchParams.get(HOW_PARAMETER);
  const fault = languageAtFault(refusal);
  return loadCompose(locals.services().pool, actor, {
    id,
    season,
    posted: posted === undefined || fault === undefined ? posted : { ...posted, language: fault },
    from: url.searchParams.get(FROM_PARAMETER) ?? undefined,
    language: languageAt(url) ?? locale,
    shown: languageAt(url),
    at: readerAt(url),
    ways: isWay(how) ? [how] : undefined,
    settings: templateSettings(locals.settings),
  });
}
