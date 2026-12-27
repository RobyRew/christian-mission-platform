/**
 * What the pages of messages to many are drawn from in their tests (messages-sent.render.test.ts): a season, its people, a
 * draft, a message that left with one address that sent it back and one person left out, one in the app for a team, one
 * that waits for its day, and the subscribers. Every name, place and address is invented.
 */
import type { Announcement } from '@platform/email/campaigns/announcements';
import {
  type AudienceMember,
  type Campaign,
  EMPTY_AUDIENCE,
  type Result,
} from '@platform/email/campaigns/campaigns';
import type { Subscribers } from '@platform/email/campaigns/newsletter';
import type { Locale } from '@platform/i18n';

import type { ComposePage, SentList, SentMessage } from '../../src/components/campaigns/load.ts';
import { writtenFrom, writtenNew } from '../../src/components/campaigns/written.ts';

const id = (kind: string, n: number): string =>
  `5eed0${kind}-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const SEASON = {
  id: id('001', 1),
  slug: 'summer-2027',
  name: { en: 'Summer Camps 2027', ro: 'Tabere de vară 2027', es: 'Campamentos 2027' },
  state: 'preparation',
  timeZone: 'Europe/Bucharest',
};
export const OLD_SEASON = {
  id: id('001', 2),
  slug: 'summer-2026',
  name: { en: 'Summer Camps 2026', ro: 'Tabere de vară 2026', es: 'Campamentos 2026' },
  state: 'archived',
  timeZone: 'Europe/Bucharest',
};

export const TEAMS = [
  { team: id('0c2', 1), name: 'Lunca Mare', season: SEASON.id, out: true, people: 7 },
  { team: id('0c2', 2), name: 'Dealul Nucilor', season: SEASON.id, out: true, people: 6 },
  { team: id('0c2', 3), name: 'Izvorul Rece', season: SEASON.id, out: false, people: null },
];

export const REGIONS = [
  { id: id('0b1', 1), key: 'coast', name: { en: 'Coast', ro: 'Litoral', es: 'Costa' } },
  { id: id('0b1', 2), key: 'hills', name: { en: 'Hills', ro: 'Dealuri', es: 'Colinas' } },
];

const NAMES: readonly [string, string, Locale][] = [
  ['Tudor', 'Molid', 'ro'],
  ['Victor', 'Carpen', 'en'],
  ['Sofía', 'Riscal', 'es'],
  ['Matei', 'Ulm', 'ro'],
  ['Ioana', 'Cireș', 'ro'],
  ['Luca', 'Plop', 'en'],
  ['Petru', 'Salcie', 'ro'],
  ['Marta', 'Olsen', 'en'],
  ['Pilar', 'Robledo', 'es'],
  ['Henrik', 'Dahl', 'en'],
  ['Delia', 'Pop', 'ro'],
  ['Carlos', 'Vega', 'es'],
];

/** Forty-two people of the season: the last has no address, the one before stopped these emails. */
export const PEOPLE: AudienceMember[] = Array.from({ length: 42 }, (_, n) => {
  const [givenName, familyName, locale] = NAMES[n % NAMES.length] ?? ['Sam', 'Example', 'en'];
  return {
    person: id('0a1', n + 1),
    givenName,
    familyName,
    locale,
    region: 'coast',
    email: n === 41 ? null : `${String(n + 1)}@example.org`,
    optedOut: n === 40,
  };
});

const SUBJECT = {
  en: 'What to bring to the training',
  ro: 'Ce aduci la instruire',
};
const BODY = {
  en: 'Hello {name},\n\nThe training day is {season.training_day}. Bring a pen, a notebook and shoes you can walk in.\n\nSee you there!',
  ro: 'Bună, {name}!\n\nZiua de instruire e {season.training_day}. Ia un pix, un caiet și pantofi buni de mers.\n\nNe vedem acolo!',
};

export const DRAFT: Campaign = {
  id: id('0c1', 1),
  kind: 'campaign',
  name: SUBJECT.en,
  season: SEASON.id,
  seasonName: SEASON.name,
  timeZone: SEASON.timeZone,
  region: null,
  audience: { ...EMPTY_AUDIENCE, statuses: ['accepted'] },
  subject: SUBJECT,
  body: BODY,
  fallback: 'en',
  starter: null,
  notice: null,
  state: 'draft',
  scheduledAt: null,
  startedAt: null,
  sentAt: null,
  recipients: 0,
  tests: 0,
  version: 3,
  updatedAt: new Date('2027-06-08T09:00:00Z'),
  counts: { waiting: 0, queued: 0, skipped: 0 },
};

export const LEFT: Campaign = {
  ...DRAFT,
  id: id('0c1', 2),
  name: 'Two weeks to go',
  subject: { en: 'Two weeks to go', ro: 'Mai sunt două săptămâni', es: 'Faltan dos semanas' },
  body: { en: 'Two weeks.', ro: 'Două săptămâni.', es: 'Dos semanas.' },
  state: 'sent',
  startedAt: new Date('2027-06-02T08:00:00Z'),
  sentAt: new Date('2027-06-02T08:01:00Z'),
  recipients: 42,
  version: 5,
  counts: { waiting: 0, queued: 41, skipped: 1 },
};

export const LATER: Campaign = {
  ...DRAFT,
  id: id('0c1', 3),
  name: 'The leaders meet on Friday',
  audience: { ...EMPTY_AUDIENCE, roles: ['team_leader', 'assistant_leader'] },
  subject: { en: 'The leaders meet on Friday' },
  body: { en: 'At seven.' },
  state: 'scheduled',
  scheduledAt: new Date('2027-06-11T06:00:00Z'),
  recipients: 14,
  version: 4,
};

export const NOTICE: Campaign = {
  ...LEFT,
  id: id('0c1', 4),
  kind: 'newsletter',
  name: 'registration_open',
  audience: EMPTY_AUDIENCE,
  subject: {},
  body: {},
  notice: 'registration_open',
  startedAt: new Date('2027-02-01T08:00:00Z'),
  sentAt: new Date('2027-02-01T08:04:00Z'),
  recipients: 214,
};

export const OLD: Campaign = {
  ...LEFT,
  id: id('0c1', 5),
  name: 'Thank you for this summer',
  season: OLD_SEASON.id,
  seasonName: OLD_SEASON.name,
  subject: { en: 'Thank you for this summer' },
  body: { en: 'Thank you.' },
  startedAt: new Date('2026-09-02T08:00:00Z'),
  sentAt: new Date('2026-09-02T08:01:00Z'),
};

export const ANNOUNCED: Announcement = {
  id: id('0d1', 1),
  season: SEASON.id,
  seasonSlug: SEASON.slug,
  seasonName: SEASON.name,
  teams: [TEAMS[0]?.team ?? ''],
  title: {
    en: 'The bus leaves at eight',
    ro: 'Autobuzul pleacă la opt',
    es: 'El autobús sale a las ocho',
  },
  body: {
    en: 'From the school gate.',
    ro: 'De la poarta școlii.',
    es: 'Desde la puerta de la escuela.',
  },
  emailed: true,
  createdAt: new Date('2027-06-07T15:30:00Z'),
};

export const LIST: SentList = {
  campaigns: [DRAFT, LEFT, LATER, NOTICE],
  announcements: [ANNOUNCED],
  teams: new Map(TEAMS.map((team) => [team.team, team.name])),
  regions: new Map(REGIONS.map((region) => [region.id, region.name])),
};

const resultOf = (member: AudienceMember, n: number): Result => ({
  person: member.person,
  givenName: member.givenName,
  familyName: member.familyName,
  email: member.email,
  locale: member.locale,
  outcome: n === 41 ? 'skipped' : n === 2 ? 'returned' : 'sent',
  reason: n === 41 ? 'no_address' : null,
});

const messagesOf = (texts: Campaign): Extract<SentMessage, { way: 'email' }>['messages'] =>
  (['en', 'ro', 'es'] as const).flatMap((locale) => {
    const subject = texts.subject[locale];
    return subject === undefined
      ? []
      : [{ locale, subject, paragraphs: (texts.body[locale] ?? '').split('\n\n') }];
  });

/** Forty-one of forty-two emails left, one came back, and one person had no address. */
export const SENT_EMAIL: SentMessage = {
  way: 'email',
  campaign: LEFT,
  sender: 'Ana Marin',
  results: PEOPLE.map((member, n) => resultOf({ ...member, optedOut: false }, n)),
  messages: messagesOf(LEFT),
};

export const SENT_LATER: SentMessage = {
  way: 'email',
  campaign: LATER,
  sender: 'Ana Marin',
  results: PEOPLE.slice(0, 14).map((member) => ({
    ...resultOf(member, 0),
    outcome: 'waiting' as const,
  })),
  messages: messagesOf(LATER),
};

export const SENT_APP: SentMessage = {
  way: 'app',
  announcement: ANNOUNCED,
  sender: 'Ana Marin',
  messages: (['en', 'ro', 'es'] as const).map((locale) => ({
    locale,
    subject: ANNOUNCED.title[locale] ?? '',
    paragraphs: [ANNOUNCED.body[locale] ?? ''],
  })),
  archived: false,
};

const VALUES: Record<Locale, Record<string, string>> = {
  en: { 'season.name': 'Summer Camps 2027', 'season.training_day': '10 July 2027' },
  ro: { 'season.name': 'Tabere de vară 2027', 'season.training_day': '10 iulie 2027' },
  es: { 'season.name': 'Campamentos 2027', 'season.training_day': '10 de julio de 2027' },
};

const filled = (text: string, locale: Locale, name: string): string =>
  text
    .replaceAll('{name}', name)
    .replaceAll('{season.training_day}', VALUES[locale]['season.training_day'] ?? '');

/** What the page of a new message is read as: the season's teams and counts, and nothing written. */
export const NEW_PAGE: ComposePage = {
  campaign: undefined,
  written: writtenNew({
    season: SEASON.id,
    region: null,
    ways: ['email'],
    language: 'en',
  }),
  season: SEASON,
  ways: ['email', 'app'],
  seasons: [SEASON, OLD_SEASON],
  regions: REGIONS,
  within: [],
  teams: TEAMS,
  people: PEOPLE.map(({ person, givenName, familyName }) => ({ person, givenName, familyName })),
  counts: {
    leaders: 14,
    statuses: new Map([
      ['accepted', 42],
      ['waitlisted', 6],
      ['submitted', 9],
    ]),
  },
  members: [],
  secrets: { team: false, names: [] },
  previews: (['en', 'ro', 'es'] as const).map((locale) => ({
    locale,
    reader: undefined,
    message: undefined,
    values: { ...VALUES[locale], name: 'Ana' },
  })),
  earlier: [{ id: LEFT.id, title: LEFT.name, at: LEFT.sentAt ?? new Date(0) }],
};

/** The page of the draft: written in English and in Romanian, and not in Spanish. */
export const DRAFT_PAGE: ComposePage = {
  ...NEW_PAGE,
  campaign: DRAFT,
  written: writtenFrom(DRAFT, 'en'),
  ways: ['email'],
  members: PEOPLE,
  previews: (['en', 'ro', 'es'] as const).map((locale) => {
    const reader = PEOPLE.find((member) => member.locale === locale);
    const own = locale === 'es' ? 'en' : locale;
    const name = reader?.givenName ?? '';
    return {
      locale,
      reader,
      message: {
        locale: own,
        subject: SUBJECT[own],
        paragraphs: BODY[own].split('\n\n').map((part) => filled(part, own, name)),
      },
      values: { ...VALUES[locale], name },
    };
  }),
};

export const SUBSCRIBERS: Subscribers = {
  live: Array.from({ length: 9 }, (_, n) => ({
    id: id('0e1', n + 1),
    email: `${['mara', 'joan', 'emil', 'rut', 'pavel', 'lidia', 'oscar', 'ada', 'nil'][n] ?? 'sam'}@example.org`,
    locale: (['ro', 'es', 'en'] as const)[n % 3] ?? 'en',
    source: n % 4 === 1 ? ('application' as const) : ('box' as const),
    confirmedAt:
      n > 6 ? null : new Date(`2027-0${String(5 - Math.floor(n / 2))}-1${String(n)}T10:00:00Z`),
    createdAt: new Date('2026-12-04T10:00:00Z'),
  })),
  left: 12,
};
