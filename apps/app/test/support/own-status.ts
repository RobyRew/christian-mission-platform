/**
 * An application that was sent and its season, invented, for the tests that draw the page of what was sent
 * (components/application) without a database: what one read of it gives, with whatever a test changes of it.
 */
import type { OwnView } from '@platform/apply/application';
import type { OwnTrip } from '@platform/apply/trip/travel';
import { type Locale, translator } from '@platform/i18n';

import type { ApplyContext, OwnPage } from '../../src/components/apply/contract.ts';
import type { ApplySeason } from '../../src/components/apply/season.ts';

const SEASON = '5e0a7c31-94b2-4d0e-8f61-7a2b9c4d5e61';
export const PERSON = '7d1c0a52-1f3e-4b7a-9c6d-2e8f4a5b6c70';

/** The day `days` from now, `YYYY-MM-DD`. */
export function dayFrom(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

export function aSeason(more: Partial<ApplySeason> = {}): ApplySeason {
  return {
    id: SEASON,
    slug: 'summer-camps-2027',
    name: { en: 'Summer Camps 2027', ro: 'Tabere de vară 2027', es: 'Campamentos de verano 2027' },
    place: null,
    state: 'registration_open',
    timeZone: 'UTC',
    registrationOpensOn: dayFrom(-60),
    registrationClosesOn: dayFrom(4),
    trainingDay: dayFrom(30),
    startsOn: dayFrom(46),
    endsOn: dayFrom(57),
    evaluationDay: dayFrom(90),
    answersOn: dayFrom(7),
    contributionDueOn: dayFrom(20),
    travelDueOn: dayFrom(14),
    statedAge: 16,
    accepts: true,
    ...more,
  };
}

export function anOwn(more: Partial<OwnView> = {}): OwnView {
  return {
    id: '1b7e2f90-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
    season: SEASON,
    status: 'submitted',
    editable: true,
    closedByUs: false,
    version: 3,
    toldVersion: 3,
    step: null,
    minor: false,
    formDefinitionId: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
    core: {
      givenName: 'Nadia',
      familyName: 'Example',
      birthDate: '2007-03-14',
      phone: '+40700000001',
      phoneCountry: 'RO',
      country: 'RO',
      city: 'Example City',
      church: 'Example Church',
      languages: ['ro', 'en'],
      helpDuring: ['songs', 'crafts', 'games'],
      tshirtSize: 'm',
      tshirtFit: 'straight',
      emergency: {
        name: 'Ruth Example',
        relationship: 'sibling',
        phone: '+40700000002',
        phoneCountry: 'RO',
      },
      consents: { privacy: true, conduct: true, photo: true, newsletter: false },
    },
    extra: {},
    dependents: [],
    parts: {
      medical: { complete: true, at: new Date(Date.now() - 9 * 86_400_000).toISOString() },
      pastor: null,
      guardian: null,
    },
    submittedAt: new Date(Date.now() - 9 * 86_400_000).toISOString(),
    medical: null,
    sensitive: {},
    sealed: [],
    guardian: {
      request: null,
      canAsk: false,
      limit: null,
      consentGiven: false,
      refused: false,
    },
    ...more,
  };
}

/** The part of a minor whose parent was asked `days` ago, with whatever a test changes of the request. */
export function asked(days: number, more: Record<string, unknown> = {}): Partial<OwnView> {
  return {
    minor: true,
    parts: {
      medical: { complete: true, at: new Date(Date.now() - 9 * 86_400_000).toISOString() },
      pastor: null,
      guardian: { complete: true, at: new Date(Date.now() - days * 86_400_000).toISOString() },
    },
    guardian: {
      request: {
        createdAt: new Date(Date.now() - days * 86_400_000).toISOString(),
        expiresAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
        mail: 'sent',
        ...more,
      },
      canAsk: true,
      limit: null,
      consentGiven: false,
      refused: false,
    } as unknown as OwnView['guardian'],
  };
}

export function anOwnPage(own: OwnView, more: Partial<OwnPage> = {}): OwnPage {
  return {
    own,
    definition: { version: 1, questions: [] } as unknown as OwnPage['definition'],
    steps: own.minor
      ? ['about', 'contact', 'church', 'help', 'health', 'guardian', 'consents', 'review']
      : ['about', 'contact', 'church', 'help', 'health', 'consents', 'review'],
    several: false,
    ...more,
  };
}

/** The travel and the contribution of the accepted person, as `readOwnTrip` gives them. */
export function aTrip(more: Partial<OwnTrip> = {}): OwnTrip {
  return {
    application: '1b7e2f90-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
    season: SEASON,
    seasonSlug: 'summer-camps-2027',
    seasonName: { en: 'Summer Camps 2027' },
    state: 'preparation',
    startsOn: dayFrom(46),
    endsOn: dayFrom(57),
    open: true,
    travel: null,
    contribution: {
      state: 'pending',
      expected: { amountMinor: 10_000, currency: 'EUR' },
      note: null,
    },
    ...more,
  };
}

export interface ContextOptions {
  season?: ApplySeason;
  locale?: Locale;
  /** The address of the page, with what it says was done. */
  address?: string;
  signedIn?: boolean;
  /** What a query of the person's trip answers; none for a database that is not reached. */
  pool?: unknown;
}

export function aContext(options: ContextOptions = {}): ApplyContext {
  const {
    season = aSeason(),
    locale = 'en',
    address = `/apply/${season.slug}`,
    signedIn = false,
    pool,
  } = options;
  const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
  return {
    request: {
      locale,
      t: translator(locale),
      session: signedIn ? { sub: 'example-account', handle: 'nadia.example' } : undefined,
      person: PERSON,
      pass: signedIn ? undefined : PERSON,
      email: 'nadia@example.org',
    },
    services: { secrets: { form: Buffer.alloc(32, 1) } },
    pool,
    season,
    url: new URL(address, 'https://app.example.org'),
    requestId: 'example-request',
    log: quiet,
  } as unknown as ApplyContext;
}

/** The row `readOwnTrip` reads for a trip, and the seasons the colour of the sea is counted from. */
export function aPool(season: ApplySeason, trip?: OwnTrip): unknown {
  const travel = trip?.travel ?? null;
  const expected = trip?.contribution.expected ?? null;
  const minor = expected === null ? null : String(expected.amountMinor);
  const paid = trip?.contribution.state === 'paid';
  const row = {
    application: trip?.application,
    season: trip?.season,
    slug: trip?.seasonSlug,
    name: trip?.seasonName,
    state: trip?.state,
    starts_on: trip?.startsOn,
    ends_on: trip?.endsOn,
    contribution_state: trip?.contribution.state,
    amount_minor: paid ? null : minor,
    currency: paid ? null : (expected?.currency ?? null),
    paid_minor: paid ? minor : null,
    paid_currency: paid ? (expected?.currency ?? null) : null,
    cost_minor: null,
    cost_currency: null,
    cost_note: null,
    arrival_on: travel?.arrivalOn ?? null,
    arrival_time: travel?.arrivalTime ?? null,
    arrival_place: travel?.arrivalPlace ?? null,
    departure_on: travel?.departureOn ?? null,
    departure_time: travel?.departureTime ?? null,
    departure_place: travel?.departurePlace ?? null,
    transport: travel?.transport ?? null,
    meeting: travel?.meeting ?? null,
    details: travel?.details ?? null,
    special: travel?.special ?? null,
    travel_version: travel?.version ?? null,
    travel_updated_at: travel?.updatedAt ?? null,
  };
  const query = (sql: unknown): Promise<{ rows: unknown[]; rowCount: number }> => {
    const text = typeof sql === 'string' ? sql : '';
    if (/ from season\b/.test(text) && !/ from application\b/.test(text)) {
      return Promise.resolve({
        rows: [{ id: season.id, starts_on: season.startsOn }],
        rowCount: 1,
      });
    }
    if (/from application a\b/.test(text) && trip !== undefined) {
      return Promise.resolve({ rows: [row], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 0 });
  };
  const client = { query, release: () => undefined, on: () => undefined, off: () => undefined };
  return { query, connect: () => Promise.resolve(client) };
}
