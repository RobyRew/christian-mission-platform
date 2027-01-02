// The settings of a season (docs/slices/P1-23.md, sections 4 and 5; docs/slices/P1-24.md, section 2.1), drawn with the
// container API: `/season` with its sections, the posts at the season's own addresses, and the addresses of before, which
// lead on. It holds what the tests of the old season page held (docs/slices/P1-01.md, part 2, rulings 26, 27 and 46 to
// 48, and decision 8; docs/slices/P1-21.md; docs/slices/P1-22.md, P-297) at the place each part has now. The store is
// stood in for, the frame's reads are answered by `settingsLocals`, and every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { currentRevision, type Revision } from '@platform/content/store';
import { translator } from '@platform/i18n';
import { getAsset, type MediaAsset } from '@platform/media/assets';
import { readiness, type ReadinessItem } from '@platform/season/readiness';
import type * as Store from '@platform/season/store';
import {
  contactCandidates,
  getSeason,
  history,
  listContacts,
  listCosts,
  listRegions,
  listSeasons,
  listWords,
  readLowestAge,
  setAges,
  setHeroAsset,
  setWords,
  updateSeason,
} from '@platform/season/store';
import { TeamError } from '@platform/season/teams/errors';
import type * as Opening from '@platform/season/teams/opening';
import { chooseWhoKnows, readOpening } from '@platform/season/teams/opening';

import { languageName } from '../src/components/season-editor/words.ts';
import SeasonPosts from '../src/pages/admin/seasons/[season]/index.astro';
import ClonePosts from '../src/pages/admin/seasons/[season]/clone.astro';
import StatePosts from '../src/pages/admin/seasons/[season]/state.astro';
import ThanksPosts from '../src/pages/admin/seasons/[season]/thanks.astro';
import ListPage from '../src/pages/admin/seasons/index.astro';
import NewPage from '../src/pages/admin/seasons/new.astro';
import DatesPage from '../src/pages/season/index.astro';
import FormPage from '../src/pages/season/form.astro';
import StatePage from '../src/pages/season/state.astro';
import KnowsPage from '../src/pages/season/teams.astro';
import WebsitePage from '../src/pages/season/website.astro';
import type * as PersonOf from '../src/portal/person.ts';

import {
  attributesOf,
  buttonsOf,
  describedBy,
  type Form,
  formsOf,
  formsPosting,
  onlyForm,
  roleText,
  tags,
  textAreas,
  textOf,
} from './support/markup.ts';
import {
  COSTS,
  FRAME_SEASON,
  FRAME_SEASONS,
  NOW,
  REGIONS,
  SEASON_ID,
  settingsLocals,
  settingsSeason,
  type SettingsWorld,
} from './support/season-settings-world.ts';
import { actorNamed, DIRECTOR, NEXT_YEAR, personOf, type Someone } from './support/shell-world.ts';
import { openingOf } from './support/teams-world.ts';

const who = vi.hoisted(() => ({ reads: {} }));
vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(who.reads),
}));
vi.mock('@platform/season/store', async (importOriginal) => ({
  ...(await importOriginal<typeof Store>()),
  getSeason: vi.fn(),
  listRegions: vi.fn(),
  listCosts: vi.fn(),
  listContacts: vi.fn(),
  listWords: vi.fn(),
  listSeasons: vi.fn(),
  contactCandidates: vi.fn(),
  readLowestAge: vi.fn(),
  history: vi.fn(),
  setWords: vi.fn(),
  setHeroAsset: vi.fn(),
  setAges: vi.fn(),
  updateSeason: vi.fn(),
}));
vi.mock('@platform/season/teams/opening', async (importOriginal) => ({
  ...(await importOriginal<typeof Opening>()),
  readOpening: vi.fn(),
  chooseWhoKnows: vi.fn(),
}));
vi.mock('@platform/season/readiness', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readiness: vi.fn(),
}));
vi.mock('@platform/media/assets', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAsset: vi.fn(),
}));
vi.mock('@platform/content/store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  currentRevision: vi.fn(),
}));

const APP_ORIGIN = 'https://app.example.org';
const POSTS = `/admin/seasons/${SEASON_ID}`;
const HERO_ID = '5eed0006-0000-4000-8000-0000000000c1';
const COORDINATOR: Someone = {
  persona: 'coordinator of season A',
  given: 'Ilinca',
  family: 'Exemplu',
};
const t = translator('en');

/** The hero's asset: 1600 by 1000, ready, with WebP variants of 640 and 1280 and an AVIF one. */
const HERO: MediaAsset = {
  id: HERO_ID,
  kind: 'image',
  contentType: 'image/jpeg',
  hash: 'a'.repeat(64),
  byteSize: 250_000,
  name: null,
  width: 1600,
  height: 1000,
  state: 'ready',
  failure: null,
  variants: [
    { format: 'avif', width: 640, height: 400, bytes: 20_000 },
    { format: 'webp', width: 1280, height: 800, bytes: 60_000 },
    { format: 'webp', width: 640, height: 400, bytes: 30_000 },
  ],
  publicName: null,
  visibility: 'private',
  uploadedBy: actorNamed(DIRECTOR.persona).person,
  createdAt: new Date('2026-11-01T10:00:00Z'),
  processedAt: new Date('2026-11-01T10:01:00Z'),
  publishedAt: null,
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.clearAllMocks();
  vi.mocked(getSeason).mockResolvedValue(settingsSeason({ hero: { asset: HERO_ID, alt: null } }));
  vi.mocked(listRegions).mockResolvedValue(REGIONS);
  vi.mocked(listCosts).mockResolvedValue(COSTS);
  vi.mocked(listContacts).mockResolvedValue([]);
  vi.mocked(listWords).mockResolvedValue([]);
  vi.mocked(listSeasons).mockResolvedValue([settingsSeason()]);
  vi.mocked(contactCandidates).mockResolvedValue([
    { person: '5eed0006-0000-4000-8000-0000000000f1', name: 'Eva Example' },
  ]);
  vi.mocked(readLowestAge).mockResolvedValue(null);
  vi.mocked(history).mockResolvedValue([]);
  vi.mocked(readiness).mockResolvedValue([]);
  vi.mocked(getAsset).mockResolvedValue(HERO);
  vi.mocked(currentRevision).mockResolvedValue(null);
  vi.mocked(readOpening).mockResolvedValue(openingOf({ now: NOW }));
  const next = { version: 8 } as never;
  for (const write of [setWords, setHeroAsset, setAges, updateSeason, chooseWhoKnows]) {
    vi.mocked(write as typeof setAges).mockResolvedValue(next);
  }
});

afterEach(() => {
  vi.useRealTimers();
});

type Page = Parameters<AstroContainer['renderToResponse']>[0];

interface Drawn {
  status: number;
  body: string;
  /** The address the page left for the middleware's 303, if any. */
  to: string | undefined;
}

interface Asked extends SettingsWorld {
  as?: Someone;
  body?: Record<string, string> | [string, string][];
}

