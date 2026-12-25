/**
 * People of the directory by their name, for the search of the panel over every season (docs/slices/P1-22.md, 3.2):
 * those who never sent an application, imported or entered as staff, and by their ids for the things a person opened
 * last. Who applied is found by their applications (staff/find.ts).
 *
 * In a context made for `applications.read` for the organisation, as the directory is read (directory.ts); the
 * statement names that hold again, since a person's own policy opens their own row in every context.
 */
import { beginsWords, holdsWords, NEAR_ENOUGH, nearness } from '@platform/db/search';
import { recordAccess } from '@platform/db/records';

import type { Client } from '../application.ts';

/** A person of the directory as a line of the search. */
export interface FoundInDirectory {
  person: string;
  givenName: string;
  familyName: string;
  /** In E.164, as their record shows it to the same readers. */
  phone: string | null;
  /** The verified address. */
  email: string | null;
}

interface FoundRow {
  person: string;
  given_name: string;
  family_name: string;
  phone: string | null;
  email: string | null;
}

const NAME = `concat_ws(' ', p.given_name, p.family_name)`;
const COLUMNS = `p.id::text as person, p.given_name, p.family_name, c.phone,
  case when c.verified_at is not null then c.email end as email`;
const DIRECTORY = `person p left join person_contact c on c.person_id = p.id`;
const REACH = `ctx_has('applications.read') and p.merged_into is null and person_in_directory(p.id)`;

function personOf(row: FoundRow): FoundInDirectory {
  return {
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    phone: row.phone,
    email: row.email,
  };
}

/** The people who never sent an application whose name holds `words`, or is nearest to them. */
export async function findInDirectory(
  client: Client,
  words: readonly string[],
  within: { most: number; near?: boolean },
): Promise<FoundInDirectory[]> {
  if (words.length === 0) return [];
  const near = within.near === true;
  const { rows } = await client.query(
    `select ${COLUMNS}
       from ${DIRECTORY}
      where ${REACH}
        and not exists (select from application a where a.person_id = p.id and a.submitted_at is not null)
        and ${near ? `${nearness(NAME, '$1')} >= ${String(NEAR_ENOUGH)}` : holdsWords(NAME, '$1')}
      order by ${near ? `${nearness(NAME, '$1')} desc` : `${beginsWords(NAME, '$1')} desc`},
               fold_text(p.family_name), fold_text(p.given_name), p.id
      limit $2`,
    [[...words], within.most],
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'person',
    filter: { search: true },
    rowCount: rows.length,
  });
  return (rows as FoundRow[]).map(personOf);
}

/** The people of these ids the directory holds; the others are left out. The record names none. */
export async function directoryById(
  client: Client,
  ids: readonly string[],
): Promise<FoundInDirectory[]> {
  if (ids.length === 0) return [];
  const { rows } = await client.query(
    `select ${COLUMNS} from ${DIRECTORY} where ${REACH} and p.id = any ($1::uuid[])`,
    [[...ids]],
  );
  const people = (rows as FoundRow[]).map(personOf);
  if (people.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'person',
      filter: { recent: true },
      rowCount: people.length,
    });
  }
  return people;
}
