/**
 * The words of what is sent to many (docs/slices/P2-08.md; docs/slices/P1-22.md, 3.7): whom a message is for, who does
 * not get it and why, its day, a refusal and the line after an action, each a message key of `@platform/i18n`.
 */
import type {
  AudienceRole,
  Campaign,
  CampaignState,
  Result,
} from '@platform/email/campaigns/campaigns';
import type { CampaignErrorCode } from '@platform/email/campaigns/errors';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { countText, nameIn } from '../applications/words.ts';
import { whoText } from '../panel/question.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { languageInText } from '../staff/words.ts';
import type { Readers } from './readers.ts';
import type { SentItem } from './screen.ts';
import { type Whom, whomOf } from './written.ts';

/** A message's state in words: the result of a search says it. */
const STATES: Readonly<Record<CampaignState, MessageKey>> = {
  draft: 'campaign.state.draft',
  scheduled: 'campaign.state.scheduled',
  sending: 'campaign.state.sending',
  sent: 'campaign.state.sent',
};

export function stateText(t: Translate, state: CampaignState): string {
  return t(STATES[state]);
}

/** A campaign's name as a list shows it: a notice of the newsletter is named by its kind of notice. */
export function campaignTitle(t: Translate, campaign: Campaign): string {
  if (campaign.notice === 'announced') return t('campaign.notice.announced');
  if (campaign.notice === 'registration_open') return t('campaign.notice.registration_open');
  if (campaign.notice === 'event') return t('campaign.notice.event');
  return campaign.name;
}

/** A role an audience may name, in words. */
export function roleText(t: Translate, role: AudienceRole): string {
  return t(`roles.role.${role}`);
}

/** The five answers to "To whom". */
export const WHOM_WORDS: Readonly<Record<Whom, MessageKey>> = {
  season: 'message.whom.season',
  teams: 'campaign.audience.teams',
  leaders: 'message.whom.leaders',
  waiting: 'message.whom.waiting',
  else: 'message.whom.else',
};

const listText = (locale: Locale, words: readonly string[]): string =>
  new Intl.ListFormat(siteDateLocale(locale), { type: 'conjunction' }).format(words);

/** The most teams a line names; more are counted. */
const TEAMS_NAMED = 2;

/** Some teams, by name, or by their number; a name that is not known is counted too. */
export function teamsText(
  t: Translate,
  locale: Locale,
  teams: readonly string[],
  names: ReadonlyMap<string, string>,
): string {
  const known = teams.map((team) => names.get(team)).filter((name) => name !== undefined);
  return known.length === teams.length && teams.length <= TEAMS_NAMED
    ? listText(locale, known)
    : t(plural(locale, 'message.whom.teams', teams.length), {
        count: countText(locale, teams.length),
      });
}

/** The names of what a message is for, by id. */
export interface Names {
  teams: ReadonlyMap<string, string>;
  regions: ReadonlyMap<string, Readonly<Record<string, string>>>;
}

/**
 * Whom a message is for, as a row and the three dots of its record say it. One that is held to a region says which: "the
 * whole season" of it is the region alone.
 */
export function audienceText(
  t: Translate,
  locale: Locale,
  { audience, region }: Pick<Campaign, 'audience' | 'region'>,
  names: Names,
): string {
  const whom = whomOf(audience);
  const name = region === null ? undefined : names.regions.get(region);
  const where = name === undefined ? '' : nameIn(name, locale);
  if (whom === 'season' && where !== '') return where;
  const people =
    whom === 'teams'
      ? teamsText(t, locale, audience.teams, names.teams)
      : t(whom === 'else' ? 'message.whom.chosen' : WHOM_WORDS[whom]);
  return where === '' ? people : `${people}, ${where}`;
}

/** The line under a message in the list: whom it is for and how it goes, or that it is a draft. */
export function itemText(t: Translate, locale: Locale, item: SentItem, names: Names): string {
  if (item.way === 'app') {
    const { teams, emailed } = item.announcement;
    const whom =
      teams.length === 0 ? t(WHOM_WORDS.season) : teamsText(t, locale, teams, names.teams);
    return `${whom}, ${t(emailed ? 'message.way.both' : 'message.way.app')}`;
  }
  const { campaign } = item;
  if (campaign.kind !== 'campaign') {
    return `${t('panel.tab.subscribers')}, ${t('message.way.itself')}`;
  }
  const whom = audienceText(t, locale, campaign, names);
  if (campaign.state !== 'draft') return `${whom}, ${t('message.way.email')}`;
  // The names of teams and of a region keep their capital inside the sentence.
  const kind = whomOf(campaign.audience);
  return t('message.draft', {
    whom:
      kind === 'teams' || (kind === 'season' && campaign.region !== null)
        ? whom
        : whom.charAt(0).toLocaleLowerCase(locale) + whom.slice(1),
  });
}

/** The languages in a sentence: "Romanian and Spanish". */
export const languagesText = (locale: Locale, languages: readonly Locale[]): string =>
  listText(
    locale,
    languages.map((language) => languageInText(locale, language)),
  );

