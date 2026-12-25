/**
 * The invented organisation a fresh clone, CI and staging are filled with (docs/slices/P0-03b.md): eight
 * people, all named Example so that none can be taken for someone real, the featured season and an archived
 * one, the four role assignments the seed grants (docs/plan/09-decisions.md A-09), the pages of the public
 * site (pages.ts), an address for each person and one choice of notices (docs/slices/P1-14.md), five public
 * resources (docs/slices/P1-08.md) and the season's support letter (docs/slices/P1-07.md, part 3), a route of
 * the contact form (docs/slices/P1-09.md), and the season's application questions with two applications
 * (docs/slices/P1-12.md, decision 31). Everyone else is assigned in the panel.
 *
 * Each row has a fixed id, so that a second run finds it and leaves it as it is. No row sets `createdAt`,
 * `updatedAt` or `startsAt`: the table's defaults give them. The rows of the applications are the exception:
 * a history has an order (written, then sent, then mailed), and the moment of a run would put a sending
 * before the draft it sent, so those rows carry fixed moments of November 2026. A slice that adds a table
 * adds its invented rows here, or in a file beside this one, and its table to the list `seed.ts` writes.
 *
 * The organisation's name is not here: it is the setting ORG_NAME of the services (P-61).
 */
import { textRef } from '@platform/apply/consents';
import { type Locale, translate } from '@platform/i18n';

import {
  type application,
  type applicationEvent,
  type church,
  type churchAlias,
  type consent,
  type contactMessage,
  type contactReply,
  type contactRoute,
  type countryRegion,
  type dataRequest,
  type emailOutbox,
  type formDefinition,
  type locationProposal,
  type notificationPref,
  type participation,
  type person,
  type personContact,
  type redirect,
  type region,
  type resource,
  type resourceItem,
  type resourceSeason,
  type roleAssignment,
  type seasonSetlist,
  type song,
  type songLyrics,
  type season,
  type seasonCost,
  type seasonRegionContact,
  type seasonStateText,
} from '../schema.ts';
import { SEED_PAGES, type SeedPage, type SeedPageRevision, seedPageRevisions } from './pages.ts';
import {
  SEED_CHECKLIST_STATES,
  SEED_RULES_ACKS,
  type SeedChecklistState,
  type SeedRulesAck,
} from './checklists.ts';
import { SEED_CAMPAIGN_ROWS, type SeedCampaigns } from './campaigns.ts';
import { SEED_ALUMNI, type SeedAlumni } from './alumni.ts';
import { SEED_TESTIMONIALS, type SeedTestimonial } from './showcase.ts';
import { SEED_LIFECYCLE, type SeedLifecycle } from './lifecycle.ts';
import { SEED_REPORT_ROWS, type SeedReports } from './reports.ts';
import { SEED_SAVED_VIEWS, type SeedSavedView } from './views.ts';
import { SEED_DELEGATIONS, type SeedDelegations } from './delegations.ts';
import { SEED_NOTIFICATIONS, type SeedNotifications } from './notifications.ts';
import { SEED_CHAT, type SeedChat } from './chat.ts';
import { SEED_SCHEDULE, type SeedSchedule } from './schedule.ts';
import { SEED_EVENTS, type SeedEvent } from './events.ts';
import { SEED_TASKS, type SeedTasks } from './tasks.ts';
import { SEED_TEAMS, type SeedTeams } from './teams.ts';
import { SEED_TRAVEL, type SeedTravel } from './travel.ts';
import { SEED_FINANCE, type SeedFinance } from './finance.ts';
import { SEED_SURVEYS, type SeedSurveys } from './surveys.ts';
import { SEED_SYNC_WRITES, type SeedSyncWrite } from './sync.ts';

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
export type SeedSong = typeof song.$inferInsert;
export type SeedSongLyrics = typeof songLyrics.$inferInsert;
export type SeedSetlist = typeof seasonSetlist.$inferInsert;
export type SeedContactRoute = typeof contactRoute.$inferInsert;
export type SeedRedirect = typeof redirect.$inferInsert;
export type SeedContactMessage = typeof contactMessage.$inferInsert & { id: string };
export type SeedLocationProposal = typeof locationProposal.$inferInsert;
export type SeedContactReply = typeof contactReply.$inferInsert & { id: string };
export type SeedFormDefinition = typeof formDefinition.$inferInsert & { id: string };
export type SeedApplication = typeof application.$inferInsert & { id: string };
export type SeedConsent = typeof consent.$inferInsert & { id: string };
export type SeedApplicationEvent = typeof applicationEvent.$inferInsert & { id: string };
export type SeedEmail = typeof emailOutbox.$inferInsert;
export type SeedDataRequest = typeof dataRequest.$inferInsert & { id: string };
export type SeedChurch = typeof church.$inferInsert & { id: string };
export type SeedChurchAlias = typeof churchAlias.$inferInsert & { id: string };
export type SeedParticipation = typeof participation.$inferInsert & { id: string };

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
  /** Songs, their lyrics and the featured season's set list (docs/slices/P2-05.md). */
  songs: readonly SeedSong[];
  songLyrics: readonly SeedSongLyrics[];
  setlists: readonly SeedSetlist[];
  contactRoutes: readonly SeedContactRoute[];
  /** Old addresses and the paths they lead to (docs/slices/P1-15.md, decision 21). */
  redirects: readonly SeedRedirect[];
  /** What invented visitors sent, a proposal's fields and the reply to one (docs/slices/P1-09.md, decision 20). */
  contactMessages: readonly SeedContactMessage[];
  locationProposals: readonly SeedLocationProposal[];
  contactReplies: readonly SeedContactReply[];
  /** The automatic role of an applicant, one per application, written before the applications. */
  applicantRoles: readonly SeedAssignment[];
  formDefinitions: readonly SeedFormDefinition[];
  applications: readonly SeedApplication[];
  consents: readonly SeedConsent[];
  applicationEvents: readonly SeedApplicationEvent[];
  emails: readonly SeedEmail[];
  /** People's requests about their data, one open and one done (docs/slices/P2-02.md, decision 8). */
  dataRequests: readonly SeedDataRequest[];
  /** The known churches and a spelling merged into one (docs/slices/P2-01.md, "The seed"). */
  churches: readonly SeedChurch[];
  churchAliases: readonly SeedChurchAlias[];
  /** Seasons people took part in before the platform, as the import writes them. */
  participations: readonly SeedParticipation[];
  /** Ticks of the featured season's checklists and readings of the rules (docs/slices/P2-06.md). */
  checklistStates: readonly SeedChecklistState[];
  rulesAcks: readonly SeedRulesAck[];
  /** The teams of the featured season, their people and locations (docs/slices/P2-03.md; ./teams.ts). */
  teams: SeedTeams;
  /**
   * Travel details, contributions and travelling children of the teams' people (docs/slices/P2-04.md;
   * ./travel.ts), written after their applications.
   */
  travel: SeedTravel;
  /** Events of each audience (docs/slices/P2-07.md; ./events.ts), written after the teams they name. */
  events: readonly SeedEvent[];
  /**
   * The tasks of the teams, their assignees and checklists (docs/slices/P3-05.md; ./tasks.ts), written after
   * the teams' members they name.
   */
  tasks: SeedTasks;
  /**
   * Campaigns with their recipients, announcements and the newsletter's subscribers (docs/slices/P2-08.md;
   * ./campaigns.ts), written after the teams' people they name.
   */
  campaigns: SeedCampaigns;
  /** Testimonials of each state (docs/slices/P2-09.md; ./showcase.ts), written after the people they name. */
  testimonials: readonly SeedTestimonial[];
  /**
   * The money of the featured season: its budget, lines, allocations, advances and expenses
   * (docs/slices/P3-01.md; ./finance.ts), written after the teams, their members and the people they name.
   */
  finance: SeedFinance;
  /**
   * The figures of the statistics and the system panels and three choices of the report emails
   * (docs/slices/P2-13.md; ./reports.ts), written after the people they name.
   */
  reports: SeedReports;
  /**
   * The counts of the retention job's runs, an export of Elena's data and an erasure done
   * (docs/slices/P4-02.md; ./lifecycle.ts), written after the people and the requests they name.
   */
  lifecycle: SeedLifecycle;
  /**
   * A person's notifications and push devices (docs/slices/P2-12.md; ./notifications.ts), written after the
   * announcements and the teams they name.
   */
  notifications: SeedNotifications;
  /**
   * The chat's roster as sent, two unread totals and two reset requests (docs/slices/P2-14.md; ./chat.ts),
   * written after the seasons and the people they name.
   */
  chat: SeedChat;
  /**
   * A delegation and the choice of one season's digest (docs/slices/P2-11.md; ./delegations.ts), written
   * after the assignment it comes from and the people and seasons it names.
   */
  delegations: SeedDelegations;
  /**
   * A scheduled draft of a page and the record of a season's clone (docs/slices/P2-10.md; ./schedule.ts),
   * written after the pages, the seasons and the people they name.
   */
  schedule: SeedSchedule;
  /**
   * Saved views of the staff table of applications (docs/slices/P1-S4.md; ./views.ts), written after the
   * people who own them.
   */
  savedViews: readonly SeedSavedView[];
  /**
   * The surveys of the featured season, the people they were sent to and their answers
   * (docs/slices/P3-07.md; ./surveys.ts), written after the teams with the two versions of questions they ask.
   */
  surveys: SeedSurveys;
  /**
   * Writes sent from devices, the keys the server remembers of them (docs/slices/P3-06.md; ./sync.ts), written
   * after the people, the tasks and the expenses they name.
   */
  syncWrites: readonly SeedSyncWrite[];
  /**
   * The thank-you of two seasons and an Alumni role of the archived one (docs/slices/P4-01.md; ./alumni.ts),
   * written after the seasons and the people they name.
   */
  alumni: SeedAlumni;
}

