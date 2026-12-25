/**
 * The invented teams of the featured season (docs/slices/P2-03.md): twelve people accepted for it, all named
 * Example, with their addresses, their automatic roles and their applications; five locations, one of them
 * archived; three teams, two with people and one empty; the season's teams opened (docs/slices/P1-24.md) and
 * opened by their people, one move since that nobody was told of; and the roles the leaders' functions give. Four
 * accepted people are in no team, so that the board has someone to place.
 *
 * Nadia, the leader of the first team, has an account of the stand-in identity provider's form (`user-nadia`)
 * and no second factor: her Team Leader role waits, as 03 §4 says it does, and her team page says so.
 *
 * Petru, a helper of the first team, is 17 on the season's first day (docs/slices/P4-06.md, part 2): his
 * guardian consented to the processing of his data and to the rules, so that he could be accepted, and not
 * to the chat, so that the chat's gate (docs/slices/P2-14.md, choice 7) holds him.
 *
 * The ids of the season, its questions and the regions are the ones data.ts gives them; this module repeats
 * them as text so that it imports nothing of data.ts, which imports it. The rows carry fixed moments of
 * November and December 2026, as the applications of data.ts do: a history has an order.
 */
import { textRef } from '@platform/apply/consents';
import { translate } from '@platform/i18n';

import type {
  application,
  consent,
  location,
  person,
  personContact,
  roleAssignment,
  team,
  teamMember,
  teamOpening,
} from '../schema.ts';

export type SeedTeamPerson = typeof person.$inferInsert & { id: string };
export type SeedTeamContact = typeof personContact.$inferInsert;
export type SeedTeamRole = typeof roleAssignment.$inferInsert & { id: string };
export type SeedTeamApplication = typeof application.$inferInsert & { id: string };
export type SeedTeamConsent = typeof consent.$inferInsert & { id: string };
export type SeedLocation = typeof location.$inferInsert & { id: string };
export type SeedTeam = typeof team.$inferInsert & { id: string };
export type SeedTeamMember = typeof teamMember.$inferInsert & { id: string };
export type SeedTeamOpening = typeof teamOpening.$inferInsert;

/** What the teams of the seed add, in the order `seed.ts` writes it. */
export interface SeedTeams {
  people: readonly SeedTeamPerson[];
  contacts: readonly SeedTeamContact[];
  /** The applicant's and the missionary's roles of each person, written before the applications. */
  seasonRoles: readonly SeedTeamRole[];
  applications: readonly SeedTeamApplication[];
  /** The guardian's consents of the minor among them, written after the applications. */
  consents: readonly SeedTeamConsent[];
  locations: readonly SeedLocation[];
  teams: readonly SeedTeam[];
  members: readonly SeedTeamMember[];
  /** The roles the functions of an open team give, written after the members and before the opening. */
  teamRoles: readonly SeedTeamRole[];
  openings: readonly SeedTeamOpening[];
}

/** The featured season, its published questions, Sam its Coordinator and the regions, as data.ts has them. */
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const APPLICATION_FORM = '5eed0008-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';