/** The answer of `page` at `path`, read or posted to. */
async function open(page: Page, path: string, asked: Asked = {}): Promise<Drawn> {
  const { as = DIRECTOR, body, ...world } = asked;
  who.reads = personOf(as);
  const locals = settingsLocals(as, world);
  const text = body === undefined ? undefined : new URLSearchParams(body).toString();
  const request =
    text === undefined
      ? new Request(new URL(path, APP_ORIGIN))
      : new Request(new URL(path, APP_ORIGIN), {
          method: 'POST',
          body: text,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(Buffer.byteLength(text, 'utf8')),
            origin: APP_ORIGIN,
          },
        });
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request,
    params: path.startsWith(POSTS) ? { season: SEASON_ID } : {},
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), to: locals.seeOther };
}

const dates = (asked?: Asked): Promise<Drawn> => open(DatesPage, '/season', asked);
const website = (asked?: Asked): Promise<Drawn> => open(WebsitePage, '/season/website', asked);
const knows = (asked?: Asked): Promise<Drawn> => open(KnowsPage, '/season/teams', asked);
const post = (body: Record<string, string>, asked: Asked = {}): Promise<Drawn> =>
  open(SeasonPosts, POSTS, {
    ...asked,
    body: { action: 'settings.save', expected: '7', ...body },
  });

/** The body of the page beside the frame: what the section draws. */
const mainOf = (markup: string): string =>
  markup.slice(markup.indexOf('<main'), markup.indexOf('</main>'));
/** The row of one date of the line. */
function dateOf(markup: string, item: string): string {
  const start = markup.indexOf(`data-item="${item}"`);
  if (start < 0) throw new Error(`No date ${item}`);
  return markup.slice(start, markup.indexOf('</li>', start));
}
/** The sections beside the page: where each leads and what it is called. */
function sectionsOf(markup: string): [string, string][] {
  const start = markup.indexOf('class="sd-list"');
  const list = markup.slice(start, markup.indexOf('</nav>', start));
  return [...list.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => [
    attributesOf(match[1] ?? '').get('href') ?? '',
    textOf(match[2] ?? ''),
  ]);
}
const inputOf = (markup: string, name: string): Map<string, string> => {
  const input = tags(markup, 'input').findLast((each) => each.attributes.get('name') === name);
  if (input === undefined) throw new Error(`No field ${name}`);
  return input.attributes;
};
/** The groups of items of a stretch of markup: each heading of level `level` and the items under it. */
function groupsOf(markup: string, level: number): { heading: string; items: string[] }[] {
  const pattern = new RegExp(`<h${String(level)}\\b[^>]*>([\\s\\S]*?)</h${String(level)}>`, 'g');
  const found = [...markup.matchAll(pattern)];
  return found.map((match, index) => ({
    heading: textOf(match[1] ?? ''),
    items: [
      ...markup
        .slice(match.index + match[0].length, found[index + 1]?.index ?? markup.length)
        .matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g),
    ].map((item) => textOf(item[1] ?? '')),
  }));
}

describe('whose settings these are', () => {
  test('the title names the season, and its head says where it stands and how many are coming', async () => {
    const { status, body } = await dates();
    expect(status).toBe(200);
    expect(body).toContain('<title>Summer Camps 2027: Dates, ages and price');
    expect(textOf(/<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(body)?.[1] ?? '')).toBe(
      'Settings of Summer Camps 2027',
    );
    expect(textOf(mainOf(body))).toContain('Preparation, 43 people coming');
    expect(body).toMatch(/class="sd"[^>]*data-season="/);
  });

  test('every section stands in the list beside it, and the open one is marked', async () => {
    const { body } = await dates();
    expect(sectionsOf(body)).toEqual([
      ['/season', 'Dates, ages and price'],
      ['/season/website', 'Name and website'],
      ['/season/form', 'Form and consents'],
      ['/season/emails', 'Emails of this season'],
      ['/season/roles', 'Who runs it'],
      ['/season/teams', 'The teams'],
      ['/season/state', 'Where it stands'],
      [`/admin/lifecycle/seasons/${SEASON_ID}`, 'Delete its data'],
    ]);
    const marked = [...body.matchAll(/<a href="([^"]*)" aria-current="page"/g)].map(
      (match) => match[1],
    );
    expect(marked).toContain('/season');
  });

  test('each list of links has a name of its own: the bar of the app is called "Sections" too', async () => {
    for (const lang of ['en', 'ro', 'es'] as const) {
      const { body } = await open(DatesPage, `/season?lang=${lang}`);
      const names = tags(body, 'nav').map(({ attributes }) => attributes.get('aria-label'));
      expect(names).toContain(translator(lang)('panel.tabs'));
      expect(names).toContain(translator(lang)('season.settings.sections'));
      // The side bar at a desk and the bar at the foot of a phone are never drawn together.
      const drawn = new Set(names);
      drawn.delete(translator(lang)('panel.tabs'));
      const rest = names.filter((name) => name !== translator(lang)('panel.tabs'));
      expect(rest).toHaveLength(drawn.size);
    }
  });

  test('a coordinator of one season opens their own, whichever is in hand, and is not led to its deletion', async () => {
    const { status, body } = await dates({
      as: COORDINATOR,
      seasons: [
        { ...NEXT_YEAR, featured: true },
        { ...FRAME_SEASON, featured: false },
      ],
    });
    expect(status).toBe(200);
    expect(textOf(body)).toContain('Settings of Summer Camps 2027');
    expect(sectionsOf(body).map(([, name]) => name)).not.toContain('Delete its data');
  });

  test('a season in the address stays in every address of the page, and in no other', async () => {
    const asked = { seasons: FRAME_SEASONS };
    const { body } = await open(DatesPage, `/season?season=${SEASON_ID}`, asked);
    const plain = await dates(asked);
    for (const [href] of sectionsOf(plain.body)) expect(href).not.toContain('?season=');
    for (const [href] of sectionsOf(body).filter(([to]) => to.startsWith('/season'))) {
      expect(['', `?season=${SEASON_ID}`]).toContain(new URL(href, APP_ORIGIN).search);
    }
  });

  test('without a season the page leads whoever may make one to a new one, and answers 404 to the others', async () => {
    expect((await dates({ seasons: [] })).to).toBe('/admin/seasons/new');
    const other = await dates({ as: COORDINATOR, seasons: [NEXT_YEAR] });
    expect(other.status).toBe(404);
    expect(textOf(mainOf(other.body))).toContain(t('season.refused.missing'));
  });
});