const ANA = '5eed0001-0000-4000-8000-000000000001';
const MARA = '5eed0001-0000-4000-8000-000000000002';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const LUCIA = '5eed0001-0000-4000-8000-000000000005';
const ELENA = '5eed0001-0000-4000-8000-000000000008';
// The five people of the sent applications of docs/slices/P1-13.md ("The seed"), and the imported duplicate
// of Ion (docs/slices/P2-01.md).
const ION = '5eed0001-0000-4000-8000-000000000006';
const MIHAI = '5eed0001-0000-4000-8000-000000000009';
const SOFIA = '5eed0001-0000-4000-8000-00000000000a';
const NOAH = '5eed0001-0000-4000-8000-00000000000b';
const CLAIRE = '5eed0001-0000-4000-8000-00000000000c';
const ANDREI = '5eed0001-0000-4000-8000-00000000000d';
const IOAN = '5eed0001-0000-4000-8000-00000000000e';
// docs/slices/P4-06.md: the Treasurer of the organisation, who reviews money across the teams.
const TEO = '5eed0001-0000-4000-8000-00000000000f';
// docs/slices/P4-08.md: an imported record of the archived summer for Sam's page to merge, which gives Sam
// the Alumni role of that season.
const SAMUEL = '5eed0001-0000-4000-8000-000000000010';

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SUMMER_CAMPS_2025 = '5eed0002-0000-4000-8000-000000000002';

const EAST = '5eed0006-0000-4000-8000-000000000001';
const WEST = '5eed0006-0000-4000-8000-000000000002';
const AMERICAS = '5eed0006-0000-4000-8000-000000000003';

