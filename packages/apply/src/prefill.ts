/**
 * What a returning person's application starts from (docs/slices/P2-01.md; APL-20, D-45): their profile and
 * the answers of their last sent application, read in a context of their own (their own policies of `person`,
 * `person_contact`, `application` and `participation`).
 *
 * The profile gives the step `about` (names, birth date, T-shirt) and `contact` (phone, country, city); the last
 * application the rest of the core answers a later season asks again: languages, the church and service, the
 * experience and the help, the emergency contact. A person with no application before takes the church of
 * their last participation the import wrote. Nothing of class C3, no consent, no dependent and no answer to a
 * season's own questions is carried: each season asks those again.
 */
import type { Client } from './application.ts';
import { CORE_KEYS_OF } from './core.ts';
import type { StepKey } from './steps.ts';

/** The core answers a last application gives to a new one. */
const CARRIED = [
  'languages',
  'otherLanguage',
  'tshirtSize',
  'tshirtFit',
  'phone',
  'phoneCountry',
  'country',
  'city',
  'postalAddress',
  'church',
  'service',
  'experienceChildren',
  'earlierTrips',
  'helpDuring',
  'helpDuringOther',
  'helpBefore',
  'helpBeforeOther',
  'emergency',
] as const;

export type Prefill = Record<string, unknown>;

interface ProfileRow {
  given_name: string;
  family_name: string;
  birth_date: string | null;
  country: string | null;
  city: string | null;
  tshirt_size: string | null;
  tshirt_fit: string | null;
  phone: string | null;
}

/**
 * The core answers `person`'s next application starts from, under the keys of `application.core`; empty for
 * someone the platform knows nothing of.
 */
export async function readPrefill(client: Client, person: string): Promise<Prefill> {
  const prefill: Prefill = {};
  const profile = await client.query(
    `select p.given_name, p.family_name, p.birth_date::text as birth_date, p.country, p.city,
            p.tshirt_size, p.tshirt_fit, c.phone
       from person p left join person_contact c on c.person_id = p.id
      where p.id = $1`,
    [person],
  );
  const [own] = profile.rows as ProfileRow[];
  if (own === undefined) return prefill;

  const last = await client.query(
    `select core from application
      where person_id = $1 and submitted_at is not null
      order by submitted_at desc, id
      limit 1`,
    [person],
  );
  const [application] = last.rows as { core: Record<string, unknown> }[];
  if (application !== undefined) {
    for (const key of CARRIED) {
      const value = application.core[key];
      if (value !== undefined && value !== null && value !== '') prefill[key] = value;
    }
  } else {
    const participation = await client.query(
      `select pa.church from participation pa
         join season s on s.id = pa.season_id
        where pa.person_id = $1 and pa.church is not null
        order by s.starts_on desc nulls last, pa.id
        limit 1`,
      [person],
    );
    const [took] = participation.rows as { church: string }[];
    if (took !== undefined) prefill['church'] = took.church;
  }

  // The profile is the person's own and newer than any application: it wins where it holds a value.
  const fromProfile: Prefill = {
    givenName: own.given_name,
    familyName: own.family_name,
    birthDate: own.birth_date,
    country: own.country,
    city: own.city,
    tshirtSize: own.tshirt_size,
    tshirtFit: own.tshirt_fit,
    phone: own.phone,
  };
  for (const [key, value] of Object.entries(fromProfile)) {
    if (value !== null && value !== '') prefill[key] = value;
  }
  return prefill;
}

/** The part of a prefill a step owns. */
export function prefillOf(step: StepKey, prefill: Prefill): Prefill {
  const keys: readonly string[] = CORE_KEYS_OF[step];
  return Object.fromEntries(Object.entries(prefill).filter(([key]) => keys.includes(key)));
}

/** The part of a prefill the steps after `about` own: what a new draft is made with beside that step. */
export function prefillAfterAbout(prefill: Prefill): Prefill {
  const about: readonly string[] = CORE_KEYS_OF.about;
  return Object.fromEntries(Object.entries(prefill).filter(([key]) => !about.includes(key)));
}
