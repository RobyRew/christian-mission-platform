/**
 * The posts of the pages of campaigns, announcements, the newsletter and the unsubscribe link
 * (docs/slices/P2-08.md), each a form with `action`, run inside the page's transaction under the context of
 * its route's permission through `@platform/email/campaigns/*`, which refuses with a `CampaignError`. Each
 * gives the word of the line `?done=` shows after it, and the address to go to when it is not the page's own.
 * A post that names no action of its page is `UnknownAction` (400).
 */
import { announcementsPath, askQuery, campaignPath, CAMPAIGNS_PATH, previewPath } from './paths.ts';
import {
  announcementReach,
  readAnnouncement,
  type Reach,
  removeAnnouncement,
  type Translated,
  writeAnnouncement,
} from '@platform/email/campaigns/announcements';
import {
  checkSchedule,
  createCampaign,
  readAudience,
  readName,
  readOptionalId,
  removeCampaign,
  saveCampaign,
  scheduleCampaign,
  testCampaign,
  unscheduleCampaign,
} from '@platform/email/campaigns/campaigns';
import { CampaignError } from '@platform/email/campaigns/errors';
import { removeSubscriber } from '@platform/email/campaigns/newsletter';
import { isStarter, readTexts } from '@platform/email/campaigns/texts';
import { useUnsubscribe } from '@platform/email/campaigns/unsubscribe';
import { type Queryable, withContext } from '@platform/db/context';
import type { SendSettings } from '@platform/email/templates/render';
import { isLocale, LOCALES, type Locale } from '@platform/i18n';
import { findSecrets, type SecretName } from '@platform/season/teams/secret';
import type pg from 'pg';

import { answerOf } from '../panel/question.ts';
import { UnknownAction, versionOf } from '../staff/form.ts';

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

/** A post of the list of campaigns: `create` a draft, from a starter template or blank. */
export async function performCampaignsAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<Done> {
  if (form.get('action') !== 'create') throw new UnknownAction();
  const starter = form.get('starter') ?? '';
  if (starter !== '' && !isStarter(starter)) throw new CampaignError('invalid', ['starter']);
  const id = await createCampaign(client, {
    name: readName(form.get('name')),
    season: readOptionalId(form.get('season'), 'season'),
    region: readOptionalId(form.get('region'), 'region'),
    starter: isStarter(starter) ? starter : null,
  });
  return { done: 'create', path: campaignPath(id) };
}

/** Saves the draft a campaign's form carries, at the version it was drawn with. */
async function saveDraft(client: Queryable, id: string, form: URLSearchParams): Promise<void> {
  const fallback = form.get('fallback');
  if (!isLocale(fallback)) throw new CampaignError('invalid', ['fallback']);
  await saveCampaign(client, {
    id,
    expected: expectedOf(form),
    values: {
      name: readName(form.get('name')),
      season: readOptionalId(form.get('season'), 'season'),
      region: readOptionalId(form.get('region'), 'region'),
      audience: readAudience({
        seasons: form.getAll('seasons'),
        statuses: form.getAll('statuses'),
        teams: form.getAll('teams'),
        regions: form.getAll('regions'),
        roles: form.getAll('roles'),
        people: form.getAll('people'),
      }),
      subject: readTexts(perLanguage(form, 'subject'), 'subject'),
      body: readTexts(perLanguage(form, 'body'), 'body'),
      fallback,
    },
  });
}

/** The actions the form of a draft posts: each carries the whole draft and saves it before anything else. */
export const DRAFT_ACTIONS: ReadonlySet<string> = new Set(['save', 'save.send', 'save.schedule']);

/** Where the question of a send at `at`, or at once, is asked, or stands what keeps the message from it. */
function askedAt(path: string, at: string): Asked {
  return { path, query: askQuery(at), fragment: 'question' };
}

/**
 * A post of a campaign's page: `save` the draft, alone or before the question of a send, at once (`save.send`) or
 * at a moment (`save.schedule`); `remove` it; `schedule` it as it is stored (`at` empty sends it now), take it back
 * (`unschedule`), or send a `test` in a language for a region.
 *
 * Nothing is sent or scheduled without the answer of the question (docs/slices/P1-22.md, 3.1). A `schedule` without
 * it is checked as the act would be and leads to the question, on the page it was posted from (`path`). The answer
 * carries how many people the question named (`reaches`): when the draft would reach another number by then, it is
 * `stale` and nothing goes out.
 */
