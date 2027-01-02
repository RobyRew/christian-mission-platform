/**
 * What the state of a season is moved by (docs/slices/P1-01.md, part 2, "The pieces"; docs/slices/P1-22.md, 3.1): the
 * post of a step, the question it is asked as, and the change. The page that draws them is ./StateScreen.astro.
 *
 * No person moves a season back, so every step is asked about first (ruling 48; docs/panel.md, "Asking before it
 * is done"): the post without `confirm` draws the page as it was and the question over it; `confirm=yes` makes the
 * change. Archiving deletes details for good and asks for the season's name.
 *
 * A confirmed post calls `changeState`, which opens its own transactions on one connection of the pool,
 * publishes the hero on announcing and withdraws it on archiving (decision 16): it takes a connection outside
 * any transaction and the context of `seasons.manage` where the actor holds it plainly, as `asStaff` makes it.
 */
import { ORGANISATION } from '@platform/core/access/scopes';
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { isSeasonState, type SeasonState } from '@platform/core/season/states';
import {
  countSubscribers,
  isNewsletterNotice,
  requestNewsletterNotice,
} from '@platform/email/campaigns/newsletter';
import { changeState } from '@platform/season/change';
import { getSeason, listSeasons, type Season } from '@platform/season/store';
import type { AstroGlobal } from 'astro';

import { asStaff, readForm, staffContext } from '../../staff.ts';
import { appStores } from '../../stores.ts';
import { answerOf } from '../panel/question.ts';
import { UnknownAction, versionOf } from '../staff/form.ts';
import { withQuery } from '../staff/paths.ts';
import { failure } from '../staff/refusal.ts';

import type { NextStep, StatePage } from './load.ts';
import type { Said, SectionRead } from './office.ts';
import { STATE_PATH } from './paths.ts';
import { type Refusal, refusalOf } from './refusal.ts';

const log = createLogger({ service: 'app' });

/** The step a post asks about: its state, the version the page was drawn with, and the name typed for it. */
export interface Ask {
  target: SeasonState;
  expected: number;
  notify: boolean;
  typed: string;
  /** Whether another name than the season's was typed. */
  misnamed: boolean;
}

/** A question as it is drawn: with the season the website shows, and how many subscribers its notice reaches. */
export interface StateQuestion extends Ask {
  step: NextStep;
  shown: Season | undefined;
  /** For someone who may count them. */
  subscribers: number | undefined;
}

type Page = Pick<AstroGlobal, 'locals' | 'url' | 'request'>;
const whereOf = ({ locals }: Pick<Page, 'locals'>): { requestId: string; page: string } => ({
  requestId: locals.requestId,
  page: 'season.state',
});

/**
 * A name as it is compared with the one typed: its letters and figures alone. The case, the accents and a dash or
 * an apostrophe of print are what a phone's keyboard writes otherwise.
 */
function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Whether `typed` is the name of the season in one of its languages. */
async function namesSeason(
  page: Page,
  actor: Actor,
  season: string,
  typed: string,
): Promise<boolean> {
  const given = plain(typed);
  if (given === '') return false;
  const found = await asStaff(page.locals.services().pool, actor, 'seasons.manage', (client) =>
    getSeason(client, season),
  );
  if (found === null) return false;
  const { en, ro, es } = found.name;
  return [en, ro, es].some((each) => each !== undefined && plain(each) === given);
}

