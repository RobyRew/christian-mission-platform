/**
 * The reminder of what somebody still has to do for a season (docs/slices/P1-22.md, 3.4 and section 6, item 2): one
 * email that names only what is missing, the contribution, the travel details, the rules, the agreement of a parent, the
 * team that is open and was not looked at (docs/slices/P1-24.md, section 4; which team it is stands nowhere in it), with
 * one button to the season in My trip. For a minor who waits for an answer the parent gets the link again.
 *
 * What is missing and who is left out is read by `reminder_people`, and a reminder is taken by `reminder_take`, which
 * reads it all again and holds one a day for a person (0086_reminder.sql). Both follow the context: under
 * `campaigns.send` everything, the contribution only for whoever may know what is owed; under `contributions.set` the
 * contribution alone.
 *
 * The parent's address is opened by the server under the context `guardian-consent`, in a transaction of its own
 * (`remindGuardian`, ../guardian.ts): a reminder taken for a parent answers with what that call needs, and with
 * nothing of the parent's.
 */
import { normalId } from '@platform/core/access/scopes';
import { organisationDay } from '@platform/core/season/time';
import { minorToAmount } from '@platform/core/season/variables';
import { recordAccess, recordChange } from '@platform/db/records';
import {
  renderDefault,
  sendTemplate,
  type SendSettings,
  type TemplateSettings,
} from '@platform/email/templates/render';
import { formatDate } from '@platform/forms/format';
import { isLocale, type Locale, translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { type Client, seasonText } from '../application.ts';

/** What a reminder may name, in the order it names them. */
export const REMINDER_THINGS = ['contribution', 'travel', 'rules', 'guardian', 'team'] as const;

export type ReminderThing = (typeof REMINDER_THINGS)[number];

/** Who gets the email: the applicant, or the parent of a minor. */
export type ReminderRecipient = 'person' | 'guardian';

/**
 * Why somebody gets none.
 *
 * - `not_found`: no such application, or none the context reaches.
 * - `archived`: the season is archived.
 * - `nothing`: nothing is missing, or nothing the sender may know of.
 * - `suspended`: the person is suspended.
 * - `declined`: the parent said no.
 * - `today`: reminded today already.
 * - `accepted_now`: accepted so lately that the answer can still be taken back, and its own email has not left.
 * - `limit`: the parent was sent as many links as they may be.
 * - `muted`: the person switched these reminders off.
 * - `address`: the person has no verified address.
 */
export const LEFT_OUT = [
  'not_found',
  'archived',
  'nothing',
  'suspended',
  'declined',
  'today',
  'accepted_now',
  'limit',
  'muted',
  'address',
] as const;

export type LeftOut = (typeof LEFT_OUT)[number];

export interface AskedReminder {
  id: string;
  /** Empty for one the context does not reach. */
  givenName: string;
  familyName: string;
  recipient: ReminderRecipient;
  things: ReminderThing[];
  /** Null for one that would be sent. */
  left: LeftOut | null;
  /** When the reminder of today left, for `today`. */
  remindedAt: Date | null;
}

/** What the first person who would get an email reads in it. */
export interface ReminderPreview {
  application: string;
  locale: Locale;
  text: string;
}

export interface AskedReminders {
  /** In the order they were named, each once. */
  people: AskedReminder[];
  /** Null when no applicant would get one. */
  preview: ReminderPreview | null;
}

/** A reminder taken for a parent, for `remindGuardian`. */
export interface GuardianClaim {
  reminder: string;
  person: string;
  application: string;
}

export type SentReminder =
  | { left: LeftOut; recipient: ReminderRecipient; remindedAt: Date | null }
  /** `guardian` is null when the email is on its way, and what is still to be sent for a parent. */
  | { left: null; guardian: GuardianClaim | null };

/** The last reminder of an application to one recipient, as the screens say it. */
export interface LastReminder {
  application: string;
  recipient: ReminderRecipient;
  /** Without what the reader may not know of; a reminder of nothing else is not given. */
  things: ReminderThing[];
  at: Date;
}

/** What the two functions of the database say alike. */
interface Missing {
  given_name: string;
  locale: string;
  season_name: unknown;
  slug: string;
  recipient: string;
  things: string[];
  left_out: string | null;
  reminded_at: Date | null;
  /** `pg` reads a bigint as text. */
  amount_minor: string | null;
  currency: string | null;
  contribution_due: string | null;
  travel_due: string | null;
}

const MISSING = `given_name, locale, season_name, slug, recipient, things, left_out, reminded_at,
            amount_minor::text as amount_minor, currency, contribution_due::text as contribution_due,
            travel_due::text as travel_due`;

function thingsOf(values: readonly string[]): ReminderThing[] {
  return REMINDER_THINGS.filter((thing) => values.includes(thing));
}

function recipientOf(value: string): ReminderRecipient {
  return value === 'guardian' ? 'guardian' : 'person';
}

function leftOf(value: string | null): LeftOut | null {
  if (value === null) return null;
  return LEFT_OUT.find((reason) => reason === value) ?? 'not_found';
}

/** "500 RON", the fraction only when there is one, as My trip writes it. */
function amountText(minor: number, currency: string, locale: Locale): string {
  const amount = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 3,
    minimumFractionDigits: Number.isInteger(minorToAmount(minor, currency)) ? 0 : 2,
  }).format(minorToAmount(minor, currency));
  return `${amount} ${currency}`;
}