export async function performCampaignAction(
  client: Queryable,
  options: { id: string; form: URLSearchParams; settings: SendSettings; path?: string },
): Promise<Done | Asked> {
  const { id, form, path = campaignPath(id) } = options;
  switch (form.get('action')) {
    case 'save':
      await saveDraft(client, id, form);
      return { done: 'save', path: campaignPath(id) };
    case 'save.send':
      await saveDraft(client, id, form);
      return { ...askedAt(campaignPath(id), ''), done: 'save' };
    case 'save.schedule': {
      const at = form.get('at') ?? '';
      // An empty moment sends at once, which only the question's own button asks for.
      if (at === '') throw new CampaignError('invalid', ['at']);
      await saveDraft(client, id, form);
      await checkSchedule(client, { id, expected: expectedOf(form) + 1, at });
      return { ...askedAt(campaignPath(id), at), done: 'save' };
    }
    case 'remove':
      await removeCampaign(client, { id, expected: expectedOf(form) });
      return { done: 'remove', path: CAMPAIGNS_PATH };
    case 'schedule': {
      const at = form.get('at') ?? '';
      const input = { id, expected: expectedOf(form), at: at === '' ? null : at };
      if (answerOf(form) !== 'yes') {
        if (at === '') throw new CampaignError('invalid', ['at']);
        await checkSchedule(client, input);
        return askedAt(path, at);
      }
      const { reachable } = await scheduleCampaign(client, input);
      // Thrown inside the transaction of the page, which takes the schedule back with it.
      if (form.get('reaches') !== String(reachable)) throw new CampaignError('stale');
      return { done: at === '' ? 'send' : 'schedule', path: campaignPath(id) };
    }
    case 'unschedule':
      await unscheduleCampaign(client, { id, expected: expectedOf(form) });
      return { done: 'unschedule', path: campaignPath(id) };
    case 'test': {
      const locale = form.get('locale');
      if (!isLocale(locale)) throw new CampaignError('invalid', ['locale']);
      const region = form.get('region') ?? '';
      const known = /^[a-z][a-z0-9-]{0,29}$/.test(region) ? region : null;
      await testCampaign(client, { id, locale, region: known, settings: options.settings });
      // The preview comes back in the language and for the region the test was sent in.
      return {
        done: 'test',
        path: previewPath(id),
        query: { locale, region: known ?? '' },
      };
    }
    default:
      throw new UnknownAction();
  }
}

/** What a season's announcement asks before it is written (docs/slices/P2-08.md, choice 6). */
export interface AnnouncementQuestion {
  title: Translated;
  reach: Reach;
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
  const words = readAnnouncement({
    title: perLanguage(form, 'title'),
    body: perLanguage(form, 'body'),
  });
  return {
    title: words.title,
    reach: await announcementReach(client, season),
    missing: LOCALES.filter(
      (locale) => words.title[locale] === undefined || words.body[locale] === undefined,
    ),
    secrets: await findSecrets(client, season, [
      ...LOCALES.map((locale) => words.title[locale]),
      ...LOCALES.map((locale) => words.body[locale]),
    ]),
  };
}

/**
 * A confirmed post of a season's announcements: `write` one (and email it when `email` is ticked), or `remove`
 * one. `after` is the newest announcement the question was asked after, so that a second press writes nothing.
 */
export async function performAnnouncementAction(
  client: Queryable,
  options: { season: string; form: URLSearchParams; href: string; settings: SendSettings },
): Promise<Done> {
  const { season, form } = options;
  switch (form.get('action')) {
    case 'write': {
      const words = readAnnouncement({
        title: perLanguage(form, 'title'),
        body: perLanguage(form, 'body'),
      });
      const written = await writeAnnouncement(client, {
        season,
        ...words,
        email: form.get('email') === 'yes',
        after: form.get('after') ?? '',
        href: options.href,
        settings: options.settings,
      });
      return {
        done: written.emailed > 0 || written.repeated?.emailed === true ? 'write.emailed' : 'write',
        path: announcementsPath(season),
      };
    }
    case 'remove':
      await removeAnnouncement(client, { season, id: form.get('id') ?? '' });
      return { done: 'announcement.remove', path: announcementsPath(season) };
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
