/**
 * What a change of status would do, read before it is made (docs/slices/P1-13.md, decision 28): the question a
 * decline, a withdrawal or a change of several at once is asked with. For each application named, whether it
 * would change and why not, by the rules and in the order `changeStatus` refuses them, and whether its email
 * has an address to go to; and the email itself, as the first person who would get it reads it.
 *
 * It writes nothing but the record of the read, in a context made for `applications.decide`. What it says is
 * what stands now: `changeStatus` reads it all again under its lock.
 */
import { normalId } from '@platform/core/access/scopes';
import { recordAccess } from '@platform/db/records';
import { prepareMessage, type TemplateSettings } from '@platform/email/templates/render';
import { isLocale, type Locale } from '@platform/i18n';

import { applicationLink, type Client, seasonText } from '../application.ts';
import { promisesOf } from '../promises.ts';
import { STAFF_MOVES } from './decide.ts';
import type { StaffErrorReason } from './errors.ts';
import { APPLICATIONS, Bindings, CONSENT_MISSING, reachOf } from './list.ts';
import { isStatus, type Status } from './view.ts';

/** Why an application would be left as it is; a missing address is said apart, as the box decides it. */
export type AskedReason = Extract<
  StaffErrorReason,
  'not_found' | 'own' | 'stale' | 'archived' | 'move' | 'consent'
>;

export interface AskedApplication {
  id: string;
  /** Empty for one the context does not reach. */
  givenName: string;
  familyName: string;
  /** Null for one that would change. */
  reason: AskedReason | null;
  /** Whether the person has a verified address for the email. */
  reachable: boolean;
  /** Whether it is accepted now: one that stops being accepted takes its person out of their team. */
  accepted: boolean;
}

/** The email of the change, as one person gets it. */
export interface AskedMessage {
  application: string;
  locale: Locale;
  subject: string;
  text: string;
}

export interface Asked {
  /** In the order they were named. */
  people: AskedApplication[];
  /** Null when nobody would get one. */
  message: AskedMessage | null;
}

interface Read {
  id: string;
  version: number;
  status: string;
  own: boolean;
  archived: boolean;
  consent_missing: boolean;
  given_name: string | null;
  family_name: string | null;
  person_name: string;
  locale: string;
  email: string | null;
  season: string;
  season_name: unknown;
  slug: string;
}

function reasonOf(row: Read, expected: number, to: Status): AskedReason | null {
  if (row.own) return 'own';
  if (row.version !== expected) return 'stale';
  if (row.archived) return 'archived';
  if (!isStatus(row.status) || !STAFF_MOVES[row.status].includes(to)) return 'move';
  if (to === 'accepted' && row.consent_missing) return 'consent';
  return null;
}

/** The email `row`'s person would get, by the words and the values `sendToApplicant` sends. */
async function messageOf(
  client: Client,
  row: Read & { email: string },
  to: Status,
  settings: TemplateSettings,
): Promise<AskedMessage> {
  const locale: Locale = isLocale(row.locale) ? row.locale : 'en';
  // Nothing moves to `submitted` (`STAFF_MOVES`), whose message is the one a sending queues.
  const key = `application.${to === 'submitted' ? 'in_review' : to}` as const;
  const message = await prepareMessage(
    client,
    {
      key,
      recipient: row.email,
      locale,
      seasonId: row.season,
      values: {
        givenName:
          row.given_name === null || row.given_name === '' ? row.person_name : row.given_name,
        season: seasonText(row.season_name, locale),
        organisation: settings.orgName,
      },
      action: { href: applicationLink(settings.appOrigin, row.slug) },
      after: await promisesOf(client, { key, season: row.season, locale }),
    },
    settings,
  );
  return { application: row.id, locale, subject: message.subject, text: message.text };
}

/** Reads what moving `rows` to `to` would do, each at the version its page was drawn with. */
export async function askStatus(
  client: Client,
  a: {
    rows: readonly { id: string; expected: number }[];
    to: Status;
    settings: TemplateSettings;
  },
): Promise<Asked> {
  // A text that is no id names nothing, as in `changeStatus`.
  const named = a.rows.map((row) => ({ ...row, key: normalId(row.id) }));
  const ids = named.map((row) => row.key).filter((key) => key !== undefined);
  const bound = new Bindings();
  const { rows } = await client.query(
    `select a.id::text as id, a.version, a.status, a.person_id = ctx_person() as own,
            s.state = 'archived' as archived, ${CONSENT_MISSING} as consent_missing,
            a.core ->> 'givenName' as given_name, a.core ->> 'familyName' as family_name,
            p.given_name as person_name, p.locale, c.email,
            s.id::text as season, s.name as season_name, s.slug
       from ${APPLICATIONS}
       join person p on p.id = a.person_id
      where a.id = any (${bound.bind(ids)}::uuid[])
        and ${reachOf('applications.decide', bound)}`,
    bound.values,
  );
  const read = new Map((rows as Read[]).map((row) => [row.id, row]));
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { asked: a.to },
    rowCount: read.size,
  });
  const people = named.map(({ id, key, expected }): AskedApplication => {
    const row = key === undefined ? undefined : read.get(key);
    return row === undefined
      ? {
          id,
          givenName: '',
          familyName: '',
          reason: 'not_found',
          reachable: false,
          accepted: false,
        }
      : {
          id,
          givenName: row.given_name ?? '',
          familyName: row.family_name ?? '',
          reason: reasonOf(row, expected, a.to),
          reachable: row.email !== null,
          accepted: row.status === 'accepted',
        };
  });
  const first = people.find((person) => person.reason === null && person.reachable);
  const told = first === undefined ? undefined : read.get(normalId(first.id) ?? '');
  const message =
    told === undefined || told.email === null
      ? null
      : await messageOf(client, { ...told, email: told.email }, a.to, a.settings);
  return { people, message };
}
