// Home's opening, which belongs to a season and is written in Website (docs/slices/P1-22.md, 3.8, "Home's opening", and
// section 7, question 3): its words in each state, its picture and the picture's description, read at
// `/website/home?part=opening` and posted to `/admin/pages/home/opening` under `content.manage`. It holds what the tests
// of the season's settings held of these fields (docs/slices/P1-01.md, part 2, rulings 27, 46 and 47) at the place they
// have now, and the guard of its own: an Editor writes this part of a season and nothing more of it. The store is stood
// in for and every value is invented; what the database lets through is held by
// packages/db/test/page-visits.integration.test.ts.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Block } from '@platform/content/blocks';
import { currentRevision, getDraft, listPages, type Revision } from '@platform/content/store';
import type * as Schedule from '@platform/content/schedule';
import { translator } from '@platform/i18n';
import { getAsset, type MediaAsset } from '@platform/media/assets';
import type * as Store from '@platform/season/store';
import {
  getSeason,
  listRegions,
  listSeasons,
  listWords,
  type SeasonWords,
  setHeroAsset,
  setWords,
  updateSeason,
} from '@platform/season/store';
import { findSecrets } from '@platform/season/teams/secret';

import { wordsMark } from '../src/components/page-editor/opening.ts';
import OpeningPosts from '../src/pages/admin/pages/[key]/opening.astro';
import EditorPage from '../src/pages/website/[key]/index.astro';
import type * as PersonOf from '../src/portal/person.ts';

import {
  decoded,
  describedBy,
  type Form,
  formsPosting,
  onlyForm,
  roleText,
  tags,
  textAreas,
  textOf,
} from './support/markup.ts';
import {
  NOW,
  REGIONS,
  SEASON_ID,
  settingsLocals,
  settingsSeason,
} from './support/season-settings-world.ts';
import { actorNamed, DIRECTOR, personOf, type Someone } from './support/shell-world.ts';

const who = vi.hoisted(() => ({ reads: {} }));
vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(who.reads),
}));
vi.mock('@platform/season/store', async (importOriginal) => ({
  ...(await importOriginal<typeof Store>()),
  getSeason: vi.fn(),
  listRegions: vi.fn(),
  listSeasons: vi.fn(),
  listWords: vi.fn(),
  listCosts: () => Promise.resolve([]),
  setWords: vi.fn(),
  setHeroAsset: vi.fn(),
  updateSeason: vi.fn(),
}));
vi.mock('@platform/season/teams/secret', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findSecrets: vi.fn(),
}));
vi.mock('@platform/media/assets', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAsset: vi.fn(),
}));
vi.mock('@platform/content/store', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  currentRevision: vi.fn(),
  getDraft: vi.fn(),
  listPages: vi.fn(),
}));
vi.mock('@platform/content/schedule', async (importOriginal) => ({
  ...(await importOriginal<typeof Schedule>()),
  readSchedule: () => Promise.resolve(null),
}));

const APP_ORIGIN = 'https://app.example.org';
const POSTS = '/admin/pages/home/opening';
const HERO_ID = '5eed0006-0000-4000-8000-0000000000c1';
const EDITOR: Someone = { persona: 'editor', given: 'Dora', family: 'Exemplu' };
const t = translator('en');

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
  variants: [{ format: 'webp', width: 640, height: 400, bytes: 30_000 }],
  publicName: null,
  visibility: 'private',
  uploadedBy: actorNamed(DIRECTOR.persona).person,
  createdAt: new Date('2026-11-01T10:00:00Z'),
  processedAt: new Date('2026-11-01T10:01:00Z'),
  publishedAt: null,
};

const HOME: Revision = {
  id: '5eed0098-0000-4000-8000-0000000000d1',
  pageKey: 'home',
  number: 1,
  status: 'published',
  version: 1,
  blocks: [
    { key: 'bexamplehr1', type: 'hero', headline: { en: 'Example headline' } } satisfies Block,
  ],
  leftOut: [],
  createdAt: new Date('2026-11-01T09:00:00Z'),
  updatedAt: new Date('2026-11-01T09:00:00Z'),
  publishedAt: new Date('2026-11-01T09:00:00Z'),
};

