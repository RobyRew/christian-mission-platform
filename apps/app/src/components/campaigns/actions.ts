/**
 * The posts of a message to many, by email or in the app, of the subscribers and of the unsubscribe link
 * (docs/slices/P2-08.md; docs/slices/P1-22.md, 3.7), each a form with `action`, run inside the page's transaction under the context of
 * its route's permission through `@platform/email/campaigns/*`, which refuses with a `CampaignError`. Each
 * gives the word of the line `?done=` shows after it, and the address to go to when it is not the page's own.
 * A post that names no action of its page is `UnknownAction` (400).
 */
import { variablesIn } from '@platform/core/season/variables';
import { type Queryable, withContext } from '@platform/db/context';
import {
  announcementReach,
  readAnnouncement,
  type Reach,
  readTeams,
  removeAnnouncement,
  type Translated,
  writeAnnouncement,
} from '@platform/email/campaigns/announcements';
import {
  type CampaignInput,
  checkSchedule,
  createCampaign,
  readAudience,
  readAudienceMembers,
  readOptionalId,
  removeCampaign,
  saveCampaign,
  scheduleCampaign,
  testCampaign,
  unscheduleCampaign,
} from '@platform/email/campaigns/campaigns';
import { CampaignError } from '@platform/email/campaigns/errors';
import { removeSubscriber } from '@platform/email/campaigns/newsletter';
import {
  fillKnown,
  linkOrigins,
  readCampaignSeason,
  readerValues,
  readTexts,
} from '@platform/email/campaigns/texts';
import { useUnsubscribe } from '@platform/email/campaigns/unsubscribe';
import type { SendSettings } from '@platform/email/templates/render';
import { isLocale, LOCALES, type Locale, translator } from '@platform/i18n';
import { findSecrets, type SecretName } from '@platform/season/teams/secret';
import type pg from 'pg';

import { answerOf } from '../panel/question.ts';
import { UnknownAction, versionOf } from '../staff/form.ts';
import {
  announcementsPath,
  ASK_SEND,
  draftPath,
  LANGUAGE_FIELD,
  READER_PARAMETER,
  SENT_PATH,
  sentPath,
} from './paths.ts';
import { readerIn } from './readers.ts';
import { APP_WHOM, audienceOf, fallbackOf, isEmptyAudience, isWhom, wordsOf } from './written.ts';

/** What a post did: the word of `?done=`, the page to go to, and what its address keeps beside them. */
export interface Done {
  done: string;
  path: string;
  query?: Readonly<Record<string, string>>;
  /** The part of the page it comes back to. */
  fragment?: string;
}

/** Where the question of a post that carried no answer is asked: nothing was done, so there is no word for it. */
export type Asked = Omit<Done, 'done'> & { done?: never };

/** The version a form carries, or `invalid` at `expected`. */
function expectedOf(form: URLSearchParams): number {
  const version = versionOf(form);
  if (version === null) throw new CampaignError('invalid', ['expected']);
  return version;
}

/** The fields of one text per language: `<field>.en`, `<field>.ro`, `<field>.es`. */
function perLanguage(form: URLSearchParams, field: string): Partial<Record<Locale, string | null>> {
  return Object.fromEntries(LOCALES.map((locale) => [locale, form.get(`${field}.${locale}`)]));
}

/** What every post of a message is read with: whose language names a message without a subject. */
interface With {
  form: URLSearchParams;
  settings: SendSettings;
  locale: Locale;
}

/** The actions the form of a draft posts: each carries the whole message and saves it before anything else. */
export const DRAFT_ACTIONS: ReadonlySet<string> = new Set([
  'save',
  'save.send',
  'save.test',
  'save.reader',
]);

/** The version a draft has when it is made (`campaign.version`). */
const FIRST_VERSION = 1;

/** The name a list and the search show: the subject as its readers get it, in the language most of them share. */
async function nameOf(
  client: Queryable,
  options: { subject: string; season: string | null; fallback: Locale } & Omit<With, 'form'>,
): Promise<string> {
  const { subject, season, fallback, settings, locale } = options;
  const values = readerValues({
    season: season === null ? null : await readCampaignSeason(client, season),
    locale: fallback,
    region: null,
    name: null,
    origins: linkOrigins(settings),
  });
  const name = Array.from(fillKnown(subject, values).replace(/\s+/g, ' ').trim())
    .slice(0, 120)
    .join('');
  return name === '' ? translator(locale)('message.noSubject') : name;
}

/**
 * What the form of a message holds. Its name is its subject, and whoever has no text in their language gets the first it
 * is written in: neither is asked. A choice of nobody is `invalid` at the list that is empty, since the store reads an
 * empty audience as everybody who ever applied.
 */
