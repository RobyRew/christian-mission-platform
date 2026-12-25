/**
 * The people of the frame's tests (docs/slices/P1-23.md, section 3), and a database that answers the frame's own reads.
 * A test file puts `personOf` in the place of `portalPerson`, which reads the roles in a query of its own; what waits
 * is remembered for the request, as the page of Today leaves it. Every name is invented.
 */
import type { Actor } from '@platform/core/access/authorize';
import { isRoleKey, ROLES } from '@platform/core/access/catalogue';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';

import type { AppServices } from '../../src/middleware.ts';
import { rememberWaits, type Waits } from '../../src/panel/queue/remembered.ts';
import type { PortalPerson } from '../../src/portal/person.ts';
import { loadSettings } from '../../src/settings.ts';

export const SHELL_SETTINGS = loadSettings({
  APP_ORIGIN: 'https://app.example.org',
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  CHAT_ORIGIN: 'https://chat.example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
});

const SEASON_C = '5ca1e000-0000-4000-8000-00000000000c';

/** The season of this summer, the one before it, and the draft of the next. */
export const THIS_YEAR = {
  id: PLACES.seasonA,
  slug: 'example-2027',
  name: { en: 'Example Camps 2027', ro: 'Tabere exemplu 2027', es: 'Campamentos ejemplo 2027' },
  state: 'registration_open',
  featured: true,
  today: '2027-05-07',
  registration_opens_on: '2027-02-01',
  registration_closes_on: '2027-05-15',
  training_day: '2027-07-10',
  starts_on: '2027-08-02',
  ends_on: '2027-08-13',
  evaluation_day: null,
};
export const LAST_YEAR = {
  ...THIS_YEAR,
  id: PLACES.seasonB,
  slug: 'example-2026',
  name: { en: 'Example Camps 2026', ro: 'Tabere exemplu 2026', es: 'Campamentos ejemplo 2026' },
  state: 'archived',
  featured: false,
  registration_opens_on: '2026-02-01',
  registration_closes_on: '2026-05-15',
  training_day: '2026-07-11',
  starts_on: '2026-08-03',
  ends_on: '2026-08-14',
};
export const NEXT_YEAR = {
  ...THIS_YEAR,
  id: SEASON_C,
  slug: 'example-2028',
  name: { en: 'Example Camps 2028', ro: 'Tabere exemplu 2028', es: 'Campamentos ejemplo 2028' },
  state: 'draft',
  featured: false,
  registration_opens_on: '2028-02-07',
  registration_closes_on: '2028-05-15',
  training_day: null,
  starts_on: '2028-07-31',
  ends_on: '2028-08-11',
};

/** Who opens a page: the persona whose roles they have, and the team they lead or are of. */
export interface Someone {
  persona: string;
  given: string;
  family: string;
  team?: { name: string; leads: boolean; season: string; over: boolean };
  /** The name of a role made in the role editor, held in the place of those the persona has from the office. */
  made?: string;
}

export const DIRECTOR: Someone = { persona: 'director', given: 'Mircea', family: 'Exemplu' };
export const LEADER: Someone = {
  persona: 'team leader of team A',
  given: 'Rut',
  family: 'Exemplu',
  team: { name: 'Example Village', leads: true, season: PLACES.seasonA, over: false },
};
export const GOER: Someone = {
  persona: 'missionary of season A',
  given: 'Ana',
  family: 'Exemplu',
  team: { name: 'Example Village', leads: false, season: PLACES.seasonA, over: false },
};
export const APPLICANT: Someone = {
  persona: 'applicant of season A',
  given: 'Daria',
  family: 'Exemplu',
};
export const CAME_BEFORE: Someone = {
  persona: 'alumni of season B',
  given: 'Marta',
  family: 'Exemplu',
  team: { name: 'Example Hill', leads: false, season: PLACES.seasonB, over: true },
};

export function actorNamed(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

/** What `portalPerson` gives of `who`. */
export function personOf(who: Someone): PortalPerson {
  const actor = actorNamed(who.persona);
  const { team, made } = who;
  const assignments = actor.assignments.map((each) =>
    made !== undefined && isRoleKey(each.role) && !ROLES[each.role].automatic
      ? { ...each, role: 'made_in_the_editor' }
      : each,
  );
  return {
    name: { given: who.given, family: who.family },
    roles: { ...actor, assignments, secondFactor: true },
    ...(made === undefined ? {} : { madeRole: made }),
    team: team !== undefined && !team.over,
    leads: team?.leads === true ? [PLACES.teamA] : [],
    teams: team === undefined ? [] : [team],
  };
}

export interface World {
  /** What the database holds; `unread` when it does not answer. */
  seasons?: readonly object[] | 'unread';
  waits?: Waits;
  notices?: number;
  chat?: number;
  /** Takes the text of every statement the database is asked. */
  asked?: string[];
}

/** The locals of a request `who` makes in `world`. */
export function shellLocals(
  who: Someone,
  { seasons = [THIS_YEAR, NEXT_YEAR, LAST_YEAR], waits, notices = 0, chat = 0, asked }: World = {},
): App.Locals {
  const actor = actorNamed(who.persona);
  rememberWaits(actor, 'example-request-id', waits);
  const client = {
    query: (statement: string | { text: string }) => {
      const text = typeof statement === 'string' ? statement : statement.text;
      asked?.push(text);
      const rows: readonly object[] = /from season\s+order by featured/.test(text)
        ? (seasons as readonly object[])
        : text.includes('from notification')
          ? [{ count: notices }]
          : text.includes('from chat_unread')
            ? [{ unread: chat }]
            : text.includes('from person where id')
              ? [{ given_name: who.given, family_name: who.family }]
              : [];
      return Promise.resolve({ rows, rowCount: rows.length });
    },
    release: (): void => undefined,
  };
  return {
    settings: SHELL_SETTINGS,
    requestId: 'example-request-id',
    access: {
      session: {
        sub: 'user-example',
        signedInAt: 1_800_000_000_000,
        handle: `${who.given.toLowerCase()}_example`,
        verifiedEmail: undefined,
      },
      person: actor.person,
      actor,
      decision: undefined,
    },
    services: () => {
      if (seasons === 'unread') throw new Error('no database');
      return {
        pool: { connect: () => Promise.resolve(client), query: client.query },
      } as unknown as AppServices;
    },
  };
}