/**
 * Ana and Sam are the two accounts of the stand-in identity provider (`FAKE_IDP.users` in
 * tests/e2e/support/servers.ts); the other six have no account. Elena and Teo, the Treasurer
 * (docs/slices/P4-06.md), came later with accounts of their own.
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
    id: LUCIA,
    givenName: 'Lucía',
    familyName: 'Example',
    birthDate: '1998-11-05',
    locale: 'es',
    country: 'ES',
    source: 'self',
  },
  {
    id: ION,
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
  // Elena's application is sent: her row holds what sending copies to it, the region of her country
  // included (docs/slices/P1-12.md, decision 26).
  {
    id: ELENA,
    givenName: 'Elena',
    familyName: 'Example',
    birthDate: '2003-03-21',
    locale: 'ro',
    country: 'MD',
    city: 'Example City',
    regionId: EAST,
    tshirtSize: 's',
    tshirtFit: 'fitted',
    source: 'self',
    // An account of her own, so that the portal's dashboard shows a sent application (docs/slices/P2-02.md).
    accountSub: 'user-elena',
  },
  // The people of the five sent applications of P1-13, each holding what sending copied to them: one in
  // each region of the seed and one of a country of no region. Mihai is under 18 on the season's first day.
  {
    id: MIHAI,
    givenName: 'Mihai',
    familyName: 'Example',
    birthDate: '2010-03-10',
    locale: 'ro',
    country: 'RO',
    city: 'Example Village',
    regionId: EAST,
    tshirtSize: 'm',
    tshirtFit: 'straight',
    source: 'self',
  },
  {
    id: SOFIA,
    givenName: 'Sofía',
    familyName: 'Example',
    birthDate: '1996-09-22',
    locale: 'es',
    country: 'ES',
    city: 'Example Town',
    regionId: WEST,
    tshirtSize: 'm',
    tshirtFit: 'fitted',
    source: 'self',
  },
  {
    id: NOAH,
    givenName: 'Noah',
    familyName: 'Example',
    birthDate: '1993-01-30',
    locale: 'en',
    country: 'US',
    city: 'Example Springs',
    regionId: AMERICAS,
    tshirtSize: 'l',
    tshirtFit: 'straight',
    source: 'self',
  },
  {
    id: CLAIRE,
    givenName: 'Claire',
    familyName: 'Example',
    birthDate: '1988-12-02',
    locale: 'en',
    country: 'FR',
    city: 'Example-sur-Mer',
    tshirtSize: 's',
    tshirtFit: 'fitted',
    source: 'self',
  },
  {
    id: ANDREI,
    givenName: 'Andrei',
    familyName: 'Example',
    birthDate: '2000-07-07',
    locale: 'ro',
    country: 'MD',
    city: 'Example City',
    regionId: EAST,
    tshirtSize: 'xl',
    tshirtFit: 'straight',
    source: 'self',
  },
  // Ion again, from another year's list under another spelling: a duplicate for the directory to merge.
  {
    id: IOAN,
    givenName: 'Ioan',
    familyName: 'Example',
    birthDate: '2001-02-14',
    locale: 'ro',
    country: 'RO',
    source: 'imported',
  },
  // docs/slices/P4-06.md: the Treasurer, with an account of the stand-in identity provider (`user-teo`) that
  // has a second factor, so that the money screens of P3-01 and P3-04 have their reader.
  {
    id: TEO,
    givenName: 'Teo',
    familyName: 'Example',
    birthDate: '1983-10-09',
    locale: 'ro',
    country: 'RO',
    source: 'staff',
    accountSub: 'user-teo',
  },
  // docs/slices/P4-08.md: Samuel, from the list of the summer of 2025, who may be Sam (the same family name and
  // the first letters of the given name): merging him into Sam gives Sam the Alumni role of that summer.
  {
    id: SAMUEL,
    givenName: 'Samuel',
    familyName: 'Example',
    birthDate: '1990-06-18',
    locale: 'en',
    country: 'US',
    source: 'imported',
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
    // What the season promises (docs/slices/P1-22.md, P-297), all invented. The lowest age that is taken is a staff
    // value: the seed gives none, and says so nowhere it could be read as an example.
    answersOn: '2027-06-10',
    contributionDueOn: '2027-06-30',
    travelDueOn: '2027-07-20',
    statedAge: 16,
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
  // docs/slices/P4-06.md: Teo, the Treasurer of the organisation.
  {
    id: '5eed0003-0000-4000-8000-000000000020',
    personId: TEO,
    role: 'treasurer',
    scopeType: 'org',
    reason: REASON,
    active: true,
  },
];

/** The published revisions of the pages, written and published by Ana, a System Admin of the seed. */
export const SEED_PAGE_REVISIONS: readonly SeedPageRevision[] = seedPageRevisions(ANA);

/** When the addresses of the seed were verified. */
const VERIFIED_AT = new Date('2026-11-01T09:00:00.000Z');

/**
 * Elena's phone, copied from her sent application: a British mobile number of the range 07700 900xxx, which
 * is kept for drama and given to no one.
 */
const ELENA_PHONE = '+447700900147';

/** The phones the five applications of P1-13 copied to their people, in the same range kept for drama. */
const PHONES: Readonly<Record<string, string>> = {
  [ELENA]: ELENA_PHONE,
  [MIHAI]: '+447700900201',
  [SOFIA]: '+447700900202',
  [NOAH]: '+447700900203',
  [CLAIRE]: '+447700900204',
  [ANDREI]: '+447700900205',
};

/**
 * One verified address for each person, all on `example.org`, which no one receives mail for. Ana's and
 * Sam's are the addresses of their accounts at the stand-in identity provider (`FAKE_IDP.users`). Elena's
 * row also holds the phone her sent application copied to it.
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
  // Ioan's and Samuel's addresses are as their lists wrote them: the import never verifies one.
  verifiedAt: row.id === IOAN || row.id === SAMUEL ? null : VERIFIED_AT,
  // Who applied without an account proved the address with a code (docs/slices/P1-19.md, rule 6).
  ...(row.source === 'self' && row.accountSub === undefined ? { verifiedBy: 'code' } : {}),
  ...(PHONES[row.id] === undefined ? {} : { phone: PHONES[row.id] }),
}));

/** Mara, a System Admin, has switched the contact alerts off: the switch has a row to show. */
export const SEED_NOTIFICATION_PREFS: readonly SeedNotificationPref[] = [
  { personId: MARA, kind: 'contact_alert', enabled: false },
];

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
    sentence: { en: 'Join a team of the summer camps.' },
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
const SUPPORT_LETTER = '5eed0007-0000-4000-8000-000000000006';
const CAMP_SONG = '5eed0007-0000-4000-8000-000000000007';
const LEADERS_BRIEF = '5eed0007-0000-4000-8000-000000000008';