async function valuesOf(client: Queryable, { form, ...others }: With): Promise<CampaignInput> {
  const season = readOptionalId(form.get('season'), 'season');
  const subject = readTexts(perLanguage(form, 'subject'), 'subject');
  const body = readTexts(perLanguage(form, 'body'), 'body');
  const fallback = fallbackOf({ subject: wordsOf(subject), body: wordsOf(body) });
  const whom = form.get('whom');
  if (!isWhom(whom)) throw new CampaignError('invalid', ['whom']);
  const audience = audienceOf(
    whom,
    readAudience({
      seasons: form.getAll('seasons'),
      statuses: form.getAll('statuses'),
      teams: form.getAll('teams'),
      regions: form.getAll('regions'),
      roles: form.getAll('roles'),
      people: form.getAll('people'),
    }),
  );
  if (isEmptyAudience(audience)) {
    throw new CampaignError('invalid', [whom === 'teams' ? 'teams' : 'statuses']);
  }
  return {
    name: await nameOf(client, { ...others, season, fallback, subject: subject[fallback] ?? '' }),
    season,
    region: readOptionalId(form.get('region'), 'region'),
    audience,
    subject,
    body,
    fallback,
  };
}

/** The language whose fields were in sight when a message was posted. */
function languageOf(form: URLSearchParams): Locale {
  const language = form.get('language');
  return isLocale(language) ? language : 'en';
}

/** Which reader of that language it was shown for. */
function readerOf(form: URLSearchParams): number {
  const at = Number(form.get('reader') ?? '0');
  return Number.isInteger(at) && at > 0 ? at : 0;
}

/**
 * What a draft that was just saved goes on to. Before the question of a send the draft is checked as the send would
 * check it: a refusal takes the save back with it, and the page draws what was typed.
 */
async function afterSave(
  client: Queryable,
  draft: { id: string; version: number },
  { form, settings }: Omit<With, 'locale'>,
): Promise<Done | Asked> {
  const path = draftPath(draft.id);
  const language = languageOf(form);
  const at = readerOf(form);
  const shown = (reader: number): Record<string, string> => ({
    [LANGUAGE_FIELD]: language,
    ...(reader === 0 ? {} : { [READER_PARAMETER]: String(reader) }),
  });
  switch (form.get('action')) {
    case 'save.send':
      await checkSchedule(client, { id: draft.id, expected: draft.version, at: null });
      return { path, query: { ...shown(at), ...ASK_SEND }, fragment: 'question' };
    case 'save.test': {
      const reader = readerIn(await readAudienceMembers(client, draft.id), language, at);
      await testCampaign(client, {
        id: draft.id,
        locale: language,
        region: reader?.region ?? null,
        settings,
      });
      return { done: 'test', path, query: shown(at) };
    }
    case 'save.reader':
      return { path, query: shown(at + 1), fragment: 'reads' };
    default:
      return { done: 'save', path, query: shown(at) };
  }
}

/** The first post of a new message: it is a draft from then on, whatever the button asked for. */
export async function performCampaignsAction(
  client: Queryable,
  options: With,
): Promise<Done | Asked> {
  if (!DRAFT_ACTIONS.has(options.form.get('action') ?? '')) throw new UnknownAction();
  const values = await valuesOf(client, options);
  const { name, season, region } = values;
  const id = await createCampaign(client, { name, season, region, starter: null });
  await saveCampaign(client, { id, expected: FIRST_VERSION, values });
  return afterSave(client, { id, version: FIRST_VERSION + 1 }, options);
}

/** The moment a question was answered for: now, or the day and the hour of "On another day". */
function momentOf(form: URLSearchParams): string | null {
  const at = form.get('at') ?? '';
  if (form.get('when') !== 'later') return null;
  if (at === '') throw new CampaignError('invalid', ['at']);
  return at;
}

/**
 * A post of a message that is there: one of `DRAFT_ACTIONS`; `remove` the draft; `schedule` it as it is stored, now or on
 * another day; or take it back (`unschedule`).
 *
 * Nothing is sent or scheduled without the answer of the question (docs/slices/P1-22.md, 3.1). A `schedule` without
 * it is checked as the act would be and leads to the question. The answer carries how many people the question named
 * (`reaches`): when the draft would reach another number by then, it is `stale` and nothing goes out.
 */
export async function performCampaignAction(
  client: Queryable,
  options: With & { id: string },
): Promise<Done | Asked> {
  const { id, form } = options;
  const action = form.get('action') ?? '';
  if (DRAFT_ACTIONS.has(action)) {
    const expected = expectedOf(form);
    await saveCampaign(client, { id, expected, values: await valuesOf(client, options) });
    return afterSave(client, { id, version: expected + 1 }, options);
  }
  switch (action) {
    case 'remove':
      await removeCampaign(client, { id, expected: expectedOf(form) });
      return { done: 'remove', path: SENT_PATH };
    case 'schedule': {
      const expected = expectedOf(form);
      if (answerOf(form) !== 'yes') {
        await checkSchedule(client, { id, expected, at: null });
        return { path: draftPath(id), query: ASK_SEND, fragment: 'question' };
      }
      const at = momentOf(form);
      const { reachable } = await scheduleCampaign(client, { id, expected, at });
      // Thrown inside the transaction of the page, which takes the schedule back with it.
      if (form.get('reaches') !== String(reachable)) throw new CampaignError('stale');
      return { done: at === null ? 'send' : 'schedule', path: sentPath(id) };
    }
    case 'unschedule':
      await unscheduleCampaign(client, { id, expected: expectedOf(form) });
      return { done: 'unschedule', path: draftPath(id) };
    default:
      throw new UnknownAction();
  }
}