/** "30 June", and with its year when that is not the present one: a day a person has to do something by. */
function dueText(day: string, locale: Locale): string {
  if (day.slice(0, 4) !== organisationDay(new Date()).slice(0, 4)) return formatDate(day, locale);
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

function thingText(thing: ReminderThing, row: Missing, locale: Locale): string {
  if (thing === 'rules' || thing === 'guardian' || thing === 'team') {
    return translate(locale, `reminder.do.${thing}`);
  }
  const due = thing === 'contribution' ? row.contribution_due : row.travel_due;
  const values = {
    amount:
      row.amount_minor === null || row.currency === null
        ? ''
        : amountText(Number(row.amount_minor), row.currency, locale),
  };
  return due === null
    ? translate(locale, `reminder.do.${thing}`, values)
    : translate(locale, `reminder.doBy.${thing}`, { ...values, date: dueText(due, locale) });
}

/** The values of `trip.reminder` for a row, in its person's language. */
function valuesOf(
  row: Missing,
  locale: Locale,
): { givenName: string; missing: string; season: string } {
  return {
    givenName: row.given_name,
    missing: new Intl.ListFormat(siteDateLocale(locale), { type: 'conjunction' }).format(
      thingsOf(row.things).map((thing) => thingText(thing, row, locale)),
    ),
    season: seasonText(row.season_name, locale),
  };
}

/** The season in My trip, where everything a reminder names is done. */
function tripLink(appOrigin: string, slug: string): string {
  return new URL(`/trip/${encodeURIComponent(slug)}`, appOrigin).href;
}

/**
 * Whom a reminder of `applications` would reach, of what, and who is left out and why, for the question before it is
 * sent. Records the read; sends nothing.
 */
export async function askReminders(
  client: Client,
  a: { applications: readonly string[]; settings: TemplateSettings },
): Promise<AskedReminders> {
  // A text that is no id names nothing.
  const named = [...new Set(a.applications)].map((id) => ({ id, key: normalId(id) }));
  const { rows } = await client.query(
    `select application::text as application, family_name, ${MISSING} from reminder_people($1::uuid[])`,
    [named.map((each) => each.key).filter((key) => key !== undefined)],
  );
  const read = new Map(
    (rows as (Missing & { application: string; family_name: string })[]).map((row) => [
      row.application,
      row,
    ]),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { asked: 'reminder' },
    rowCount: read.size,
  });
  const people = named.map(({ id, key }): AskedReminder => {
    const row = key === undefined ? undefined : read.get(key);
    if (row === undefined) {
      return {
        id,
        givenName: '',
        familyName: '',
        recipient: 'person',
        things: [],
        left: 'not_found',
        remindedAt: null,
      };
    }
    return {
      id,
      givenName: row.given_name,
      familyName: row.family_name,
      recipient: recipientOf(row.recipient),
      things: thingsOf(row.things),
      left: leftOf(row.left_out),
      remindedAt: row.reminded_at,
    };
  });
  const first = people.find((person) => person.left === null && person.recipient === 'person');
  const firstRow = first === undefined ? undefined : read.get(normalId(first.id) ?? '');
  if (first === undefined || firstRow === undefined) return { people, preview: null };
  const locale: Locale = isLocale(firstRow.locale) ? firstRow.locale : 'en';
  return {
    people,
    preview: { application: first.id, locale, text: previewText(firstRow, locale, a.settings) },
  };
}