/** An id of this module: `5eed0203` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0203-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

const SENT_AT = new Date('2026-11-15T10:00:00.000Z');
const DECIDED_AT = new Date('2026-11-25T10:00:00.000Z');
const VERIFIED_AT = new Date('2026-11-14T09:00:00.000Z');
const OPENED_AT = new Date('2026-12-02T09:00:00.000Z');
const MOVED_AT = new Date('2026-12-05T09:00:00.000Z');

interface Invented {
  given: string;
  birth: string;
  country: string;
  city: string;
  locale: 'en' | 'ro' | 'es';
  languages: string[];
  level: 1 | 2 | 3 | null;
  serveWith?: string;
  preferred?: string;
  phone?: string;
  account?: string;
}

/** The twelve, in the order of their numbers. */
const INVENTED: readonly Invented[] = [
  {
    given: 'Nadia',
    birth: '1994-02-11',
    country: 'RO',
    city: 'Example Town',
    locale: 'ro',
    languages: ['ro', 'en'],
    level: 3,
    phone: '+447700900301',
    account: 'user-nadia',
  },
  {
    given: 'Iris',
    birth: '1999-06-23',
    country: 'MD',
    city: 'Example City',
    locale: 'ro',
    languages: ['ro', 'ru'],
    level: 2,
    phone: '+447700900302',
  },
  {
    given: 'Tomas',
    birth: '2001-09-30',
    country: 'ES',
    city: 'Example Town',
    locale: 'es',
    languages: ['es', 'en'],
    level: 2,
    serveWith: 'Vera Example',
  },
  {
    given: 'Vera',
    birth: '2004-01-17',
    country: 'ES',
    city: 'Example Town',
    locale: 'es',
    languages: ['es'],
    level: 1,
    serveWith: 'Tomas Example',
  },
  {
    given: 'Petru',
    birth: '2010-05-09',
    country: 'MD',
    city: 'Example Village',
    locale: 'ro',
    languages: ['ro', 'ru', 'en'],
    level: null,
  },
  {
    given: 'Radu',
    birth: '1988-04-04',
    country: 'RO',
    city: 'Example City',
    locale: 'ro',
    languages: ['ro', 'hu'],
    level: 3,
    phone: '+447700900306',
  },
  {
    given: 'Sara',
    birth: '1997-12-12',
    country: 'US',
    city: 'Example Springs',
    locale: 'en',
    languages: ['en', 'es'],
    level: 2,
    preferred: 'Example Riverside',
  },
  {
    given: 'Tudor',
    birth: '2002-07-07',
    country: 'MD',
    city: 'Example City',
    locale: 'ro',
    languages: ['ro', 'ru'],
    level: 1,
  },
  {
    given: 'Ilinca',
    birth: '2000-03-19',
    country: 'RO',
    city: 'Example Town',
    locale: 'ro',
    languages: ['ro', 'en', 'fr'],
    level: null,
    serveWith: 'Nadia Example',
  },
  {
    given: 'Victor',
    birth: '1992-10-21',
    country: 'MD',
    city: 'Example Village',
    locale: 'ro',
    languages: ['ro', 'ru'],
    level: 2,
    preferred: 'Example Hill',
  },
  {
    given: 'Carmen',
    birth: '1985-05-28',
    country: 'ES',
    city: 'Example Port',
    locale: 'es',
    languages: ['es', 'en', 'it'],
    level: 3,
  },
  {
    given: 'Lina',
    birth: '2003-08-08',
    country: 'CA',
    city: 'Example Falls',
    locale: 'en',
    languages: ['en', 'fr'],
    level: null,
    serveWith: 'Sara Example',
  },
];

const PERSON = (number: number): string => id('0001', number);

export const SEED_TEAM_PEOPLE: readonly SeedTeamPerson[] = INVENTED.map((row, index) => ({
  id: PERSON(index + 1),
  givenName: row.given,
  familyName: 'Example',
  birthDate: row.birth,
  locale: row.locale,
  country: row.country,
  city: row.city,
  source: 'self',
  ...(row.level === null ? {} : { experienceLevel: row.level }),
  ...(row.account === undefined ? {} : { accountSub: row.account }),
}));

export const SEED_TEAM_CONTACTS: readonly SeedTeamContact[] = INVENTED.map((row, index) => ({
  personId: PERSON(index + 1),
  email: `${row.given.toLowerCase()}.example@example.org`,
  verifiedAt: VERIFIED_AT,
  ...(row.phone === undefined ? {} : { phone: row.phone }),
}));

/** Each person's applicant role, then their missionary role: they were accepted. */
export const SEED_TEAM_SEASON_ROLES: readonly SeedTeamRole[] = INVENTED.flatMap((_, index) => [
  {
    id: id('0003', index * 2 + 1),
    personId: PERSON(index + 1),
    role: 'applicant',
    scopeType: 'season',
    seasonId: SUMMER_CAMPS,
    active: true,
  },
  {
    id: id('0003', index * 2 + 2),
    personId: PERSON(index + 1),
    role: 'missionary',
    scopeType: 'season',
    seasonId: SUMMER_CAMPS,
    active: true,
  },
]);

/**
 * The size and the cut of each of the twelve's T-shirt, in the order of their numbers, so that the season's
 * T-shirt order has more than one line (docs/slices/P2-04.md).
 */
