/**
 * The invented organisation a fresh clone, CI and staging are filled with (docs/slices/P0-03b.md): eight
 * people, all named Example so that none can be taken for someone real, the featured season and an archived
 * one, the four role assignments the seed grants (docs/plan/09-decisions.md A-09), the pages of the public
 * site (pages.ts), an address for each person and one choice of notices (docs/slices/P1-14.md), five public
 * resources (docs/slices/P1-08.md) and a route of the contact form (docs/slices/P1-09.md). Everyone else is
 * assigned in the panel.
 *
 * Each row has a fixed id, so that a second run finds it and leaves it as it is. No row sets `createdAt`,
 * `updatedAt` or `startsAt`: the table's defaults give them. A slice that adds a table adds its invented rows
 * here, or in a file beside this one, and its table to the list `seed.ts` writes.
 *
 * The organisation's name is not here: it is the setting ORG_NAME of the services (P-61).
 */
import {
  type contactRoute,
  type countryRegion,
  type notificationPref,
  type person,
  type personContact,
  type region,
  type resource,
  type resourceItem,
  type resourceSeason,
  type roleAssignment,
  type season,
  type seasonCost,
  type seasonRegionContact,
  type seasonStateText,
} from '../schema.ts';
import { SEED_PAGES, type SeedPage, type SeedPageRevision, seedPageRevisions } from './pages.ts';

export { SEED_PAGES, type SeedPage, type SeedPageRevision };

export type SeedPerson = typeof person.$inferInsert & { id: string };
export type SeedSeason = typeof season.$inferInsert & { id: string };
export type SeedAssignment = typeof roleAssignment.$inferInsert & { id: string };
export type SeedContact = typeof personContact.$inferInsert;
export type SeedNotificationPref = typeof notificationPref.$inferInsert;
export type SeedRegion = typeof region.$inferInsert & { id: string };
export type SeedCountryRegion = typeof countryRegion.$inferInsert;
export type SeedSeasonCost = typeof seasonCost.$inferInsert;
export type SeedSeasonStateText = typeof seasonStateText.$inferInsert;
export type SeedSeasonContact = typeof seasonRegionContact.$inferInsert;
export type SeedResource = typeof resource.$inferInsert & { id: string };
export type SeedResourceSeason = typeof resourceSeason.$inferInsert;
export type SeedResourceItem = typeof resourceItem.$inferInsert;
export type SeedContactRoute = typeof contactRoute.$inferInsert;

export interface SeedData {
  people: readonly SeedPerson[];
  seasons: readonly SeedSeason[];
  assignments: readonly SeedAssignment[];
  pages: readonly SeedPage[];
  pageRevisions: readonly SeedPageRevision[];
  contacts: readonly SeedContact[];
  notificationPrefs: readonly SeedNotificationPref[];
  regions: readonly SeedRegion[];
  countryRegions: readonly SeedCountryRegion[];
  seasonCosts: readonly SeedSeasonCost[];
  seasonStateTexts: readonly SeedSeasonStateText[];
  seasonContacts: readonly SeedSeasonContact[];
  resources: readonly SeedResource[];
  resourceSeasons: readonly SeedResourceSeason[];
  resourceItems: readonly SeedResourceItem[];
  contactRoutes: readonly SeedContactRoute[];
}

