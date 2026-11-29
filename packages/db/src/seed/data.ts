/**
 * The invented organisation a fresh clone, CI and staging are filled with (docs/slices/P0-03b.md): eight
 * people, all named Example so that none can be taken for someone real, one season, the four role
 * assignments the seed grants (docs/plan/09-decisions.md A-09), two pages of the public site (pages.ts),
 * an address for each person and one choice of notices (docs/slices/P1-14.md). Everyone else is assigned in
 * the panel.
 *
 * Each row has a fixed id, so that a second run finds it and leaves it as it is. No row sets `createdAt`,
 * `updatedAt` or `startsAt`: the table's defaults give them. A slice that adds a table adds its invented rows
 * here, or in a file beside this one, and its table to the list `seed.ts` writes.
 *
 * The organisation's name is not here: it is the setting ORG_NAME of the services (P-61).
 */
import {
  type notificationPref,
  type person,
  type personContact,
  type roleAssignment,
  type season,
} from '../schema.ts';
import { SEED_PAGES, type SeedPage, type SeedPageRevision, seedPageRevisions } from './pages.ts';

export { SEED_PAGES, type SeedPage, type SeedPageRevision };

export type SeedPerson = typeof person.$inferInsert & { id: string };
export type SeedSeason = typeof season.$inferInsert & { id: string };
export type SeedAssignment = typeof roleAssignment.$inferInsert & { id: string };
export type SeedContact = typeof personContact.$inferInsert;
export type SeedNotificationPref = typeof notificationPref.$inferInsert;

export interface SeedData {
  people: readonly SeedPerson[];
  seasons: readonly SeedSeason[];
  assignments: readonly SeedAssignment[];
  pages: readonly SeedPage[];
  pageRevisions: readonly SeedPageRevision[];
  contacts: readonly SeedContact[];
  notificationPrefs: readonly SeedNotificationPref[];
}

const ANA = '5eed0001-0000-4000-8000-000000000001';
const MARA = '5eed0001-0000-4000-8000-000000000002';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const SAM = '5eed0001-0000-4000-8000-000000000004';

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';

/**
 * Ana and Sam are the two accounts of the stand-in identity provider (`FAKE_IDP.users` in
 * tests/e2e/support/servers.ts); the other six have no account.
 */
export const SEED_PEOPLE: readonly SeedPerson[] = [
  {
    id: ANA,
    givenName: 'Ana',
    familyName: 'Example',
    birthDate: '1985-04-12',
    locale: 'en',
    country: 'ES',
    source: 'staff',
    accountSub: 'user-ana',
  },
  {
    id: MARA,
    givenName: 'Mara',
    familyName: 'Example',
    birthDate: '1979-09-03',
    locale: 'ro',
    country: 'RO',
    source: 'staff',
  },
  {
    id: DAN,
    givenName: 'Dan',
    familyName: 'Example',
    birthDate: '1972-01-27',
    locale: 'ro',
    country: 'MD',
    source: 'staff',
  },
  {
    id: SAM,
    givenName: 'Sam',
    familyName: 'Example',
    birthDate: '1990-06-18',
    locale: 'en',
    country: 'US',
    source: 'staff',
    accountSub: 'user-sam',
  },
  {
    id: '5eed0001-0000-4000-8000-000000000005',
    givenName: 'Lucía',
    familyName: 'Example',
    birthDate: '1998-11-05',
    locale: 'es',
    country: 'ES',
    source: 'self',
  },
  {
    id: '5eed0001-0000-4000-8000-000000000006',
    givenName: 'Ion',
    familyName: 'Example',
    birthDate: '2001-02-14',
    locale: 'ro',
    country: 'RO',
    source: 'imported',
  },
  {
    id: '5eed0001-0000-4000-8000-000000000007',
    givenName: 'Grace',
    familyName: 'Example',
    birthDate: '1995-07-30',
    locale: 'en',
    country: 'CA',
    source: 'self',
  },
  {
    id: '5eed0001-0000-4000-8000-000000000008',
    givenName: 'Elena',
    familyName: 'Example',
    birthDate: '2003-03-21',
    locale: 'ro',
    country: 'MD',
    source: 'self',
  },
];

