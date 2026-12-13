/**
 * A person's profile as the portal shows it (docs/slices/P2-02.md, decision 6; POR-06): what applying wrote
 * of the person, and the language, which is the one thing changed here. Read and changed in the person's
 * own context; the reading is recorded, and the change is recorded by the name of its field.
 */
import { isId } from '@platform/core/access/scopes';
import { recordAccess, recordChange } from '@platform/db/records';
import { isLocale, type Locale } from '@platform/i18n';

import type { Client } from '../application.ts';
import { PortalError } from './errors.ts';

export interface Profile {
  givenName: string;
  familyName: string;
  /** `YYYY-MM-DD`, or null when none was given. */
  birthDate: string | null;
  /** An ISO country code, or null. */
  country: string | null;
  city: string | null;
  locale: Locale;
  /** The address the person's account verified, as kept for the notices; null without one. */
  email: string | null;
  /** The phone in E.164, or null. */
  phone: string | null;
}

interface Row {
  given_name: string;
  family_name: string;
  birth_date: string | null;
  country: string | null;
  city: string | null;
  locale: string;
  email: string | null;
  phone: string | null;
}

/** The profile of `person`, or null when the context reaches no such person. */
export async function readProfile(client: Client, person: string): Promise<Profile | null> {
  if (!isId(person)) return null;
  const { rows } = await client.query(
    `select p.given_name, p.family_name, p.birth_date::text as birth_date, p.country, p.city, p.locale,
            c.email, c.phone
       from person p left join person_contact c on c.person_id = p.id
      where p.id = $1`,
    [person],
  );
  const [row] = rows as Row[];
  await recordAccess(client, {
    kind: 'read',
    subject: 'person',
    filter: { id: person },
    rowCount: rows.length,
  });
  if (row === undefined) return null;
  return {
    givenName: row.given_name,
    familyName: row.family_name,
    birthDate: row.birth_date,
    country: row.country,
    city: row.city,
    locale: isLocale(row.locale) ? row.locale : 'en',
    email: row.email,
    phone: row.phone,
  };
}

/**
 * Sets the language of `person` to `input.locale`, one of the platform's languages; anything else is
 * refused as `invalid`, and a person the context does not reach as `not_found`. Gives the language set.
 */
export async function setLanguage(
  client: Client,
  person: string,
  input: { locale: unknown },
): Promise<Locale> {
  const { locale } = input;
  if (!isId(person) || typeof locale !== 'string' || !isLocale(locale)) {
    throw new PortalError('invalid');
  }
  const { rowCount } = await client.query(
    `update person set locale = $2, updated_at = now() where id = $1`,
    [person, locale],
  );
  if (rowCount !== 1) throw new PortalError('not_found');
  await recordChange(client, {
    action: 'person.language',
    entity: 'person',
    entityId: person,
    fields: ['locale'],
  });
  return locale;
}
