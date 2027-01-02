// The library of pictures of docs/slices/P1-22.md, 3.8 (repair 32), at its addresses of docs/slices/P1-23.md, section
// 4: the list at `/website/pictures`, a picture at `/website/pictures/[item]`, several published from one sheet, and the
// addresses under `/admin/gallery`, which lead on and take the posts. The pages are drawn with the container API and
// stand-ins of the store; what the store keeps is read in packages/db/test/rules-p2-09-showcase.integration.test.ts and
// in website-library.integration.test.ts. Every name, every word and every picture is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import { NotWithdrawnError, ShowcaseError } from '@platform/showcase/errors';
import {
  countGallery,
  type GalleryItem,
  gallerySeasons,
  getGalleryItem,
  listGallery,
  type PictureUse,
  pictureUses,
  saveGalleryItem,
} from '@platform/showcase/gallery';
import {
  type ChangeResult,
  publishGalleryItem,
  unpublishGalleryItem,
} from '@platform/showcase/pictures';

import { MOST_PUBLISHED, tickedOf } from '../src/components/showcase/actions.ts';
import { lostText, usesText } from '../src/components/showcase/uses.ts';
import OldPage from '../src/pages/admin/gallery/[item].astro';
import OldList from '../src/pages/admin/gallery/index.astro';
import Page from '../src/pages/website/pictures/[item].astro';
import List from '../src/pages/website/pictures/index.astro';
import { actsIn, drawWebsite as draw, stripOf } from './support/website-page.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/showcase/gallery', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    countGallery: vi.fn(),
    gallerySeasons: vi.fn(),
    getGalleryItem: vi.fn(),
    listGallery: vi.fn(),
    pictureUses: vi.fn(),
    saveGalleryItem: vi.fn(),
  };
});
vi.mock('@platform/showcase/pictures', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, publishGalleryItem: vi.fn(), unpublishGalleryItem: vi.fn() };
});
// The stores and the connection of a post: no file and no database stands behind a drawing.
vi.mock('../src/stores.ts', () => ({ appStores: () => ({}) }));
vi.mock('../src/upload.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    onConnection: (_pool: unknown, work: (client: unknown) => Promise<unknown>) => work({}),
  };
});