/**
 * Until page content exists, the season's text is the seed's content (P-60). Its dates are fixed, and its
 * state is the one its dates give on the day the seed was written: registration opened on 1 November 2026.
 * When that season has passed, the seed moves on to the next one.
 */
export const SEED_SEASONS: readonly SeedSeason[] = [
  {
    id: SUMMER_CAMPS,
    slug: 'summer-camps-2027',
    name: { en: 'Summer Camps 2027', ro: 'Tabere de vară 2027', es: 'Campamentos de verano 2027' },
    kind: 'mission',
    timeZone: 'Europe/Bucharest',
    featured: true,
    state: 'registration_open',
    registrationOpensOn: '2026-11-01',
    registrationClosesOn: '2027-05-31',
    trainingDay: '2027-07-10',
    startsOn: '2027-08-02',
    endsOn: '2027-08-13',
    evaluationDay: '2027-08-28',
    trainingVenue: 'Example Community Hall',
    trainingAddress: '1 Example Street, Example Town',
    trainingHour: '10:00:00',
  },
];

const REASON = 'Seeded demo organisation';

/**
 * Two System Admins, the Director and the Coordinator (A-09). The first three hold their role in the
 * organisation's scope, the Coordinator in the seeded season's, so that both scope types have a row. The
 * keys follow the role catalogue of P0-02b.
 */
export const SEED_ASSIGNMENTS: readonly SeedAssignment[] = [
  {
    id: '5eed0003-0000-4000-8000-000000000001',
    personId: ANA,
    role: 'system_admin',
    scopeType: 'org',
    reason: REASON,
    active: true,
  },
  {
    id: '5eed0003-0000-4000-8000-000000000002',
    personId: MARA,
    role: 'system_admin',
    scopeType: 'org',
    reason: REASON,
    active: true,
  },
  {
    id: '5eed0003-0000-4000-8000-000000000003',
    personId: DAN,
    role: 'director',
    scopeType: 'org',
    reason: REASON,
    active: true,
  },
  {
    id: '5eed0003-0000-4000-8000-000000000004',
    personId: SAM,
    role: 'coordinator',
    scopeType: 'season',
    seasonId: SUMMER_CAMPS,
    reason: REASON,
    active: true,
  },
];

/** The published revisions of the two pages, written and published by Ana, a System Admin of the seed. */
export const SEED_PAGE_REVISIONS: readonly SeedPageRevision[] = seedPageRevisions(ANA);

/** When the addresses of the seed were verified. */
const VERIFIED_AT = new Date('2026-11-01T09:00:00.000Z');

/**
 * One verified address for each person, all on `example.org`, which no one receives mail for. Ana's and
 * Sam's are the addresses of their accounts at the stand-in identity provider (`FAKE_IDP.users`).
 */
export const SEED_CONTACTS: readonly SeedContact[] = SEED_PEOPLE.map((row) => ({
  personId: row.id,
  email:
    row.id === ANA
      ? 'ana@example.org'
      : row.id === SAM
        ? 'sam@example.org'
        : `${row.givenName
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()}.${row.familyName.toLowerCase()}@example.org`,
  verifiedAt: VERIFIED_AT,
}));

/** Mara, a System Admin, has switched the contact alerts off: the switch has a row to show. */
export const SEED_NOTIFICATION_PREFS: readonly SeedNotificationPref[] = [
  { personId: MARA, kind: 'contact_alert', enabled: false },
];

export const SEED_DATA: SeedData = {
  people: SEED_PEOPLE,
  seasons: SEED_SEASONS,
  assignments: SEED_ASSIGNMENTS,
  pages: SEED_PAGES,
  pageRevisions: SEED_PAGE_REVISIONS,
  contacts: SEED_CONTACTS,
  notificationPrefs: SEED_NOTIFICATION_PREFS,
};