describe('the dates, the ages and the price are one form', () => {
  test('it posts one action with the version it was drawn with, and has one save', async () => {
    const { body } = await dates();
    const form = onlyForm(body, 'settings.save');
    expect(form.attributes.get('action')).toBe(POSTS);
    expect(form.inputs.get('expected')?.get('value')).toBe('7');
    expect(formsOf(mainOf(body))).toHaveLength(1);
    const buttons = [...form.markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
    const saves = buttons.filter(
      (button) => attributesOf(button[1] ?? '').get('type') === 'submit',
    );
    expect(saves.map((button) => textOf(button[2] ?? ''))).toEqual([t('season.button.save')]);
  });

  test('each date of the season is a field on the line, and one it has not is offered beside it', async () => {
    const { body } = await dates();
    const season = settingsSeason();
    for (const [name, day] of [
      ['registration_opens_on', season.registrationOpensOn],
      ['registration_closes_on', season.registrationClosesOn],
      ['answers_on', season.answersOn],
      ['training_day', season.trainingDay],
      ['contribution_due_on', season.contributionDueOn],
      ['travel_due_on', null],
      ['starts_on', season.startsOn],
      ['ends_on', season.endsOn],
      ['evaluation_day', season.evaluationDay],
    ] as const) {
      expect(inputOf(body, name).get('type'), name).toBe('date');
      expect(inputOf(body, name).get('value') ?? '', name).toBe(day ?? '');
    }
    const line = body.slice(body.indexOf('data-line-add'), body.indexOf('class="sl-box"'));
    expect(line).toContain('name="travel_due_on"');
    expect(line).not.toContain('name="answers_on"');
    expect(textOf(dateOf(body, 'mission'))).toContain('2 to 13 August');
  });

  // The policy of the pages refuses every `style` attribute (apps/app/astro.config.ts), and so did the browser: the dates
  // and the sun of the head stood at the start of the line. The script and the drawing itself say the places.
  test.each([
    ['Dates, ages and price', DatesPage, '/season'],
    ['Name and website', WebsitePage, '/season/website'],
    ['Form and consents', FormPage, '/season/form'],
    ['The teams', KnowsPage, '/season/teams'],
    ['Where it stands', StatePage, '/season/state'],
    ['a new season', NewPage, '/admin/seasons/new'],
  ] as const)('no style stands in an attribute: %s', async (_, page, path) => {
    const { body } = await open(page, path);
    expect(body).not.toMatch(/ style="/);
  });

  test('the dates stand in the order of the calendar, and what is over is marked', async () => {
    const { body } = await dates();
    const line = body.slice(body.indexOf('data-line-items'));
    const rows = [...line.slice(0, line.indexOf('</ol>')).matchAll(/<li\b([^>]*)>/g)].map((row) =>
      attributesOf(row[1] ?? ''),
    );
    expect(rows.map((row) => row.get('data-item'))).toEqual([
      'registration',
      'answers',
      'contribution',
      'training',
      'mission',
      'evaluation',
    ]);
    expect(rows.filter((row) => row.has('data-past')).map((row) => row.get('data-item'))).toEqual([
      'registration',
    ]);
  });

  test('the sun of the head has its place in the drawing', async () => {
    const sky = (await dates()).body.split('class="sd-sky"')[1]?.split('class="sd-waves"')[0] ?? '';
    const sun = tags(sky, 'circle')[0]?.attributes;
    expect(sun?.get('cx')).toMatch(/^\d+(\.\d)?%$/);
    expect(sun?.get('cy')).toMatch(/^\d\.\d{3}rem$/);
  });

  test('a season without a date has no line, and the dates it may have stand open', async () => {
    const none = {
      registrationOpensOn: null,
      registrationClosesOn: null,
      answersOn: null,
      trainingDay: null,
      contributionDueOn: null,
      startsOn: null,
      endsOn: null,
      evaluationDay: null,
    };
    vi.mocked(getSeason).mockResolvedValue(settingsSeason({ ...none, state: 'draft' }));
    const { body } = await dates();
    expect(body).toMatch(/<details[^>]*data-line-add[^>]*\bopen\b/);
    expect(body).toMatch(/data-line\b[^>]*data-empty|data-empty[^>]*data-line\b/);
  });

  test('the day the teams open stands on the line, and leads to the sheet that sets it', async () => {
    expect((await dates()).body).not.toContain('data-item="teams"');
    vi.mocked(readOpening).mockResolvedValue(
      openingOf({ now: NOW, way: 'hour', opensAt: new Date('2027-07-10T13:00:00Z') }),
    );
    const row = dateOf((await dates()).body, 'teams');
    expect(row).toMatch(/<a class="sl-link" href="\/teams\?[^"]*"/);
    expect(textOf(row)).toContain('10 July');
    expect(row).not.toContain('<input');
  });

  // docs/slices/P1-24.md, section 2: the morning after the first day stands for the press of a person, never for the office.
  test('beside the first day stands that an earlier one can open the teams, once the season is no draft', async () => {
    const said = async (state: 'draft' | 'preparation'): Promise<string> => {
      vi.mocked(getSeason).mockResolvedValue(settingsSeason({ state }));
      const { body } = await dates();
      return describedBy(body, inputOf(body, 'start_hour')).join(' ');
    };
    expect(await said('preparation')).toContain(t('season.hint.starts_on'));
    expect(await said('draft')).not.toContain(t('season.hint.starts_on'));
  });

  test('the price is a line for each region, with how many come from there', async () => {
    const { body } = await dates();
    expect(inputOf(body, 'cost.romania.amount').get('value')).toBe('500');
    expect(inputOf(body, 'cost.romania.amount').get('aria-label')).toBe('Price for Romania');
    expect(inputOf(body, 'cost.elsewhere.amount').get('value') ?? '').toBe('');
    const list = body.slice(body.indexOf('class="sd-price"'));
    expect(textOf(list.slice(0, list.indexOf('</li>')))).toContain('Romania 19 coming');
    // A region is added on the section of Settings, whose fields the address opens (components/lists/rows.ts).
    expect(body).toMatch(/href="\/settings\/churches(\?[^"#]*)?#regions-new"/);
  });

  test('what was saved is said, and the address names no value of the form', async () => {
    const { to } = await post({ stated_age: '45', training_day: '2027-07-11' });
    expect(to).toBe('/season?done=settings.save');
    expect(vi.mocked(updateSeason)).toHaveBeenCalledOnce();
    expect(vi.mocked(setAges)).toHaveBeenCalledOnce();
    const after = await open(DatesPage, to ?? '');
    expect(roleText(after.body, 'status')).toContain(t('season.done.settings.save'));
  });
});

describe('a wrong date', () => {
  test('is said under its field on the line, with the day that would fit, and nothing is saved', async () => {
    const { status, to, body } = await post({
      ends_on: '2027-07-13',
      stated_age: '45',
      'cost.romania.amount': '550',
      'cost.romania.currency': 'RON',
    });
    expect([status, to]).toEqual([422, undefined]);
    expect(updateSeason).not.toHaveBeenCalled();
    expect(setAges).not.toHaveBeenCalled();
    const field = inputOf(body, 'ends_on');
    expect(field.get('value')).toBe('2027-07-13');
    expect(field.get('aria-invalid')).toBe('true');
    expect(describedBy(body, field).join(' ')).toContain(t('season.fault.before_begins'));
    const row = dateOf(body, 'mission');
    expect(row).toMatch(/^[^>]*data-wrong/);
    expect(row).not.toMatch(/^[^>]*data-up/);
    expect(textOf(row)).toContain('Use 13 August');
    // Whatever else was changed is still in the form.
    expect(inputOf(body, 'stated_age').get('value')).toBe('45');
    expect(inputOf(body, 'cost.romania.amount').get('value')).toBe('550');
    expect(roleText(body, 'status')).toContain('Not saved: 1 date does not fit');
  });

  test('a price that is no amount is named by its region, with a way to its field', async () => {
    const { status, body } = await post({
      'cost.spain.amount': '1x0',
      'cost.spain.currency': 'EUR',
    });
    expect(status).toBe(422);
    expect(roleText(body, 'alert')).toContain('Price for Spain');
    const field = inputOf(body, 'cost.spain.amount');
    expect(field.get('value')).toBe('1x0');
    expect(body).toContain(`href="#${field.get('id') ?? '-'}"`);
    expect(describedBy(body, field)).toContain(t('season.fault.format'));
  });

  test('an amount and its currency, each wrong, each say why at their own control', async () => {
    const { status, body } = await post({
      'cost.spain.amount': '1x0',
      'cost.spain.currency': 'EURO',
      'cost.romania.amount': '550',
      'cost.romania.currency': 'XYZ',
    });
    expect(status).toBe(422);
    expect(describedBy(body, inputOf(body, 'cost.spain.amount'))).toEqual([
      t('season.fault.format'),
    ]);
    const selects = tags(body, 'select');
    const currency = (region: string): Map<string, string> => {
      const name = `cost.${region}.currency`;
      const found = selects.find((each) => each.attributes.get('name') === name);
      if (found === undefined) throw new Error(`No currency of ${region}`);
      return found.attributes;
    };
    for (const region of ['spain', 'romania']) {
      expect(currency(region).get('aria-invalid'), region).toBe('true');
      expect(describedBy(body, currency(region)), region).toEqual([t('season.fault.unknown')]);
    }
    expect(inputOf(body, 'cost.romania.amount').has('aria-invalid')).toBe(false);
  });
});

// docs/slices/P1-22.md, P-297; docs/slices/P1-23.md, section 5. The ages are made up for the tests.
describe('the lowest age is a secret of the server', () => {
  const LOWEST = 38;
  const says = new RegExp(`\\b${String(LOWEST)}\\b`);

  beforeEach(() => {
    vi.mocked(readLowestAge).mockResolvedValue(LOWEST);
    // Nobody is placed, so that no count of people reads like an age.
    vi.mocked(readOpening).mockResolvedValue(openingOf({ now: NOW, people: 0 }));
  });

  test('it stands in the value of its field and nowhere else, with one sentence that says so', async () => {
    const { body } = await dates();
    const field = inputOf(body, 'lowest_age');
    expect(field.get('value')).toBe(String(LOWEST));
    expect(describedBy(body, field)).toEqual([t('season.hint.lowest_age')]);
    const without = body
      .replace(`value="${String(LOWEST)}"`, '')
      .replace(`data-was="${String(LOWEST)}"`, '');
    expect(without).not.toBe(body);
    expect(without.replace(/<svg[\s\S]*?<\/svg>/g, '')).not.toMatch(
      new RegExp(`"${String(LOWEST)}"`),
    );
    expect(textOf(body)).not.toMatch(says);
  });

  test.each([
    ['Name and website', WebsitePage, '/season/website'],
    ['Form and consents', FormPage, '/season/form'],
    ['The teams', KnowsPage, '/season/teams'],
    ['Where it stands', StatePage, '/season/state'],
    ['a new season', NewPage, '/admin/seasons/new'],
  ] as const)('no other page asks for it: %s', async (_, page, path) => {
    const { body } = await open(page, path);
    expect(readLowestAge).not.toHaveBeenCalled();
    expect(textOf(body)).not.toMatch(says);
    expect(body).not.toContain('lowest_age');
  });

  test('a refusal says that it is above the other age and not how much it is', async () => {
    const { status, body, to } = await post({ stated_age: '37' });
    expect([status, to]).toEqual([422, undefined]);
    expect(describedBy(body, inputOf(body, 'lowest_age'))).toContain(t('season.fault.above'));
    expect(textOf(body)).not.toMatch(says);
    expect(setAges).not.toHaveBeenCalled();
  });

  test('it is saved with the rest, and neither the address nor the log has it', async () => {
    const written: string[] = [];
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
      written.push(String(text));
      return true;
    });
    try {
      const { to } = await post({ stated_age: '40', lowest_age: '39' });
      expect(to).toBe('/season?done=settings.save');
      expect(vi.mocked(setAges).mock.calls[0]?.[1]).toMatchObject({
        input: { statedAge: '40', lowestAge: '39' },
      });
      vi.mocked(setAges).mockRejectedValue(new Error('example failure over 39 at db.example.org'));
      const failed = await post({ stated_age: '40', lowest_age: '39' });
      expect(failed.status).toBe(500);
      expect(textOf(failed.body)).not.toMatch(/\b39\b/);
    } finally {
      write.mockRestore();
    }
    expect(written.join('')).toContain('"level":"error"');
    expect(written.join('')).not.toMatch(/\b3[89]\b/);
  });
});

describe('the name of the season and the website', () => {
  /** Whether the row `id` is drawn open. */
  const isOpen = (markup: string, id: string): boolean => {
    const row = tags(markup, 'details').find((each) => each.attributes.get('id') === id);
    if (row === undefined) throw new Error(`No row ${id}`);
    return row.attributes.has('open');
  };
  const PARTS = ['name', 'contacts', 'words', 'hero'];
  const WORDS = {
    action: 'words.set',
    state: 'announced',
    'headline.en': 'Example camps are coming',
    'headline.ro': '',
    'headline.es': '',
    'sentence.ro': '',
  };

  test('read, every part is closed; ?open= opens the one it names', async () => {
    const drawn = await website();
    for (const part of PARTS) expect(isOpen(drawn.body, part), part).toBe(false);
    const asked = await open(WebsitePage, '/season/website?open=words');
    for (const part of PARTS) expect(isOpen(asked.body, part), part).toBe(part === 'words');
  });

  test('the rows stand inside `.se-page`, which gives their fields the look and the size of a control', async () => {
    const { body } = await website();
    const wrapper = body.indexOf('class="se-page"');
    expect(wrapper).toBeGreaterThan(-1);
    for (const part of PARTS) {
      expect(body.indexOf(`id="${part}"`), part).toBeGreaterThan(wrapper);
    }
  });

  test('48. the preview of the hero carries the width and height of the variant it shows', async () => {
    const { body } = await website();
    const [picture] = tags(body, 'img').filter((img) =>
      (img.attributes.get('src') ?? '').includes(`/files/${HERO_ID}/`),
    );
    expect(picture?.attributes.get('src')).toContain('/640.webp');
    expect(picture?.attributes.get('width')).toBe('640');
    expect(picture?.attributes.get('height')).toBe('400');
  });

  test('46. hero.alt with the box ticked and a text filled is 422, the texts kept, nothing saved', async () => {
    const { status, to, body } = await post({
      action: 'hero.alt',
      decorative: 'yes',
      'hero_alt.en': 'Example children playing in a field',
      'hero_alt.ro': '',
      'hero_alt.es': 'Niños de ejemplo jugando',
    });
    expect([status, to]).toEqual([422, undefined]);
    expect(setHeroAsset).not.toHaveBeenCalled();
    for (const part of PARTS) expect(isOpen(body, part), part).toBe(part === 'hero');
    const form = onlyForm(body, 'hero.alt');
    const box = form.inputs.get('decorative');
    expect(box?.has('checked'), 'the box stays ticked, as posted').toBe(true);
    expect(box?.get('aria-invalid')).toBe('true');
    expect(describedBy(body, box)).toContain(t('season.fault.both'));
    const areas = textAreas(form.markup);
    expect(areas.get('hero_alt.en')?.text).toBe('Example children playing in a field');
    expect(areas.get('hero_alt.es')?.text).toBe('Niños de ejemplo jugando');
    expect(roleText(body, 'alert')).toContain(t('season.fault.both'));
    expect(body).toContain(`href="#${box?.get('id') ?? '-'}"`);
  });

  test('46. the box ticked saves the picture as decorative, and not ticked its text', async () => {
    const blank = { 'hero_alt.en': '  ', 'hero_alt.ro': '', 'hero_alt.es': '' };
    const ticked = await post({ action: 'hero.alt', decorative: 'yes', ...blank });
    expect(ticked.to).toBe('/season/website?done=hero.alt');
    expect(vi.mocked(setHeroAsset).mock.calls[0]?.[1]).toMatchObject({ asset: HERO_ID, alt: null });
    await post({ action: 'hero.alt', ...blank, 'hero_alt.en': 'Example children' });
    expect(vi.mocked(setHeroAsset).mock.calls[1]?.[1]).toMatchObject({
      alt: { en: 'Example children' },
    });
  });

  test('46. the box is drawn as the text is stored', async () => {
    const decorative = onlyForm((await website()).body, 'hero.alt');
    expect(decorative.inputs.get('decorative')?.has('checked')).toBe(true);
    for (const { text } of textAreas(decorative.markup).values()) expect(text).toBe('');
    vi.mocked(getSeason).mockResolvedValue(
      settingsSeason({
        hero: {
          asset: HERO_ID,
          alt: { en: 'Example children by a lake', ro: 'Copii exemplu lângă un lac' },
        },
      }),
    );
    const written = onlyForm((await website()).body, 'hero.alt');
    expect(written.inputs.get('decorative')?.has('checked')).toBe(false);
    const areas = textAreas(written.markup);
    expect(areas.get('hero_alt.en')?.text).toBe('Example children by a lake');
    expect(areas.get('hero_alt.ro')?.text).toBe('Copii exemplu lângă un lac');
    expect(areas.get('hero_alt.es')?.text).toBe('');
  });

  test('47. the sentences of a state and the alternative text are text areas; the headline is a line', async () => {
    const { body } = await website();
    const words = formsPosting(body, 'words.set');
    expect(words.length).toBeGreaterThan(0);
    const alt = textAreas(onlyForm(body, 'hero.alt').markup);
    for (const language of ['en', 'ro', 'es']) {
      for (const form of words) {
        expect(textAreas(form.markup).has(`sentence.${language}`)).toBe(true);
        expect(form.inputs.has(`headline.${language}`)).toBe(true);
      }
      expect(alt.has(`hero_alt.${language}`), `hero_alt.${language}`).toBe(true);
    }
  });

  test('47. each line break of a sentence and of the alternative text becomes one space', async () => {
    const saved = await post({
      ...WORDS,
      'sentence.en': 'Registration opens soon.\r\nBring a friend.\nCome\rearly.',
      'sentence.es': 'Pronto.\n\nVen.',
    });
    expect(saved.to).toBe('/season/website?done=words.set');
    expect(vi.mocked(setWords).mock.calls[0]?.[1]).toMatchObject({
      state: 'announced',
      sentence: { en: 'Registration opens soon. Bring a friend. Come early.', es: 'Pronto.  Ven.' },
    });
    await post({
      action: 'hero.alt',
      'hero_alt.en': 'Example children\r\nplaying in a field',
      'hero_alt.ro': 'Copii exemplu\rjucându-se',
      'hero_alt.es': '',
    });
    expect(vi.mocked(setHeroAsset).mock.calls[0]?.[1]).toMatchObject({
      alt: { en: 'Example children playing in a field', ro: 'Copii exemplu jucându-se' },
    });
  });

  test('47. any other control character is refused beside the field, in its own open row, the text kept', async () => {
    const { status, body } = await post({
      ...WORDS,
      'sentence.en': 'Registration\topens soon.',
      'sentence.es': '',
    });
    expect(status).toBe(422);
    expect(setWords).not.toHaveBeenCalled();
    expect(isOpen(body, 'words')).toBe(true);
    expect(isOpen(body, 'words-announced')).toBe(true);
    expect(isOpen(body, 'words-registration_open')).toBe(false);
    const form = onlyForm(
      body,
      'words.set',
      (each) => each.inputs.get('state')?.get('value') === 'announced',
    );
    const sentence = textAreas(form.markup).get('sentence.en');
    expect(sentence?.text).toBe('Registration\topens soon.');
    expect(sentence?.attributes.get('aria-invalid')).toBe('true');
    expect(describedBy(body, sentence?.attributes)).toContain(t('season.fault.control_character'));
  });

  test('P1-21. the place stands between the name and the address, with its words in each language', async () => {
    const { markup, inputs } = onlyForm((await website()).body, 'identity.save');
    const at = (name: string): number => markup.indexOf(`name="${name}"`);
    expect(at('name.en')).toBeGreaterThan(-1);
    expect(at('place.en')).toBeGreaterThan(at('name.en'));
    expect(at('slug')).toBeGreaterThan(at('place.en'));
    expect(['en', 'ro', 'es'].map((each) => inputs.get(`place.${each}`)?.get('value'))).toEqual([
      'Example District',
      'Raionul Exemplu',
      'Distrito Ejemplo',
    ]);
    // The hint asks for no address: children are there.
    expect(textOf(markup)).toContain(t('season.hint.place'));
  });

  test('P1-21. a place refused marks its own language alone, with what was typed', async () => {
    const long = 'ă'.repeat(61);
    const { status, body } = await post({
      action: 'identity.save',
      'name.en': 'Example Summer',
      'place.en': 'Example Valley',
      'place.ro': long,
      'place.es': '',
    });
    expect(status).toBe(422);
    expect(updateSeason).not.toHaveBeenCalled();
    expect(isOpen(body, 'name')).toBe(true);
    const marked = tags(onlyForm(body, 'identity.save').markup, 'input')
      .filter((input) => input.attributes.get('aria-invalid') === 'true')
      .map((input) => [input.attributes.get('name'), input.attributes.get('value')]);
    expect(marked).toEqual([['place.ro', long]]);
    expect(body).toContain('href="#season-place-ro"');
  });

  test('P1-21. the pictures to share stand under the hero picture, closed', async () => {
    const { body } = await website();
    const order = ['hero-title', 'pictures-title'].map((id) => body.indexOf(`id="${id}"`));
    expect(order.every((place) => place > -1)).toBe(true);
    expect(order[0]).toBeLessThan(order[1] ?? 0);
    expect(body).toMatch(/<a\b[^>]*href="[^"]*open=pictures#pictures"/);
  });

  describe("27. hero.use is offered only for this person's own ready image", () => {
    const MINE = '5eed0006-0000-4000-8000-0000000000c2';
    const OTHERS = '5eed0006-0000-4000-8000-0000000000c3';
    const PENDING = '5eed0006-0000-4000-8000-0000000000c4';
    const PDF = '5eed0006-0000-4000-8000-0000000000c5';
    const ASSETS: Readonly<Record<string, MediaAsset>> = {
      [HERO_ID]: HERO,
      [MINE]: { ...HERO, id: MINE },
      [OTHERS]: { ...HERO, id: OTHERS, uploadedBy: '5eed0006-0000-4000-8000-0000000000f2' },
      [PENDING]: { ...HERO, id: PENDING, state: 'pending', variants: [], processedAt: null },
      [PDF]: {
        ...HERO,
        id: PDF,
        kind: 'pdf',
        contentType: 'application/pdf',
        width: null,
        height: null,
        variants: [],
      },
    };

    /** The forms of the section opened with `?asset=<asset>` that post `use` with that asset. */
    async function offered(asset: string): Promise<Form[]> {
      vi.mocked(getAsset).mockImplementation((_client, id) => Promise.resolve(ASSETS[id] ?? null));
      const drawn = await open(WebsitePage, `/season/website?asset=${asset}`);
      expect(drawn.status).toBe(200);
      return formsPosting(drawn.body, 'use').filter(
        (form) => form.inputs.get('asset')?.get('value') === asset,
      );
    }

    test('27. on a public season', async () => {
      const [form, ...others] = await offered(MINE);
      expect(others).toEqual([]);
      expect(form?.attributes.get('action')).toBe(`${POSTS}/hero`);
      expect(form?.inputs.get('expected')?.get('value')).toBe('7');
      expect(await offered(OTHERS), "another person's picture").toEqual([]);
      expect(await offered(PENDING), 'a picture not ready').toEqual([]);
      expect(await offered(PDF), 'a file that is no image').toEqual([]);
      expect(await offered(HERO_ID), 'the hero it already has').toEqual([]);
    });

    test('27. and on no draft, whose upload sets the hero at once', async () => {
      vi.mocked(getSeason).mockResolvedValue(settingsSeason({ state: 'draft' }));
      expect(await offered(MINE)).toEqual([]);
    });
  });

  test('26. the season is shown on the website or taken off with the version it was drawn with, by the organisation alone', async () => {
    const feature = (markup: string): Form | undefined =>
      formsOf(markup).find((form) => (form.attributes.get('action') ?? '').endsWith('/feature'));
    const { body } = await website();
    const form = feature(body);
    expect(form?.attributes.get('action')).toBe(`${POSTS}/feature`);
    expect(form?.inputs.get('expected')?.get('value')).toBe('7');
    expect(form?.inputs.get('featured')?.get('value')).toBe('false');
    expect(textOf(mainOf(body))).toContain(t('season.settings.shown'));

    const coordinator = await website({ as: COORDINATOR });
    expect(textOf(mainOf(coordinator.body))).toContain(t('season.settings.shown'));
    expect(feature(coordinator.body)).toBeUndefined();

    vi.mocked(getSeason).mockResolvedValue(settingsSeason({ state: 'draft', featured: false }));
    expect(feature((await website()).body), 'a draft is on no website').toBeUndefined();
  });

  test('26, 36. what became of it is said in a status region', async () => {
    const done = await open(WebsitePage, '/season/website?done=feature');
    expect(roleText(done.body, 'status')).toContain(t('season.done.feature'));
    const stale = await open(WebsitePage, '/season/website?error=feature.stale');
    expect(roleText(stale.body, 'status')).toContain(t('season.error.stale'));
  });
});

describe('where the season stands', () => {
  const RESOURCE_TITLED = '5eed0006-0000-4000-8000-0000000000d1';
  const RESOURCE_UNTITLED = '5eed0006-0000-4000-8000-0000000000d2';
  const BLOCK_TITLED = 'bexamplefac';
  const BLOCK_UNTITLED = 'bexamplesto';
  /** The warnings before announcing: two codes of two items each, and one of four. */
  const WARNINGS: ReadinessItem[] = [
    { code: 'name_untranslated', weight: 'warning', field: 'name', locale: 'ro' },
    {
      code: 'block_untranslated',
      weight: 'warning',
      page: 'home',
      block: BLOCK_TITLED,
      locale: 'ro',
    },
    { code: 'resource_untagged', weight: 'warning', resource: RESOURCE_TITLED },
    { code: 'name_untranslated', weight: 'warning', field: 'name', locale: 'es' },
    {
      code: 'block_untranslated',
      weight: 'warning',
      page: 'home',
      block: BLOCK_UNTITLED,
      locale: 'es',
    },
    { code: 'resource_untagged', weight: 'warning', resource: RESOURCE_UNTITLED },
  ];
  /** The published revision of `home`: a facts block with a heading, a story block without one. */
  const HOME_REVISION: Revision = {
    id: '5eed0006-0000-4000-8000-0000000000e1',
    pageKey: 'home',
    number: 3,
    status: 'published',
    version: 1,
    blocks: [
      {
        key: BLOCK_TITLED,
        type: 'facts',
        heading: { en: 'Example facts', ro: 'Fapte exemplu' },
        items: [],
      },
      { key: BLOCK_UNTITLED, type: 'story', scenes: [] },
    ],
    leftOut: [],
    createdAt: new Date('2026-10-01T10:00:00Z'),
    updatedAt: new Date('2026-10-01T10:00:00Z'),
    publishedAt: new Date('2026-10-01T10:00:00Z'),
  };
  const state = (path = '/season/state', asked: Asked = {}): Promise<Drawn> =>
    open(StatePage, path, asked);

  /** The part of the section under the heading of the step into `target`. */
  function stepOf(markup: string, target: string): string {
    const start = markup.indexOf(`id="step-${target}"`);
    if (start < 0) throw new Error(`There is no step into ${target}`);
    const rest = markup.slice(start);
    const ends = [rest.indexOf('id="step-', 1), rest.indexOf('</section>')].filter((at) => at > 0);
    return rest.slice(0, Math.min(...ends));
  }

  describe('48. what is missing before the next step', () => {
    beforeEach(() => {
      vi.mocked(getSeason).mockResolvedValue(settingsSeason({ state: 'draft', featured: false }));
      vi.mocked(readiness).mockImplementation((_client, _season, target) =>
        Promise.resolve(target === 'announced' ? WARNINGS.map((item) => ({ ...item })) : []),
      );
      vi.mocked(currentRevision).mockImplementation((_client, key) =>
        Promise.resolve(key === 'home' ? HOME_REVISION : null),
      );
    });

    test('48. it is grouped by code, each group a list under one heading, in the order of their first item', async () => {
      const { status, body } = await state();
      expect(status).toBe(200);
      const groups = groupsOf(stepOf(body, 'announced'), 5);
      expect(groups.map((group) => group.heading)).toEqual([
        t('season.item.name_untranslated'),
        t('season.item.block_untranslated'),
        t('season.item.resource_untagged'),
      ]);
      // A line for each thing its items are about: the name, the page of the two blocks, the two resources.
      expect(groups.map((group) => group.items.length)).toEqual([1, 1, 2]);
      expect(groups[0]?.items[0]).toContain(languageName(t, 'ro'));
      expect(groups[0]?.items[0]).toContain(languageName(t, 'es'));
    });

    test('48. a block without a title is named by its kind, and a resource without one by its id', async () => {
      const groups = groupsOf(stepOf((await state()).body, 'announced'), 5);
      const blocks = groups.find((group) => group.heading === t('season.item.block_untranslated'));
      expect(blocks?.items[0]).toContain('Example facts');
      expect(blocks?.items[0]).not.toContain(BLOCK_TITLED);
      expect(blocks?.items[0]).toContain(t('content.type.story'));
      expect(blocks?.items[0]).not.toContain(BLOCK_UNTITLED);
      const resources = groups.find(
        (group) => group.heading === t('season.item.resource_untagged'),
      );
      expect(resources?.items[1]).toContain(RESOURCE_UNTITLED);
      expect(textOf((await state('/season/state?lang=ro')).body)).toContain('Fapte exemplu');
    });

    test('48. the step forward is the one primary button; archiving is secondary', async () => {
      const { body } = await state();
      expect(buttonsOf(stepOf(body, 'announced'))).toEqual([
        { primary: true, label: t('season.button.announced') },
      ]);
      expect(buttonsOf(stepOf(body, 'archived'))).toEqual([
        { primary: false, label: t('season.button.archived') },
      ]);
      expect(body.match(/\bclass="[^"]*\brw-btn--primary\b/g) ?? []).toHaveLength(1);
    });
  });

  test('8. beside the next step stands whether its day has come and the season moves by itself', async () => {
    const lines = [t('season.due.pending'), t('season.due.off')];
    const said = async (asked: Asked = {}): Promise<string[]> => {
      const text = textOf(stepOf((await state('/season/state', asked)).body, 'in_mission'));
      return lines.filter((line) => text.includes(line));
    };
    expect(await said()).toEqual([]);
    expect(await said({ due: 'in_mission' })).toEqual([lines[0]]);
    vi.mocked(getSeason).mockResolvedValue(settingsSeason({ autoAdvance: false }));
    expect(await said({ due: 'in_mission' })).toEqual([lines[1]]);
    // What holds it is listed under the step, so nothing says that it moves soon.
    vi.mocked(getSeason).mockResolvedValue(settingsSeason());
    vi.mocked(readiness).mockResolvedValue([
      { code: 'cost_missing', weight: 'blocking', region: 'elsewhere' },
    ]);
    expect(await said({ due: 'in_mission' })).toEqual([]);
  });

  test('a new season from this one and its thanks are reached from here', async () => {
    const { body } = await state();
    expect(body).toContain(`href="/admin/seasons/new?from=${SEASON_ID}"`);
    expect(body).toContain('href="/season/thanks"');
  });
});