/** The words and the teams of a message in the app, as its form holds them. */
function announcementOf(form: URLSearchParams): {
  title: Translated;
  body: Translated;
  teams: string[];
} {
  const words = readAnnouncement({
    title: perLanguage(form, 'subject'),
    body: perLanguage(form, 'body'),
  });
  // The app fills no name and no date into it: a marker would stand there as it was typed.
  const marked = (['title', 'body'] as const).filter((field) =>
    LOCALES.some((locale) => variablesIn(words[field][locale] ?? '').length > 0),
  );
  if (marked.length > 0) throw new CampaignError('unknown_variable', marked);
  const whom = form.get('whom');
  if (!isWhom(whom) || !APP_WHOM.includes(whom)) throw new CampaignError('invalid', ['whom']);
  const teams = whom === 'teams' ? readTeams(form.getAll('teams')) : [];
  // An empty list is the whole season.
  if (whom === 'teams' && teams.length === 0) throw new CampaignError('invalid', ['teams']);
  return { ...words, teams };
}

/** What a message in the app asks before it is written (docs/slices/P2-08.md, choice 6). */
export interface AnnouncementQuestion {
  reach: Reach;
  /** It is for some teams, and it goes by email as well. */
  teams: boolean;
  email: boolean;
  /** The languages of the platform it is not written in whole. */
  missing: Locale[];
  /** The villages, teams and leaders it names that are still a secret (docs/slices/P1-24.md, rule 6). */
  secrets: SecretName[];
}

/**
 * Reads the question of an announcement once its words pass: whom it would reach. Refused as the act itself
 * would be, and nothing is written. A removal asks on the page itself (QuestionFold.astro), so a post of one
 * without its answer is no post of this page.
 */
export async function askAnnouncement(
  client: Queryable,
  options: { season: string; form: URLSearchParams },
): Promise<AnnouncementQuestion> {
  const { season, form } = options;
  if (form.get('action') !== 'write') throw new UnknownAction();
  const words = announcementOf(form);
  return {
    reach: await announcementReach(client, season, words.teams),
    teams: words.teams.length > 0,
    email: byEmail(form),
    missing: LOCALES.filter(
      (locale) => words.title[locale] === undefined || words.body[locale] === undefined,
    ),
    secrets: await findSecrets(client, season, [
      ...LOCALES.map((locale) => words.title[locale]),
      ...LOCALES.map((locale) => words.body[locale]),
    ]),
  };
}

/** Whether a message in the app goes by email too: the other chip of "How" is chosen as well. */
const byEmail = (form: URLSearchParams): boolean => form.getAll('how').includes('email');

/**
 * A confirmed post of a message in the app: `write` one, for a season or some teams of it, or `remove` one. `after` is
 * the newest one the question was asked after, so that a second press writes nothing. It leads to Sent, or, for somebody
 * who may not open that page, to the page of the season's own (`own`).
 */
export async function performAnnouncementAction(
  client: Queryable,
  options: {
    season: string;
    form: URLSearchParams;
    href: string;
    settings: SendSettings;
    own?: boolean;
  },
): Promise<Done> {
  const { season, form, own = false } = options;
  switch (form.get('action')) {
    case 'write': {
      const written = await writeAnnouncement(client, {
        season,
        ...announcementOf(form),
        email: byEmail(form),
        after: form.get('after') ?? '',
        href: options.href,
        settings: options.settings,
      });
      return {
        done: written.emailed > 0 || written.repeated?.emailed === true ? 'write.emailed' : 'write',
        path: own ? announcementsPath(season) : sentPath(written.id),
      };
    }
    case 'remove':
      await removeAnnouncement(client, { season, id: form.get('id') ?? '' });
      return { done: 'announcement.remove', path: own ? announcementsPath(season) : SENT_PATH };
    default:
      throw new UnknownAction();
  }
}

/** A post of the newsletter's page: `remove` a subscriber at their request. */
export async function performNewsletterAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<string> {
  if (form.get('action') !== 'remove') throw new UnknownAction();
  await removeSubscriber(client, form.get('id') ?? '');
  return 'subscriber.remove';
}

/**
 * The post of an unsubscribe link, by its page's button or by a mail program's one-click post (RFC 8058), in
 * one transaction under the system context `mail-unsubscribe`: `done`, or `unknown` for a token no message
 * carried.
 */
export async function performUnsubscribe(
  pool: pg.Pool,
  token: string,
): Promise<'done' | 'unknown'> {
  return withContext(pool, { system: 'mail-unsubscribe' }, (client) =>
    useUnsubscribe(client, token),
  );
}