const words = (state: SeasonWords['state'], en: string): SeasonWords =>
  ({
    state,
    headline: { en, ro: `${en} ro` },
    sentence: null,
    updatedAt: new Date('2027-05-02T10:00:00Z'),
  }) as SeasonWords;
const PREPARATION = words('preparation', 'Example: we are getting ready');
const ANNOUNCED = words('announced', 'Example camps are coming');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.clearAllMocks();
  const season = settingsSeason({ hero: { asset: HERO_ID, alt: null } });
  vi.mocked(listSeasons).mockResolvedValue([season]);
  vi.mocked(getSeason).mockResolvedValue(season);
  vi.mocked(listRegions).mockResolvedValue(REGIONS);
  vi.mocked(listWords).mockResolvedValue([ANNOUNCED, PREPARATION]);
  vi.mocked(getAsset).mockResolvedValue(HERO);
  vi.mocked(findSecrets).mockResolvedValue([]);
  vi.mocked(getDraft).mockResolvedValue(null);
  vi.mocked(currentRevision).mockResolvedValue(HOME);
  vi.mocked(listPages).mockResolvedValue([
    { key: 'home', draft: null, current: { number: 1, publishedAt: HOME.publishedAt } },
  ] as unknown as Awaited<ReturnType<typeof listPages>>);
  for (const write of [setWords, setHeroAsset, updateSeason]) {
    vi.mocked(write).mockResolvedValue({ version: 8 } as never);
  }
});

afterEach(() => {
  vi.useRealTimers();
});

interface Drawn {
  status: number;
  body: string;
  to: string | undefined;
  /** The permission each transaction was opened with. */
  purposes: string[];
}

interface Asked {
  as?: Someone;
  body?: Record<string, string> | URLSearchParams;
  key?: string;
}

/** The answer of the editor at `path`, or of the address the opening posts to. */
async function open(
  path: string,
  { as = DIRECTOR, body, key = 'home' }: Asked = {},
): Promise<Drawn> {
  who.reads = personOf(as);
  const base = settingsLocals(as);
  const purposes: string[] = [];
  const services = base.services;
  const locals: App.Locals = {
    ...base,
    services: () => {
      const given = services();
      const { pool } = given as unknown as {
        pool: { query: (text: unknown) => Promise<unknown>; connect: () => Promise<object> };
      };
      const query = (text: unknown, values?: unknown[]): Promise<unknown> => {
        for (const value of values ?? []) {
          if (value === 'content.manage' || value === 'seasons.manage') purposes.push(value);
        }
        return pool.query(text);
      };
      const connect = (): Promise<object> => Promise.resolve({ query, release: () => undefined });
      return { ...given, pool: { query, connect } } as unknown as ReturnType<typeof services>;
    },
  };
  const url = new URL(path, APP_ORIGIN);
  const text = body === undefined ? undefined : new URLSearchParams(body).toString();
  const request =
    text === undefined
      ? new Request(url)
      : new Request(url, {
          method: 'POST',
          body: text,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(Buffer.byteLength(text, 'utf8')),
            origin: APP_ORIGIN,
          },
        });
  const container = await AstroContainer.create();
  const page = path.startsWith('/website') ? EditorPage : OpeningPosts;
  const response = await container.renderToResponse(page, {
    request,
    params: { key },
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), to: locals.seeOther, purposes };
}

const read = (more = '', asked: Asked = {}): Promise<Drawn> =>
  open(`/website/home?part=opening${more}`, asked);
const post = (body: Record<string, string>, asked: Asked = {}): Promise<Drawn> =>
  open(`${POSTS}?part=opening&state=${body['state'] ?? 'preparation'}&season=${SEASON_ID}`, {
    ...asked,
    body: { expected: '7', ...body },
  });

