// The library of pictures of docs/slices/P1-22.md, 3.8 (repair 32), at its addresses of docs/slices/P1-23.md, section
// 4: the list at `/website/pictures`, a picture at `/website/pictures/[item]`, several published from one sheet, and the
// addresses under `/admin/gallery`, which lead on and take the posts. The pages are drawn with the container API and
// stand-ins of the store; what the store keeps is read in packages/db/test/rules-p2-09-showcase.integration.test.ts and
// in website-library.integration.test.ts. Every name, every word and every picture is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import { ShowcaseError } from '@platform/showcase/errors';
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
import { publishGalleryItem, unpublishGalleryItem } from '@platform/showcase/pictures';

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

const box = (item: GalleryItem): readonly [string, string] => [
  'item',
  `${item.id}:${String(item.version)}`,
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) =>
    work({
      query: () => Promise.resolve({ rows: [], rowCount: 0 }),
    })) as unknown as typeof withContext);
  vi.mocked(countGallery).mockResolvedValue({ waiting: 4, published: 12, accounts: 2 });
  vi.mocked(listGallery).mockResolvedValue(ALL);
  vi.mocked(gallerySeasons).mockResolvedValue([SEASON]);
  vi.mocked(pictureUses).mockResolvedValue([]);
  vi.mocked(getGalleryItem).mockImplementation((_client, id) =>
    Promise.resolve([...ALL, ON_SITE].find((each) => each.id === id) ?? READY),
  );
  vi.mocked(saveGalleryItem).mockResolvedValue(4);
  vi.mocked(publishGalleryItem).mockResolvedValue({ version: 5 } as never);
  vi.mocked(unpublishGalleryItem).mockResolvedValue({ version: 6 } as never);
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

  test('to delete one always asks', async () => {
    const sheet = await draw(OldPage, at, { fields: { action: 'gallery.delete', expected: '3' } });
    expect(sheet.to).toBeUndefined();
    expect(sheet.text).toContain(t('showcase.ask.delete'));
    expect(sheet.text).toContain(t('showcase.ask.gone'));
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
