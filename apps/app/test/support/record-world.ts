/**
 * The records of three people as the readings of a record give them (src/components/applications/load.ts,
 * `readDetailScreen`), for the tests that draw one: Tudor waits for his answer, Ioana is a minor whose parent was asked,
 * and Ana is accepted and misses two things. With them the folds of the list beside a record. Every name is invented.
 */
import type { BesideFold, BesideRow } from '@platform/apply/staff/beside';
import type { PersonLine } from '@platform/apply/staff/groups';
import { PLACES } from '@platform/core/access/harness';

import type { Around } from '../../src/components/applications/around.ts';
import type { DetailScreen } from '../../src/components/applications/load.ts';
import type { PeopleBesideList } from '../../src/components/people/beside.ts';

const DAY = 86_400_000;
export const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY);

export const idOf = (kind: string, number: number): string =>
  `5eed0b1${kind}-0000-4000-8000-${String(number).padStart(12, '0')}`;
export const TUDOR = idOf('a', 1);
export const NADIA = idOf('a', 2);
export const IOANA = idOf('a', 5);
export const ANA = idOf('a', 8);
export const BEFORE = idOf('a', 90);
export const TEAM = idOf('c', 1);
export const personIdOf = (application: string): string => application.replace('b1a', 'b1b');

const SEASON = {
  id: PLACES.seasonA,
  slug: 'example-2027',
  name: { en: 'Example Camps 2027', ro: 'Tabere exemplu 2027', es: 'Campamentos ejemplo 2027' },
  startsOn: '2027-08-02',
  answersOn: '2027-06-09',
  state: 'registration_open',
};

const text = (en: string, ro: string, es: string) => ({ en, ro, es });
const QUESTIONS = {
  questions: [
    {
      key: 'why',
      type: 'long_text',
      label: text('Why do you want to come?', 'De ce vrei să vii?', '¿Por qué quieres venir?'),
    },
    {
      key: 'bring',
      type: 'long_text',
      label: text(
        'What can you bring to a team?',
        'Ce poți aduce unei echipe?',
        '¿Qué puedes aportar a un equipo?',
      ),
    },
    {
      key: 'training',
      type: 'short_text',
      label: text('Training day', 'Ziua de pregătire', 'Día de formación'),
    },
  ],
};

const EVERY_GROUP = {
  health: { state: 'closed' },
  sensitive: { state: 'closed' },
  guardian: { state: 'closed' },
  pastor: { state: 'closed' },
  notes: { state: 'closed' },
};
const WAYS = { health: 'open', sensitive: 'open', guardian: 'open', pastor: 'open', notes: 'open' };

function detailOf(more: object): object {
  return {
    id: TUDOR,
    version: 4,
    status: 'submitted',
    season: SEASON,
    region: null,
    own: false,
    age: 24,
    minor: false,
    belowAge: false,
    consentMissing: false,
    returning: true,
    email: 'tudor.exemplu@example.org',
    language: 'ro',
    submittedAt: daysAgo(8),
    updatedAt: daysAgo(8),
    withdrawnAt: null,
    core: {
      givenName: 'Tudor',
      familyName: 'Exemplu',
      phone: '+40700900101',
      country: 'RO',
      city: 'Valea Albă',
      birthDate: '2002-11-02',
      languages: ['ro', 'en'],
      tshirtSize: 'l',
      tshirtFit: 'straight',
      church: 'Casa de pe Deal, Valea Albă',
      serveWith: 'Petru Exemplu, my brother',
      tripsBefore: 'one',
      helpDuring: ['songs', 'games', 'sports'],
      experienceKinds: ['camps'],
    },
    questions: QUESTIONS,
    extra: {
      why: 'In 2025 I came for one week because a friend asked me. I went home knowing every child by name. This year I want to stay for all twelve days, and to help from the first one.',
      bring:
        'I play the guitar and I can teach a song in one afternoon. I am patient with the loud ones. My Russian is weak, so put me with somebody who speaks it.',
      training: 'Yes, I will be there',
    },
    sensitiveQuestions: { questions: [] },
    dependents: [],
    consents: [
      { kind: 'photo', given: true, at: daysAgo(8), recordedBy: null, locale: 'ro' },
      { kind: 'privacy', given: true, at: daysAgo(8), recordedBy: null, locale: 'ro' },
      { kind: 'conduct', given: true, at: daysAgo(8), recordedBy: null, locale: 'ro' },
    ],
    guardian: { request: null, consentGiven: false },
    documents: [],
    history: [
      {
        id: idOf('d', 1),
        kind: 'submitted',
        from: 'draft',
        to: 'submitted',
        fields: [],
        actor: { by: 'applicant' },
        at: daysAgo(8),
        mail: null,
      },
    ],
    ...more,
  };
}

