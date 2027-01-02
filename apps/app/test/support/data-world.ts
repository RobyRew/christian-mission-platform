/**
 * Personal data and the history as their tests draw them (docs/slices/P1-22.md, 3.9): what the readers of the two pages
 * give, on one invented day, and the page drawn with the container API for a Director. A test puts these in the place of
 * `loadDataPage`, `loadSeasonErasePage` and `loadHistory`. Every name is invented.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';

import type { StaffRequest } from '@platform/apply/portal/requests';
import type { Actor } from '@platform/core/access/authorize';
import type { HistoryFilter } from '@platform/db/reports/audit';
import type { Locale } from '@platform/i18n';
import { LOGTO_ACR } from '@robyrew/astro-logto';

import { changeTold, readTold } from '../../src/components/audit/acts.ts';
import type { Entry, Found, HistoryView } from '../../src/components/audit/load.ts';
import type { DataPage, SeasonErasePage } from '../../src/components/lifecycle/load.ts';
import type { HeldForm } from '../../src/held-form.ts';
import { rememberWaits } from '../../src/panel/queue/remembered.ts';
import { actorNamed, DIRECTOR, shellLocals, type Someone } from './shell-world.ts';

/** The day of the pages: a Tuesday, at noon in Madrid. */
export const NOW = new Date('2027-05-18T10:00:00Z');

