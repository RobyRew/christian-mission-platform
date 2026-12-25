/**
 * People by their name, for the search of the panel (docs/slices/P1-22.md, 3.2): the applications of a season, or of
 * every season with the last of each person, whose name holds the words, and the ones nearest to the words when none
 * does; and applications by their ids, for the things a person opened last.
 *
 * It reads what the table of applications reads (list.ts): on the connection `withContext` gives, in a context made
 * for `applications.read`, the applications sent and within its reach (`reachOf`), named in the statement before
 * anything typed is compared. The call and the letter beside a name are the applicant's phone and verified address,
 * as the table's own two columns are. Each reading leaves one record: the season, that a search was made, and how
 * many it gave.
 */
import { beginsWords, holdsWords, NEAR_ENOUGH, nearness } from '@platform/db/search';
import { recordAccess } from '@platform/db/records';

import type { Client } from '../application.ts';
import { APPLICATIONS, Bindings, reachOf } from './list.ts';
import type { Status } from './view.ts';

/** An application as a line of the search. */
export interface FoundPerson {
  application: string;
  person: string;
  season: string;
  /** The name of the season in each language it has. */
  seasonName: Readonly<Record<string, string>>;
  givenName: string;
  familyName: string;
  /** Full years on the season's first day, as the table counts them. */
  age: number | null;
  status: Status;
  /** In E.164. */
  phone: string | null;
  /** The verified address. */
  email: string | null;
}

interface FoundRow {
  application: string;
  person: string;
  season: string;
  season_name: Readonly<Record<string, string>>;
  given_name: string | null;
  family_name: string | null;
  age: number | null;
  status: Status;
  phone: string | null;
  email: string | null;
}

const NAME = `concat_ws(' ', a.core ->> 'givenName', a.core ->> 'familyName')`;

const COLUMNS = `a.id::text as application, a.person_id::text as person, a.season_id::text as season,
  s.name as season_name, a.core ->> 'givenName' as given_name, a.core ->> 'familyName' as family_name,
  aged.years as age, a.status, a.core ->> 'phone' as phone, c.email`;

function personOf(row: FoundRow): FoundPerson {
  return {
    application: row.application,
    person: row.person,
    season: row.season,
    seasonName: row.season_name,
    givenName: row.given_name ?? '',
    familyName: row.family_name ?? '',
    age: row.age,
    status: row.status,
    phone: row.phone,
    email: row.email,
  };
}

/** Which applications are looked among: those of a season, or of every one. */
export interface FindIn {
  season?: string | undefined;
  /** The most it gives. */
  most: number;
  /** The names nearest to the words, instead of those that hold them. */
  near?: boolean;
}

/**
 * The applications whose name holds `words` (`searchWords`), those whose words begin with them first, then by name.
 * Without a season each person comes once, with the last season they applied for. Without a word nothing is read.
 */
export async function findApplicants(
  client: Client,
  words: readonly string[],
  within: FindIn,
): Promise<FoundPerson[]> {
  if (words.length === 0) return [];
  const bound = new Bindings();
  const reach = reachOf('applications.read', bound);
  const season =
    within.season === undefined ? 'true' : `a.season_id = ${bound.bind(within.season)}::uuid`;
  const sought = bound.bind([...words]);
  const near = within.near === true;
  const { rows } = await client.query(
    `select * from (
       select distinct on (a.person_id) ${COLUMNS},
              ${near ? nearness(NAME, sought) : `case when ${beginsWords(NAME, sought)} then 1 else 0 end`} as rank
         from ${APPLICATIONS}
        where ${reach}
          and ${season}
          ${near ? '' : `and ${holdsWords(NAME, sought)}`}
        order by a.person_id, s.starts_on desc nulls last, a.id
     ) found
      where ${near ? `found.rank >= ${String(NEAR_ENOUGH)}` : 'true'}
      order by found.rank desc, fold_text(found.family_name), fold_text(found.given_name), found.application
      limit ${bound.bind(within.most)}`,
    bound.values,
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'application',
    filter: { ...(within.season === undefined ? {} : { season: within.season }), search: true },
    rowCount: rows.length,
  });
  return (rows as FoundRow[]).map(personOf);
}

/** The applications of these ids that are within reach; the others are left out. The record names none. */
export async function applicantsById(
  client: Client,
  ids: readonly string[],
): Promise<FoundPerson[]> {
  if (ids.length === 0) return [];
  const bound = new Bindings();
  const reach = reachOf('applications.read', bound);
  const { rows } = await client.query(
    `select ${COLUMNS} from ${APPLICATIONS}
      where ${reach} and a.id = any (${bound.bind([...ids])}::uuid[])`,
    bound.values,
  );
  const people = (rows as FoundRow[]).map(personOf);
  if (people.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'application',
      filter: { recent: true },
      rowCount: people.length,
    });
  }
  return people;
}
