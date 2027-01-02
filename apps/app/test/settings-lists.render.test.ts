/**
 * The lists of Settings and of Money as they are drawn (docs/slices/P1-23.md, sections 4 and 5; components/lists): the
 * places, the churches, the kinds of expense and the exchange rates, with the container API and stand-ins of what they
 * are read from. Each is a list whose row says its value and opens on its own form; an act that can be taken back has its
 * Undo in the line over the list; a refused post draws the list over what was typed, at the version it was read at; and
 * the address each page had leads on. The regions, which stand over the churches, are in season-editor.render.test.ts,
 * the subjects of the contact form in inbox.render.test.ts, and the posts over the database in
 * settings-lists.integration.test.ts.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PeopleError } from '@platform/apply/people/errors';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { SEARCH_LONGEST } from '@platform/db/search';
import { translator } from '@platform/i18n';
import type { Category } from '@platform/season/finance/categories';
import { FinanceError } from '@platform/season/finance/errors';
import type { FxRate } from '@platform/season/finance/rates';
import { listCosts, listRegions, type Region, type SeasonCost } from '@platform/season/store';
import { TeamError } from '@platform/season/teams/errors';

import { performCategoryAction } from '../src/components/finance/actions.ts';
import { loadCategoriesPage } from '../src/components/finance/load.ts';
import { performRateAction } from '../src/components/finance/rates/actions.ts';
import { loadRatesPage, rateDays, type RatesPage } from '../src/components/finance/rates/load.ts';
import { rateText } from '../src/components/finance/rates/words.ts';
import { performChurch } from '../src/components/people/actions.ts';
import { loadChurchCounts, loadChurchList } from '../src/components/people/load.ts';
import { performPlaceAction } from '../src/components/teams/actions.ts';
import { loadPlaces, type PlaceRow } from '../src/components/teams/load.ts';
import { guard } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import ChurchesPosts from '../src/pages/admin/churches.astro';
import ContactPosts from '../src/pages/admin/inbox/routes.astro';
import PlacesPosts from '../src/pages/admin/locations.astro';
import KindsPosts from '../src/pages/admin/money/categories.astro';
import RatesPosts from '../src/pages/admin/money/rates.astro';
import KindsList from '../src/pages/money/kinds/index.astro';
import RatesList from '../src/pages/money/rates/index.astro';
import ChurchesList from '../src/pages/settings/churches/index.astro';
import PlacesList from '../src/pages/settings/places/index.astro';
import type * as SeasonModule from '../src/panel/season.ts';
import type { FrameSeason } from '../src/panel/season.ts';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { ROUTES } from '../src/routes.ts';
import { loadSettings } from '../src/settings.ts';
import { uncounted } from './support/changes.ts';
import { describedBy, type Form, formsOf, tags, textOf, textOfId } from './support/markup.ts';

const standIn = vi.hoisted(() => {
  const client = {
    query: (): Promise<{ rows: never[]; rowCount: number }> =>
      Promise.resolve({ rows: [], rowCount: 0 }),
    release: (): void => undefined,
  };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query: client.query,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  /** The season in the frame, whatever the page. */
  const frame: { season: unknown } = { season: undefined };
  return { client, pool, frame };
});

vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WaitingModule>();
  return { ...original, readWaits: () => Promise.resolve(undefined) };
});
vi.mock('../src/panel/season.ts', async (importOriginal) => {
  const original = await importOriginal<typeof SeasonModule>();
  return {
    ...original,
    panelFrame: () =>
      Promise.resolve({
        name: undefined,
        seasons: [],
        season: standIn.frame.season,
        carried: false,
        other: false,
      }),
  };
});
vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/season/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, listRegions: vi.fn(), listCosts: vi.fn() };
});
vi.mock('../src/components/teams/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadPlaces: vi.fn() };
});
vi.mock('../src/components/teams/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, performPlaceAction: vi.fn() };
});
vi.mock('../src/components/people/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadChurchList: vi.fn(), loadChurchCounts: vi.fn() };
});
vi.mock('../src/components/people/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, performChurch: vi.fn() };
});
vi.mock('../src/components/finance/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadCategoriesPage: vi.fn() };
});
vi.mock('../src/components/finance/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, performCategoryAction: vi.fn() };
});
vi.mock('../src/components/finance/rates/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadRatesPage: vi.fn() };
});
vi.mock('../src/components/finance/rates/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, performRateAction: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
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
const t = translator('en');

function actorNamed(called: string): Actor {
  const persona = PERSONAS.find(({ name }) => name === called);
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error(`The harness has no ${called}`);
  return { ...actor, secondFactor: true };
}
const ACTOR = actorNamed('director');
/** Whoever posts the rates: a Director reviews a Treasurer's expenses alone and is refused at the door. */
const TREASURER = actorNamed('treasurer of the organisation');

const SEASON: FrameSeason = {
  id: '5eed0002-0000-4000-8000-0000000000a1',
  slug: 'example-summer',
  name: { en: 'Example Summer', ro: 'Vara Exemplu' },
  state: 'preparation',
  featured: true,
  days: {
    registration_opens_on: null,
    registration_closes_on: null,
    training_day: null,
    starts_on: null,
    ends_on: null,
    evaluation_day: null,
  },
  today: '2026-03-02',
};

const seasonsOf = (...years: number[]): PlaceRow['seasons'] =>
  years.map((year) => ({ id: `season-${String(year)}`, name: { en: `Summer ${String(year)}` } }));
const PLACES: PlaceRow[] = [
  {
    id: '5eed0007-0000-4000-8000-0000000000a1',
    name: 'Example Hills',
    place: 'Example Village',
    note: 'Two halls',
    version: 3,
    archived: false,
    teams: 4,
    seasons: seasonsOf(2026, 2025),
  },
  {
    id: '5eed0007-0000-4000-8000-0000000000a2',
    name: 'Example Lake',
    place: null,
    note: null,
    version: 1,
    archived: false,
    teams: 5,
    seasons: seasonsOf(2026, 2025, 2024),
  },
  {
    id: '5eed0007-0000-4000-8000-0000000000a3',
    name: 'Example Mill',
    place: null,
    note: null,
    version: 5,
    archived: true,
    teams: 0,
    seasons: [],
  },
];
const [HILLS, LAKE, MILL] = PLACES.map(({ id }) => id) as [string, string, string];

const REGION: Region = {
  id: '5eed0001-0000-4000-8000-0000000000a1',
  key: 'east',
  name: { en: 'East', ro: 'Est' },
  position: 10,
  countries: ['MD', 'RO'],
};

const CHURCHES = [
  {
    id: '5eed0015-0000-4000-8000-0000000000a1',
    name: 'Example Baptist',
    version: 4,
    aliases: [{ id: '5eed0016-0000-4000-8000-0000000000a1', name: 'Exemple Baptist' }],
  },
  { id: '5eed0015-0000-4000-8000-0000000000a2', name: 'Example Hill', version: 1, aliases: [] },
];
const [BAPTIST, HILL] = CHURCHES.map(({ id }) => id) as [string, string];

const KINDS: Category[] = [
  {
    id: '5eed0030-0000-4000-8000-0000000000a1',
    key: null,
    name: { en: 'Transport', ro: 'Transport' },
    position: 10,
    archived: false,
    version: 2,
    hidden: false,
  },
  {
    id: '5eed0030-0000-4000-8000-0000000000a2',
    key: null,
    name: { en: 'Print' },
    position: 20,
    archived: false,
    version: 1,
    hidden: true,
  },
  {
    id: '5eed0030-0000-4000-8000-0000000000a3',
    key: null,
    name: { en: 'Boats' },
    position: 30,
    archived: true,
    version: 6,
    hidden: false,
  },
];
const [TRANSPORT, PRINT, BOATS] = KINDS.map(({ id }) => id) as [string, string, string];
const kindsPage = (canEditCatalogue: boolean, open = true) =>
  ({
    seasons: [],
    season: { id: SEASON.id, name: SEASON.name },
    categories: KINDS,
    canEditCatalogue,
    open,
  }) as unknown as Awaited<ReturnType<typeof loadCategoriesPage>>;

const rate = (currency: 'EUR' | 'USD', mdlPerUnit: string, more: Partial<FxRate> = {}): FxRate => ({
  id: `rate-${currency}`,
  day: '2026-03-02',
  currency,
  mdlPerUnit,
  source: 'bnm',
  note: null,
  replaces: null,
  createdAt: new Date('2026-03-02T06:00:00Z'),
  current: true,
  ...more,
});
const EURO = rate('EUR', '19.5500', {
  source: 'entered',
  note: 'Example: bank site',
  replaces: 'rate-old',
});
const DOLLAR = rate('USD', '17.1000');
const RATES = [rate('EUR', '19.4000', { id: 'rate-old', current: false }), EURO, DOLLAR];
const ratesPage = (canEnter: boolean): RatesPage => ({
  month: '2026-03',
  previous: '2026-02',
  next: undefined,
  today: '2026-03-02',
  now: { EUR: EURO, USD: DOLLAR },
  days: rateDays(RATES),
  canEnter,
  converter: undefined,
  converterFaults: [],
});

beforeEach(() => {
  standIn.frame.season = SEASON;
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) =>
    (context as { actor?: { purpose?: string } }).actor?.purpose === ''
      ? Promise.resolve(undefined)
      : work(standIn.client)) as unknown as typeof withContext);
  vi.mocked(listRegions).mockResolvedValue([]);
  vi.mocked(listCosts).mockResolvedValue([]);
  vi.mocked(loadPlaces).mockResolvedValue(PLACES);
  vi.mocked(loadChurchList).mockResolvedValue(CHURCHES);
  vi.mocked(loadChurchCounts).mockResolvedValue(new Map([[BAPTIST, 34]]));
  vi.mocked(loadCategoriesPage).mockResolvedValue(kindsPage(true));
  vi.mocked(loadRatesPage).mockResolvedValue(ratesPage(true));
});

interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

type Page = Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToResponse']>[0];

/** What `page` answers to a read of `path`, or to a post of `body` there. */
async function draw(
  page: Page,
  path: string,
  body?: Record<string, string>,
  actor: Actor = ACTOR,
): Promise<Drawn> {
  const text = body === undefined ? undefined : new URLSearchParams(body).toString();
  const request = new Request(
    new URL(path, APP_ORIGIN),
    text === undefined
      ? {}
      : {
          method: 'POST',
          body: text,
          headers: {
            origin: APP_ORIGIN,
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(Buffer.byteLength(text)),
          },
        },
  );
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: {
      session: {
        sub: 'user-example',
        signedInAt: 1_800_000_000_000,
        handle: 'example_director',
        verifiedEmail: undefined,
      },
      person: actor.person,
      actor,
      decision: undefined,
    },
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, { request, locals, partial: false });
  return { status: response.status, body: await response.text(), seeOther: locals.seeOther };
}

/** The forms the row `id` posts: they end where the next row begins, and the search of the frame is none of them. */
function formsIn(markup: string, id: string): Form[] {
  const at = markup.indexOf(`id="${id}"`);
  if (at === -1) throw new Error(`There is no row ${id}`);
  const next = markup.indexOf('class="ls-item"', at);
  return formsOf(markup.slice(at, next === -1 ? undefined : next)).filter(
    ({ attributes }) =>
      attributes.get('method') === 'post' && attributes.get('action') !== '/admin/search',
  );
}
/** What a form posts besides what is typed into it. */
const hidden = (form: Form | undefined): Record<string, string> =>
  Object.fromEntries(
    [...(form?.inputs ?? [])]
      .filter(([, attributes]) => attributes.get('type') === 'hidden')
      .map(([name, attributes]) => [name, attributes.get('value') ?? '']),
  );
/** The words of the end of a row, for the eye and for a screen reader. */
function valueOf(markup: string, id: string): string {
  const row = markup.slice(markup.indexOf(`id="${id}"`));
  const line = row.slice(0, row.search(/<\/summary>|class="ls-open"|<\/li>/));
  const at = line.indexOf('class="ls-value');
  return at === -1 ? '' : textOf(line.slice(line.indexOf('>', at) + 1));
}
const openRows = (markup: string): string[] =>
  tags(markup, 'details')
    .filter(({ attributes }) => attributes.has('open'))
    .map(({ attributes }) => attributes.get('id') ?? '')
    .filter((id) => id !== '');
/** The line of what was done, and the form that takes it back. */
function done(markup: string): { said: string; undo: Record<string, string> | undefined } {
  const at = markup.indexOf('class="pk-done-words"');
  if (at === -1) return { said: '', undo: undefined };
  const words = /class="pk-done-words"[^>]*>([\s\S]*?)<\/p>/.exec(markup)?.[1] ?? '';
  const undo = formsOf(markup).find(
    ({ attributes }) => attributes.get('class')?.includes('pk-done-undo') === true,
  );
  return { said: textOf(words), undo: undo === undefined ? undefined : hidden(undo) };
}
const notice = (markup: string): string =>
  textOf(/<div\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/div>/.exec(markup)?.[1] ?? '');