const LINE: PersonLine = {
  person: personIdOf(TUDOR),
  languages: ['ro', 'en'],
  wish: 'Petru Exemplu, my brother',
  came: { times: 1, last: 2025 },
  missing: [],
  agreed: false,
};

function aroundOf(application: string, line: Partial<PersonLine>, more: object = {}): Around {
  return {
    course: {
      person: personIdOf(application),
      suspendedAt: null,
      today: '2027-05-07',
      due: { contribution: '2027-06-20', travel: '2027-06-15' },
      cost: { amountMinor: 50_000, currency: 'RON' },
      rulesReadAt: null,
      others: [],
    },
    line: { ...LINE, person: personIdOf(application), ...line },
    reminded: undefined,
    former: undefined,
    emergency: { state: 'closed' },
    openings: { state: 'closed' },
    ...more,
  } as unknown as Around;
}

function screenOf(detail: object, trip: object, around: Around, more: object = {}): DetailScreen {
  return {
    page: { detail, reason: null },
    rights: { decide: true, consent: true, files: true, ways: WAYS },
    groups: EVERY_GROUP,
    trip,
    around,
    ...more,
  } as unknown as DetailScreen;
}

const NOT_YET = {
  accepted: false,
  team: { state: 'none' },
  travel: { state: 'none' },
  contribution: { state: 'none' },
};

/** Waits for his answer. */
export function tudor(
  more: { detail?: object; screen?: object; around?: object } = {},
): DetailScreen {
  return screenOf(
    detailOf(more.detail ?? {}),
    NOT_YET,
    aroundOf(
      TUDOR,
      {},
      {
        course: {
          ...aroundOf(TUDOR, {}).course,
          others: [
            {
              application: BEFORE,
              season: PLACES.seasonB,
              name: { en: 'Example Camps 2025', ro: 'Tabere exemplu 2025' },
              year: 2025,
              status: 'accepted',
              before: true,
            },
          ],
        },
        former: { name: 'Example Hill', order: 0 },
        ...more.around,
      },
    ),
    more.screen,
  );
}

/** A minor whose parent was asked and has not answered. */
export function ioana(more: { detail?: object; screen?: object } = {}): DetailScreen {
  return screenOf(
    detailOf({
      id: IOANA,
      age: 17,
      minor: true,
      consentMissing: true,
      returning: false,
      email: 'ioana.exemplu@example.org',
      core: { givenName: 'Ioana', familyName: 'Exemplu', country: 'MD', languages: ['ro'] },
      guardian: {
        request: { at: daysAgo(2), usedAt: null, outcome: null, expired: false },
        consentGiven: false,
      },
      ...more.detail,
    }),
    NOT_YET,
    aroundOf(IOANA, { came: { times: 0, last: null }, wish: null }),
    more.screen,
  );
}