describe('who may know their team, and when (docs/slices/P1-24.md, section 2.1)', () => {
  const radio = (markup: string, name: string, value: string): Map<string, string> => {
    const found = tags(markup, 'input').find(
      (each) => each.attributes.get('name') === name && each.attributes.get('value') === value,
    );
    if (found === undefined) throw new Error(`No choice ${name} ${value}`);
    return found.attributes;
  };
  const choose = (body: Record<string, string>, asked: Asked = {}): Promise<Drawn> =>
    knows({
      ...asked,
      body: {
        season: SEASON_ID,
        version: '4',
        participants: 'secret',
        leaders: 'with_all',
        ...body,
      },
    });

  test('two choices, drawn as they stand, and a way to the sheet that opens the teams', async () => {
    vi.mocked(readOpening).mockResolvedValue(openingOf({ now: NOW, leaders: 'before' }));
    const { status, body } = await knows();
    expect(status).toBe(200);
    const checked = tags(body, 'input')
      .filter((each) => each.attributes.get('type') === 'radio' && each.attributes.has('checked'))
      .map((each) => each.attributes.get('value'));
    expect(checked).toEqual(['secret', 'before']);
    expect(textOf(mainOf(body))).toContain('A secret until you open it');
    expect(body).toMatch(/href="\/teams\?[^"]*">\s*Open the teams/);
  });

  test('the leaders alone are chosen without a question', async () => {
    const { to } = await choose({ leaders: 'placed' });
    expect(to).toBe('/season/teams?done=knows');
    expect(vi.mocked(chooseWhoKnows).mock.calls[0]?.[1]).toEqual({
      season: SEASON_ID,
      participants: 'secret',
      leaders: 'placed',
      version: 4,
    });
    expect(roleText((await open(KnowsPage, to ?? '')).body, 'status')).toContain('Saved.');
  });

  test('before the participants are told as soon as they are placed, the page says how many that is, and asks', async () => {
    const { status, to, body } = await choose({ participants: 'placed' });
    expect([status, to]).toEqual([200, undefined]);
    expect(chooseWhoKnows).not.toHaveBeenCalled();
    expect(textOf(body)).toContain('38 people are placed and know their team at once.');
    expect(textOf(body)).toContain('Once somebody knows, it cannot be a secret again.');

    const refused = await choose({ participants: 'placed', confirm: 'no' });
    expect(refused.to).toBeUndefined();
    expect(radio(refused.body, 'participants', 'secret').has('checked')).toBe(true);
    expect(chooseWhoKnows).not.toHaveBeenCalled();

    const form = formsOf(body).find(
      (each) => each.inputs.get('participants')?.get('type') === 'hidden',
    );
    const answered = Object.fromEntries(
      [...(form?.inputs ?? [])].map(([name, input]) => [name, input.get('value') ?? '']),
    );
    expect(form?.markup).toMatch(/<button\b[^>]*name="confirm"[^>]*value="yes"/);
    const saved = await choose({ ...answered, confirm: 'yes' });
    expect(saved.to).toBe('/season/teams?done=knows');
    expect(vi.mocked(chooseWhoKnows).mock.calls[0]?.[1]).toMatchObject({ participants: 'placed' });
  });

  test('the count is of this moment: nobody placed yet is said too', async () => {
    vi.mocked(readOpening).mockResolvedValue(openingOf({ now: NOW, people: 0 }));
    expect(textOf((await choose({ participants: 'placed' })).body)).toContain(
      'Nobody is placed yet.',
    );
  });

  test('once somebody knows, the choice of a secret is closed, with one sentence that says why', async () => {
    vi.mocked(readOpening).mockResolvedValue(
      openingOf({ now: NOW, participants: 'placed', leaders: 'placed', told: 38 }),
    );
    const { body } = await knows();
    expect(radio(body, 'participants', 'secret').has('disabled')).toBe(true);
    expect(radio(body, 'participants', 'placed').has('checked')).toBe(true);
    expect(textOf(mainOf(body)).split(t('season.knows.closed'))).toHaveLength(2);

    vi.mocked(readOpening).mockResolvedValue(
      openingOf({ now: NOW, participants: 'placed', told: 0 }),
    );
    const free = await knows();
    expect(radio(free.body, 'participants', 'secret').has('disabled')).toBe(false);
    expect(textOf(free.body)).not.toContain(t('season.knows.closed'));
  });

  test('the refusals of the store are said over the choices, with their status', async () => {
    vi.mocked(chooseWhoKnows).mockRejectedValue(new TeamError('known'));
    vi.mocked(readOpening).mockResolvedValue(
      openingOf({ now: NOW, participants: 'placed', told: 1 }),
    );
    const known = await choose({});
    expect(known.status).toBe(409);
    expect(roleText(known.body, 'alert')).toBe(t('teams.refused.known'));
    vi.mocked(chooseWhoKnows).mockRejectedValue(new TeamError('stale'));
    const stale = await choose({ leaders: 'placed' });
    expect(stale.status).toBe(409);
    expect(roleText(stale.body, 'alert')).toBe(t('teams.refused.stale'));
    expect((await choose({ leaders: 'everybody' })).status).toBe(422);
  });

  test('it belongs to whoever arranges the teams or changes the season, for that season alone', async () => {
    const theirs = await knows({ as: COORDINATOR });
    expect(theirs.status).toBe(200);
    for (const persona of ['editor', 'treasurer of the organisation', 'team leader of team A']) {
      const asked = { as: { persona, given: 'Dora', family: 'Exemplu' } };
      const { status, body } = await knows(asked);
      expect(status, persona).toBe(403);
      expect(body, persona).not.toContain('name="participants"');
      expect((await choose({ leaders: 'placed' }, asked)).status, persona).toBe(404);
    }
    const foreign = await choose({ leaders: 'placed', season: NEXT_YEAR.id }, { as: COORDINATOR });
    expect(foreign.status).toBe(404);
    expect(chooseWhoKnows).not.toHaveBeenCalled();
  });

  test('an archived season is read alone', async () => {
    vi.mocked(getSeason).mockResolvedValue(settingsSeason({ state: 'archived' }));
    const { body } = await knows();
    expect(textOf(mainOf(body))).toContain(t('season.knows.archived'));
    expect(body).not.toMatch(/<button[^>]*type="submit"[^>]*class="sd-save-main"/);
  });
});