/** The control `name` of `form` with what describes it. */
const faultOf = (markup: string, form: Form | undefined, name: string): string[] =>
  describedBy(markup, form?.inputs.get(name));

describe('a list nobody touched', () => {
  test.each([
    ['the places', PlacesList, '/settings/places', 2],
    ['the regions and the churches', ChurchesList, '/settings/churches', 3],
    ['the kinds of expense', KindsList, '/money/kinds', 2],
    ['the exchange rates', RatesList, '/money/rates', 1],
  ] as const)('%s: no row says it has changes', async (_, page, path, rows) => {
    vi.mocked(listRegions).mockResolvedValue([REGION]);
    for (const lang of ['en', 'ro']) {
      const { body } = await draw(page, `${path}?lang=${lang}`);
      expect(uncounted(body), lang).toEqual({ forms: rows, changed: [] });
    }
  });
});

test('no field of a list takes more characters than the store keeps of it', async () => {
  vi.mocked(listRegions).mockResolvedValue([REGION]);
  vi.mocked(loadChurchList).mockResolvedValue(
    Array.from({ length: 11 }, (_, index) => ({
      id: `church-${String(index)}`,
      name: `Example ${String(index)}`,
      version: 1,
      aliases: [],
    })),
  );
  const most: Record<string, Record<string, string>> = {};
  for (const [path, page] of [
    ['/settings/places', PlacesList],
    ['/settings/churches', ChurchesList],
    ['/money/kinds', KindsList],
    ['/money/rates', RatesList],
  ] as const) {
    const { body } = await draw(page, path);
    const main = body.slice(body.indexOf('<main'));
    most[path] = Object.fromEntries(
      [...tags(main, 'input'), ...tags(main, 'textarea')]
        .filter(({ attributes }) => !['hidden', 'date'].includes(attributes.get('type') ?? ''))
        // The field of the frame, over every page.
        .filter(({ attributes }) => attributes.get('name') !== 'words')
        .map(({ attributes }) => [attributes.get('name') ?? '', attributes.get('maxlength') ?? '']),
    );
  }
  expect(most).toEqual({
    '/settings/places': { name: '120', place: '200', note: '1000' },
    '/settings/churches': {
      'name.en': '60',
      'name.ro': '60',
      'name.es': '60',
      name: '120',
      into: '120',
      q: String(SEARCH_LONGEST),
    },
    '/money/kinds': { nameEn: '60', nameRo: '60', nameEs: '60' },
    // A rate and an amount are numbers: the store says what is wrong with one.
    '/money/rates': {
      'rate-EUR': '',
      'rate-USD': '',
      'rate-RON': '',
      amount: '',
      note: '500',
    },
  });
});

describe('the address a page had', () => {
  test.each([
    ['/admin/locations', PlacesPosts, '/settings/places'],
    ['/admin/churches', ChurchesPosts, '/settings/churches'],
    ['/admin/inbox/routes', ContactPosts, '/settings/contact'],
    ['/admin/money/categories', KindsPosts, '/money/kinds'],
    ['/admin/money/rates', RatesPosts, '/money/rates'],
  ] as const)('%s leads on in one step with what it said', async (old, page, path) => {
    const drawn = await draw(page, `${old}?lang=ro&month=2026-02`);
    expect(drawn.seeOther).toBe(`${path}?month=2026-02&lang=ro`);
    expect(drawn.body).not.toContain('<h1');
  });
});

