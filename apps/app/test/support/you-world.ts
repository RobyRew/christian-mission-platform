/**
 * What a person's own settings are drawn from in their tests (docs/slices/P1-23.md, section 5.1): the answers of the
 * reads of components/you/load.ts for the people of ./shell-world.ts. Every name, address and number is invented.
 */
import { PLACES } from '@platform/core/access/harness';
import type { DelegationView } from '@platform/db/delegations';

import type { StandIn, You } from '../../src/components/you/load.ts';
import { APP_KINDS } from '../../src/components/you/tells.ts';

const KINDS = Object.values(APP_KINDS).flat();

/** Somebody who goes along: their own notices, a phone that is notified, and nothing asked about their data. */
export const GOING: You = {
  profile: {
    givenName: 'Ana',
    familyName: 'Exemplu',
    birthDate: '1998-04-12',
    country: 'RO',
    city: null,
    locale: 'en',
    email: 'ana@example.org',
    phone: '+40700000001',
  },
  settings: {
    kinds: KINDS.map((kind) => ({ kind, muted: false })),
    devices: [
      {
        id: 'd0000001-0000-4000-8000-000000000001',
        service: 'apple',
        createdAt: new Date('2027-03-02T09:00:00Z'),
        mark: 'aa',
      } as You['settings']['devices'][number],
    ],
  },
  notices: { kinds: [], seasons: [], campaigns: true, reminders: true },
  calendars: [
    {
      id: 'c0000001-0000-4000-8000-000000000001',
      madeFor: 'apple',
      createdAt: new Date('2027-03-02T09:00:00Z'),
      lastReadOn: '2027-07-03',
    },
  ],
  requests: [],
  exports: [],
};

/** Somebody of the office, who receives its two emails too, the summary for two seasons. */
export const OFFICE: You = {
  ...GOING,
  profile: {
    givenName: 'Mircea',
    familyName: 'Exemplu',
    birthDate: null,
    country: 'ES',
    city: 'Reus',
    locale: 'en',
    email: 'mircea@example.org',
    phone: null,
  },
  notices: {
    kinds: [
      { kind: 'application_digest', enabled: true },
      { kind: 'contact_alert', enabled: false },
    ],
    seasons: [
      { id: PLACES.seasonA, name: { en: 'Example Camps 2027' }, enabled: true },
      { id: PLACES.seasonB, name: { en: 'Example Hill 2027' }, enabled: false },
    ],
    campaigns: true,
    reminders: true,
  },
};

export const COPY_ASKED: You['requests'][number] = {
  id: '5eed0202-0001-4000-8000-000000000001',
  kind: 'export',
  words: null,
  state: 'open',
  createdAt: '2027-04-13T10:00:00.000Z',
  closedAt: null,
};
export const ERASURE_ASKED: You['requests'][number] = {
  ...COPY_ASKED,
  id: '5eed0202-0001-4000-8000-000000000002',
  kind: 'erasure',
};
export const CORRECTION_ASKED: You['requests'][number] = {
  ...COPY_ASKED,
  id: '5eed0202-0001-4000-8000-000000000004',
  kind: 'correction',
  words: 'My birth date is a day early.',
};
export const COPY_DONE: You['requests'][number] = {
  ...COPY_ASKED,
  id: '5eed0202-0001-4000-8000-000000000003',
  state: 'done',
  closedAt: '2027-04-16T10:00:00.000Z',
};
export const FILE: You['exports'][number] = {
  id: '5eed0402-0001-4000-8000-000000000001',
  person: '5eed0202-0000-4000-8000-000000000001',
  request: COPY_DONE.id,
  madeByName: 'Example Office',
  createdAt: '2027-04-16T10:00:00.000Z',
  expiresAt: '2027-05-16T10:00:00.000Z',
  size: 1_234_567,
  entries: 12,
};

/** Somebody who stands in for the director until the end of a day. */
export const STANDS_IN: StandIn = {
  view: {
    id: 'de1e0001-0000-4000-8000-000000000001',
    role: 'director',
    scope: { type: 'org' },
    permission: null,
    startsAt: new Date('2026-04-01T00:00:00Z'),
    endsAt: new Date('2099-08-14T00:00:00Z'),
    revokedAt: null,
    givenName: 'Iulia',
    familyName: 'Exemplu',
  } as unknown as DelegationView,
  zone: 'UTC',
};