/** Everything a form posts, its fields as they were drawn. */
function bodyOf(form: Form, changes: Record<string, string> = {}): URLSearchParams {
  const body = new URLSearchParams();
  for (const [name, input] of form.inputs) body.set(name, input.get('value') ?? '');
  for (const [name, area] of textAreas(form.markup)) body.set(name, area.text);
  for (const [name, value] of Object.entries(changes)) body.set(name, value);
  return body;
}

const WORDS = {
  action: 'words.set',
  state: 'announced',
  base: wordsMark(ANNOUNCED),
  'headline.en': 'Example camps are near',
  'headline.ro': '',
  'headline.es': '',
  'sentence.en': '',
  'sentence.ro': '',
  'sentence.es': '',
};

describe('the opening is written for each state of the season', () => {
  test('every state stands in the list, the one visitors see now is marked and opened', async () => {
    const { status, body } = await read();
    expect(status).toBe(200);
    const states = /<nav\b[^>]*class="wb-states"[^>]*>([\s\S]*?)<\/nav>/.exec(body)?.[1] ?? '';
    const links = [...states.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)];
    expect(
      links.map((link) => textOf(/<strong>([\s\S]*?)<\/strong>/.exec(link[2] ?? '')?.[1] ?? '')),
    ).toEqual(
      (
        ['announced', 'registration_open', 'preparation', 'in_mission', 'thanks', 'none'] as const
      ).map((state) => t(`website.state.${state}`)),
    );
    const current = links.filter((link) => (link[1] ?? '').includes('aria-current="true"'));
    expect(current.map((link) => textOf(link[2] ?? ''))).toEqual([
      `${t('website.state.preparation')} ${t('website.opening.now')}`,
    ]);
    const form = onlyForm(body, 'words.set');
    expect(form.inputs.get('headline.en')?.get('value')).toBe('Example: we are getting ready');
    expect(form.inputs.get('headline.ro')?.get('value')).toBe('Example: we are getting ready ro');
  });

  test('words visitors read at once are saved by their button, and not as they are typed', async () => {
    for (const [more, label] of [
      ['', 'website.opening.save'],
      ['&state=announced', 'content.button.save'],
    ] as const) {
      const form = onlyForm((await read(more)).body, 'words.set');
      expect(form.attributes.get('data-typing'), more).toBe('');
      expect(textOf(/<button\b[^>]*>([\s\S]*?)<\/button>/.exec(form.markup)?.[1] ?? '')).toBe(
        t(label),
      );
    }
  });

  test('47. the sentence and the description are text areas, and each line break becomes one space', async () => {
    const { body } = await read();
    expect(textAreas(onlyForm(body, 'words.set').markup).has('sentence.en')).toBe(true);
    expect(textAreas(onlyForm(body, 'hero.alt').markup).has('hero_alt.en')).toBe(true);
    const saved = await post({
      ...WORDS,
      'sentence.en': 'Registration opens soon.\r\nBring a friend.\nCome\rearly.',
    });
    expect(new URL(saved.to ?? '', APP_ORIGIN).searchParams.get('done')).toBe('words.set');
    expect(vi.mocked(setWords).mock.calls[0]?.[1]).toMatchObject({
      state: 'announced',
      sentence: { en: 'Registration opens soon. Bring a friend. Come early.' },
    });
  });

  test('47. any other control character is refused beside the field, the text kept', async () => {
    const { status, body } = await post({ ...WORDS, 'sentence.en': 'Registration\topens soon.' });
    expect(status).toBe(422);
    expect(setWords).not.toHaveBeenCalled();
    const form = onlyForm(body, 'words.set');
    expect(form.inputs.get('state')?.get('value')).toBe('announced');
    expect(form.attributes.has('data-unsaved')).toBe(true);
    const sentence = textAreas(form.markup).get('sentence.en');
    expect(sentence?.text).toBe('Registration\topens soon.');
    expect(sentence?.attributes.get('aria-invalid')).toBe('true');
    expect(describedBy(body, sentence?.attributes)).toContain(t('season.fault.control_character'));
  });
});