describe('the places', () => {
  const PATH = '/settings/places';
  const row = (id: string): string => `place-${id}`;

  test('say the seasons they had, and how many where there are more than two', async () => {
    const { body, status } = await draw(PlacesList, PATH);
    expect(status).toBe(200);
    expect(textOfId(body, `${row(HILLS)}-name`)).toBe('Example Hills');
    expect(valueOf(body, row(HILLS))).toBe('Summer 2026 and Summer 2025');
    expect(valueOf(body, row(LAKE))).toBe('3 seasons');
    // A row says nothing it was not given: a property left out is no word of the page.
    expect(textOf(body)).not.toMatch(/native code|undefined|\[object/);
    // The row whose value is a number names the seasons once it is open.
    expect(textOf(body)).toContain('Summer 2026, Summer 2025, and Summer 2024');
  });

  test('that were put away stand behind one line, with how many they are, and no form but the way back', async () => {
    const { body } = await draw(PlacesList, PATH);
    const at = body.indexOf('ls-away');
    expect(textOf(body.slice(body.indexOf('>', at) + 1))).toMatch(/^Archived 1\b/);
    expect(body.indexOf(`id="${row(MILL)}"`)).toBeGreaterThan(at);
    expect(body.indexOf(`id="${row(LAKE)}"`)).toBeLessThan(at);
    expect(formsIn(body, row(MILL)).map(hidden)).toEqual([
      { action: 'location.restore', id: MILL, expected: '5' },
    ]);
  });

  test('are added in one line, and saved or put away from the row they stand in', async () => {
    const { body } = await draw(PlacesList, PATH);
    const add = formsOf(body).find((form) => hidden(form)['action'] === 'location.add');
    expect([...(add?.inputs.keys() ?? [])]).toEqual(['action', 'name', 'place']);
    const [form, ...others] = formsIn(body, row(HILLS));
    expect(others).toEqual([]);
    expect(form?.attributes.get('action')).toBe('/admin/locations');
    expect(hidden(form)).toEqual({ action: 'location.save', id: HILLS, expected: '3' });
    const does = tags(form?.markup ?? '', 'button').map(({ attributes }) =>
      attributes.get('value'),
    );
    expect(does).toContain('location.archive');
  });

  test('say what was done, and take back an archiving and nothing else', async () => {
    const away = done((await draw(PlacesList, `${PATH}?done=archive&place=${MILL}`)).body);
    expect(away).toEqual({
      said: 'Example Mill is archived.',
      undo: { action: 'location.restore', id: MILL, expected: '5' },
    });
    const saved = done((await draw(PlacesList, `${PATH}?done=save&place=${HILLS}`)).body);
    expect(saved).toEqual({ said: 'Example Hills is saved.', undo: undefined });
    // It was brought back since: there is nothing to take back.
    const back = done((await draw(PlacesList, `${PATH}?done=archive&place=${HILLS}`)).body);
    expect(back.undo).toBeUndefined();
    expect(done((await draw(PlacesList, `${PATH}?done=drop&place=${HILLS}`)).body).said).toBe('');
  });

  test('refused draw the list again over what was typed, open at its row and at the version it was read at', async () => {
    vi.mocked(performPlaceAction).mockRejectedValue(new TeamError('taken', ['name']));
    const typed = { action: 'location.save', id: HILLS, expected: '2', name: 'Example Lake' };
    const { body, status, seeOther } = await draw(PlacesPosts, '/admin/locations', typed);
    expect([status, seeOther]).toEqual([409, undefined]);
    expect(openRows(body)).toEqual([row(HILLS)]);
    const [form] = formsIn(body, row(HILLS));
    expect(form?.inputs.get('name')?.get('value')).toBe('Example Lake');
    expect(form?.inputs.get('name')?.has('autofocus')).toBe(true);
    expect(faultOf(body, form, 'name')).toEqual([t('places.taken')]);
    expect(notice(body)).toBe('');
    // Somebody saved it since, as version 3: sent again it is refused as stale, and writes over nothing.
    expect(hidden(form)['expected']).toBe('2');
    expect(hidden(formsIn(body, row(LAKE))[0])['expected']).toBe('1');
  });

  test('refused as stale say so over the list, and are drawn at the version they have now', async () => {
    vi.mocked(performPlaceAction).mockRejectedValue(new TeamError('stale'));
    const typed = { action: 'location.save', id: HILLS, expected: '2', name: 'Typed' };
    const { body, status } = await draw(PlacesPosts, '/admin/locations', typed);
    expect(status).toBe(409);
    expect(notice(body)).not.toBe('');
    const [form] = formsIn(body, row(HILLS));
    expect([form?.inputs.get('name')?.get('value'), hidden(form)['expected']]).toEqual([
      'Typed',
      '3',
    ]);
  });

  test('refused for something no field asks for say it over the list', async () => {
    vi.mocked(performPlaceAction).mockRejectedValue(new TeamError('invalid', ['location']));
    const { body, status } = await draw(PlacesPosts, '/admin/locations', {
      action: 'location.save',
    });
    expect(status).toBe(422);
    expect(notice(body)).not.toBe('');
  });
});

describe('the regions', () => {
  const PATH = '/settings/churches';
  const west: Region = { ...REGION, id: 'region-west', key: 'west', name: { en: 'West' } };
  const north: Region = { ...REGION, id: 'region-north', key: 'north', name: { en: 'North' } };
  const south: Region = { ...REGION, id: 'region-south', key: 'south', name: { en: 'South' } };
  const cost: SeasonCost = {
    region: 'east',
    regionName: REGION.name,
    amountMinor: null,
    currency: null,
    note: null,
    updatedAt: new Date('2026-03-02T06:00:00Z'),
  };

  test('say what each is asked for in the season in hand: an amount, its own words, or neither', async () => {
    vi.mocked(listRegions).mockResolvedValue([REGION, west, north, south]);
    vi.mocked(listCosts).mockResolvedValue([
      { ...cost, region: 'east', amountMinor: 10000, currency: 'EUR' },
      { ...cost, region: 'west', note: { en: 'Example: what you can' } },
      { ...cost, region: 'north' },
    ]);
    const { body } = await draw(ChurchesList, PATH);
    const said = (key: string): string => valueOf(body, `region-${key}`);
    expect(said('east')).toBe('Example Summer €100');
    expect(said('west')).toBe('Example Summer Example: what you can');
    expect(said('north')).toBe(`Example Summer ${t('season.cost.isVoluntary')}`);
    expect(said('south')).toBe(`Example Summer ${t('season.cost.none')}`);
  });

  test('say no amount without a season in hand', async () => {
    standIn.frame.season = undefined;
    vi.mocked(listRegions).mockResolvedValue([REGION]);
    const { body } = await draw(ChurchesList, PATH);
    expect(textOf(body)).toContain('East');
    expect(valueOf(body, 'region-east')).toBe('');
  });
});

describe('the churches', () => {
  const PATH = '/settings/churches';
  const row = (id: string): string => `church-${id}`;

  test('say how many came from each, and their other spellings', async () => {
    const { body } = await draw(ChurchesList, PATH);
    expect(valueOf(body, row(BAPTIST))).toBe('34 came');
    expect(valueOf(body, row(HILL))).toBe('');
    expect(textOf(body)).toContain('Also written: Exemple Baptist');
  });

  test('say no number to whoever may not count them', async () => {
    vi.mocked(loadChurchCounts).mockResolvedValue(undefined);
    const { body } = await draw(ChurchesList, PATH);
    expect(textOf(body)).toContain('Example Baptist');
    expect(textOf(body)).not.toMatch(/\d came/);
  });

  test('are merged by naming the other one, and a merge is taken back while its spelling is there', async () => {
    const { body } = await draw(ChurchesList, PATH);
    const merge = formsIn(body, row(HILL)).find((form) => hidden(form)['action'] === 'merge');
    expect(hidden(merge)).toEqual({ action: 'merge', church: HILL });
    expect(merge?.inputs.get('into')?.get('type')).toBe('text');
    const alias = CHURCHES[0]?.aliases[0]?.id ?? '';
    const merged = `${PATH}?done=merge&church=${BAPTIST}`;
    expect(done((await draw(ChurchesList, `${merged}&alias=${alias}&moved=one`)).body)).toEqual({
      said: 'It is one church now: Example Baptist.',
      undo: { action: 'unmerge', alias, moved: 'one' },
    });
    const gone = await draw(ChurchesList, `${merged}&alias=${HILL}`);
    expect(done(gone.body).undo).toBeUndefined();
  });

  test('refused stand open at their row, the fault beside its field', async () => {
    vi.mocked(performChurch).mockResolvedValue({
      action: 'merge',
      outcome: { refused: 'merge' },
      typed: { church: HILL, into: 'Example Nowhere' },
    });
    const merge = { action: 'merge', church: HILL, into: 'Example Nowhere' };
    const { body, status } = await draw(ChurchesPosts, '/admin/churches', merge);
    expect(status).toBe(409);
    expect(openRows(body)).toEqual([row(HILL)]);
    const form = formsIn(body, row(HILL)).find((each) => hidden(each)['action'] === 'merge');
    expect(form?.inputs.get('into')?.get('value')).toBe('Example Nowhere');
    expect(faultOf(body, form, 'into')).toEqual([t('churches.refused.merge')]);
    vi.mocked(performChurch).mockResolvedValue({
      action: 'rename',
      outcome: { refused: new PeopleError('invalid').reason },
      typed: { church: BAPTIST, name: 'E', version: '3' },
    });
    const renamed = await draw(ChurchesPosts, '/admin/churches', { action: 'rename' });
    const rename = formsIn(renamed.body, row(BAPTIST))[0];
    expect(rename?.inputs.get('name')?.get('value')).toBe('E');
    expect(hidden(rename)['version']).toBe('3');
  });
});

describe('the kinds of expense', () => {
  const PATH = '/money/kinds';
  const row = (id: string): string => `kind-${id}`;

  test('are those in use, those this season does without, and behind one line those put away', async () => {
    const { body } = await draw(KindsList, PATH);
    const at = (text: string): number => body.indexOf(text);
    expect(textOf(body)).toContain('Not used in Example Summer');
    expect([
      at(`id="${row(TRANSPORT)}"`),
      at(`id="${row(PRINT)}"`),
      at('ls-away'),
      at(`id="${row(BOATS)}"`),
    ]).toEqual(
      [
        at(`id="${row(TRANSPORT)}"`),
        at(`id="${row(PRINT)}"`),
        at('ls-away'),
        at(`id="${row(BOATS)}"`),
      ].toSorted((a, b) => a - b),
    );
  });

  test('are changed by whoever keeps the catalogue; whoever plans one season chooses among them alone', async () => {
    const whole = await draw(KindsList, PATH);
    expect(hidden(formsIn(whole.body, row(TRANSPORT))[0])).toEqual({
      action: 'category.change',
      category: TRANSPORT,
      season: SEASON.id,
      expected: '2',
    });
    vi.mocked(loadCategoriesPage).mockResolvedValue(kindsPage(false));
    const { body } = await draw(KindsList, PATH);
    expect(formsIn(body, row(TRANSPORT)).map((form) => hidden(form)['action'])).toEqual([
      'category.hide',
    ]);
    expect(formsIn(body, row(PRINT)).map((form) => hidden(form)['action'])).toEqual([
      'category.show',
    ]);
    expect(formsIn(body, row(BOATS))).toEqual([]);
    expect(body).not.toContain('category.add');
    // A season that is over keeps the kinds it had.
    vi.mocked(loadCategoriesPage).mockResolvedValue(kindsPage(false, false));
    expect((await draw(KindsList, PATH)).body).not.toMatch(/category\.(?:hide|show)/);
  });

  test('take back an archiving and a choice of the season', async () => {
    for (const [query, said, action] of [
      [`done=archive&kind=${BOATS}`, 'Boats is archived.', 'category.restore'],
      [`done=hide&kind=${PRINT}`, 'Print is not used in Example Summer any more.', 'category.show'],
      [`done=save&kind=${TRANSPORT}`, 'Transport is saved.', undefined],
    ] as const) {
      const line = done((await draw(KindsList, `${PATH}?${query}`)).body);
      expect([line.said, line.undo?.['action']], query).toEqual([said, action]);
    }
  });

  test('refused draw the names that were typed, at the version they were read at', async () => {
    vi.mocked(performCategoryAction).mockRejectedValue(new FinanceError('taken', ['name']));
    const typed = {
      action: 'category.change',
      category: TRANSPORT,
      expected: '1',
      nameEn: 'Print',
    };
    const { body, status } = await draw(KindsPosts, '/admin/money/categories', typed);
    expect(status).toBe(409);
    const [form] = formsIn(body, row(TRANSPORT));
    expect(openRows(body)).toEqual([row(TRANSPORT)]);
    expect(faultOf(body, form, 'nameEn')).toEqual([t('kinds.taken')]);
    expect([form?.inputs.get('nameEn')?.get('value'), hidden(form)['expected']]).toEqual([
      'Print',
      '1',
    ]);
  });
});

describe('the exchange rates', () => {
  const PATH = '/money/rates';

  test('say what one unit is, where it comes from and of which day', async () => {
    const { body } = await draw(RatesList, PATH);
    expect(textOfId(body, 'now-EUR-name')).toBe('1 EUR = 19.55 MDL');
    expect(textOfId(body, 'now-USD-name')).toBe('1 USD = 17.10 MDL');
    expect(textOf(body)).toContain('Entered by hand, ');
    expect(textOf(body)).toContain('National Bank, ');
    expect(textOfId((await draw(RatesList, `${PATH}?lang=ro`)).body, 'now-EUR-name')).toBe(
      '1 EUR = 19,55 MDL',
    );
  });

  test('have two decimals where they say all of it, else the four of the bank, also when the last is nought', () => {
    const said = ['19.4000', '17.5424', '19.7390', '4.25'].map((each) => rateText('en', each));
    expect(said).toEqual(['19.40', '17.5424', '19.7390', '4.25']);
    expect(rateText('ro', '19.7390')).toBe('19,7390');
  });

  test('of a day say what was corrected and why, and open on one form with one reason', async () => {
    const { body } = await draw(RatesList, PATH);
    expect(textOf(body)).toContain('EUR was 19.40: Example: bank site');
    const [form, ...others] = formsIn(body, 'day-2026-03-02');
    expect(others).toEqual([]);
    expect(hidden(form)).toMatchObject({
      action: 'rate.day',
      day: '2026-03-02',
      'replaces-EUR': 'rate-EUR',
      'replaces-USD': 'rate-USD',
      'replaces-RON': '',
    });
    expect(form?.inputs.get('rate-EUR')?.get('value')).toBe('19.55');
    expect(form?.inputs.get('rate-RON')?.get('value')).toBe('');
    expect(form?.inputs.has('note')).toBe(true);
  });

  test('are read and not written by whoever does not enter them; what was corrected is still said', async () => {
    vi.mocked(loadRatesPage).mockResolvedValue(ratesPage(false));
    const { body } = await draw(RatesList, PATH);
    expect(textOf(body)).toContain('EUR was 19.40: Example: bank site');
    expect(
      formsOf(body).filter(({ attributes }) =>
        attributes.get('action')?.startsWith('/admin/money/rates'),
      ),
    ).toEqual([]);
  });

  // The door (src/routes.ts). The database refuses the others as well: settings-lists.integration.test.ts.
  test('are posted by whoever reviews every expense, and not by whoever reviews a Treasurer’s alone', async () => {
    const posts: string[] = [];
    for (const persona of PERSONAS) {
      const actor = actorOf(persona);
      const outcome = await guard({
        entry: ROUTES['/admin/money/rates'],
        method: 'POST',
        params: {},
        url: new URL('/admin/money/rates', APP_ORIGIN),
        origin: 'pass',
        loaders: {
          session: () =>
            Promise.resolve({
              sub: 'user-example',
              signedInAt: Date.now(),
              handle: 'example',
              verifiedEmail: undefined,
            }),
          person: () => Promise.resolve(actor?.person),
          pass: () => Promise.resolve(undefined),
          actor: () => Promise.resolve(actor),
          secondFactor: () => Promise.resolve(actor?.secondFactor ?? false),
        },
      });
      if (outcome.pass) posts.push(persona.name);
    }
    expect(posts).toEqual([
      'system admin',
      'treasurer of the organisation',
      'treasurer of season A',
    ]);
  });

  test('refused draw the day over what was typed; the rate it stood for is the one that was read', async () => {
    const typed = {
      action: 'rate.day',
      day: '2026-03-02',
      of: '2026-03-02',
      'rate-EUR': '19.99',
      'replaces-EUR': 'rate-old',
      note: '',
    };
    vi.mocked(performRateAction).mockRejectedValue(new FinanceError('invalid', ['note']));
    const wrong = await draw(RatesPosts, '/admin/money/rates?month=2026-03', typed, TREASURER);
    expect(wrong.status).toBe(422);
    const [form] = formsIn(wrong.body, 'day-2026-03-02');
    expect(openRows(wrong.body)).toEqual(['day-2026-03-02']);
    expect(form?.inputs.get('rate-EUR')?.get('value')).toBe('19.99');
    expect(faultOf(wrong.body, form, 'note')).toEqual([t('finance.rates.fault.note')]);
    expect(hidden(form)['replaces-EUR']).toBe('rate-old');
    vi.mocked(performRateAction).mockRejectedValue(new FinanceError('stale'));
    const stale = await draw(RatesPosts, '/admin/money/rates?month=2026-03', typed, TREASURER);
    expect(stale.status).toBe(409);
    expect(notice(stale.body)).not.toBe('');
    expect(hidden(formsIn(stale.body, 'day-2026-03-02')[0])['replaces-EUR']).toBe('rate-EUR');
  });

  test('saved lead to their month and say the day; a form sent as it was says nothing', async () => {
    const body = { action: 'rate.day', day: '2026-03-02', of: '2026-03-02' };
    vi.mocked(performRateAction).mockResolvedValue({ day: '2026-03-02', written: 1 });
    expect((await draw(RatesPosts, '/admin/money/rates', body, TREASURER)).seeOther).toBe(
      `${PATH}?month=2026-03&done=rates&day=2026-03-02`,
    );
    vi.mocked(performRateAction).mockResolvedValue({ day: '2026-03-02', written: 0 });
    expect((await draw(RatesPosts, '/admin/money/rates', body, TREASURER)).seeOther).toBe(
      `${PATH}?month=2026-03`,
    );
  });
});