/** The paragraph that names what is missing, out of the message as it would be sent. */
function previewText(row: Missing, locale: Locale, settings: TemplateSettings): string {
  const values = valuesOf(row, locale);
  // Rendered whole, so that a value the message would refuse is refused before anybody is asked.
  renderDefault('trip.reminder', locale, values, settings, {
    href: tripLink(settings.appOrigin, row.slug),
  });
  return translate(locale, 'email.trip.reminder.p1', values);
}

/**
 * Takes the reminder of one application and queues its email to the applicant, in one transaction under
 * `campaigns.send` or `contributions.set`, recorded as `application.remind` with what it named. For a parent the
 * reminder is taken and recorded, and the answer holds what `remindGuardian` needs to send it.
 */
export async function sendReminder(
  client: Client,
  a: { application: string; settings: SendSettings },
): Promise<SentReminder> {
  const application = normalId(a.application);
  const unknown: SentReminder = { left: 'not_found', recipient: 'person', remindedAt: null };
  if (application === undefined) return unknown;
  const { rows } = await client.query(
    `select reminder::text as reminder, person::text as person, email, ${MISSING} from reminder_take($1)`,
    [application],
  );
  const [row] = rows as (Missing & {
    reminder: string | null;
    person: string;
    email: string | null;
  })[];
  if (row === undefined) return unknown;
  if (row.reminder === null) {
    return {
      left: leftOf(row.left_out) ?? 'today',
      recipient: recipientOf(row.recipient),
      remindedAt: row.reminded_at,
    };
  }
  await recordChange(client, {
    action: 'application.remind',
    entity: 'application',
    entityId: application,
    fields: thingsOf(row.things),
  });
  if (recipientOf(row.recipient) === 'guardian') {
    return { left: null, guardian: { reminder: row.reminder, person: row.person, application } };
  }
  if (row.email === null) throw new Error('A reminder was taken without an address');
  const locale: Locale = isLocale(row.locale) ? row.locale : 'en';
  await sendTemplate(
    client,
    {
      key: 'trip.reminder',
      recipient: row.email,
      locale,
      values: valuesOf(row, locale),
      action: { href: tripLink(a.settings.appOrigin, row.slug) },
    },
    a.settings,
  );
  return { left: null, guardian: null };
}

/**
 * The last reminder of each of `applications`, to the applicant and to the parent, for a screen that says when somebody
 * was asked. Reads under `applications.read`, `campaigns.send`, `contributions.set` or
 * `applications.read_contribution`; no name and no address, so the page that names the people records the read.
 */
export async function lastReminders(
  client: Client,
  applications: readonly string[],
): Promise<LastReminder[]> {
  const ids = applications.map(normalId).filter((id) => id !== undefined);
  if (ids.length === 0) return [];
  const { rows } = await client.query(
    `select application::text as application, recipient, things, reminded_at from reminder_last($1::uuid[])`,
    [ids],
  );
  return (
    rows as { application: string; recipient: string; things: string[]; reminded_at: Date }[]
  ).map((row) => ({
    application: row.application,
    recipient: recipientOf(row.recipient),
    things: thingsOf(row.things),
    at: row.reminded_at,
  }));
}
