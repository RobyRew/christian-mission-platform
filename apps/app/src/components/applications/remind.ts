/**
 * Remind (docs/slices/P1-22.md, 3.4 and section 6, item 2): what the post at `/admin/applications/remind` reads, whom
 * it writes to, and the words that say it. The button is Remind.astro, the question it opens over its page
 * RemindAsk.astro (RemindQuestion.astro draws it, for several too), the line after it RemindDone.astro.
 *
 * Each application is reminded on its own, in a transaction of its own under `campaigns.send`, by the store
 * (packages/apply/src/staff/remind.ts), which holds one email a day for a person. The link of a parent goes out in a
 * second transaction under `guardian-consent`, where the server alone opens their address; when nothing leaves, the
 * day is given back.
 */
import { type GuardianReminded, remindGuardian } from '@platform/apply/guardian';
import { EXPORT_IDS } from '@platform/apply/staff/export';
import {
  type AskedReminder,
  type AskedReminders,
  askReminders,
  type GuardianClaim,
  type LeftOut,
  type ReminderThing,
  sendReminder,
} from '@platform/apply/staff/remind';
import type { View } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { withContext } from '@platform/db/context';
import { type Locale, plural, type Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { appKeyRing } from '../../keys.ts';
import { templateSettings } from '../../mail.ts';
import type { AppSettings } from '../../settings.ts';
import { asStaff, isOwnPath } from '../../staff.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { FieldFaults } from '../staff/form.ts';
import { inOffice } from '../staff/paths.ts';
import { viewAddress } from './paths.ts';
import { fullName } from './words.ts';

const log = createLogger({ service: 'app' });

/** Where a reminder is posted. */
export const REMIND_PATH = '/admin/applications/remind';

/** The field that names the page the press came from, where the answer leads back. */
export const FROM_FIELD = 'from';

/** Where the ticked rows of the table are posted: with its view, so that the way back is the same table. */
export function remindAddress(view: View, url: URL): string {
  return viewAddress(REMIND_PATH, view, url);
}

/** What the address says after a reminder left, beside `count`. */
const DONE = 'remind';

/** The parameter of a page's address that asks about a reminder over that page: the application's id. */
const ASK = 'remind';

/** A path of the panel, to be read and written as an address; the host is never used. */
function pathOf(path: string): URL {
  return new URL(path, 'https://panel.invalid');
}

/** `from` with the question of a reminder over it, and without the line of what was done before. */
export function askAddress(from: string, application: string): string {
  const url = pathOf(from);
  for (const name of ['done', 'count']) url.searchParams.delete(name);
  url.searchParams.set(ASK, application);
  return url.pathname + url.search;
}

/** The application an address asks about, and the page it is asked on; undefined for an address that asks nothing. */
export function askedOf(url: URL): { application: string; from: string } | undefined {
  const application = normalId(url.searchParams.get(ASK) ?? '');
  if (application === undefined) return undefined;
  const from = new URL(url);
  from.searchParams.delete(ASK);
  return { application, from: from.pathname + from.search };
}

// ---------------------------------------------------------------------------------------------------------
// The post
// ---------------------------------------------------------------------------------------------------------

function fault(code: string): FieldFaults {
  return new FieldFaults(new Map([['items', code]]));
}

/**
 * The applications of a post (`item`, repeated): 1 to 50, each once and in form, an id alone or with the version a
 * ticked row carries, which a reminder does not ask for: it reads what is missing when it is sent.
 */
export function remindedRows(form: URLSearchParams): string[] {
  const given = form.getAll('item');
  if (given.length === 0) throw fault('required');
  if (given.length > EXPORT_IDS) throw fault('too_many');
  const ids: string[] = [];
  for (const value of given) {
    const id = normalId(value.split(':', 1)[0] ?? '');
    if (id === undefined) throw fault('invalid');
    if (ids.includes(id)) throw fault('twice');
    ids.push(id);
  }
  return ids;
}

/** The rows the question said stay as they are (`left`), posted beside the others; one out of form is left out. */
export function leftRows(form: URLSearchParams): string[] {
  return form
    .getAll('left')
    .slice(0, EXPORT_IDS)
    .map((value) => normalId(value.split(':', 1)[0] ?? ''))
    .filter((id) => id !== undefined);
}

/**
 * The page of the panel the press came from, or undefined when the post names none a redirect may lead to. It is given
 * as an address is written, since the header of a redirect takes no other letters.
 */
export function cameFrom(form: URLSearchParams): string | undefined {
  const from = form.get(FROM_FIELD);
  if (from === null || !isOwnPath(from)) return undefined;
  const { pathname, search } = pathOf(from);
  return pathname !== '/' && inOffice(pathname) ? pathname + search : undefined;
}

/** `back` with the line of what was done: how many emails left. */
export function remindedAddress(back: string, count: number): string {
  const url = pathOf(back);
  url.searchParams.set('done', DONE);
  url.searchParams.set('count', String(count));
  return url.pathname + url.search;
}

/** How many reminders the address says have left; undefined for an address that says something else. */
export function remindedCount(url: URL): number | undefined {
  if (url.searchParams.get('done') !== DONE) return undefined;
  const count = Number(url.searchParams.get('count') ?? '');
  return Number.isInteger(count) && count > 0 && count <= EXPORT_IDS ? count : undefined;
}

// ---------------------------------------------------------------------------------------------------------
// Asking and sending
// ---------------------------------------------------------------------------------------------------------

/** Whom the reminder would reach and who is left out, read under `campaigns.send`. */
export function askRemind(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  applications: readonly string[],
): Promise<AskedReminders> {
  return asStaff(pool, actor, 'campaigns.send', (client) =>
    askReminders(client, { applications, settings: templateSettings(settings) }),
  );
}

/** Why somebody got none: what the store says, and what is known only once the parent's address is opened. */
export type LeftReason = LeftOut | 'no_email' | 'failed';

export interface LeftBehind {
  id: string;
  reason: LeftReason;
  /** The parent, not the applicant, is who the reason is about. */
  parent: boolean;
  remindedAt: Date | null;
}

export interface RemindOutcome {
  /** How many emails are on their way. */
  sent: number;
  left: LeftBehind[];
}

const PARENT_REASONS: Readonly<Record<Exclude<GuardianReminded, 'issued'>, LeftReason>> = {
  'no-email': 'no_email',
  'not-sent': 'failed',
  declined: 'declined',
  limit: 'limit',
  gone: 'nothing',
};

/**
 * Sends the parent's link for a reminder taken, and gives the reminder back when the attempt fails altogether: the
 * keys that open the parent's address are not there or do not load, or the database refuses. The failure is logged by
 * its name and code.
 */
async function toParent(
  pool: pg.Pool,
  settings: AppSettings,
  claim: GuardianClaim,
): Promise<GuardianReminded> {
  try {
    const ring = appKeyRing(settings);
    const addressSecret = settings.applySecrets?.address;
    if (ring === undefined || addressSecret === undefined) {
      throw new Error('The keys that open an address are not there');
    }
    // Before the transaction takes its connection, so that a load never waits for one this post holds.
    const keys = await ring.ring();
    return await withContext(pool, { system: 'guardian-consent' }, (client) =>
      remindGuardian(client, keys, {
        ...claim,
        settings: { ...templateSettings(settings), addressSecret },
      }),
    );
  } catch (error) {
    log.error('app.reminder_failed', { ...failureFields(error) });
    await withContext(pool, { system: 'guardian-consent' }, (client) =>
      client.query('select reminder_give_back($1)', [claim.reminder]),
    );
    return 'not-sent';
  }
}

/**
 * Reminds each application on its own, in the order of the page. One that gets no email is named with why; a failure
 * that is no refusal ends the run and is thrown, the emails before it kept, and pressing again writes to nobody twice.
 */
export async function remindAll(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  applications: readonly string[],
): Promise<RemindOutcome> {
  const outcome: RemindOutcome = { sent: 0, left: [] };
  for (const id of applications) {
    const taken = await asStaff(pool, actor, 'campaigns.send', (client) =>
      sendReminder(client, { application: id, settings: templateSettings(settings) }),
    );
    if (taken.left !== null) {
      outcome.left.push({
        id,
        reason: taken.left,
        parent: taken.recipient === 'guardian',
        remindedAt: taken.remindedAt,
      });
      continue;
    }
    if (taken.guardian !== null) {
      const became = await toParent(pool, settings, taken.guardian);
      if (became !== 'issued') {
        outcome.left.push({
          id,
          reason: PARENT_REASONS[became],
          parent: true,
          remindedAt: null,
        });
        continue;
      }
    }
    outcome.sent += 1;
  }
  return outcome;
}

// ---------------------------------------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------------------------------------

/** Somebody left out, with a name to say it by; no name for an application the sender does not reach. */
export interface NamedLeft {
  name: string;
  reason: LeftReason;
  parent: boolean;
  remindedAt: Date | null;
}

/** Those the question says get no email. */
export function leftOfAsked(people: readonly AskedReminder[]): NamedLeft[] {
  return people.flatMap((person) =>
    person.left === null
      ? []
      : [
          {
            name: fullName(person),
            reason: person.left,
            parent: person.recipient === 'guardian',
            remindedAt: person.remindedAt,
          },
        ],
  );
}

/** Those a sending left behind, with their names, which are read again as the question read them. */
export async function namedLeft(
  pool: pg.Pool,
  actor: Actor,
  settings: AppSettings,
  left: readonly LeftBehind[],
): Promise<NamedLeft[]> {
  const { people } = await askRemind(
    pool,
    actor,
    settings,
    left.map((each) => each.id),
  );
  const names = new Map(people.map((person) => [person.id, fullName(person)]));
  return left.map(({ id, ...rest }) => ({ name: names.get(id) ?? '', ...rest }));
}

/** The hour of a reminder of today, in the organisation's zone. */
function hourText(locale: Locale, at: Date): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(at);
}