describe('the addresses of before lead on in one step', () => {
  test.each<[string, Page, string, string]>([
    ['the list of the seasons', ListPage, '/admin/seasons', '/season'],
    ['what was said on it', ListPage, '/admin/seasons?done=create', '/season?done=create'],
    ['the page of a season', SeasonPosts, POSTS, '/season'],
    ['its ages', SeasonPosts, `${POSTS}?open=ages`, '/season?open=ages'],
    ['its words', SeasonPosts, `${POSTS}?open=words`, '/season/website?open=words'],
    ['its hero', SeasonPosts, `${POSTS}?done=hero.use`, '/season/website?done=hero.use'],
    ['its state', StatePosts, `${POSTS}/state?done=state`, '/season/state?done=state'],
    ['its thanks', ThanksPosts, `${POSTS}/thanks`, '/season/thanks'],
    ['its clone', ClonePosts, `${POSTS}/clone`, `/admin/seasons/new?from=${SEASON_ID}`],
  ])('%s', async (_, page, path, to) => {
    expect((await open(page, path)).to).toBe(to);
  });

  test('of a season that is not in hand they name it', async () => {
    const seasons = [
      { ...NEXT_YEAR, featured: true },
      { ...FRAME_SEASON, featured: false },
    ];
    expect((await open(SeasonPosts, POSTS, { seasons })).to).toBe(`/season?season=${SEASON_ID}`);
  });

  // A link made up with another season behind the path opened the settings of that one.
  test('the season of the path stands, whatever another parameter names', async () => {
    const seasons = [
      { ...FRAME_SEASON, featured: true },
      { ...NEXT_YEAR, featured: false },
    ];
    for (const [page, path] of [
      [SeasonPosts, POSTS],
      [StatePosts, `${POSTS}/state`],
      [ThanksPosts, `${POSTS}/thanks`],
    ] as const) {
      const { to } = await open(page, `${path}?season=${NEXT_YEAR.id}&done=state`, { seasons });
      expect(to, path).toMatch(/\?done=state$/);
      expect(to, path).not.toContain(NEXT_YEAR.id);
    }
  });

  test('of a season that is not there they answer 404', async () => {
    vi.mocked(getSeason).mockResolvedValue(null);
    const { status, to } = await open(SeasonPosts, POSTS, { seasons: [NEXT_YEAR] });
    expect([status, to]).toEqual([404, undefined]);
  });
});