const t = translator('en');
const LIST = '/website/pictures';
const POST = '/admin/gallery';
const idOf = (n: number): string => `5eed0310-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SEASON = { id: idOf(900), name: { en: 'Summer Example' }, state: 'thanks' };
const ADDED = new Date('2026-05-16T10:00:00Z');

/** A picture that waits, ready and described, but for what `over` says of it. */
const picture = (n: number, over: Partial<GalleryItem> = {}): GalleryItem => ({
  id: idOf(n),
  source: 'upload',
  asset: { id: idOf(500 + n), state: 'ready', visibility: 'private', width: 1600, height: 1200 },
  alt: { en: `Example field ${String(n)}` },
  caption: null,
  season: null,
  post: null,
  consentAt: null,
  publishedAt: null,
  version: 3,
  createdAt: ADDED,
  ...over,
});
const READY = picture(1);
const WORDLESS = picture(2, { alt: null });
const PENDING = picture(3, { asset: { ...picture(3).asset, state: 'pending' } });
const ROMANIAN = picture(4, { alt: { ro: 'Un câmp' } });
const ON_SITE = picture(5, { publishedAt: ADDED, consentAt: ADDED });
const ALL = [READY, WORDLESS, PENDING, ROMANIAN];
const USES: PictureUse[] = [
  { kind: 'page', page: 'home' },
  { kind: 'season', season: SEASON.id, name: SEASON.name },
];

/** What an act that moves a picture between the stores left. */
const moved = (over: Partial<ChangeResult> = {}): ChangeResult => ({
  published: [],
  withdrawn: [],
  notWithdrawn: [],
  deleted: [],
  ...over,
});

/** What the database says of the words it is asked about: the places that are a secret, and the villages of the list. */
let places: { secret: string[]; listed: string[] } = { secret: [], listed: [] };

/** The statements of the two questions about names; any other finds nothing. */
function answerNames(text: string, values: unknown[] = []): { rows: unknown[]; rowCount: number } {
  const rows = text.includes('secret_names')
    ? places.secret.map((name) => ({ kind: 'place', name, written: [name] }))
    : text.includes('names_a_village')
      ? [
          {
            named: (values[0] as string[]).map((said) =>
              [...places.secret, ...places.listed].some((name) => said.includes(name)),
            ),
          },
        ]
      : [];
  return { rows, rowCount: rows.length };
}

/** Runs `work` and gives the lines it logged, each as it was written. */
async function logged(work: () => Promise<unknown>): Promise<Record<string, unknown>[]> {
  const lines: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    lines.push(String(chunk));
    return true;
  });
  try {
    await work();
  } finally {
    write.mockRestore();
  }
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

const box = (item: GalleryItem): readonly [string, string] => [
  'item',
  `${item.id}:${String(item.version)}`,
];

beforeEach(() => {
  vi.clearAllMocks();
  places = { secret: [], listed: [] };
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) =>
    work({
      query: (text: string, values?: unknown[]) => Promise.resolve(answerNames(text, values)),
    })) as unknown as typeof withContext);
  vi.mocked(countGallery).mockResolvedValue({ waiting: 4, published: 12, accounts: 2 });
  vi.mocked(listGallery).mockResolvedValue(ALL);
  vi.mocked(gallerySeasons).mockResolvedValue([SEASON]);
  vi.mocked(pictureUses).mockResolvedValue([]);
  vi.mocked(getGalleryItem).mockImplementation((_client, id) =>
    Promise.resolve([...ALL, ON_SITE].find((each) => each.id === id) ?? READY),
  );
  vi.mocked(saveGalleryItem).mockResolvedValue(4);
  vi.mocked(publishGalleryItem).mockResolvedValue(moved());
  vi.mocked(unpublishGalleryItem).mockResolvedValue(moved());
});

describe('/website/pictures', () => {
  test('is the one list of three views, and can tick only what is ready and described in English', async () => {
    const list = await draw(List, LIST);
    expect(list.status).toBe(200);
    expect(list.text).toContain('Not on the site 4 On the site 12 From our accounts 2');
    for (const item of ALL) expect(list.main).toContain(`href="${LIST}/${item.id}"`);
    const boxes = [...list.main.matchAll(/<input\b[^>]*name="item"[^>]*>/g)].map(([tag]) => tag);
    expect(boxes.map((tag) => /value="([^"]*)"/.exec(tag)?.[1])).toEqual([box(READY)[1]]);
    expect(boxes.join('')).not.toMatch(/\schecked\b/);
    expect(list.text).toContain(t('showcase.tile.noWords'));
    expect(list.text).toContain(t('showcase.tile.preparing'));
  });

  test('has no box on what is on the site, and keeps the view of the address', async () => {
    vi.mocked(listGallery).mockResolvedValue([ON_SITE]);
    const list = await draw(List, `${LIST}?view=published`);
    expect(vi.mocked(listGallery).mock.calls[0]?.[1]).toBe('published');
    expect(list.main).not.toContain('name="item"');
    await draw(List, `${LIST}?view=example`);
    expect(vi.mocked(listGallery).mock.calls[1]?.[1]).toBe('waiting');
  });

  test('takes several files at once, behind "Add" or at once where there is no picture yet', async () => {
    const closed = await draw(List, LIST);
    const form = (main: string): string =>
      /<form\b[^>]*data-add-pictures[^>]*>/.exec(main)?.[0] ?? '';
    expect(form(closed.main)).toMatch(/\shidden\b/);
    const open = await draw(List, `${LIST}?add=1`);
    expect(form(open.main)).not.toMatch(/\shidden\b/);
    expect(form(open.main)).toContain('action="/admin/gallery/upload"');
    expect(form(open.main)).toContain('enctype="multipart/form-data"');
    expect(open.main).toMatch(/<input\b[^>]*type="file"[^>]*\smultiple\b/);
    vi.mocked(countGallery).mockResolvedValue({ waiting: 0, published: 0, accounts: 0 });
    vi.mocked(listGallery).mockResolvedValue([]);
    const first = await draw(List, LIST);
    expect(form(first.main)).not.toMatch(/\shidden\b/);
    expect(first.text).toContain(t('showcase.adding.first'));
  });
});

describe('one picture', () => {
  test('names what is missing in each language, and where the picture is used', async () => {
    vi.mocked(getGalleryItem).mockResolvedValue(
      picture(1, { alt: { en: 'A field', ro: 'Un câmp' }, caption: { en: 'Before breakfast' } }),
    );
    vi.mocked(pictureUses).mockResolvedValue(USES);
    const page = await draw(Page, `${LIST}/${READY.id}`);
    expect(page.status).toBe(200);
    // English has both texts, Romanian wants its caption, Spanish both.
    expect(page.text).toMatch(/English Romanian 1 Spanish 2/);
    expect(page.text).toContain(t('showcase.none.es'));
    expect(page.text).toContain('Pictures to share, Summer Example');
  });

  test('asks for the consent of who is seen on it, and ticks nothing beforehand', async () => {
    const page = await draw(Page, `${LIST}/${READY.id}`);
    const tick = /<input\b[^>]*name="consent"[^>]*>/.exec(page.main)?.[0] ?? '';
    expect(tick).toContain('value="yes"');
    expect(tick).not.toMatch(/\schecked\b/);
    expect(page.main).toContain('name="consentAsked"');
    const shown = await draw(Page, `${LIST}/${ON_SITE.id}`);
    expect(shown.main).not.toContain('name="consentAsked"');
    expect(shown.text).toContain('Written down on 16 May');
  });

  test('on the site with no consent written down says so', async () => {
    vi.mocked(getGalleryItem).mockResolvedValue(picture(6, { publishedAt: ADDED }));
    const page = await draw(Page, `${LIST}/${idOf(6)}`);
    expect(page.text).toContain(t('showcase.agree.none'));
  });

  test('taken off the site has the way back, unless it has no consent: it would be refused', async () => {
    const undone = async (consentAt: Date | null): Promise<string[]> => {
      vi.mocked(getGalleryItem).mockResolvedValue(picture(6, { consentAt }));
      const page = await draw(Page, `${LIST}/${idOf(6)}?done=gallery.unpublish`);
      expect(page.text).toContain(t('showcase.done.unpublish'));
      return [...page.main.matchAll(/<input\b[^>]*name="action"[^>]*>/g)].map(([tag]) => tag);
    };
    expect((await undone(ADDED)).join('')).toContain('value="gallery.publish"');
    expect((await undone(null)).join('')).not.toContain('value="gallery.publish"');
  });

  test('is published only once it is ready; on the site it is taken off and cannot be deleted', async () => {
    const acts = (main: string): string[] => [...new Set(actsIn(main))].sort();
    const ready = await draw(Page, `${LIST}/${READY.id}`);
    expect(acts(ready.main)).toEqual(['gallery.delete', 'gallery.publish', 'gallery.save']);
    const pending = await draw(Page, `${LIST}/${PENDING.id}`);
    expect(acts(pending.main)).toEqual(['gallery.delete', 'gallery.save']);
    expect(stripOf(pending)).toContain(t('showcase.tile.preparing'));
    const shown = await draw(Page, `${LIST}/${ON_SITE.id}`);
    expect(acts(shown.main)).toEqual(['gallery.save', 'gallery.unpublish']);
  });

  test('taken off while its public copy stayed can be taken off again; one a page uses has its copy by right', async () => {
    const left = picture(7, { asset: { ...picture(7).asset, visibility: 'public' } });
    vi.mocked(getGalleryItem).mockResolvedValue(left);
    const page = await draw(Page, `${LIST}/${left.id}`);
    expect(actsIn(page.main)).toContain('gallery.unpublish');
    vi.mocked(pictureUses).mockResolvedValue(USES);
    const used = await draw(Page, `${LIST}/${left.id}`);
    expect(actsIn(used.main)).not.toContain('gallery.unpublish');
  });

  test('that is not there, or is no id, is not found', async () => {
    vi.mocked(getGalleryItem).mockRejectedValue(new ShowcaseError('not_found'));
    expect((await draw(Page, `${LIST}/${idOf(9)}`)).status).toBe(404);
    expect((await draw(Page, `${LIST}/example`)).status).toBe(404);
  });
});

describe('the addresses of before', () => {
  test('lead on in one step, each to its place, with the view they name', async () => {
    expect((await draw(OldList, POST)).to).toBe(LIST);
    expect((await draw(OldList, `${POST}?view=published&lang=es`)).to).toBe(
      `${LIST}?view=published&lang=es`,
    );
    expect((await draw(OldPage, `${POST}/${READY.id}`)).to).toBe(`${LIST}/${READY.id}`);
    expect((await draw(OldPage, `${POST}/example`)).status).toBe(404);
  });
});

describe('several published together', () => {
  const publish = ['action', 'pictures.publish'] as const;
  const press = (...fields: (readonly [string, string])[]) =>
    draw(OldList, POST, { fields: [publish, ...fields] });

  test('the first press asks, with the word of who is seen on them not ticked, and publishes nothing', async () => {
    const sheet = await press(box(READY), box(ROMANIAN));
    expect(sheet.status).toBe(200);
    expect(sheet.text).toContain('Publish 2 pictures?');
    expect(sheet.text).toContain(t('showcase.agreed.pictures'));
    const tick = /<input\b[^>]*name="consent"[^>]*>/.exec(sheet.main)?.[0] ?? '';
    expect(tick).toMatch(/\srequired\b/);
    expect(tick).not.toMatch(/\schecked\b/);
    expect(saveGalleryItem).not.toHaveBeenCalled();
    expect(publishGalleryItem).not.toHaveBeenCalled();
  });

  test('without that word nothing is published, and the sheet says what is missing', async () => {
    const sheet = await press(box(READY), ['confirm', 'yes']);
    expect(sheet.status).toBe(422);
    expect(sheet.text).toContain(t('showcase.fault.consent'));
    expect(saveGalleryItem).not.toHaveBeenCalled();
    expect(publishGalleryItem).not.toHaveBeenCalled();
  });

  test('with it each keeps the consent and goes on the site; one that is refused is counted and stops none', async () => {
    vi.mocked(saveGalleryItem).mockRejectedValueOnce(new ShowcaseError('stale'));
    const { to } = await press(
      box(READY),
      box(ROMANIAN),
      box(WORDLESS),
      ['confirm', 'yes'],
      ['consent', 'yes'],
    );
    expect(to).toBe(`${LIST}?done=pictures.publish&count=2&left=1`);
    expect(vi.mocked(saveGalleryItem).mock.calls.map(([, { values }]) => values)).toEqual(
      Array.from({ length: 3 }, () => ({ consent: true })),
    );
    expect(
      vi.mocked(publishGalleryItem).mock.calls.map(([{ id, expected }]) => [id, expected]),
    ).toEqual([
      [ROMANIAN.id, 4],
      [WORDLESS.id, 4],
    ]);
  });

  test('one that somebody put on the site meanwhile is not told as left out', async () => {
    vi.mocked(saveGalleryItem).mockRejectedValue(new ShowcaseError('stale'));
    vi.mocked(getGalleryItem).mockImplementation((_client, id) =>
      id === WORDLESS.id
        ? Promise.reject(new ShowcaseError('not_found'))
        : Promise.resolve(id === READY.id ? { ...READY, publishedAt: ADDED } : ROMANIAN),
    );
    const { to } = await press(
      box(READY),
      box(ROMANIAN),
      box(WORDLESS),
      ['confirm', 'yes'],
      ['consent', 'yes'],
    );
    expect(to).toBe(`${LIST}?done=pictures.publish&count=1&left=2`);
    expect(publishGalleryItem).not.toHaveBeenCalled();
  });

  test('one whose words name a village is left for its own page, which asks, and no consent is kept with it', async () => {
    places.listed = ['Example Hollow'];
    vi.mocked(getGalleryItem).mockImplementation((_client, id) =>
      Promise.resolve(
        id === READY.id ? { ...READY, caption: { en: 'Ana in Example Hollow' } } : ROMANIAN,
      ),
    );
    const { to } = await press(box(READY), box(ROMANIAN), ['confirm', 'yes'], ['consent', 'yes']);
    expect(to).toBe(`${LIST}?done=pictures.publish&count=1&left=1`);
    expect(vi.mocked(saveGalleryItem).mock.calls.map(([, { id }]) => id)).toEqual([ROMANIAN.id]);
    expect(vi.mocked(publishGalleryItem).mock.calls.map(([{ id }]) => id)).toEqual([ROMANIAN.id]);
  });

  test('the way back keeps the boxes ticked', async () => {
    const list = await press(box(READY), ['confirm', 'no']);
    expect(list.main).not.toContain('Publish 1 picture?');
    expect(/<input\b[^>]*name="item"[^>]*>/.exec(list.main)?.[0]).toMatch(/\schecked\b/);
  });

  test('takes no more than one post carries, and none that is out of form', async () => {
    const many = Array.from({ length: MOST_PUBLISHED + 1 }, (_, n) => box(picture(100 + n)));
    const refused = await press(...many, ['confirm', 'yes'], ['consent', 'yes']);
    expect(refused.status).toBe(422);
    expect(refused.text).toContain('At most 30 at once.');
    expect(publishGalleryItem).not.toHaveBeenCalled();
    const form = new URLSearchParams([
      ['item', `${READY.id}:3`],
      ['item', `${READY.id}:3`],
      ['item', 'example:1'],
      ['item', `${WORDLESS.id}:0`],
    ]);
    expect(tickedOf(form)).toEqual([{ id: READY.id, expected: 3 }]);
  });
});

describe('the posts of one picture', () => {
  const at = `${POST}/${READY.id}`;

  test('publishing saves what was typed first, at the version it was typed against', async () => {
    const { to } = await draw(OldPage, at, {
      fields: {
        action: 'gallery.publish',
        expected: '3',
        'alt.en': 'A field at dawn',
        consentAsked: 'yes',
        consent: 'yes',
      },
    });
    expect(to).toBe(`${LIST}/${READY.id}?done=gallery.publish`);
    const saved = vi.mocked(saveGalleryItem).mock.calls[0]?.[1];
    expect([saved?.expected, saved?.values.alt?.en, saved?.values.consent]).toEqual([
      3,
      'A field at dawn',
      true,
    ]);
    expect(vi.mocked(publishGalleryItem).mock.calls[0]?.[0].expected).toBe(4);
  });

  test('a box that was drawn and not ticked is a consent that is not there', async () => {
    vi.mocked(publishGalleryItem).mockRejectedValue(new ShowcaseError('no_consent', ['consent']));
    const page = await draw(OldPage, at, {
      fields: {
        action: 'gallery.publish',
        expected: '3',
        'alt.en': 'A field at dawn',
        consentAsked: 'yes',
      },
    });
    expect(vi.mocked(saveGalleryItem).mock.calls[0]?.[1].values.consent).toBe(false);
    expect(page.to).toBeUndefined();
    expect(page.status).toBe(409);
    expect(page.main).toContain('value="A field at dawn"');
    expect(page.text).toContain(t('showcase.fault.consent'));
  });

  test('to take one off that is used asks first and names the places; one that is not used is taken off at once', async () => {
    const off = { action: 'gallery.unpublish', expected: '3' };
    vi.mocked(pictureUses).mockResolvedValue(USES);
    const sheet = await draw(OldPage, `${POST}/${ON_SITE.id}`, { fields: off });
    expect(sheet.to).toBeUndefined();
    expect(sheet.text).toContain(t('showcase.ask.takeOff'));
    expect(sheet.text).toContain('It disappears from: Pictures to share, Summer Example.');
    expect(unpublishGalleryItem).not.toHaveBeenCalled();
    const answered = await draw(OldPage, `${POST}/${ON_SITE.id}`, {
      fields: { ...off, confirm: 'yes' },
    });
    expect(answered.to).toBe(`${LIST}/${ON_SITE.id}?done=gallery.unpublish`);
    vi.mocked(pictureUses).mockResolvedValue([]);
    await draw(OldPage, `${POST}/${ON_SITE.id}`, { fields: off });
    expect(unpublishGalleryItem).toHaveBeenCalledTimes(2);
  });

  test('a copy that could not be taken back is logged by its asset, and the act is done', async () => {
    const asset = ON_SITE.asset.id;
    vi.mocked(unpublishGalleryItem).mockResolvedValue(moved({ notWithdrawn: [asset] }));
    let to: string | undefined;
    const lines = await logged(async () => {
      const fields = { action: 'gallery.unpublish', expected: '3' };
      ({ to } = await draw(OldPage, `${POST}/${ON_SITE.id}`, { fields }));
    });
    expect(to).toBe(`${LIST}/${ON_SITE.id}?done=gallery.unpublish`);
    expect(lines).toEqual([
      expect.objectContaining({
        level: 'warn',
        act: 'gallery.unpublish',
        of: ON_SITE.id,
        assets: asset,
      }),
    ]);
  });

  test('a publication that failed and left its copy public is logged by its asset, and answered as what failed', async () => {
    const asset = READY.asset.id;
    vi.mocked(publishGalleryItem).mockRejectedValue(
      new NotWithdrawnError(new ShowcaseError('stale'), [asset]),
    );
    let status = 0;
    const lines = await logged(async () => {
      const fields = { action: 'gallery.publish', expected: '3' };
      ({ status } = await draw(OldPage, at, { fields }));
    });
    expect(status).toBe(409);
    expect(lines).toEqual([expect.objectContaining({ level: 'error', assets: asset })]);
  });

  test('to delete one always asks', async () => {
    const sheet = await draw(OldPage, at, { fields: { action: 'gallery.delete', expected: '3' } });
    expect(sheet.to).toBeUndefined();
    expect(sheet.text).toContain(t('showcase.ask.delete'));
    expect(sheet.text).toContain(t('showcase.ask.gone'));
  });
});

describe('words that name a village, asked about before visitors read them', () => {
  const at = `${POST}/${READY.id}`;
  const WORDS = {
    expected: '3',
    'alt.en': 'The team at a table',
    'caption.en': 'Ana and the children in Example Hollow',
    season: SEASON.id,
    consentAsked: 'yes',
    consent: 'yes',
  };
  const publish = { ...WORDS, action: 'gallery.publish' };
  /** The fields the sheet of the question sends again. */
  const sent = (main: string): Record<string, string> =>
    Object.fromEntries(
      [
        ...(/<dialog\b[\s\S]*?<\/dialog>/.exec(main)?.[0] ?? '').matchAll(
          /<input type="hidden" name="([^"]*)" value="([^"]*)"/g,
        ),
      ].map(([, name = '', value = '']) => [name, value]),
    );

  test('a place that is a secret is named, with who would read it, and nothing is kept or published', async () => {
    places.secret = ['Example Hollow'];
    const sheet = await draw(OldPage, at, { fields: publish });
    expect(sheet.to).toBeUndefined();
    expect(sheet.status).toBe(200);
    expect(sheet.text).toContain(t('secretWords.title.place', { names: 'Example Hollow' }));
    expect(sheet.text).toContain(t('secretWords.readers.public'));
    expect(sheet.text).toContain(t('showcase.ask.beside'));
    expect(sent(sheet.main)).toEqual(publish);
    expect(saveGalleryItem).not.toHaveBeenCalled();
    expect(publishGalleryItem).not.toHaveBeenCalled();
  });

  test('a village that is open asks who is seen, and the answer publishes what was typed', async () => {
    places.listed = ['Example Hollow'];
    const sheet = await draw(OldPage, at, { fields: publish });
    expect(sheet.text).toContain(t('showcase.ask.village'));
    expect(sheet.text).toContain(t('showcase.ask.beside'));
    expect(publishGalleryItem).not.toHaveBeenCalled();
    const { to } = await draw(OldPage, at, { fields: { ...sent(sheet.main), confirm: 'yes' } });
    expect(to).toBe(`${LIST}/${READY.id}?done=gallery.publish`);
    expect(vi.mocked(saveGalleryItem).mock.calls[0]?.[1].values.caption).toEqual({
      en: WORDS['caption.en'],
    });
    expect(publishGalleryItem).toHaveBeenCalledTimes(1);
  });

  test('"Change it" draws the words as they were typed, and keeps nothing', async () => {
    places.listed = ['Example Hollow'];
    const page = await draw(OldPage, at, { fields: { ...publish, confirm: 'no' } });
    expect(page.status).toBe(200);
    expect(page.main).not.toContain('<dialog');
    expect(page.main).toContain(`value="${WORDS['caption.en']}"`);
    expect(saveGalleryItem).not.toHaveBeenCalled();
    expect(publishGalleryItem).not.toHaveBeenCalled();
  });

  test('a picture that is published with the words it has is asked about by those', async () => {
    places.listed = ['Example Hollow'];
    vi.mocked(getGalleryItem).mockResolvedValue({
      ...READY,
      alt: { en: 'A field', ro: 'Un câmp în Example Hollow' },
    });
    const bare = { action: 'gallery.publish', expected: '3' };
    const sheet = await draw(OldPage, at, { fields: bare });
    expect(sheet.text).toContain(t('showcase.ask.village'));
    expect(publishGalleryItem).not.toHaveBeenCalled();
  });

  test('a save asks only of a picture that is on the site, and only for words it did not have', async () => {
    places.listed = ['Example Hollow'];
    const save = { ...WORDS, action: 'gallery.save' };
    expect((await draw(OldPage, at, { fields: save })).to).toBe(
      `${LIST}/${READY.id}?done=gallery.save`,
    );
    const shownAt = `${POST}/${ON_SITE.id}`;
    const asked = await draw(OldPage, shownAt, { fields: save });
    expect(asked.to).toBeUndefined();
    expect(asked.text).toContain(t('secretWords.save'));
    expect(saveGalleryItem).toHaveBeenCalledTimes(1);
    vi.mocked(getGalleryItem).mockResolvedValue({
      ...ON_SITE,
      caption: { en: WORDS['caption.en'] },
    });
    expect((await draw(OldPage, shownAt, { fields: save })).to).toBe(
      `${LIST}/${ON_SITE.id}?done=gallery.save`,
    );
  });

  test('the caption a provider gave a synced post is not read: nobody here wrote it', async () => {
    places.listed = ['Example Hollow'];
    vi.mocked(getGalleryItem).mockResolvedValue({
      ...READY,
      source: 'instagram',
      post: { permalink: null, caption: 'A day in Example Hollow', likes: null, comments: null },
    });
    const { to } = await draw(OldPage, at, {
      fields: { action: 'gallery.publish', expected: '3' },
    });
    expect(to).toBe(`${LIST}/${READY.id}?done=gallery.publish`);
  });
});

describe('the words of where a picture is used', () => {
  test('name a page and an opening as places that keep it, and what a season shares as one that loses it', () => {
    const uses: PictureUse[] = [
      ...USES,
      { kind: 'hero', season: idOf(901), name: { en: 'Winter Example' } },
    ];
    const [page, share, hero] = usesText(t, 'en', uses);
    expect(lostText(t, 'en', uses)).toEqual([
      t('showcase.ask.loses', { places: share ?? '' }),
      t('showcase.ask.keeps', { places: `${page ?? ''} and ${hero ?? ''}` }),
    ]);
    expect(lostText(t, 'en', [])).toEqual([]);
  });
});