/**
 * Five resources (docs/slices/P1-08.md, "The seed"): a published lesson and song and an unpublished
 * planning document tagged with the featured season, a published game tagged with the archived one, and a
 * published game without a tag, which the readiness check lists. Titles have Romanian and Spanish in some
 * and not in others. Then the support letter Get involved draws (docs/slices/P1-07.md, ruling 20), published
 * and tagged with the featured season.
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
    // docs/slices/P2-05.md: a public resource a reader's device keeps for offline reading.
    offline: true,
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
  {
    id: SUPPORT_LETTER,
    kind: 'support_letter',
    title: {
      en: 'Support letter for the summer camps of 2027',
      ro: 'Scrisoare de susținere pentru taberele de vară din 2027',
    },
    position: 1,
    publishedAt: PUBLISHED_AT,
  },
  // docs/slices/P2-05.md: a song for the missionaries of the featured season and a briefing for its
  // leaders, both kept for offline reading, both published and shown in the portal only.
  {
    id: CAMP_SONG,
    kind: 'song',
    title: {
      en: 'Our camp song',
      ro: 'Cântecul taberei noastre',
      es: 'La canción de nuestro campamento',
    },
    description: { en: 'Sung at the start of each morning, with everyone standing.' },
    position: 2,
    publishedAt: PUBLISHED_AT,
    accessLevel: 'missionaries',
    offline: true,
  },
  {
    id: LEADERS_BRIEF,
    kind: 'lesson',
    title: {
      en: 'Briefing for team leaders: the first day',
      ro: 'Instruire pentru liderii de echipă: prima zi',
    },
    description: {
      en: 'What to check before the children arrive, and how to split the team for the first games.',
    },
    position: 2,
    publishedAt: PUBLISHED_AT,
    accessLevel: 'leaders',
    offline: true,
  },
];

export const SEED_RESOURCE_SEASONS: readonly SeedResourceSeason[] = [
  { resourceId: LESSON, seasonId: SUMMER_CAMPS },
  { resourceId: SONG, seasonId: SUMMER_CAMPS },
  { resourceId: PLANNING, seasonId: SUMMER_CAMPS },
  { resourceId: PAST_GAME, seasonId: SUMMER_CAMPS_2025 },
  { resourceId: SUPPORT_LETTER, seasonId: SUMMER_CAMPS },
  { resourceId: CAMP_SONG, seasonId: SUMMER_CAMPS },
  { resourceId: LEADERS_BRIEF, seasonId: SUMMER_CAMPS },
];

/** Links only, all on `example.org`: the seed holds no file (P-183). */
export const SEED_RESOURCE_ITEMS: readonly SeedResourceItem[] = [
  { resourceId: LESSON, locale: 'en', url: 'https://example.org/resources/lost-sheep-en' },
  { resourceId: LESSON, locale: 'ro', url: 'https://example.org/resources/lost-sheep-ro' },
  { resourceId: SONG, locale: 'en', url: 'https://example.org/resources/morning-song' },
  { resourceId: PLANNING, locale: 'en', url: 'https://example.org/resources/camp-day' },
  { resourceId: PAST_GAME, locale: 'en', url: 'https://example.org/resources/treasure-hunt' },
  { resourceId: UNTAGGED_GAME, locale: 'en', url: 'https://example.org/resources/relay-race' },
  {
    resourceId: SUPPORT_LETTER,
    locale: 'en',
    url: 'https://example.org/resources/support-letter-en',
  },
  {
    resourceId: SUPPORT_LETTER,
    locale: 'ro',
    url: 'https://example.org/resources/support-letter-ro',
  },
  { resourceId: LEADERS_BRIEF, locale: 'en', url: 'https://example.org/resources/first-day-brief' },
];

/** The two songs' rows: the morning song has a video link; neither has a recording, as the seed holds no file. */
export const SEED_SONGS: readonly SeedSong[] = [
  { resourceId: SONG, videoUrl: 'https://example.org/videos/morning-song' },
  { resourceId: CAMP_SONG },
];

/** Invented lyrics, with chords for the morning song in English. */
export const SEED_SONG_LYRICS: readonly SeedSongLyrics[] = [
  {
    resourceId: SONG,
    locale: 'en',
    lyrics:
      'Wake up, wake up, the sun is here,\nStretch your arms up to the sky,\nClap your hands and stamp your feet,\nWave to the clouds going by.',
    chords:
      'C                G\nWake up, wake up, the sun is here,\nF              C\nStretch your arms up to the sky,\nC                 G\nClap your hands and stamp your feet,\nF          G     C\nWave to the clouds going by.',
  },
  {
    resourceId: SONG,
    locale: 'ro',
    lyrics:
      'Trezește-te, soarele-a sosit,\nÎntinde mâinile spre cer,\nBate din palme, bate din picior,\nFă cu mâna norilor ce pier.',
  },
  {
    resourceId: CAMP_SONG,
    locale: 'en',
    lyrics:
      'We came from near, we came from far,\nTo sing together where we are,\nOne team, one song, one morning bright,\nWe hold each other in the light.\n\nSing it loud and sing it clear,\nEvery friend is welcome here.',
  },
  {
    resourceId: CAMP_SONG,
    locale: 'ro',
    lyrics:
      'Am venit de-aproape, am venit de departe,\nSă cântăm împreună, toți laolaltă,\nO echipă, un cântec, o dimineață senină,\nNe ținem de mână în lumină.\n\nCântă tare, cântă clar,\nFiecare prieten e aici în dar.',
  },
  {
    resourceId: CAMP_SONG,
    locale: 'es',
    lyrics:
      'Vinimos de cerca, vinimos de lejos,\nA cantar juntos, todos parejos,\nUn equipo, un canto, una mañana clara,\nNos damos la mano y nadie se separa.\n\nCanta fuerte, canta bien,\nCada amigo es bienvenido también.',
  },
];

/** The featured season's set list: the morning song, then the camp song. */
export const SEED_SETLISTS: readonly SeedSetlist[] = [
  { seasonId: SUMMER_CAMPS, resourceId: SONG, position: 1 },
  { seasonId: SUMMER_CAMPS, resourceId: CAMP_SONG, position: 2 },
];

/**
 * The map of old addresses (docs/slices/P1-15.md, decision 21): invented addresses of an old site, one of
 * them in a legacy language prefix and one a short link, and one whose target is no page of the site, so
 * that the public site's refusal of it has a row.
 */