describe('an Editor writes this part of a season and nothing more of it', () => {
  test('words are saved under the permission of whoever writes them', async () => {
    for (const [as, permission] of [
      [DIRECTOR, 'seasons.manage'],
      [EDITOR, 'content.manage'],
    ] as const) {
      vi.mocked(setWords).mockClear();
      const { to, purposes } = await post(WORDS, { as });
      expect(new URL(to ?? '', APP_ORIGIN).pathname, as.persona).toBe('/website/home');
      expect(setWords, as.persona).toHaveBeenCalledTimes(1);
      expect(purposes.at(-1), as.persona).toBe(permission);
    }
  });

  test('every other act of a season is none of this page’s, for an Editor and for whoever may do it elsewhere', async () => {
    for (const as of [EDITOR, DIRECTOR]) {
      for (const action of [
        'settings.save',
        'identity.save',
        'feature',
        'cost.set',
        'cost.remove',
        'contact.add',
        'words.remove',
        'state',
        'clone',
      ]) {
        const { status, to } = await post(
          { action, 'name.en': 'Example', featured: 'false' },
          { as },
        );
        expect([action, to], as.persona).toEqual([action, undefined]);
        expect(status, `${as.persona}: ${action}`).toBeGreaterThanOrEqual(400);
      }
    }
    for (const write of [setWords, setHeroAsset, updateSeason])
      expect(write).not.toHaveBeenCalled();
  });

  test('a season visitors were not told of is written by whoever prepares it, and is not there for an Editor', async () => {
    vi.mocked(listSeasons).mockResolvedValue([settingsSeason({ state: 'draft', featured: false })]);
    const editor = await post(WORDS, { as: EDITOR });
    expect([editor.status, editor.to]).toEqual([404, undefined]);
    expect(setWords).not.toHaveBeenCalled();
    const named = await read(`&season=${SEASON_ID}`, { as: EDITOR });
    expect(named.body).not.toContain('wb-states');
    expect(formsPosting(named.body, 'words.set')).toEqual([]);
    expect((await post(WORDS)).to).toBeDefined();
    expect(setWords).toHaveBeenCalledTimes(1);
  });

  test('between two seasons the page has an opening of its own, and no season is written', async () => {
    for (const seasons of [[], [settingsSeason({ state: 'archived', featured: false })]]) {
      vi.mocked(listSeasons).mockResolvedValue(seasons);
      for (const as of [EDITOR, DIRECTOR]) {
        const { status, body } = await read('', { as });
        expect(status, as.persona).toBe(200);
        expect(formsPosting(body, 'words.set'), as.persona).toEqual([]);
        expect(formsPosting(body, 'hero.remove'), as.persona).toEqual([]);
      }
      expect((await post(WORDS, { as: EDITOR })).status).toBe(404);
    }
    expect(setWords).not.toHaveBeenCalled();
  });

  test('another season than the one that was drawn is never written in its place', async () => {
    const other = '5eed0001-0000-4000-8000-0000000000ff';
    const { status, to } = await open(`${POSTS}?season=${other}`, {
      body: { expected: '7', ...WORDS },
    });
    expect([status, to]).toEqual([404, undefined]);
    expect(setWords).not.toHaveBeenCalled();
  });

  test('only Home has an opening', async () => {
    const { status } = await open('/admin/pages/about/opening', {
      key: 'about',
      body: { expected: '7', ...WORDS },
    });
    expect(status).toBe(404);
    expect(setWords).not.toHaveBeenCalled();
  });
});