/** A counted text, its number written in the page's language. */
export const counted = (
  t: Translate,
  locale: Locale,
  base: string,
  count: number,
  others: Readonly<Record<string, string>> = {},
): string => t(plural(locale, base, count), { count: countText(locale, count), ...others });

/** The name of somebody, as every list of people writes it. */
export const fullName = (person: { givenName: string | null; familyName: string | null }): string =>
  [person.givenName, person.familyName].filter((part) => part !== null).join(' ');

/** Who does not get it although it is for them, a sentence each: they stopped these emails, or no address is confirmed. */
export function leftOutLines(t: Translate, locale: Locale, readers: Readers): string[] {
  return (['stopped', 'unreached'] as const)
    .filter((group) => readers[group].length > 0)
    .map((group) =>
      t(plural(locale, `message.who.${group}`, readers[group].length), {
        who: whoText(locale, readers[group].map(fullName)),
      }),
    );
}

/** A list of names longer than its frame is reached by the keyboard, which moves it: nothing in it takes the focus. */
export const scrolls = (names: readonly unknown[]): 0 | undefined =>
  names.length > 5 ? 0 : undefined;

/** Why somebody did not get a message that left, or what became of theirs. */
export function resultText(t: Translate, result: Pick<Result, 'outcome' | 'reason'>): string {
  return t(
    `message.why.${result.outcome === 'skipped' ? (result.reason ?? 'failed') : result.outcome}`,
  );
}

/** The day and the hour of a message where its season takes place: "Wednesday 2 June at 18:20". */
export function momentText(
  locale: Locale,
  at: Date,
  timeZone: string | null,
  now: Date = new Date(),
): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(at.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: 'numeric' }),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: timeZone ?? DEFAULT_TIME_ZONE,
  }).format(at);
}

/** The same on a row, short: "20 June, 9:00". */
export function shortMoment(locale: Locale, at: Date, timeZone: string | null): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: timeZone ?? DEFAULT_TIME_ZONE,
  }).format(at);
}

/** The sentence of each refusal; `form` is a post the page did not read, `failed` anything else. */
const REFUSALS: Readonly<Record<CampaignErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'campaign.refused.not_found',
  invalid: 'campaign.refused.invalid',
  unknown_variable: 'campaign.refused.unknown_variable',
  stale: 'campaign.refused.stale',
  not_draft: 'campaign.refused.not_draft',
  not_scheduled: 'campaign.refused.not_scheduled',
  incomplete: 'campaign.refused.incomplete',
  no_audience: 'campaign.refused.no_audience',
  secret_team: 'campaign.refused.secret_team',
  out_of_reach: 'campaign.refused.out_of_reach',
  no_address: 'campaign.refused.no_address',
  too_many_tests: 'campaign.refused.too_many_tests',
  archived: 'campaign.refused.archived',
  not_state: 'campaign.refused.not_state',
  form: 'campaign.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: CampaignErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The name of each field a refusal may name; a text of one language is named by its field. */
const FIELDS: Readonly<Record<string, MessageKey>> = {
  whom: 'message.whom',
  season: 'campaign.field.season',
  region: 'campaign.field.region',
  subject: 'campaign.field.subject',
  body: 'campaign.field.body',
  title: 'campaign.field.subject',
  seasons: 'campaign.audience.seasons',
  statuses: 'campaign.audience.statuses',
  teams: 'campaign.audience.teams',
  regions: 'campaign.audience.regions',
  roles: 'campaign.audience.roles',
  people: 'campaign.audience.people',
  at: 'campaign.field.at',
  locale: 'campaign.field.locale',
  expected: 'campaign.field.expected',
};

/** A field of a refusal in words with what is wrong with it, or its name alone. */
export function fieldText(t: Translate, field: string): string {
  const name = field.split('.')[0] ?? field;
  const key = FIELDS[name];
  const label = key === undefined ? field : t(key);
  return name === 'at' ? `${label}: ${t('campaign.fault.at')}` : label;
}

/** The fields of a refusal in words, each once, the unknown ones left out. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  const keys = fields
    .map((field) => FIELDS[field.split('.')[0] ?? field])
    .filter((key): key is MessageKey => key !== undefined);
  return [...new Set(keys)].map((key) => t(key)).join(', ');
}

/** What each action did, as the line `?done=` shows. */
const DONE: Readonly<Record<string, MessageKey>> = {
  save: 'campaign.done.save',
  remove: 'campaign.done.remove',
  schedule: 'campaign.done.schedule',
  send: 'campaign.done.send',
  unschedule: 'campaign.done.unschedule',
  test: 'campaign.done.test',
  write: 'announcement.done.write',
  'write.emailed': 'announcement.done.emailed',
  'announcement.remove': 'announcement.done.remove',
  'subscriber.remove': 'newsletter.done.remove',
};

/** The line of `?done=`, or nothing for a value that names no action. */
export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}