export const SEED_REDIRECTS: readonly SeedRedirect[] = [
  { source: '/old-about-us', target: '/about' },
  { source: '/ro/despre-noi', target: '/about?lang=ro' },
  { source: '/?page_id=12', target: '/mission' },
  { source: '/2019-mission-trip', target: '/mission' },
  { source: '/gone', target: '/no-such-page' },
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

/**
 * The automatic Applicant role of the two applicants in the seeded season (docs/slices/P1-12.md, decision
 * 5), as the database itself writes it when an application is begun: no grantor, no reason. The seed
 * writes it first with a fixed id, so that the database finds it standing and writes no row of its own,
 * which a second run would take for a row the seed did not write.
 */
export const SEED_APPLICANT_ROLES: readonly SeedAssignment[] = [
  {
    id: '5eed0003-0000-4000-8000-000000000005',
    personId: LUCIA,
    role: 'applicant',
    scopeType: 'season',
    seasonId: SUMMER_CAMPS,
    active: true,
  },
  {
    id: '5eed0003-0000-4000-8000-000000000006',
    personId: ELENA,
    role: 'applicant',
    scopeType: 'season',
    seasonId: SUMMER_CAMPS,
    active: true,
  },
  // The five applicants of docs/slices/P1-13.md ("The seed"), and the Missionary role the acceptance of
  // Sofía's application gives, as the database writes both: the seed writes them first, with fixed ids.
  ...[MIHAI, SOFIA, NOAH, CLAIRE, ANDREI].map((personId, index) => ({
    id: `5eed0003-0000-4000-8000-${String(index + 7).padStart(12, '0')}`,
    personId,
    role: 'applicant',
    scopeType: 'season',
    seasonId: SUMMER_CAMPS,
    active: true,
  })),
  {
    id: '5eed0003-0000-4000-8000-000000000012',
    personId: SOFIA,
    role: 'missionary',
    scopeType: 'season',
    seasonId: SUMMER_CAMPS,
    active: true,
  },
];

const APPLICATION_FORM = '5eed0008-0000-4000-8000-000000000001';

/** The keys of the three questions and of the choice's options: `q` or `o` and ten letters or digits. */
const HEARD = 'qseedheard1';
const WEEKS = 'qseedweeks1';
const CONFIDENCE = 'qseednote01';
const BOTH_WEEKS = 'oseedweek03';

/** When the season's questions were written and published, by Sam, its Coordinator. */
const FORM_WRITTEN_AT = new Date('2026-10-28T09:00:00.000Z');
const FORM_PUBLISHED_AT = new Date('2026-11-01T08:00:00.000Z');

/**
 * The published application questions of the seeded season (docs/slices/P1-12.md, decision 31), in the
 * shape P1-11's engine stores, every default written out: a short text, a single choice, and a long text
 * marked sensitive (class C3), whose answers are sealed and so have no row in the seed.
 */
export const SEED_FORM_DEFINITIONS: readonly SeedFormDefinition[] = [
  {
    id: APPLICATION_FORM,
    seasonId: SUMMER_CAMPS,
    kind: 'application',
    version: 1,
    status: 'published',
    schema: {
      questions: [
        {
          key: HEARD,
          type: 'short_text',
          label: {
            en: 'How did you hear about the mission?',
            ro: 'Cum ai aflat de misiune?',
            es: '¿Cómo conociste la misión?',
          },
          required: false,
          class: 'C2',
          maxLength: 100,
        },
        {
          key: WEEKS,
          type: 'single_choice',
          label: { en: 'Which week can you serve?', ro: 'În ce săptămână poți sluji?' },
          required: true,
          class: 'C2',
          options: [
            { key: 'oseedweek01', label: { en: 'The first week', ro: 'Prima săptămână' } },
            { key: 'oseedweek02', label: { en: 'The second week', ro: 'A doua săptămână' } },
            { key: BOTH_WEEKS, label: { en: 'Both weeks', ro: 'Ambele săptămâni' } },
          ],
        },
        {
          key: CONFIDENCE,
          type: 'long_text',
          label: { en: 'Is there anything the team should know about you in confidence?' },
          hint: { en: 'Only the people who decide applications read this answer.' },
          required: false,
          class: 'C3',
          maxLength: 2000,
        },
      ],
    },
    createdBy: SAM,
    createdAt: FORM_WRITTEN_AT,
    updatedAt: FORM_PUBLISHED_AT,
    publishedAt: FORM_PUBLISHED_AT,
    publishedBy: SAM,
  },
];

const LUCIA_DRAFT = '5eed0009-0000-4000-8000-000000000001';
const ELENA_SENT = '5eed0009-0000-4000-8000-000000000002';

const DRAFT_BEGUN_AT = new Date('2026-11-24T18:30:00.000Z');
const DRAFT_SAVED_AT = new Date('2026-11-24T18:42:00.000Z');
const SENT_BEGUN_AT = new Date('2026-11-10T08:00:00.000Z');
const SENT_AT = new Date('2026-11-12T19:15:00.000Z');
const MAILED_AT = new Date('2026-11-12T19:16:00.000Z');

/** Elena's answers to the applicant's four consents, as sending wrote them into `consent`. */
const ELENA_CONSENTS = { privacy: true, conduct: true, photo: true, newsletter: false };

/**
 * Two applications to the seeded season, each by a person of the seed (docs/slices/P1-12.md, decision 31).
 * The database derives `minor`, `returnee`, `country` and `region_id` from `core` at the insert, so the rows
 * leave them out; both applicants are adults on the season's first day and neither has served before.
 *
 * Lucía's is a draft that has reached the step `church`: the steps `about` and `contact` are answered, the
 * phone left out, as a draft may. Elena's is sent: every core step answered, the two questions of class C2
 * answered in `extra`, the sensitive question left unanswered, and no sealed row, since a sealed value needs
 * the deployment's master key, which the seed does not hold.
 */
/** What one of the five sent applications of P1-13 answered: its own facts, and the rest as Elena's. */
interface Sent {
  id: string;
  person: SeedPerson;
  status: 'in_review' | 'accepted' | 'waitlisted' | 'declined' | 'withdrawn';
  church: string;
  languages: string[];
  sentAt: Date;
  changedAt: Date;
  /** How many saves and changes the row has had. */
  version: number;
}

function sentApplication(a: Sent, index: number): SeedApplication {
  const { person } = a;
  return {
    id: a.id,
    seasonId: SUMMER_CAMPS,
    personId: person.id,
    status: a.status,
    formDefinitionId: APPLICATION_FORM,
    core: {
      givenName: person.givenName,
      familyName: person.familyName,
      birthDate: person.birthDate,
      languages: a.languages,
      tshirtSize: person.tshirtSize,
      tshirtFit: person.tshirtFit,
      phone: PHONES[person.id],
      phoneCountry: 'GB',
      country: person.country,
      city: person.city,
      church: a.church,
      service: 'I help with the programme for children at my church.',
      experienceKinds: ['camps'],
      experienceChildren: 'Two summers at a day camp for children.',
      tripsBefore: 'none',
      helpDuring: ['games', 'songs'],
      helpBefore: ['prayer'],
      emergency: {
        name: 'Alex Example',
        relationship: 'parent',
        phone: '+447700900299',
        phoneCountry: 'GB',
      },
      hasDependents: false,
      consents: ELENA_CONSENTS,
    },
    extra: { [WEEKS]: BOTH_WEEKS },
    step: 'review',
    version: a.version,
    idempotencyKey: `5eed000a-0000-4000-8000-${String(index + 2).padStart(12, '0')}`,
    submittedAt: a.sentAt,
    ...(a.status === 'withdrawn' ? { withdrawnAt: a.changedAt } : {}),
    createdAt: new Date(a.sentAt.getTime() - 86_400_000),
    updatedAt: a.changedAt,
  };
}

/** A person of the seed by id. */
function seedPerson(id: string): SeedPerson {
  const found = SEED_PEOPLE.find((row) => row.id === id);
  if (found === undefined) throw new Error('The seed names a person it does not hold');
  return found;
}

/**
 * The five sent applications of P1-13, by their status: in review (Mihai, a minor without a guardian's
 * consent), accepted (Sofía), on the waiting list (Noah), declined (Claire, of a country of no region) and
 * withdrawn by the applicant (Andrei). Each was begun the day before it was sent.
 */
const SENT: readonly Sent[] = [
  {
    id: '5eed0009-0000-4000-8000-000000000003',
    person: seedPerson(MIHAI),
    status: 'in_review',
    church: 'Biserica Exemplu',
    languages: ['ro', 'en'],
    sentAt: new Date('2026-11-14T17:20:00.000Z'),
    changedAt: new Date('2026-11-20T09:00:00.000Z'),
    version: 10,
  },
  {
    id: '5eed0009-0000-4000-8000-000000000004',
    person: seedPerson(SOFIA),
    status: 'accepted',
    church: 'Iglesia Ejemplo',
    languages: ['es', 'en'],
    sentAt: new Date('2026-11-05T11:00:00.000Z'),
    changedAt: new Date('2026-11-15T10:00:00.000Z'),
    version: 11,
  },
  {
    id: '5eed0009-0000-4000-8000-000000000005',
    person: seedPerson(NOAH),
    status: 'waitlisted',
    church: 'Example Community Church',
    languages: ['en'],
    sentAt: new Date('2026-11-06T15:40:00.000Z'),
    changedAt: new Date('2026-11-16T10:00:00.000Z'),
    version: 11,
  },
  {
    id: '5eed0009-0000-4000-8000-000000000006',
    person: seedPerson(CLAIRE),
    status: 'declined',
    church: 'Église Exemple',
    languages: ['en'],
    sentAt: new Date('2026-11-07T08:10:00.000Z'),
    changedAt: new Date('2026-11-17T10:00:00.000Z'),
    version: 11,
  },
  {
    id: '5eed0009-0000-4000-8000-000000000007',
    person: seedPerson(ANDREI),
    status: 'withdrawn',
    church: 'Biserica Exemplu',
    languages: ['ro', 'ru'],
    sentAt: new Date('2026-11-11T19:30:00.000Z'),
    changedAt: new Date('2026-11-18T12:00:00.000Z'),
    version: 10,
  },
];

export const SEED_APPLICATIONS: readonly SeedApplication[] = [
  {
    id: LUCIA_DRAFT,
    seasonId: SUMMER_CAMPS,
    personId: LUCIA,
    status: 'draft',
    formDefinitionId: APPLICATION_FORM,
    core: {
      givenName: 'Lucía',
      familyName: 'Example',
      birthDate: '1998-11-05',
      languages: ['es', 'en'],
      tshirtSize: 's',
      tshirtFit: 'straight',
      country: 'ES',
      city: 'Example Town',
    },
    extra: {},
    step: 'church',
    // Begun with the step `about`, then saved once at the step `contact`.
    version: 2,
    createdAt: DRAFT_BEGUN_AT,
    updatedAt: DRAFT_SAVED_AT,
  },
  {
    id: ELENA_SENT,
    seasonId: SUMMER_CAMPS,
    personId: ELENA,
    status: 'submitted',
    formDefinitionId: APPLICATION_FORM,
    core: {
      givenName: 'Elena',
      familyName: 'Example',
      birthDate: '2003-03-21',
      languages: ['ro', 'en', 'ru'],
      tshirtSize: 's',
      tshirtFit: 'fitted',
      phone: ELENA_PHONE,
      phoneCountry: 'GB',
      country: 'MD',
      city: 'Example City',
      church: 'Example Community Church',
      service: 'I help with the programme for children on Sunday mornings.',
      experienceChildren: 'Three summers as a leader at a day camp for children.',
      earlierTrips: 'This would be my first mission trip.',
      helpDuring: ['crafts', 'songs'],
      helpBefore: ['prayer'],
      emergency: {
        name: 'Henry Example',
        relationship: 'Brother',
        phone: '+447700900188',
        phoneCountry: 'GB',
      },
      hasDependents: false,
      consents: ELENA_CONSENTS,
    },
    extra: { [HEARD]: 'A friend from my church', [WEEKS]: BOTH_WEEKS },
    step: 'review',
    // Begun with the step `about`, saved at the seven steps from `contact` to `consents`, then sent.
    version: 9,
    idempotencyKey: '5eed000a-0000-4000-8000-000000000001',
    submittedAt: SENT_AT,
    createdAt: SENT_BEGUN_AT,
    updatedAt: SENT_AT,
  },
  ...SENT.map(sentApplication),
];

/** The published revisions of the two pages a consent names: the privacy notice and the rules. */
const PRIVACY_REVISION = '5eed0005-0000-4000-8000-000000000006';
const RULES_REVISION = '5eed0005-0000-4000-8000-000000000004';

/** The language Elena chose, the one her consents' texts were shown in. */
const ELENA_LOCALE: Locale = 'ro';

/**
 * The reference of a consent's text of the message files (docs/slices/P1-12.md, decision 18), built as a
 * sending builds it (`messageRef` of packages/apply/src/application.ts): the text's key and the words of
 * that key in the language shown, through the same `textRef`. A change of the words in the message files
 * changes the seeded reference with them.
 */
function consentTextRef(
  key: 'consent.photo.text' | 'consent.newsletter.text',
  locale: Locale,
): string {
  return textRef(key, translate(locale, key));
}

/**
 * Elena's four consents, one row each, written when she sent her application, in Romanian, the language she
 * was shown: the privacy notice and the rules by their published revisions, the photographs and the news by
 * their texts in the message files (`consent.photo.text`, `consent.newsletter.text`). The news was not
 * ticked, and its row says so.
 */
export const SEED_CONSENTS: readonly SeedConsent[] = [
  {
    id: '5eed000b-0000-4000-8000-000000000001',
    personId: ELENA,
    applicationId: ELENA_SENT,
    kind: 'privacy',
    textRef: `page:privacy@${PRIVACY_REVISION}`,
    locale: ELENA_LOCALE,
    given: ELENA_CONSENTS.privacy,
    givenBy: 'self',
    createdAt: SENT_AT,
  },
  {
    id: '5eed000b-0000-4000-8000-000000000002',
    personId: ELENA,
    applicationId: ELENA_SENT,
    kind: 'conduct',
    textRef: `page:rules@${RULES_REVISION}`,
    locale: ELENA_LOCALE,
    given: ELENA_CONSENTS.conduct,
    givenBy: 'self',
    createdAt: SENT_AT,
  },
  {
    id: '5eed000b-0000-4000-8000-000000000003',
    personId: ELENA,
    applicationId: ELENA_SENT,
    kind: 'photo',
    textRef: consentTextRef('consent.photo.text', ELENA_LOCALE),
    locale: ELENA_LOCALE,
    given: ELENA_CONSENTS.photo,
    givenBy: 'self',
    createdAt: SENT_AT,
  },
  {
    id: '5eed000b-0000-4000-8000-000000000004',
    personId: ELENA,
    applicationId: ELENA_SENT,
    kind: 'newsletter',
    textRef: consentTextRef('consent.newsletter.text', ELENA_LOCALE),
    locale: ELENA_LOCALE,
    given: ELENA_CONSENTS.newsletter,
    givenBy: 'self',
    createdAt: SENT_AT,
  },
];

/**
 * The history of the two applications: each was begun, and Elena's was sent. The seed writes with no
 * context, so each event names its actor, the applicant, as the context of the applicant's own write would.
 */
export const SEED_APPLICATION_EVENTS: readonly SeedApplicationEvent[] = [
  {
    id: '5eed000c-0000-4000-8000-000000000001',
    applicationId: LUCIA_DRAFT,
    kind: 'created',
    toStatus: 'draft',
    actorPerson: LUCIA,
    createdAt: DRAFT_BEGUN_AT,
  },
  {
    id: '5eed000c-0000-4000-8000-000000000002',
    applicationId: ELENA_SENT,
    kind: 'created',
    toStatus: 'draft',
    actorPerson: ELENA,
    createdAt: SENT_BEGUN_AT,
  },
  {
    id: '5eed000c-0000-4000-8000-000000000003',
    applicationId: ELENA_SENT,
    kind: 'submitted',
    fromStatus: 'draft',
    toStatus: 'submitted',
    actorPerson: ELENA,
    createdAt: SENT_AT,
  },
  ...sentEvents(),
];

/**
 * The history of the five sent applications of P1-13: each begun and sent by its person; then, but for the
 * withdrawn one, put in review by Sam, the season's Coordinator, and decided by him or by Dan, the Director,
 * each change with its email held back, so that the seed holds no message to them. Andrei withdrew his own.
 */
function sentEvents(): SeedApplicationEvent[] {
  const events: SeedApplicationEvent[] = [];
  const add = (row: Omit<SeedApplicationEvent, 'id'>): void => {
    events.push({
      id: `5eed000c-0000-4000-8000-${String(events.length + 4).padStart(12, '0')}`,
      ...row,
    });
  };
  for (const a of SENT) {
    const applicationId = a.id;
    const begun = new Date(a.sentAt.getTime() - 86_400_000);
    const reviewed = new Date(a.sentAt.getTime() + 3 * 86_400_000);
    add({
      applicationId,
      kind: 'created',
      toStatus: 'draft',
      actorPerson: a.person.id,
      createdAt: begun,
    });
    add({
      applicationId,
      kind: 'submitted',
      fromStatus: 'draft',
      toStatus: 'submitted',
      actorPerson: a.person.id,
      createdAt: a.sentAt,
    });
    if (a.status === 'withdrawn') {
      add({
        applicationId,
        kind: 'withdrawn',
        fromStatus: 'submitted',
        toStatus: 'withdrawn',
        actorPerson: a.person.id,
        createdAt: a.changedAt,
      });
      continue;
    }
    const reviewAt = a.status === 'in_review' ? a.changedAt : reviewed;
    add({
      applicationId,
      kind: 'status',
      fromStatus: 'submitted',
      toStatus: 'in_review',
      actorPerson: SAM,
      mailHeld: true,
      createdAt: reviewAt,
    });
    if (a.status !== 'in_review') {
      add({
        applicationId,
        kind: 'status',
        fromStatus: 'in_review',
        toStatus: a.status,
        actorPerson: a.status === 'waitlisted' ? DAN : SAM,
        mailHeld: true,
        createdAt: a.changedAt,
      });
    }
  }
  return events;
}

/**
 * The message `application.received` that sending queued for Elena, and the reply Dan sent to a visitor,
 * both delivered: a row at a final state holds no subject and no body (0010_email.sql), and an address is
 * of class C2. The provider's ids are invented.
 */
export const SEED_EMAILS: readonly SeedEmail[] = [
  {
    id: '5eed000d-0000-4000-8000-000000000001',
    priority: 0,
    kind: 'application.received',
    state: 'sent',
    recipient: 'elena.example@example.org',
    locale: 'ro',
    queuedByPerson: ELENA,
    attempts: 1,
    nextAttemptAt: SENT_AT,
    providerId: 'seed-application-received-0001',
    createdAt: SENT_AT,
    sentAt: MAILED_AT,
  },
  {
    id: '5eed000d-0000-4000-8000-000000000002',
    priority: 0,
    kind: 'contact.reply',
    state: 'sent',
    recipient: 'radu.example@example.org',
    locale: 'ro',
    queuedByPerson: DAN,
    attempts: 1,
    nextAttemptAt: new Date('2026-11-19T08:05:00.000Z'),
    providerId: 'seed-contact-reply-0001',
    createdAt: new Date('2026-11-19T08:05:00.000Z'),
    sentAt: new Date('2026-11-19T08:06:00.000Z'),
  },
];

const CONTACT_ANSWERED = '5eed000e-0000-4000-8000-000000000002';
const CONTACT_PROPOSAL = '5eed000e-0000-4000-8000-000000000004';
/** The email of `SEED_EMAILS` that carried the reply. */
const CONTACT_REPLY_MAIL = '5eed000d-0000-4000-8000-000000000002';

/**
 * Four messages of invented visitors, one in each state the inbox draws (docs/slices/P1-09.md, decision
 * 20): a new one to `general`, an open one with a reply, one marked spam (closed as it was marked), and a
 * proposal of a place. Each carries the addressee its route has.
 */
export const SEED_CONTACT_MESSAGES: readonly SeedContactMessage[] = [
  {
    id: '5eed000e-0000-4000-8000-000000000001',
    submissionId: '5eed000f-0000-4000-8000-000000000001',
    kind: 'message',
    route: 'general',
    addressedRole: 'coordinator',
    locale: 'en',
    name: 'Nora Example',
    email: 'nora.example@example.org',
    body: 'Hello,\n\nI would like to help at a camp next summer. I have worked with children at my church for six years. How do I begin?',
    status: 'new',
    createdAt: new Date('2026-11-20T09:12:00.000Z'),
    updatedAt: new Date('2026-11-20T09:12:00.000Z'),
  },
  {
    id: CONTACT_ANSWERED,
    submissionId: '5eed000f-0000-4000-8000-000000000002',
    kind: 'message',
    route: 'director',
    addressedRole: 'director',
    locale: 'ro',
    name: 'Radu Example',
    email: 'radu.example@example.org',
    body: 'Bună ziua, biserica noastră vrea să susțină misiunea din vara viitoare. Cu cine putem vorbi?',
    status: 'open',
    assignee: DAN,
    version: 3,
    createdAt: new Date('2026-11-18T16:40:00.000Z'),
    updatedAt: new Date('2026-11-19T08:05:00.000Z'),
  },
  {
    id: '5eed000e-0000-4000-8000-000000000003',
    submissionId: '5eed000f-0000-4000-8000-000000000003',
    kind: 'message',
    route: 'general',
    addressedRole: 'coordinator',
    locale: 'en',
    name: 'Best Offers Example',
    email: 'offers.example@example.org',
    body: 'We can put your page first in every search engine this week. Write back today for a price nobody else will give you.',
    status: 'closed',
    spamAt: new Date('2026-11-17T07:31:00.000Z'),
    spamBy: MARA,
    version: 2,
    createdAt: new Date('2026-11-16T22:03:00.000Z'),
    updatedAt: new Date('2026-11-17T07:31:00.000Z'),
  },
  {
    id: CONTACT_PROPOSAL,
    submissionId: '5eed000f-0000-4000-8000-000000000004',
    kind: 'location',
    route: 'location',
    addressedRole: 'coordinator',
    locale: 'es',
    name: 'Pilar Example',
    email: 'pilar.example@example.org',
    status: 'new',
    createdAt: new Date('2026-11-21T18:25:00.000Z'),
    updatedAt: new Date('2026-11-21T18:25:00.000Z'),
  },
];

/** The fields of the seeded proposal. */
export const SEED_LOCATION_PROPOSALS: readonly SeedLocationProposal[] = [
  {
    messageId: CONTACT_PROPOSAL,
    phone: '+34 600 000 000',
    country: 'ES',
    region: 'Example Region',
    place: 'Example Village',
    site: 'school',
    siteDetail: 'Un patio cubierto y cuatro aulas',
    aim: 'Una semana de juegos, canciones e historias para los niños del pueblo durante las vacaciones.',
    reason: 'En el pueblo no hay actividades en verano y varias familias han preguntado por ellas.',
  },
];

/** The reply to the open message, by the person it is assigned to, carried by the email of `SEED_EMAILS`. */
export const SEED_CONTACT_REPLIES: readonly SeedContactReply[] = [
  {
    id: '5eed0010-0000-4000-8000-000000000001',
    messageId: CONTACT_ANSWERED,
    author: DAN,
    body: 'Bună, Radu!\n\nMulțumim pentru mesaj. Spune-ne în ce zi putem vorbi la telefon și îți povestim cum poate ajuta biserica voastră.',
    outboxId: CONTACT_REPLY_MAIL,
    createdAt: new Date('2026-11-19T08:05:00.000Z'),
  },
];

/**
 * Requests about one's data (docs/slices/P2-02.md, decision 8): Elena's copy of her data, open, and Lucía's,
 * which Dan, the Director, sent and marked done; Mihai's request to erase his data, open (docs/slices/P4-02.md).
 */
export const SEED_DATA_REQUESTS: readonly SeedDataRequest[] = [
  {
    id: '5eed0011-0000-4000-8000-000000000001',
    personId: ELENA,
    kind: 'export',
    state: 'open',
    createdAt: new Date('2026-12-01T10:30:00.000Z'),
  },
  {
    id: '5eed0011-0000-4000-8000-000000000002',
    personId: LUCIA,
    kind: 'export',
    state: 'done',
    createdAt: new Date('2026-11-26T16:10:00.000Z'),
    closedAt: new Date('2026-11-28T09:00:00.000Z'),
    closedBy: DAN,
  },
  {
    id: '5eed0011-0000-4000-8000-000000000003',
    personId: MIHAI,
    kind: 'erasure',
    state: 'open',
    createdAt: new Date('2026-12-08T18:45:00.000Z'),
  },
];

/**
 * The known churches (docs/slices/P2-01.md, "The seed"): the churches the applications of the seed name, in
 * three languages, one of them with a spelling merged into it.
 */
const BAPTIST = '5eed0015-0000-4000-8000-000000000002';

export const SEED_CHURCHES: readonly SeedChurch[] = [
  { id: '5eed0015-0000-4000-8000-000000000001', name: 'Example Community Church' },
  { id: BAPTIST, name: 'Example Baptist Church' },
  { id: '5eed0015-0000-4000-8000-000000000003', name: 'Biserica Exemplu' },
  { id: '5eed0015-0000-4000-8000-000000000004', name: 'Iglesia Ejemplo' },
];

export const SEED_CHURCH_ALIASES: readonly SeedChurchAlias[] = [
  { id: '5eed0016-0000-4000-8000-000000000001', churchId: BAPTIST, name: 'Example Baptist' },
];

/**
 * Ion took part in the summer of 2025, as an imported list says; Ioan, his duplicate, is on that list under
 * the other spelling of his church.
 */
export const SEED_PARTICIPATIONS: readonly SeedParticipation[] = [
  {
    id: '5eed0017-0000-4000-8000-000000000001',
    personId: ION,
    seasonId: SUMMER_CAMPS_2025,
    church: 'Example Baptist Church',
  },
  {
    id: '5eed0017-0000-4000-8000-000000000002',
    personId: IOAN,
    seasonId: SUMMER_CAMPS_2025,
    church: 'Example Baptist',
  },
  // docs/slices/P4-08.md: Samuel, on the same list.
  {
    id: '5eed0017-0000-4000-8000-000000000003',
    personId: SAMUEL,
    seasonId: SUMMER_CAMPS_2025,
    church: 'Example Baptist Church',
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
  songs: SEED_SONGS,
  songLyrics: SEED_SONG_LYRICS,
  setlists: SEED_SETLISTS,
  contactRoutes: SEED_CONTACT_ROUTES,
  redirects: SEED_REDIRECTS,
  contactMessages: SEED_CONTACT_MESSAGES,
  locationProposals: SEED_LOCATION_PROPOSALS,
  contactReplies: SEED_CONTACT_REPLIES,
  applicantRoles: SEED_APPLICANT_ROLES,
  formDefinitions: SEED_FORM_DEFINITIONS,
  applications: SEED_APPLICATIONS,
  consents: SEED_CONSENTS,
  applicationEvents: SEED_APPLICATION_EVENTS,
  emails: SEED_EMAILS,
  dataRequests: SEED_DATA_REQUESTS,
  churches: SEED_CHURCHES,
  churchAliases: SEED_CHURCH_ALIASES,
  participations: SEED_PARTICIPATIONS,
  checklistStates: SEED_CHECKLIST_STATES,
  rulesAcks: SEED_RULES_ACKS,
  teams: SEED_TEAMS,
  travel: SEED_TRAVEL,
  events: SEED_EVENTS,
  tasks: SEED_TASKS,
  campaigns: SEED_CAMPAIGN_ROWS,
  testimonials: SEED_TESTIMONIALS,
  finance: SEED_FINANCE,
  alumni: SEED_ALUMNI,
  reports: SEED_REPORT_ROWS,
  lifecycle: SEED_LIFECYCLE,
  notifications: SEED_NOTIFICATIONS,
  chat: SEED_CHAT,
  delegations: SEED_DELEGATIONS,
  schedule: SEED_SCHEDULE,
  savedViews: SEED_SAVED_VIEWS,
  surveys: SEED_SURVEYS,
  syncWrites: SEED_SYNC_WRITES,
};