describe('two who write the words of one state', () => {
  test('words nobody else touched are saved whatever else of the season was changed', async () => {
    vi.mocked(listSeasons).mockResolvedValue([settingsSeason({ version: 12 })]);
    // Somebody saved another state after the season was read and before it was held: its version is read again then.
    vi.mocked(getSeason).mockResolvedValue(settingsSeason({ version: 13 }));
    expect((await post(WORDS)).to).toBeDefined();
    expect(vi.mocked(getSeason).mock.lastCall?.[2]).toEqual({ lock: true });
    expect(vi.mocked(setWords).mock.calls[0]?.[1]).toMatchObject({ expected: 13 });
  });

  test('the same words changed by both: 409, both are shown, and one is chosen', async () => {
    vi.mocked(listWords).mockResolvedValue([words('announced', 'Example words of someone else')]);
    const { status, to, body } = await post(WORDS);
    expect([status, to]).toEqual([409, undefined]);
    expect(setWords).not.toHaveBeenCalled();
    const alert = roleText(body, 'alert');
    expect(alert).toContain('Example camps are near');
    expect(alert).toContain('Example words of someone else');
    const keeps = onlyForm(body, 'words.set');
    const action = decoded(keeps.attributes.get('action') ?? '');
    expect((await open(action, { body: bodyOf(keeps) })).to).toBeDefined();
    expect(vi.mocked(setWords).mock.calls[0]?.[1]).toMatchObject({
      headline: { en: 'Example camps are near' },
    });
  });
});

describe('words that name a village still a secret, which visitors would read as soon as they are saved', () => {
  const VILLAGE = { kind: 'place', name: 'Example Hill', written: ['Example Hill'] } as const;
  const NAMED = { ...WORDS, 'headline.en': 'We go to Example Hill' };
  const names = (_client: unknown, _season: unknown, texts: Parameters<typeof findSecrets>[2]) =>
    Promise.resolve(texts.some((text) => text?.includes(VILLAGE.name)) ? [VILLAGE] : []);

  test('are asked about before they are saved, whoever writes them', async () => {
    vi.mocked(findSecrets).mockImplementation(names);
    for (const as of [EDITOR, DIRECTOR]) {
      const { to, body, purposes } = await post(NAMED, { as });
      expect(to, as.persona).toBeUndefined();
      expect(setWords, as.persona).not.toHaveBeenCalled();
      // The names are given to whoever edits the pages, and under no other permission.
      expect(new Set(purposes.slice(0, 1)), as.persona).toEqual(new Set(['content.manage']));
      const question = body.slice(body.indexOf('<dialog class="pk-question" open'));
      expect(textOf(question)).toContain(t('secretWords.title.place', { names: 'Example Hill' }));
      expect(textOf(question)).toContain(t('secretWords.readers.public'));
    }
  });

  test('are saved by "yes", and by "no" are in the field again as they were typed', async () => {
    vi.mocked(findSecrets).mockImplementation(names);
    const asked = formsPosting((await post(NAMED)).body, 'words.set').find((form) =>
      form.markup.includes('name="confirm"'),
    );
    if (asked === undefined) throw new Error('Nothing was asked');
    const action = decoded(asked.attributes.get('action') ?? '');

    const no = await open(action, { body: bodyOf(asked, { confirm: 'no' }) });
    expect([no.status, no.to]).toEqual([200, undefined]);
    expect(setWords).not.toHaveBeenCalled();
    const form = onlyForm(no.body, 'words.set');
    expect(form.inputs.get('headline.en')?.get('value')).toBe('We go to Example Hill');
    expect(form.attributes.has('data-unsaved')).toBe(true);

    expect((await open(action, { body: bodyOf(asked, { confirm: 'yes' }) })).to).toBeDefined();
    expect(vi.mocked(setWords).mock.calls[0]?.[1]).toMatchObject({
      state: 'announced',
      headline: { en: 'We go to Example Hill' },
    });
  });

  test('stand no less in what the picture shows', async () => {
    vi.mocked(findSecrets).mockImplementation(names);
    const alt = {
      'hero_alt.en': 'The church of Example Hill',
      'hero_alt.ro': '',
      'hero_alt.es': '',
    };
    expect((await post({ action: 'hero.alt', ...alt })).to).toBeUndefined();
    expect(setHeroAsset).not.toHaveBeenCalled();
  });

  test('are asked about once: not again while the words of this state name it already', async () => {
    vi.mocked(findSecrets).mockImplementation(names);
    const said = { headline: { en: 'We go to Example Hill' }, sentence: null };
    const stored = { state: 'announced', ...said } as const;
    vi.mocked(listWords).mockResolvedValue([stored]);
    const more = { ...NAMED, base: wordsMark(stored), 'sentence.en': 'Come along.' };
    expect((await post(more)).to).toBeDefined();
    // Words of another state are read at another time.
    vi.mocked(listWords).mockResolvedValue([{ state: 'thanks', ...said }]);
    expect((await post({ ...NAMED, base: wordsMark(undefined) })).to).toBeUndefined();
  });
});

