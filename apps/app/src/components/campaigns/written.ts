/**
 * What the form of a message holds (docs/slices/P1-22.md, 3.7): to whom, how, and what it says in three languages, read
 * from a post, from a draft, or as a new one begins. Data alone: no database and no words.
 *
 * To whom is one choice of five, and the audience of the store (docs/slices/P2-08.md, choice 1) what it stands for: the
 * whole season is whoever was accepted, the team leaders are two roles, the waiting list is a status, and "Someone else"
 * is every list of the audience. An audience that is none of the first four is drawn as "Someone else".
 */
import { normalId } from '@platform/core/access/scopes';
import {
  AUDIENCE_ROLES,
  AUDIENCE_STATUSES,
  type Audience,
  type Campaign,
  EMPTY_AUDIENCE,
} from '@platform/email/campaigns/campaigns';
import type { CampaignTexts } from '@platform/email/campaigns/texts';
import { isLocale, type Locale, LOCALES } from '@platform/i18n';

export const WHOM = ['season', 'teams', 'leaders', 'waiting', 'else'] as const;
export type Whom = (typeof WHOM)[number];

/** The ways a message goes. In the app it reaches the whole season or some teams, and nobody else. */
export const WAYS = ['email', 'app'] as const;
export type Way = (typeof WAYS)[number];

export const APP_WHOM: readonly Whom[] = ['season', 'teams'];

/** The audience four of the choices stand for; the teams are the ones that were ticked. */
const SEASON_AUDIENCE: Audience = { ...EMPTY_AUDIENCE, statuses: ['accepted'] };
const LEADERS_AUDIENCE: Audience = {
  ...EMPTY_AUDIENCE,
  roles: ['team_leader', 'assistant_leader'],
};
const WAITING_AUDIENCE: Audience = { ...EMPTY_AUDIENCE, statuses: ['waitlisted'] };

export function audienceOf(whom: Whom, given: Audience): Audience {
  switch (whom) {
    case 'season':
      return SEASON_AUDIENCE;
    case 'teams':
      return { ...EMPTY_AUDIENCE, teams: given.teams };
    case 'leaders':
      return LEADERS_AUDIENCE;
    case 'waiting':
      return WAITING_AUDIENCE;
    case 'else':
      return given;
  }
}

const same = (one: readonly string[], other: readonly string[]): boolean =>
  one.length === other.length && one.every((each) => other.includes(each));

const LISTS = Object.keys(EMPTY_AUDIENCE) as (keyof Audience)[];

function sameAudience(one: Audience, other: Audience): boolean {
  return LISTS.every((list) => same(one[list], other[list]));
}

/** Whether nothing was chosen: the store would read that as everybody who ever applied. */
export const isEmptyAudience = (audience: Audience): boolean =>
  LISTS.every((list) => audience[list].length === 0);

/** The choice an audience is drawn as. */
export function whomOf(audience: Audience): Whom {
  if (sameAudience(audience, SEASON_AUDIENCE)) return 'season';
  if (sameAudience(audience, LEADERS_AUDIENCE)) return 'leaders';
  if (sameAudience(audience, WAITING_AUDIENCE)) return 'waiting';
  return audience.teams.length > 0 && sameAudience(audience, audienceOf('teams', audience))
    ? 'teams'
    : 'else';
}

/** The words of a form, one text a language; empty where nothing was written. */
export type Words = Readonly<Record<Locale, string>>;

export interface Written {
  whom: Whom;
  /** The lists as the form holds them, whatever `whom` says: a choice made and left again is not lost. */
  audience: Audience;
  /** The season the message is of, and the region of whoever sends in one alone. */
  season: string | null;
  region: string | null;
  ways: readonly Way[];
  subject: Words;
  body: Words;
  /** The language whose fields are in sight. */
  language: Locale;
}

const NO_WORDS: Words = { en: '', ro: '', es: '' };

export const wordsOf = (texts: CampaignTexts): Words => ({ ...NO_WORDS, ...texts });

export const isWay = (value: unknown): value is Way => (WAYS as readonly unknown[]).includes(value);

export const isWhom = (value: unknown): value is Whom =>
  (WHOM as readonly unknown[]).includes(value);

/** The languages a message is written in, a subject and a text. */
export function writtenIn(words: Pick<Written, 'subject' | 'body'>): Locale[] {
  return LOCALES.filter(
    (locale) => words.subject[locale].trim() !== '' && words.body[locale].trim() !== '',
  );
}

/**
 * The language of whoever has none of their own in it: the first it is written in, English before the others; before it
 * is written in any, the first that was begun.
 */
export function fallbackOf(words: Pick<Written, 'subject' | 'body'>): Locale {
  return (
    writtenIn(words)[0] ??
    LOCALES.find((locale) => `${words.subject[locale]}${words.body[locale]}`.trim() !== '') ??
    'en'
  );
}

/** Whether the message goes in the app, which its address of posting and its question follow. */
export const inApp = (written: Pick<Written, 'whom' | 'ways'>): boolean =>
  written.ways.includes('app') && APP_WHOM.includes(written.whom);

const known = <W extends string>(values: readonly string[], words: readonly W[]): W[] =>
  words.filter((word) => values.includes(word));

/** What a post held, for the page that is drawn again with it. Nothing is checked here: the store refuses. */
export function writtenOf(form: URLSearchParams): Written {
  const words = (field: 'subject' | 'body'): Words =>
    Object.fromEntries(
      LOCALES.map((locale) => [locale, form.get(`${field}.${locale}`) ?? '']),
    ) as unknown as Words;
  const whom = form.get('whom');
  const language = form.get('language');
  return {
    whom: isWhom(whom) ? whom : 'season',
    audience: {
      seasons: form.getAll('seasons'),
      statuses: known(form.getAll('statuses'), AUDIENCE_STATUSES),
      teams: form.getAll('teams'),
      regions: form.getAll('regions'),
      roles: known(form.getAll('roles'), AUDIENCE_ROLES),
      people: form.getAll('people'),
    },
    season: normalId(form.get('season') ?? '') ?? null,
    region: normalId(form.get('region') ?? '') ?? null,
    ways: known(form.getAll('how'), WAYS),
    subject: words('subject'),
    body: words('body'),
    language: isLocale(language) ? language : 'en',
  };
}

/** A draft as it is stored. */
export function writtenFrom(campaign: Campaign, language?: Locale): Written {
  const words = { subject: wordsOf(campaign.subject), body: wordsOf(campaign.body) };
  return {
    whom: whomOf(campaign.audience),
    audience: campaign.audience,
    season: campaign.season,
    region: campaign.region,
    ways: ['email'],
    ...words,
    language: language ?? fallbackOf(words),
  };
}

/** A message nobody has written yet, or one that starts from the words of another. */
export function writtenNew(options: {
  season: string | null;
  region: string | null;
  ways: readonly Way[];
  language: Locale;
  words?: { subject: CampaignTexts; body: CampaignTexts } | undefined;
}): Written {
  const { season, region, ways, language, words } = options;
  return {
    whom: 'season',
    audience: EMPTY_AUDIENCE,
    season,
    region,
    ways,
    subject: wordsOf(words?.subject ?? {}),
    body: wordsOf(words?.body ?? {}),
    language,
  };
}