/** Accepted, in a team, with the contribution and the travel still to come. */
export function ana(
  more: { detail?: object; screen?: object; line?: Partial<PersonLine>; trip?: object } = {},
): DetailScreen {
  return screenOf(
    detailOf({
      id: ANA,
      status: 'accepted',
      version: 6,
      age: 31,
      returning: false,
      email: 'ana.exemplu@example.org',
      core: {
        givenName: 'Ana',
        familyName: 'Exemplu',
        phone: '+40700900108',
        country: 'RO',
        city: 'Lunca Mare',
        languages: ['ro', 'es'],
        serveWith: 'Miriam',
      },
      history: [
        {
          id: idOf('d', 3),
          kind: 'status',
          from: 'submitted',
          to: 'accepted',
          fields: [],
          actor: { by: 'staff', name: 'Mircea Exemplu' },
          at: daysAgo(40),
          mail: { state: 'sent', at: daysAgo(40) },
        },
        {
          id: idOf('d', 2),
          kind: 'submitted',
          from: 'draft',
          to: 'submitted',
          fields: [],
          actor: { by: 'applicant' },
          at: daysAgo(48),
          mail: null,
        },
      ],
      submittedAt: daysAgo(48),
      ...more.detail,
    }),
    {
      accepted: true,
      team: {
        state: 'open',
        value: {
          id: TEAM,
          name: 'Example Hill',
          location: { name: 'Example Village', place: 'Example County' },
          function: 'teacher',
          order: 0,
        },
      },
      travel: { state: 'open', value: null },
      contribution: {
        state: 'open',
        value: {
          application: ANA,
          person: personIdOf(ANA),
          givenName: 'Ana',
          familyName: 'Exemplu',
          region: null,
          country: null,
          state: 'pending',
          cost: { amountMinor: 50_000, currency: 'RON' },
          set: null,
          expected: { amountMinor: 50_000, currency: 'RON' },
          setBy: null,
          version: null,
        },
      },
      ...more.trip,
    },
    {
      ...aroundOf(ANA, {
        came: { times: 0, last: null },
        wish: 'Miriam',
        missing: ['contribution', 'travel'],
        ...more.line,
      }),
      reminded: { application: ANA, at: daysAgo(5), kind: 'reminder' },
      course: { ...aroundOf(ANA, {}).course, rulesReadAt: daysAgo(30) },
    } as unknown as Around,
    more.screen,
  );
}

const rowOf = (
  id: string,
  given: string,
  family: string,
  age: number,
  days: number,
  line: Partial<PersonLine>,
  status: BesideRow['status'] = 'submitted',
): BesideRow => ({
  id,
  givenName: given,
  familyName: family,
  age,
  status,
  sentOn: daysAgo(days),
  line: { ...LINE, person: personIdOf(id), missing: [], agreed: false, ...line },
});
const came = (last: number | null): Pick<PersonLine, 'came'> => ({
  came: { times: last === null ? 0 : 1, last },
});

/** The folds as they stand a moment after Nadia was accepted. */
export function folds(): BesideFold[] {
  return [
    {
      name: 'decide',
      count: 5,
      rows: [
        rowOf(TUDOR, 'Tudor', 'Exemplu', 24, 8, came(2025)),
        rowOf(idOf('a', 3), 'Elena', 'Bradu', 22, 6, came(2026)),
        rowOf(idOf('a', 4), 'Marc', 'Harrowe', 28, 5, came(null)),
        rowOf(IOANA, 'Ioana', 'Exemplu', 17, 4, came(null)),
        rowOf(idOf('a', 6), 'Beth', 'Sample', 35, 2, came(2024)),
      ],
    },
    {
      name: 'missing',
      count: 11,
      rows: [
        rowOf(ANA, 'Ana', 'Exemplu', 31, 48, { missing: ['contribution', 'travel'] }, 'accepted'),
        rowOf(NADIA, 'Nadia', 'Dobrin', 19, 9, { missing: ['rules'] }, 'accepted'),
      ],
    },
    { name: 'ready', count: 32, rows: [] },
    { name: 'waiting', count: 4, rows: [] },
    {
      name: 'ended',
      count: 5,
      rows: [rowOf(idOf('a', 7), 'Pavel', 'Sample', 45, 20, came(null), 'declined')],
    },
  ];
}

export function besideList(): PeopleBesideList {
  return {
    folds: folds(),
    teams: new Map([
      [
        personIdOf(ANA),
        {
          person: personIdOf(ANA),
          team: TEAM,
          name: 'Example Hill',
          order: 0,
          function: 'teacher',
        },
      ],
    ]),
  };
}