describe('a new season', () => {
  test('starts empty or from an earlier one, each a link', async () => {
    const { body } = await open(NewPage, '/admin/seasons/new');
    const start = body.indexOf('class="sd-start"');
    const links = [
      ...body.slice(start, body.indexOf('</nav>', start)).matchAll(/href="([^"]*)"([^>]*)>/g),
    ].map((match) => [match[1], (match[2] ?? '').includes('aria-current')]);
    expect(links[0]).toEqual(['/admin/seasons/new', true]);
    expect(links.map(([href]) => href)).toContain(`/admin/seasons/new?from=${SEASON_ID}`);
  });

  test('from an earlier one its form posts to the clone of that season', async () => {
    const { status, body } = await open(NewPage, `/admin/seasons/new?from=${SEASON_ID}`);
    expect(status).toBe(200);
    const actions = formsOf(mainOf(body)).map((form) => form.attributes.get('action'));
    expect(actions).toEqual([`${POSTS}/clone`]);
  });
});

describe("26. a page answered 500 draws the frame's sentence in the page's language", () => {
  test('26. a section whose read fails says so in Spanish, and nothing of the failure', async () => {
    vi.mocked(getSeason).mockRejectedValue(new Error('example failure at db.example.org'));
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    let drawn: Drawn;
    try {
      drawn = await open(DatesPage, '/season?lang=es');
    } finally {
      write.mockRestore();
    }
    expect(drawn.status).toBe(500);
    const es = translator('es');
    const text = textOf(drawn.body);
    expect(text).toContain(es('error.server.title'));
    expect(text).toContain(es('error.server.text'));
    expect(text).not.toContain('example failure');
  });
});