function whyText(t: Translate, locale: Locale, left: NamedLeft): string {
  switch (left.reason) {
    case 'not_found':
      return t('applications.item.not_found');
    case 'archived':
      return t('applications.item.archived');
    case 'address':
      return t('applications.item.address');
    case 'nothing':
      return t('applications.remind.left.nothing');
    case 'suspended':
      return t('applications.remind.left.suspended');
    case 'declined':
      return t('applications.remind.left.declined');
    case 'accepted_now':
      return t('applications.remind.left.acceptedNow');
    case 'limit':
      return t('applications.remind.left.limit');
    case 'muted':
      return t('applications.remind.left.muted');
    case 'no_email':
      return t('applications.remind.left.noEmail');
    case 'failed':
      return t('applications.remind.left.failed');
    // Without the hour, for whoever reads it: an hour that is in no list of theirs would be that of an email about the
    // contribution, which not everybody here may know of (docs/slices/P1-24.md, 2.3, rule 10).
    case 'today':
      return left.parent
        ? t('applications.remind.left.parentToday', {
            time: hourText(locale, left.remindedAt ?? new Date()),
          })
        : t('applications.remind.left.today');
  }
}

/** One sentence for somebody left out: "Lina Harrow is left out: already had an email from us today." */
export function leftText(t: Translate, locale: Locale, left: NamedLeft): string {
  if (left.name === '') return `${t('applications.item.unseen')}.`;
  return t('applications.remind.leftOne', { name: left.name, why: whyText(t, locale, left) });
}

const THINGS = {
  contribution: 'applications.remind.thing.contribution',
  travel: 'applications.remind.thing.travel',
  rules: 'applications.remind.thing.rules',
  guardian: 'applications.remind.thing.guardian',
  team: 'applications.remind.thing.team',
} as const;

export function thingName(t: Translate, thing: ReminderThing): string {
  return t(THINGS[thing]);
}

/** "3 reminders are on their way." */
export function doneText(t: Translate, locale: Locale, count: number): string {
  return t(plural(locale, 'applications.remind.done', count), {
    count: new Intl.NumberFormat(locale).format(count),
  });
}