describe('the picture of the opening', () => {
  test('46. decorative with a text is 422, the texts kept, nothing saved; each alone is saved', async () => {
    const texts = {
      'hero_alt.en': 'Example children playing',
      'hero_alt.ro': '',
      'hero_alt.es': 'Niños de ejemplo',
    };
    const { status, to, body } = await post({ action: 'hero.alt', decorative: 'yes', ...texts });
    expect([status, to]).toEqual([422, undefined]);
    expect(setHeroAsset).not.toHaveBeenCalled();
    const form = onlyForm(body, 'hero.alt');
    const box = form.inputs.get('decorative');
    expect(box?.has('checked')).toBe(true);
    expect(box?.get('aria-invalid')).toBe('true');
    expect(describedBy(body, box)).toContain(t('season.fault.both'));
    expect(textAreas(form.markup).get('hero_alt.en')?.text).toBe('Example children playing');
    expect(form.inputs.get('hero_alt.es')?.get('value')).toBe('Niños de ejemplo');

    const blank = { 'hero_alt.en': ' ', 'hero_alt.ro': '', 'hero_alt.es': '' };
    await post({ action: 'hero.alt', decorative: 'yes', ...blank });
    await post({ action: 'hero.alt', ...blank, 'hero_alt.en': 'Example\r\nchildren' });
    expect(vi.mocked(setHeroAsset).mock.calls.map(([, input]) => input.alt)).toEqual([
      null,
      { en: 'Example children', ro: '', es: '' },
    ]);
  });

  test('its removal is asked about, in a question that can only be answered', async () => {
    const { body } = await read();
    const forms = formsPosting(body, 'hero.remove');
    expect(forms).toHaveLength(1);
    expect(forms[0]?.markup).toContain('name="confirm"');
    const { to } = await post({ action: 'hero.remove', confirm: 'yes' });
    expect(new URL(to ?? '', APP_ORIGIN).searchParams.get('done')).toBe('hero.remove');
    expect(vi.mocked(setHeroAsset).mock.calls[0]?.[1]).toMatchObject({ asset: null });
  });

  const MINE = '5eed0006-0000-4000-8000-0000000000c2';
  const OTHERS = '5eed0006-0000-4000-8000-0000000000c3';
  const PENDING = '5eed0006-0000-4000-8000-0000000000c4';
  const PDF = '5eed0006-0000-4000-8000-0000000000c5';
  const ASSETS: Readonly<Record<string, MediaAsset>> = {
    [HERO_ID]: HERO,
    [MINE]: { ...HERO, id: MINE },
    [OTHERS]: { ...HERO, id: OTHERS, uploadedBy: '5eed0006-0000-4000-8000-0000000000f2' },
    [PENDING]: { ...HERO, id: PENDING, state: 'pending', variants: [], processedAt: null },
    [PDF]: { ...HERO, id: PDF, kind: 'pdf', contentType: 'application/pdf', variants: [] },
  };

  test("27. a picture that was uploaded is offered only when it is this person's own and ready", async () => {
    vi.mocked(getAsset).mockImplementation((_client, id) => Promise.resolve(ASSETS[id] ?? null));
    const offered = async (asset: string): Promise<(string | undefined)[]> =>
      formsPosting((await read(`&asset=${asset}`)).body, 'use')
        .filter((form) => tags(form.markup, 'button').length > 0)
        .map((form) => form.inputs.get('asset')?.get('value'));
    expect(await offered(MINE)).toEqual([MINE]);
    expect(await offered(OTHERS), "another person's picture").toEqual([]);
    expect(await offered(PENDING), 'a picture not ready').toEqual([]);
    expect(await offered(PDF), 'a file that is no image').toEqual([]);
    expect(await offered(HERO_ID), 'the one it already has').toEqual([]);
  });
});
