// The two pages of the history (docs/slices/P1-22.md, section 3.9 and repair 11), drawn with the container API and a
// stand-in of their readers: a record is a sentence and its identifiers stand in a fold that opens without a script;
// records of one act are one row with their count; the reason stands under the sentence; the filter is chosen in words
// and keeps a value of an older link.
//
// Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { ReportError } from '@platform/db/reports/errors';
import { type Locale, translator } from '@platform/i18n';
import { LOGTO_ACR } from '@robyrew/astro-logto';

import { changeTold, readTold } from '../src/components/audit/acts.ts';
import { type Entry, type Found, loadChanges, loadReads } from '../src/components/audit/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import AccessPage from '../src/pages/admin/audit/access.astro';
import ChangesPage from '../src/pages/admin/audit/index.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('../src/components/audit/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadChanges: vi.fn(), loadReads: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';

/** Every setting of `app` with invented values. */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
};

const persona = PERSONAS.find((each) => each.name === 'system admin');
const ADMIN = persona === undefined ? undefined : actorOf(persona);
if (ADMIN === undefined) throw new Error('The harness has no system admin');

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now(),
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now(),
  acr: LOGTO_ACR.mfa,
  amr: ['pwd', 'mfa'],
};

const id = (n: number) => `5eed0303-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ANA = { person: id(1), givenName: 'Ana', familyName: 'Example', system: null };
const APPLICATION = id(13);
const MEDICAL = id(61);

const MIHAI = { person: id(3), name: 'Mihai Example', application: APPLICATION };
/** The same person as whoever did something. */
const ACTING_MIHAI = { person: MIHAI.person, givenName: 'Mihai', familyName: 'Example' };

const FOUND: Found = {
  people: new Map([
    [APPLICATION, MIHAI],
    [MEDICAL, MIHAI],
  ]),
  roles: new Map(),
  seasons: new Map(),
  reasons: [
    {
      id: id(80),
      person: ANA.person,
      application: APPLICATION,
      reason: 'His parent called about an allergy',
      at: new Date('2026-12-02T09:00:00Z'),
      until: new Date('2026-12-02T09:30:00Z'),
    },
  ],
  applications: new Map([[MEDICAL, APPLICATION]]),
};

function opened(time: string, subject: string, filter: Record<string, unknown>): Entry {
  return {
    ...ANA,
    id: time,
    at: new Date(`2026-12-02T${time}:00Z`),
    told: readTold({ kind: 'read', subject, filter }),
    key: `read.${subject}`,
    entityId: undefined,
    fields: [],
    filter,
    rowCount: 1,
    private: subject === 'application_medical',
  };
}

function viewOf(entries: Entry[], filter: object = {}) {
  return {
    filter,
    entries,
    next: '41',
    actors: [{ id: ANA.person, givenName: 'Ana', familyName: 'Example' }],
    found: FOUND,
  };
}

async function draw(
  path: string,
  locale: Locale = 'en',
): Promise<{ status: number; body: string }> {
  if (ADMIN === undefined) throw new Error('no reader');
  const container = await AstroContainer.create();
  const page = path.startsWith('/admin/audit/access') ? AccessPage : ChangesPage;
  const response = await container.renderToResponse(page, {
    request: new Request(new URL(path, APP_ORIGIN), { headers: { 'accept-language': locale } }),
    locals: {
      settings: loadSettings(FULL),
      requestId: 'example-request-id',
      access: { session: SESSION, person: ADMIN.person, actor: ADMIN, decision: undefined },
      services: () => ({ pool: {} }) as unknown as AppServices,
    },
    partial: false,
  });
  return { status: response.status, body: await response.text() };
}

/** The words of a piece of markup, the spaces as one. */
const words = (markup: string) =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replaceAll('&#39;', "'")
    .replace(/\s+/g, ' ')
    .trim();

/** The rows of the history, each what stands on it and what its fold holds. */
function rows(body: string): { shown: string; fold: string }[] {
  return body
    .split('<li class="au-line"')
    .slice(1)
    .map((piece) => {
      const [shown = '', fold = ''] = piece.split('</summary>');
      return {
        shown: words(shown.slice(shown.indexOf('<summary'))),
        fold: fold.split('</details>')[0] ?? '',
      };
    });
}

beforeEach(() => {
  vi.mocked(loadChanges).mockReset();
  vi.mocked(loadReads).mockReset();
});

describe('what was opened and exported', () => {
  const ENTRIES = [
    opened('09:20', 'application_medical', { id: MEDICAL }),
    opened('09:14', 'application', { id: APPLICATION }),
    opened('09:12', 'application', { id: APPLICATION }),
  ];

  test('is a sentence for each act, with its reason and its count, in the three languages', async () => {
    vi.mocked(loadReads).mockResolvedValue(viewOf(ENTRIES));
    const shown = async (locale: Locale) =>
      rows((await draw('/admin/audit/access', locale)).body).map((row) => row.shown);
    expect(await shown('en')).toEqual([
      "Ana Example opened Mihai Example's health answers Reason: His parent called about an allergy 11:20",
      "Ana Example opened Mihai Example's application 11:14 2 times",
    ]);
    expect(await shown('ro')).toEqual([
      'Ana Example a deschis răspunsurile despre sănătate ale persoanei Mihai Example Motiv: His parent called about an allergy 11:20',
      'Ana Example a deschis înscrierea persoanei Mihai Example 11:14 de 2 ori',
    ]);
    expect(await shown('es')).toEqual([
      'Ana Example abrió las respuestas de salud de Mihai Example Motivo: His parent called about an allergy 11:20',
      'Ana Example abrió la solicitud de Mihai Example 11:14 2 veces',
    ]);
  });

  test('has its keys and identifiers in the fold and nowhere else', async () => {
    vi.mocked(loadReads).mockResolvedValue(viewOf(ENTRIES));
    const { status, body } = await draw('/admin/audit/access');
    expect(status).toBe(200);
    expect(body).not.toContain('<table');
    expect(body).not.toContain('rp-link');
    const [, twice] = rows(body);
    expect(twice?.shown).not.toMatch(/5eed|read\./);
    expect(twice?.fold.match(/<code>read\.application<\/code>/g)).toHaveLength(2);
    expect(twice?.fold).toContain(APPLICATION);
    expect(twice?.fold).toContain(ANA.person);
    // The ways on from a row: the same list for that person, and the application it was about.
    expect(twice?.fold).toMatch(new RegExp(`href="/admin/audit/access\\?person=${ANA.person}"`));
    expect(words(twice?.fold ?? '')).toContain('Only Ana Example');
    expect(twice?.fold).toMatch(new RegExp(`href="/admin/applications/${APPLICATION}"`));
    // The rows open without a script: each is a `details` element.
    expect(body.match(/<li class="au-line"[^>]*>\s*<details/g)).toHaveLength(2);
  });

  test('is narrowed in words, and the way to the older ones keeps the filter', async () => {
    vi.mocked(loadReads).mockResolvedValue(
      viewOf(ENTRIES, { subject: 'application_medical', kind: 'read', days: 30 }),
    );
    const { body } = await draw(
      '/admin/audit/access?subject=application_medical&kind=read&days=30',
    );
    const when = body.slice(body.indexOf('id="filter-days"')).split('</select>')[0] ?? '';
    expect(words(when.slice(when.indexOf('>') + 1))).toBe(
      'Any time 1 day 7 days 30 days 90 days 365 days',
    );
    const what = body.slice(body.indexOf('id="filter-what"'));
    const select = what.slice(0, what.indexOf('</select>'));
    expect(select).toMatch(/<option value="application_medical" selected[^>]*>\s*Health\s*</);
    expect(words(select.slice(select.indexOf('>') + 1))).not.toMatch(/_/);
    const older = /href="([^"]*before=41[^"]*)"/.exec(body)?.[1]?.replaceAll(/&(?:#38|amp);/g, '&');
    expect(Object.fromEntries(new URL(older ?? '', APP_ORIGIN).searchParams)).toEqual({
      subject: 'application_medical',
      kind: 'read',
      days: '30',
      before: '41',
    });
  });
});

describe('a list narrowed', () => {
  const t = translator('en');
  /** The menu of who acted: each choice with its words, and the one chosen. */
  const people = (body: string) => {
    const select = body.slice(body.indexOf('id="filter-person"')).split('</select>')[0] ?? '';
    return [...select.matchAll(/<option value="([^"]*)"( selected)?[^>]*>([^<]*)</g)].map(
      ([, value, chosen, label]) => [value, words(label ?? ''), chosen !== undefined],
    );
  };

  test('to someone who is not of the staff names them in the menu, so that the next choice keeps them', async () => {
    const own = { ...opened('09:20', 'application', { id: APPLICATION }), ...ACTING_MIHAI };
    vi.mocked(loadReads).mockResolvedValue(viewOf([own], { person: MIHAI.person }));
    const { body } = await draw(`/admin/audit/access?person=${MIHAI.person}`);
    expect(people(body)).toEqual([
      ['', 'Everyone', false],
      [ANA.person, 'Ana Example', false],
      [MIHAI.person, 'Mihai Example', true],
    ]);
    // With no record of theirs there is no name to give: whose list it is is still said.
    vi.mocked(loadReads).mockResolvedValue(viewOf([], { person: MIHAI.person }));
    const empty = await draw(`/admin/audit/access?person=${MIHAI.person}`);
    expect(people(empty.body).at(-1)).toEqual([MIHAI.person, t('audit.filter.other'), true]);
    // One of the staff is offered once.
    vi.mocked(loadReads).mockResolvedValue(viewOf([], { person: ANA.person }));
    const staff = await draw(`/admin/audit/access?person=${ANA.person}`);
    expect(people(staff.body)).toHaveLength(2);
  });

  test('has the way to the whole list beside its menus and outside their sheet, and one that is not has none', async () => {
    vi.mocked(loadReads).mockResolvedValue(viewOf([], { days: 30 }));
    const { body } = await draw('/admin/audit/access?days=30&lang=ro');
    const sheet = body.slice(body.indexOf('id="pk-filters"'));
    const [inside = '', outside = ''] = sheet.split('</form>');
    for (const [part, place] of [
      [inside, 'au-clear-row'],
      [outside, 'au-clear-phone'],
    ] as const) {
      expect(part).toContain(`class="${place}"`);
      expect(part).toContain(translator('ro')('statistics.filter.clear'));
      expect(part).toMatch(/<a class="se-button[^>]* href="\/admin\/audit\/access\?lang=ro"/);
    }
    vi.mocked(loadReads).mockResolvedValue(viewOf([]));
    expect((await draw('/admin/audit/access')).body).not.toContain(t('statistics.filter.clear'));
  });
});

describe('the changes', () => {
  test('are sentences too, and a thing an older link names stays chosen', async () => {
    const entry: Entry = {
      ...ANA,
      id: '1',
      at: new Date('2026-12-02T09:12:00Z'),
      told: changeTold({
        system: null,
        action: 'application.status',
        entityId: APPLICATION,
        fields: ['status'],
      }),
      key: 'application.status',
      entityId: APPLICATION,
      fields: ['status', 'decided_at'],
      filter: undefined,
      rowCount: undefined,
      private: false,
    };
    vi.mocked(loadChanges).mockResolvedValue(viewOf([entry], { action: 'church.merge' }));
    const { body } = await draw('/admin/audit?action=church.merge');
    const [row] = rows(body);
    expect(row?.shown).toBe("Ana Example changed the state of Mihai Example's application 11:12");
    expect(row?.fold).toContain('status, decided_at');
    expect(body).toMatch(/<option value="church\.merge" selected/);
  });

  test('without a record say so, by the filter only when there is one, and a filter that cannot be read is refused', async () => {
    const t = translator('en');
    vi.mocked(loadChanges).mockResolvedValue({ ...viewOf([]), next: undefined });
    const none = await draw('/admin/audit');
    expect(none.body).toContain(t('audit.empty'));
    expect(none.body).not.toContain(t('audit.emptyText'));
    vi.mocked(loadChanges).mockResolvedValue({ ...viewOf([], { days: 7 }), next: undefined });
    expect((await draw('/admin/audit?days=7')).body).toContain(t('audit.emptyText'));
    vi.mocked(loadChanges).mockRejectedValue(new ReportError('invalid', ['days']));
    const refused = await draw('/admin/audit?days=3');
    expect(refused.status).toBe(422);
    expect(refused.body).toContain(t('statistics.filter.clear'));
  });
});