/** Makes a confirmed change and gives the address the browser goes to. */
async function carryOut(
  page: Page,
  actor: Actor,
  { season, said }: { season: string; said: Said },
  change: Ask,
): Promise<string> {
  const { pool } = page.locals.services();
  const where = whereOf(page);
  const { target } = change;
  const client = await pool.connect();
  try {
    const result = await changeState({
      client,
      stores: appStores(),
      context: staffContext(actor, 'seasons.manage'),
      season,
      target,
      expected: change.expected,
    });
    if (result.notWithdrawn.length > 0) {
      log.warn('hero not withdrawn', { requestId: where.requestId, season });
    }
  } finally {
    client.release();
  }
  // The notice of the newsletter (docs/slices/P2-08.md, choices 6 and 7): asked in a transaction of its own
  // once the season is in its new state, when the box was left ticked. A failure leaves the change made and
  // says that subscribers were not told.
  let notice: Record<string, string> = {};
  if (isNewsletterNotice(target) && change.notify) {
    try {
      await asStaff(pool, actor, 'seasons.manage', (inner) =>
        requestNewsletterNotice(inner, { season, notice: target }),
      );
      notice = { notice: 'sent' };
    } catch (error) {
      failure(error, 'newsletter notice failed', where);
      notice = { notice: 'failed' };
    }
  }
  return withQuery(STATE_PATH, page.url, { ...said, done: 'state', ...notice });
}

/** What a post of a step leaves: where it leads, the question it asks, or its refusal; nothing after "Not now". */
export interface StatePost {
  leads?: string;
  ask?: Ask;
  refusal?: Refusal;
}

export async function postState(
  page: Page,
  actor: Actor,
  where: { season: string; said: Said },
): Promise<StatePost> {
  try {
    const form = await readForm(page.request);
    const target = form.get('target');
    if (!isSeasonState(target)) throw new UnknownAction();
    const answer = answerOf(form);
    const change: Ask = {
      target,
      expected: versionOf(form) ?? 0,
      // The box is drawn ticked by the question; its answer says how it was left.
      notify: answer === 'ask' || form.get('notify') === 'yes',
      typed: form.get('name') ?? '',
      misnamed: false,
    };
    if (answer === 'ask') return { ask: change };
    if (answer === 'no') return {};
    if (target === 'archived' && !(await namesSeason(page, actor, where.season, change.typed))) {
      return { ask: { ...change, misnamed: true } };
    }
    return { leads: await carryOut(page, actor, where, change) };
  } catch (error) {
    return { refusal: refusalOf(error, whereOf(page)) };
  }
}

/** The page as it was read, with the question over it. */
export interface StateDrawn {
  read: SectionRead<StatePage>;
  question?: StateQuestion;
}

/**
 * The step asked about, as the season is now: a page drawn before a change, or a step that waits, asks nothing and says
 * why.
 */
export async function questionOf(
  page: Page,
  actor: Actor,
  read: SectionRead<StatePage>,
  ask: Ask | undefined,
): Promise<StateDrawn> {
  if (ask === undefined || read.page === undefined) return { read };
  const refused = (refusal: Refusal): StateDrawn => ({
    read: { ...read, refusal, status: refusal.status },
  });
  const step = read.page.steps.find((each) => each.target === ask.target);
  if (step === undefined || read.page.season.version !== ask.expected) {
    return refused({ kind: 'stale', status: 409 });
  }
  if (step.blocked) {
    const items = step.items.filter((item) => item.weight === 'blocking');
    return refused({ kind: 'not_ready', status: 409, items });
  }
  const { pool } = page.locals.services();
  // The season the website shows now, from which the feature moves on an announcement.
  let shown: Season | undefined;
  if (ask.target === 'announced') {
    try {
      const seasons = await asStaff(pool, actor, 'seasons.manage', listSeasons);
      shown = seasons.find((each) => each.featured);
    } catch (error) {
      return refused(refusalOf(error, whereOf(page)));
    }
  }
  let subscribers: number | undefined;
  if (
    isNewsletterNotice(ask.target) &&
    isPlain(authorize(actor, 'newsletter.manage', ORGANISATION))
  ) {
    try {
      subscribers = await asStaff(pool, actor, 'newsletter.manage', countSubscribers);
    } catch (error) {
      failure(error, 'newsletter subscribers not counted', whereOf(page));
    }
  }
  return {
    read: ask.misnamed ? { ...read, status: 422 } : read,
    question: { ...ask, step, shown, subscribers },
  };
}