const SIZES: readonly (readonly [string, string])[] = [
  ['s', 'fitted'],
  ['m', 'fitted'],
  ['l', 'straight'],
  ['s', 'fitted'],
  ['m', 'straight'],
  ['xl', 'straight'],
  ['m', 'fitted'],
  ['l', 'straight'],
  ['xs', 'fitted'],
  ['xxl', 'straight'],
  ['m', 'fitted'],
  ['s', 'straight'],
];

export const SEED_TEAM_APPLICATIONS: readonly SeedTeamApplication[] = INVENTED.map(
  (row, index) => ({
    id: id('0009', index + 1),
    seasonId: SUMMER_CAMPS,
    personId: PERSON(index + 1),
    status: 'accepted',
    formDefinitionId: APPLICATION_FORM,
    core: {
      givenName: row.given,
      familyName: 'Example',
      birthDate: row.birth,
      languages: row.languages,
      tshirtSize: SIZES[index]?.[0] ?? 'm',
      tshirtFit: SIZES[index]?.[1] ?? 'straight',
      country: row.country,
      city: row.city,
      church: 'Example Community Church',
      helpDuring: ['songs'],
      helpBefore: ['prayer'],
      // Carmen travels with two children (docs/slices/P2-04.md; ./travel.ts).
      hasDependents: row.given === 'Carmen',
      ...(row.serveWith === undefined ? {} : { serveWith: row.serveWith }),
      ...(row.preferred === undefined ? {} : { preferredLocation: row.preferred }),
    },
    extra: { qseedweeks1: 'oseedweek03' },
    step: 'review',
    version: 3,
    idempotencyKey: id('000a', index + 1),
    submittedAt: SENT_AT,
    createdAt: SENT_AT,
    updatedAt: DECIDED_AT,
  }),
);

/**
 * Petru's guardian consented, through the link of the guardian's email, to the processing of his data and to
 * the rules, in Romanian, the language of his application; the chat was not consented to, and no row says it
 * was (docs/slices/P4-06.md, part 2).
 */
const PETRU = 5;
const GUARDIAN_CONSENTED_AT = new Date('2026-11-20T18:00:00.000Z');

function guardianTextRef(
  key: 'consent.guardian_processing.text' | 'consent.guardian_rules.text',
): string {
  return textRef(key, translate('ro', key));
}

export const SEED_TEAM_CONSENTS: readonly SeedTeamConsent[] = [
  {
    id: id('000b', 1),
    personId: PERSON(PETRU),
    applicationId: id('0009', PETRU),
    kind: 'guardian_processing',
    textRef: guardianTextRef('consent.guardian_processing.text'),
    locale: 'ro',
    given: true,
    givenBy: 'guardian',
    createdAt: GUARDIAN_CONSENTED_AT,
  },
  {
    id: id('000b', 2),
    personId: PERSON(PETRU),
    applicationId: id('0009', PETRU),
    kind: 'guardian_rules',
    textRef: guardianTextRef('consent.guardian_rules.text'),
    locale: 'ro',
    given: true,
    givenBy: 'guardian',
    createdAt: GUARDIAN_CONSENTED_AT,
  },
];

const NORTH = id('0020', 1);
const RIVERSIDE = id('0020', 2);
const HILL = id('0020', 3);
const LAKESIDE = id('0020', 4);
const OLD_SCHOOL = id('0020', 5);

/** Five places: three with a team this season, one free, one archived. */
export const SEED_LOCATIONS: readonly SeedLocation[] = [
  {
    id: NORTH,
    name: 'Example Village North',
    place: 'Example District',
    note: 'The hall is behind the church. The road is unpaved for the last two kilometres.',
  },
  { id: RIVERSIDE, name: 'Example Riverside', place: 'Example District' },
  { id: HILL, name: 'Example Hill', place: 'Example Valley' },
  { id: LAKESIDE, name: 'Example Lakeside', place: 'Example Valley' },
  { id: OLD_SCHOOL, name: 'Example Old School', place: 'Example District', archived: true },
];

const TEAM_NORTH = id('0021', 1);
const TEAM_RIVERSIDE = id('0021', 2);
const TEAM_HILL = id('0021', 3);