export const id = (n: number): string => `5eed0309-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const NADIA = { person: id(2), name: 'Nadia Example', application: id(12) };
export const MIHAI = { person: id(3), name: 'Mihai Example', application: id(13) };
export const ANA = { person: id(1), givenName: 'Ana', familyName: 'Example', system: null };
export const DAN = { person: id(4), givenName: 'Dan', familyName: 'Example', system: null };
export const SEASON = id(60);

export function request(n: number, given: Partial<StaffRequest>): StaffRequest {
  return {
    id: id(100 + n),
    person: id(200 + n),
    personName: `Person ${String(n)}`,
    kind: 'export',
    words: null,
    state: 'open',
    createdAt: '2027-05-01T10:00:00.000Z',
    dueAt: '2027-06-01T10:00:00.000Z',
    closedAt: null,
    closedByName: null,
    work: null,
    erased: false,
    ...given,
  };
}

const updatedAt = '2027-01-10T10:00:00.000Z';
const PERIODS: NonNullable<DataPage['kept']>['periods'] = [
  { rule: 'unsent_draft', days: 90, least: 1, most: 90, updatedAt },
  { rule: 'sensitive_not_taken', days: 90, least: 1, most: 90, updatedAt },
  { rule: 'export_file', days: 7, least: 1, most: 7, updatedAt },
];

const season = (
  n: number,
  year: number,
  given: Partial<SeasonErasePage['season']>,
): SeasonErasePage['season'] => ({
  id: id(60 + n),
  name: {
    en: `Example Camps ${String(year)}`,
    ro: `Tabere exemplu ${String(year)}`,
    es: `Campamentos ejemplo ${String(year)}`,
  },
  slug: `example-${String(year)}`,
  endsOn: `${String(year)}-08-14`,
  opensOn: `${String(year + 2)}-08-14`,
  open: false,
  erasure: null,
  ...given,
});

export const DUE_SEASON = season(0, 2024, { open: true });

export function dataPage(
  requests: StaffRequest[],
  given: { shown?: NonNullable<DataPage['asked']>['shown']; asked?: false; kept?: false } = {},
): DataPage {
  return {
    asked:
      given.asked === false
        ? undefined
        : { requests, ready: new Map(), waits: new Set(), shown: given.shown },
    kept:
      given.kept === false
        ? undefined
        : {
            periods: PERIODS,
            runs: [
              { rule: 'unsent_draft', removed: 4, ranAt: '2027-05-18T01:30:00.000Z' },
              { rule: 'export_file', removed: 1, ranAt: '2027-05-18T01:30:00.000Z' },
            ],
            erasures: [],
            seasons: [DUE_SEASON, season(1, 2025, {}), season(2, 2026, {})],
          },
  };
}

/** The page as it stands on an ordinary day: a late request, others to come, two closed, one person erased. */
export function ordinaryDay(): DataPage {
  const page = dataPage([
    request(1, {
      personName: 'Radu Example',
      work: 'copy',
      createdAt: '2027-04-15T10:00:00.000Z',
      dueAt: '2027-05-15T10:00:00.000Z',
    }),
    request(2, {
      personName: 'Nadia Example',
      kind: 'erasure',
      work: 'erase',
      createdAt: '2027-04-26T10:00:00.000Z',
      dueAt: '2027-05-26T10:00:00.000Z',
    }),
    request(3, {
      personName: 'Ioana Example',
      kind: 'correction',
      words: 'My birth date is a day early.\nIt is 12 April 1998.',
      createdAt: '2027-05-12T10:00:00.000Z',
      dueAt: '2027-06-12T10:00:00.000Z',
    }),
    request(4, {
      personName: 'Mihai Example',
      state: 'done',
      createdAt: '2027-04-02T10:00:00.000Z',
      closedAt: '2027-05-14T10:00:00.000Z',
      closedByName: 'Dan Example',
    }),
    request(5, {
      personName: 'Erased person',
      kind: 'erasure',
      state: 'done',
      erased: true,
      createdAt: '2027-03-02T10:00:00.000Z',
      closedAt: '2027-03-12T10:00:00.000Z',
      closedByName: 'Dan Example',
    }),
  ]);
  if (page.asked !== undefined) {
    page.asked = { ...page.asked, ready: new Map([[id(104), '2027-05-21T10:00:00.000Z']]) };
  }
  if (page.kept !== undefined) {
    page.kept.erasures = [
      {
        id: id(300),
        person: id(205),
        personName: 'Erased person',
        request: id(105),
        state: 'done',
        decidedAt: '2027-03-12T10:00:00.000Z',
        decidedByName: 'Dan Example',
        doneAt: '2027-03-12T10:01:00.000Z',
        removed: { application: 2 },
      },
    ];
  }
  return page;
}

export function seasonPage(given: Partial<SeasonErasePage> = {}): SeasonErasePage {
  return {
    season: DUE_SEASON,
    holdings: [
      { group: 'applications', rows: 212, kept: false },
      { group: 'sensitive', rows: 96, kept: false },
      { group: 'teams', rows: 131, kept: false },
      { group: 'surveys', rows: 58, kept: false },
    ],
    exports: [],
    recent: true,
    ...given,
  };
}

export function exportOfSeason(): SeasonErasePage['exports'][number] {
  return {
    id: id(301),
    madeByName: 'Dan Example',
    createdAt: '2027-05-18T08:00:00.000Z',
    expiresAt: '2027-05-25T08:00:00.000Z',
    size: 184_320,
    entries: 14,
  };
}

// ---- The history -------------------------------------------------------------------------------------------------

type Acting = typeof ANA;

export function opened(
  at: string,
  subject: string,
  filter: Record<string, unknown>,
  by: Acting = ANA,
  kind: 'read' | 'export' = 'read',
): Entry {
  return {
    ...by,
    id: `r${String(Date.parse(at) / 60_000)}`,
    at: new Date(at),
    told: readTold({ kind, subject, filter }),
    key: `${kind}.${subject}`,
    entityId: undefined,
    fields: [],
    filter,
    rowCount: 1,
    private: subject === 'application_medical',
  };
}

export function changed(
  at: string,
  action: string,
  entityId: string,
  fields: string[],
  by: Acting = DAN,
): Entry {
  return {
    ...by,
    id: `c${String(Date.parse(at) / 60_000)}`,
    at: new Date(at),
    told: changeTold({ system: null, action, entityId, fields }),
    key: action,
    entityId,
    fields,
    filter: undefined,
    rowCount: undefined,
    private: false,
  };
}

/** A row of the health answers of Nadia, and the reason it was opened with. */
export const MEDICAL = id(61);
export const FOUND: Found = {
  people: new Map([
    [NADIA.application, NADIA],
    [MIHAI.application, MIHAI],
    [MIHAI.person, MIHAI],
    [MEDICAL, NADIA],
  ]),
  roles: new Map(),
  seasons: new Map(),
  reasons: [
    {
      id: id(80),
      person: ANA.person,
      application: NADIA.application,
      reason: 'the leader of her team asked',
      at: new Date('2027-05-18T07:10:00Z'),
      until: new Date('2027-05-18T07:40:00Z'),
    },
  ],
  applications: new Map([[MEDICAL, NADIA.application]]),
};

export function historyDay(): Entry[] {
  return [
    opened('2027-05-18T07:12:00Z', 'application_medical', { id: MEDICAL }),
    changed('2027-05-18T07:04:00Z', 'application.status', MIHAI.application, ['status']),
    opened('2027-05-17T16:31:00Z', 'application', { id: MIHAI.application }, DAN),
    opened('2027-05-17T16:30:00Z', 'application', { id: MIHAI.application }, DAN),
    opened('2027-05-17T15:02:00Z', 'application', { search: true }, ANA),
    opened('2027-05-17T09:40:00Z', 'application', { season: SEASON }, DAN, 'export'),
    changed('2027-05-16T18:20:00Z', 'person.level', MIHAI.person, ['level']),
  ];
}

export function historyView(entries: Entry[], filter: Partial<HistoryFilter> = {}): HistoryView {
  return {
    filter: { show: 'everything', ...filter },
    entries,
    next: 'c41',
    actors: [ANA, DAN].map(({ person, givenName, familyName }) => ({
      id: person,
      givenName,
      familyName,
    })),
    found: FOUND,
    about: filter.about === NADIA.person ? NADIA.name : undefined,
    partly: false,
  };
}

// ---- Drawing -----------------------------------------------------------------------------------------------------

export interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

/** A page drawn for `who`, whose sign-in is recent unless `stale`; `held` is what the middleware leaves for a post it refused. */
export async function drawPage(
  page: Parameters<AstroContainer['renderToResponse']>[0],
  path: string,
  given: {
    who?: Someone;
    actor?: Actor;
    locale?: Locale;
    params?: Record<string, string>;
    post?: Record<string, string>;
    stale?: boolean;
    held?: HeldForm;
  } = {},
): Promise<Drawn> {
  const { who = DIRECTOR, locale = 'en', params = {}, post, stale = false, held } = given;
  const actor = given.actor ?? { ...actorNamed(who.persona), secondFactor: true };
  const locals = shellLocals(who);
  const at = Date.now() - (stale ? 86_400_000 : 60_000);
  locals.access = {
    session: {
      sub: 'user-example',
      signedInAt: at,
      handle: 'example_reader',
      verifiedEmail: undefined,
      authenticatedAt: at,
      acr: LOGTO_ACR.mfa,
      amr: ['pwd', 'mfa'],
    },
    person: actor.person,
    actor,
    decision: undefined,
  };
  rememberWaits(actor, 'example-request-id', undefined);
  if (held !== undefined) locals.held = held;
  const body = post === undefined ? undefined : new URLSearchParams(post).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(new URL(path, 'https://app.example.org'), {
      ...(body === undefined ? {} : { method: 'POST', body }),
      headers: {
        'accept-language': locale,
        ...(body === undefined
          ? {}
          : {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(body.length),
            }),
      },
    }),
    params,
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), seeOther: locals.seeOther };
}

/** The words of a piece of markup, the spaces as one. */
export const words = (markup: string): string =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replaceAll('&#39;', "'")
    .replace(/\s+/g, ' ')
    .trim();

/** The markup of the row that `text` stands in. */
export function rowOf(markup: string, text: string): string {
  const row = markup.split('<li').find((part) => part.includes(text));
  if (row === undefined) throw new Error(`No row of ${text}`);
  return row.slice(0, row.indexOf('</li>'));
}