const ANA = '5eed0001-0000-4000-8000-000000000001';
const MARA = '5eed0001-0000-4000-8000-000000000002';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const SAM = '5eed0001-0000-4000-8000-000000000004';

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';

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
 * The featured season comes first: tests and fixtures take the first season as the seeded one. Its dates
 * are fixed, and its state is the one its dates give on the day the seed was written: registration opened
 * on 1 November 2026. When that season has passed, the seed moves on to the next one.
 *
 * The second is the summer before, archived and not featured, with an English and a Romanian name, so that
 * a resource tagged with a past season has one to name (docs/slices/P1-08.md, "The seed").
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
  {
    id: SUMMER_CAMPS_2025,
    slug: 'summer-camps-2025',
    name: { en: 'Summer Camps 2025', ro: 'Tabere de vară 2025' },
    kind: 'mission',
    timeZone: 'Europe/Bucharest',
    featured: false,
    state: 'archived',
    registrationOpensOn: '2024-11-01',
    registrationClosesOn: '2025-05-31',
    trainingDay: '2025-07-12',
    startsOn: '2025-08-04',
    endsOn: '2025-08-15',
    evaluationDay: '2025-08-30',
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

/** The published revisions of the pages, written and published by Ana, a System Admin of the seed. */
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

const EAST = '5eed0006-0000-4000-8000-000000000001';
const WEST = '5eed0006-0000-4000-8000-000000000002';
const AMERICAS = '5eed0006-0000-4000-8000-000000000003';

/**
 * Three invented regions (docs/slices/P1-01.md, decision 4), each with the countries of the seed's people;
 * the organisation's own regions are its to enter (P1-15).
 */
export const SEED_REGIONS: readonly SeedRegion[] = [
  { id: EAST, key: 'east', name: { en: 'East', ro: 'Est', es: 'Este' }, position: 0 },
  { id: WEST, key: 'west', name: { en: 'West', ro: 'Vest', es: 'Oeste' }, position: 1 },
  { id: AMERICAS, key: 'americas', name: { en: 'Americas', ro: 'Americi' }, position: 2 },
];

export const SEED_COUNTRY_REGIONS: readonly SeedCountryRegion[] = [
  { country: 'RO', regionId: EAST },
  { country: 'MD', regionId: EAST },
  { country: 'ES', regionId: WEST },
  { country: 'US', regionId: AMERICAS },
  { country: 'CA', regionId: AMERICAS },
];

/** The season's cost in each region: two amounts and a voluntary contribution (decision 5). */
export const SEED_SEASON_COSTS: readonly SeedSeasonCost[] = [
  {
    seasonId: SUMMER_CAMPS,
    regionId: EAST,
    note: { en: 'A voluntary contribution', ro: 'O contribuție benevolă' },
  },
  { seasonId: SUMMER_CAMPS, regionId: WEST, amountMinor: 10000, currency: 'EUR' },
  { seasonId: SUMMER_CAMPS, regionId: AMERICAS, amountMinor: 30000, currency: 'USD' },
];

/**
 * The words of the season's present state, in English with Romanian, and of its thanks, in English only, so
 * that the readiness check has warnings to show (decision 11).
 */
export const SEED_SEASON_STATE_TEXTS: readonly SeedSeasonStateText[] = [
  {
    seasonId: SUMMER_CAMPS,
    state: 'registration_open',
    headline: { en: 'Applications are open', ro: 'Înscrierile sunt deschise' },
    sentence: { en: 'Join a team for ten days of summer camps.' },
  },
  {
    seasonId: SUMMER_CAMPS,
    state: 'thanks',
    headline: { en: 'Thank you for this summer' },
  },
];

/** Sam, the season's Coordinator, is its contact for the East (decision 6, P-64). */
export const SEED_SEASON_CONTACTS: readonly SeedSeasonContact[] = [
  { seasonId: SUMMER_CAMPS, regionId: EAST, personId: SAM },
];

/** When the seed's resources were published: the day the seeded season opened its registration. */
const PUBLISHED_AT = new Date('2026-11-01T09:00:00.000Z');

const LESSON = '5eed0007-0000-4000-8000-000000000001';
const SONG = '5eed0007-0000-4000-8000-000000000002';
const PLANNING = '5eed0007-0000-4000-8000-000000000003';
const PAST_GAME = '5eed0007-0000-4000-8000-000000000004';
const UNTAGGED_GAME = '5eed0007-0000-4000-8000-000000000005';

/**
 * Five resources (docs/slices/P1-08.md, "The seed"): a published lesson and song and an unpublished
 * planning document tagged with the featured season, a published game tagged with the archived one, and a
 * published game without a tag, which the readiness check lists. Titles have Romanian and Spanish in some
 * and not in others.
 */
export const SEED_RESOURCES: readonly SeedResource[] = [
  {
    id: LESSON,
    kind: 'lesson',
    title: {
      en: 'The lost sheep: a lesson for ages 6 to 9',
      ro: 'Oaia pierdută: o lecție pentru vârsta de 6–9 ani',
      es: 'La oveja perdida: una lección para niños de 6 a 9 años',
    },
    description: { en: 'A forty-minute lesson with a story, a game and something to make.' },
    position: 1,
    publishedAt: PUBLISHED_AT,
  },
  {
    id: SONG,
    kind: 'song',
    title: { en: 'Morning song with actions', ro: 'Cântecul dimineții, cu mișcări' },
    position: 1,
    publishedAt: PUBLISHED_AT,
  },
  {
    id: PLANNING,
    kind: 'planning',
    title: { en: 'The day of a camp, hour by hour' },
    position: 1,
  },
  {
    id: PAST_GAME,
    kind: 'game',
    title: { en: 'Treasure hunt across the village', es: 'Búsqueda del tesoro por el pueblo' },
    position: 1,
    publishedAt: PUBLISHED_AT,
  },
  {
    id: UNTAGGED_GAME,
    kind: 'game',
    title: { en: 'Relay race with cups of water', ro: 'Ștafetă cu pahare cu apă' },
    position: 2,
    publishedAt: PUBLISHED_AT,
  },
];

export const SEED_RESOURCE_SEASONS: readonly SeedResourceSeason[] = [
  { resourceId: LESSON, seasonId: SUMMER_CAMPS },
  { resourceId: SONG, seasonId: SUMMER_CAMPS },
  { resourceId: PLANNING, seasonId: SUMMER_CAMPS },
  { resourceId: PAST_GAME, seasonId: SUMMER_CAMPS_2025 },
];

/** Links only, all on `example.org`: the seed holds no file (P-183). */
export const SEED_RESOURCE_ITEMS: readonly SeedResourceItem[] = [
  { resourceId: LESSON, locale: 'en', url: 'https://example.org/resources/lost-sheep-en' },
  { resourceId: LESSON, locale: 'ro', url: 'https://example.org/resources/lost-sheep-ro' },
  { resourceId: SONG, locale: 'en', url: 'https://example.org/resources/morning-song' },
  { resourceId: PLANNING, locale: 'en', url: 'https://example.org/resources/camp-day' },
  { resourceId: PAST_GAME, locale: 'en', url: 'https://example.org/resources/treasure-hunt' },
  { resourceId: UNTAGGED_GAME, locale: 'en', url: 'https://example.org/resources/relay-race' },
];

/**
 * A third route of the contact form beside the two built-in ones of 0018_contact.sql, listed after
 * `general` and addressed to the role `director` (docs/slices/P1-09.md, decision 20).
 */
export const SEED_CONTACT_ROUTES: readonly SeedContactRoute[] = [
  {
    key: 'director',
    label: {
      en: 'Write to the director',
      ro: 'Scrie directorului',
      es: 'Escribir al director',
    },
    addressedRole: 'director',
    listed: true,
    position: 1,
  },
];

export const SEED_DATA: SeedData = {
  people: SEED_PEOPLE,
  seasons: SEED_SEASONS,
  assignments: SEED_ASSIGNMENTS,
  pages: SEED_PAGES,
  pageRevisions: SEED_PAGE_REVISIONS,
  contacts: SEED_CONTACTS,
  notificationPrefs: SEED_NOTIFICATION_PREFS,
  regions: SEED_REGIONS,
  countryRegions: SEED_COUNTRY_REGIONS,
  seasonCosts: SEED_SEASON_COSTS,
  seasonStateTexts: SEED_SEASON_STATE_TEXTS,
  seasonContacts: SEED_SEASON_CONTACTS,
  resources: SEED_RESOURCES,
  resourceSeasons: SEED_RESOURCE_SEASONS,
  resourceItems: SEED_RESOURCE_ITEMS,
  contactRoutes: SEED_CONTACT_ROUTES,
};