export const SEED_TEAMS_OF_SEASON: readonly SeedTeam[] = [
  {
    id: TEAM_NORTH,
    seasonId: SUMMER_CAMPS,
    locationId: NORTH,
    name: 'Example Village North',
    expectedChildren: 60,
    ageGroups: [
      { from: 4, to: 6 },
      { from: 7, to: 10 },
      { from: 11, to: 14 },
    ],
    albumUrl: 'https://photos.example.org/albums/village-north-2027',
  },
  {
    id: TEAM_RIVERSIDE,
    seasonId: SUMMER_CAMPS,
    locationId: RIVERSIDE,
    name: 'Example Riverside',
    expectedChildren: 35,
    ageGroups: [
      { from: 5, to: 8 },
      { from: 9, to: 12 },
    ],
  },
  {
    id: TEAM_HILL,
    seasonId: SUMMER_CAMPS,
    locationId: HILL,
    name: 'Example Hill',
    expectedChildren: 40,
  },
];

/** Who is where: Tudor was placed after the opening, so his team is ready and he is not told yet. */
const PLACED: readonly [number, string, SeedTeamMember['function'], Date | null][] = [
  [1, TEAM_NORTH, 'leader', OPENED_AT],
  [2, TEAM_NORTH, 'assistant_leader', OPENED_AT],
  [3, TEAM_NORTH, 'teacher', OPENED_AT],
  [4, TEAM_NORTH, 'helper', OPENED_AT],
  [5, TEAM_NORTH, 'helper', OPENED_AT],
  [6, TEAM_RIVERSIDE, 'leader', OPENED_AT],
  [7, TEAM_RIVERSIDE, 'teacher', OPENED_AT],
  [8, TEAM_RIVERSIDE, 'helper', null],
];

export const SEED_TEAM_MEMBERS: readonly SeedTeamMember[] = PLACED.map(
  ([number, teamId, role, told], index) => ({
    id: id('0022', index + 1),
    teamId,
    seasonId: SUMMER_CAMPS,
    personId: PERSON(number),
    function: role,
    placedBy: SAM,
    notifiedAt: told,
    openedAt: told,
    openedHow: told === null ? null : 'pressed',
    createdAt: number === 8 ? MOVED_AT : DECIDED_AT,
    updatedAt: number === 8 ? MOVED_AT : DECIDED_AT,
  }),
);

/**
 * The roles the functions of an open team give: Nadia's Team Leader waits for her second factor, Radu's is active,
 * Iris's Assistant Leader needs none.
 */
export const SEED_TEAM_ROLES: readonly SeedTeamRole[] = [
  {
    id: id('0023', 1),
    personId: PERSON(1),
    role: 'team_leader',
    scopeType: 'team',
    teamId: TEAM_NORTH,
    active: false,
  },
  {
    id: id('0023', 2),
    personId: PERSON(2),
    role: 'assistant_leader',
    scopeType: 'team',
    teamId: TEAM_NORTH,
    active: true,
  },
  {
    id: id('0023', 3),
    personId: PERSON(6),
    role: 'team_leader',
    scopeType: 'team',
    teamId: TEAM_RIVERSIDE,
    active: true,
  },
];

export const SEED_TEAM_OPENINGS: readonly SeedTeamOpening[] = [
  {
    seasonId: SUMMER_CAMPS,
    chosenAt: DECIDED_AT,
    way: 'now',
    opensAt: OPENED_AT,
    setBy: SAM,
    setAt: OPENED_AT,
    version: 1,
  },
];

export const SEED_TEAMS: SeedTeams = {
  people: SEED_TEAM_PEOPLE,
  contacts: SEED_TEAM_CONTACTS,
  seasonRoles: SEED_TEAM_SEASON_ROLES,
  applications: SEED_TEAM_APPLICATIONS,
  consents: SEED_TEAM_CONSENTS,
  locations: SEED_LOCATIONS,
  teams: SEED_TEAMS_OF_SEASON,
  members: SEED_TEAM_MEMBERS,
  teamRoles: SEED_TEAM_ROLES,
  openings: SEED_TEAM_OPENINGS,
};

/** No teams: for data that leaves them out, such as a test's few rows. */
export const NO_TEAMS: SeedTeams = {
  people: [],
  contacts: [],
  seasonRoles: [],
  applications: [],
  consents: [],
  locations: [],
  teams: [],
  members: [],
  teamRoles: [],
  openings: [],
};
