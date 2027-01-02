// The testimonials of docs/slices/P1-22.md, 3.8, at their addresses of docs/slices/P1-23.md, section 4: the list beside
// the record at `/website/testimonials`, one at `/website/testimonials/[testimonial]`, and the addresses under
// `/admin/testimonials`, which lead on and take the posts. The pages are drawn with the container API and stand-ins of
// the store; what the store keeps is read in packages/db/test/rules-p2-09-showcase.integration.test.ts and in
// website-library.integration.test.ts. Every name and every word is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import { ShowcaseError } from '@platform/showcase/errors';
import {
  addTestimonial,
  countTestimonials,
  getTestimonial,
  listTestimonials,
  moderationSeasons,
  nextWaiting,
  recordConsent,
  setDecision,
  standingOf,
  type Testimonial,
} from '@platform/showcase/testimonials';

import { type Lack, lackOf } from '../src/components/showcase/told.ts';
import { readWaits } from '../src/panel/waiting.ts';
import OldPage from '../src/pages/admin/testimonials/[testimonial].astro';
import OldList from '../src/pages/admin/testimonials/index.astro';
import NewPage from '../src/pages/admin/testimonials/new.astro';
import Page from '../src/pages/website/testimonials/[testimonial].astro';
import List from '../src/pages/website/testimonials/index.astro';
import {
  actsIn,
  type Asked,
  type Drawn,
  drawWebsite as draw,
  stripOf,
} from './support/website-page.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/showcase/testimonials', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    addTestimonial: vi.fn(),
    countTestimonials: vi.fn(),
    getTestimonial: vi.fn(),
    listTestimonials: vi.fn(),
    moderationSeasons: vi.fn(),
    nextWaiting: vi.fn(),
    recordConsent: vi.fn(),
    setDecision: vi.fn(),
    standingOf: vi.fn(),
  };
});

vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readWaits: vi.fn() };
});

const t = translator('en');
const LIST = '/website/testimonials';

const idOf = (n: number): string => `5eed0309-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SEASON = { id: idOf(900), name: { en: 'Summer Example' }, state: 'thanks' };
const SENT = new Date('2026-05-16T10:00:00Z');
const CONSENT = { givenBy: 'self', means: 'online', recordedAt: SENT };

/** A testimonial that waits with nothing missing, but for what `over` says of it. */
const told = (n: number, over: Partial<Testimonial> = {}): Testimonial => ({
  id: idOf(n),
  fromAuthor: true,
  season: SEASON,
  name: 'Ilinca',
  quote: { en: 'We painted a school.' },
  originalLocale: 'en',
  place: null,
  photo: null,
  status: 'pending',
  consent: CONSENT,
  namesPlace: false,
  publishedAt: null,
  version: 4,
  createdAt: SENT,
  updatedAt: SENT,
  ...over,
});
const FIRST = told(1);
const WITHOUT = told(2, { name: 'Tobias', consent: null, fromAuthor: false });

/** The radio buttons of a name, each with whether it is chosen. */
const radios = ({ main }: Drawn, name: string): [string, boolean][] =>
  [...main.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)]
    .map(([tag]) => tag)
    .filter((tag) => tag.includes(`name="${name}"`))
    .map((tag) => [/value="([^"]*)"/.exec(tag)?.[1] ?? '', /\schecked\b/.test(tag)]);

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
  vi.mocked(countTestimonials).mockResolvedValue({
    pending: 2,
    published: 11,
    declined: 1,
    withdrawn: 0,
  });
  vi.mocked(listTestimonials).mockResolvedValue([FIRST, WITHOUT]);
  vi.mocked(moderationSeasons).mockResolvedValue([SEASON]);
  vi.mocked(getTestimonial).mockImplementation((_client, id) =>
    Promise.resolve([FIRST, WITHOUT].find((each) => each.id === id) ?? FIRST),
  );
  vi.mocked(nextWaiting).mockResolvedValue(null);
  vi.mocked(standingOf).mockResolvedValue(null);
});

describe('/website/testimonials', () => {
  test('lists what waits, opens none by itself and reads none, and says who has no consent', async () => {
    const list = await draw(List, LIST);
    expect(list.status).toBe(200);
    expect(vi.mocked(listTestimonials).mock.calls.map(([, status]) => status)).toEqual(['pending']);
    expect(getTestimonial).not.toHaveBeenCalled();
    expect(list.main).toContain(`href="${LIST}/${FIRST.id}"`);
    const row = list.main.slice(list.main.indexOf(WITHOUT.id));
    expect(row).toContain(t('showcase.consent.none'));
    expect(
      list.main.slice(list.main.indexOf(FIRST.id), list.main.indexOf(WITHOUT.id)),
    ).not.toContain(t('showcase.consent.none'));
    expect(list.text).toContain('Waiting 2');
    expect(list.text).not.toContain('Published 11');
  });

  test('says beside its view how many wait, on every view of the place, and nothing when none does', async () => {
    const waits = { seasons: new Map<string, number>(), organisation: 4 };
    vi.mocked(readWaits).mockResolvedValue({ ...waits, testimonials: 3 });
    expect((await draw(List, LIST)).text).toMatch(/Testimonials 3\b/);
    vi.mocked(readWaits).mockResolvedValue({ ...waits, testimonials: 0 });
    expect((await draw(List, LIST)).text).not.toMatch(/Testimonials \d/);
  });

  test('takes the state of the address, and the one that waits for another word', async () => {
    await draw(List, `${LIST}?status=declined`);
    await draw(List, `${LIST}?status=example`);
    expect(vi.mocked(listTestimonials).mock.calls.map(([, status]) => status)).toEqual([
      'declined',
      'pending',
    ]);
  });

  test('opens the form of one that was given, with no consent chosen and none asked for', async () => {
    const form = await draw(List, `${LIST}?add=1`);
    expect(form.main).toContain('action="/admin/testimonials/new"');
    expect(radios(form, 'givenBy')).toEqual([
      ['self', false],
      ['guardian', false],
    ]);
    expect(radios(form, 'means')).toEqual([
      ['in_writing', false],
      ['spoken', false],
    ]);
    expect(form.main).not.toMatch(/name="givenBy"[^>]*required/);
  });
});

describe('one testimonial', () => {
  const open = (testimonial: Testimonial, options: Asked = {}, query = '') => {
    vi.mocked(getTestimonial).mockResolvedValue(testimonial);
    return draw(Page, `${LIST}/${testimonial.id}${query}`, options);
  };

  test('has its words first, in the language they were written in, before every fact of it', async () => {
    const page = await open(
      told(1, {
        quote: { en: 'We painted a school.', ro: 'Am vopsit o școală.' },
        originalLocale: 'ro',
      }),
    );
    const words = page.main.indexOf('<blockquote');
    expect(page.main.slice(words)).toMatch(/^<blockquote[^>]*lang="ro"[^>]*>\s*<p[^>]*>Am vopsit/);
    expect(words).toBeLessThan(page.main.indexOf('We painted a school.', words));
    // The third language is named as missing.
    expect(page.text).toContain(`In Spanish ${t('showcase.none.es')}`);
  });

  test('that lacks nothing is published or declined, at the version that was read', async () => {
    const strip = stripOf(await open(FIRST));
    expect(actsIn(strip)).toEqual(['testimonial.decline', 'testimonial.publish']);
    expect(strip).toContain('name="expected" value="4"');
    expect(strip).toContain('Waiting since 16 May');
  });

  const LACKING: [Lack, Partial<Testimonial>][] = [
    ['names', { namesPlace: true }],
    ['english', { quote: { es: 'Pintamos una escuela.' }, originalLocale: 'es' }],
    ['season', { season: { ...SEASON, state: 'draft' } }],
    ['failed', { photo: { asset: idOf(7), state: 'failed', visibility: 'private' } }],
    ['consent', { consent: null }],
    ['preparing', { photo: { asset: idOf(7), state: 'pending', visibility: 'private' } }],
  ];
  test.each(LACKING)('is not offered for the site while it lacks: %s', async (lack, over) => {
    const testimonial = told(1, over);
    expect(lackOf(testimonial)).toBe(lack);
    const strip = stripOf(await open(testimonial));
    expect(actsIn(strip)).toEqual(['testimonial.decline']);
    expect(strip).toContain(
      t(lack === 'consent' ? 'showcase.consent.none' : `showcase.lack.${lack}`),
    );
  });

  test('asks for the consent after what would take it away again', () => {
    expect(lackOf(told(1, { namesPlace: true, consent: null }))).toBe('names');
    expect(lackOf(told(1, { quote: { ro: 'Da.' }, consent: null }))).toBe('english');
  });

  test('without a consent asks who gave it and how, and chooses neither', async () => {
    const page = await open(WITHOUT);
    for (const name of ['givenBy', 'means']) {
      expect(radios(page, name).length).toBeGreaterThan(1);
      expect(radios(page, name).filter(([, chosen]) => chosen)).toEqual([]);
    }
    expect(page.main).toMatch(/name="givenBy"[^>]*required/);
    expect(stripOf(page)).toContain('form="testimonial-consent"');
  });

  test("offers a parent's consent to whoever may record one alone", async () => {
    const page = await open(WITHOUT, { who: 'editor' });
    expect(radios(page, 'givenBy').map(([value]) => value)).toEqual(['self']);
    expect(page.text).toContain(t('showcase.hint.noGuardian'));
  });

  test('never says where the person went: no place beside the name, for whoever reads', async () => {
    const page = await open(told(1, { place: { en: 'Example Hollow' } }));
    expect(page.text).not.toContain('Example Hollow');
    expect(page.text).toContain('Summer Example. Sent on 16 May');
  });

  test('on the site can be taken off, and withdrawn by its author takes nothing', async () => {
    const shown = await open(told(1, { status: 'published', publishedAt: SENT }));
    expect(actsIn(shown.main)).toEqual(['testimonial.unpublish']);
    expect(shown.main).not.toContain('value="testimonial.delete"');
    const withdrawn = await open(told(1, { status: 'withdrawn' }));
    expect(actsIn(withdrawn.main)).toEqual(['testimonial.delete']);
    expect(stripOf(withdrawn)).toContain(t('showcase.withdrawnBy'));
    expect(withdrawn.main).not.toContain('change=1');
  });

  test('on the site keeps its own words: the translations alone are open in its form', async () => {
    const form = await open(
      told(1, {
        status: 'published',
        publishedAt: SENT,
        quote: { en: 'We painted.', ro: 'Am vopsit.' },
      }),
      {},
      '?change=1',
    );
    const field = (language: string): string =>
      new RegExp(`<textarea[^>]*name="quote.${language}"[^>]*>`).exec(form.main)?.[0] ?? '';
    expect(field('en')).toContain('readonly');
    expect(field('ro')).not.toContain('readonly');
  });

  test('that is not of the reach, or is no id, is not found', async () => {
    vi.mocked(getTestimonial).mockRejectedValue(new ShowcaseError('not_found'));
    expect((await draw(Page, `${LIST}/${idOf(3)}`)).status).toBe(404);
    const none = await draw(Page, `${LIST}/example`);
    expect(none.status).toBe(404);
    expect(none.text).toContain(t('showcase.missing.title'));
  });

  test('says what was done to the one before it, with the way back, while that still stands', async () => {
    vi.mocked(standingOf).mockResolvedValue({ status: 'published', version: 9 });
    const query = `?done=testimonial.publish&was=${idOf(5)}`;
    const page = await open(FIRST, {}, query);
    expect(page.text).toContain(t('showcase.done.publish'));
    expect(page.main).toMatch(
      new RegExp(
        `action="/admin/testimonials/${idOf(5)}"[\\s\\S]{0,400}value="testimonial.unpublish"`,
      ),
    );
    vi.mocked(standingOf).mockResolvedValue({ status: 'pending', version: 10 });
    expect((await open(FIRST, {}, query)).text).not.toContain(t('showcase.done.publish'));
  });
});

describe('the addresses of before', () => {
  test('lead on in one step, each to its place', async () => {
    expect((await draw(OldList, '/admin/testimonials')).to).toBe(LIST);
    expect((await draw(OldList, '/admin/testimonials?status=published&lang=ro')).to).toBe(
      `${LIST}?status=published&lang=ro`,
    );
    expect((await draw(NewPage, '/admin/testimonials/new')).to).toBe(
      `${LIST}?add=1#testimonial-new`,
    );
    expect((await draw(OldPage, `/admin/testimonials/${FIRST.id}?from=today`)).to).toBe(
      `${LIST}/${FIRST.id}?from=today`,
    );
    expect((await draw(OldPage, '/admin/testimonials/example')).status).toBe(404);
  });
});

describe('the posts', () => {
  const at = `/admin/testimonials/${FIRST.id}`;

  test('a decision opens the next one that waits, and the list when none does', async () => {
    const fields = { action: 'testimonial.decline', expected: '4' };
    vi.mocked(nextWaiting).mockResolvedValue(WITHOUT.id);
    expect((await draw(OldPage, at, { fields })).to).toBe(
      `${LIST}/${WITHOUT.id}?done=testimonial.decline&was=${FIRST.id}`,
    );
    vi.mocked(nextWaiting).mockResolvedValue(null);
    expect((await draw(OldPage, at, { fields })).to).toBe(
      `${LIST}?done=testimonial.decline&was=${FIRST.id}`,
    );
    expect(setDecision).toHaveBeenCalledWith(expect.anything(), {
      id: FIRST.id,
      expected: 4,
      to: 'declined',
    });
  });

  test('a refused one is drawn again at the same place, with its status and its sentence', async () => {
    vi.mocked(setDecision).mockRejectedValue(new ShowcaseError('stale'));
    const page = await draw(OldPage, at, {
      fields: { action: 'testimonial.decline', expected: '3' },
    });
    expect(page.status).toBe(409);
    expect(page.to).toBeUndefined();
    expect(page.text).toContain(t('showcase.refused.stale'));
    expect(page.text).toContain('We painted a school.');
  });

  test('a deletion asks first, and deletes nothing until it is answered', async () => {
    const page = await draw(OldPage, at, {
      fields: { action: 'testimonial.delete', expected: '4' },
    });
    expect(page.status).toBe(200);
    expect(page.to).toBeUndefined();
    expect(page.text).toContain('Delete the testimonial of Ilinca?');
    expect(page.main).toContain('name="confirm" value="yes"');
  });

  test('a consent half chosen is refused, and what was chosen stays chosen', async () => {
    vi.mocked(getTestimonial).mockResolvedValue(WITHOUT);
    const page = await draw(OldPage, `/admin/testimonials/${WITHOUT.id}`, {
      fields: { action: 'testimonial.consent', expected: '4', givenBy: 'self' },
    });
    expect(page.status).toBe(422);
    expect(recordConsent).not.toHaveBeenCalled();
    expect(radios(page, 'givenBy').filter(([, chosen]) => chosen)).toEqual([['self', true]]);
    expect(page.text).toContain(t('showcase.fault.choose'));
  });

  test('a giver the database refuses is not told as one that was not chosen, and nothing says why', async () => {
    vi.mocked(getTestimonial).mockResolvedValue(WITHOUT);
    vi.mocked(recordConsent).mockRejectedValue(new ShowcaseError('invalid', ['givenBy']));
    const page = await draw(OldPage, `/admin/testimonials/${WITHOUT.id}`, {
      fields: {
        action: 'testimonial.consent',
        expected: '4',
        givenBy: 'self',
        means: 'spoken',
      },
    });
    expect(page.status).toBe(422);
    expect(page.text).toContain(t('showcase.fault.field'));
    expect(page.text).not.toContain(t('showcase.fault.choose'));
    expect(radios(page, 'givenBy').filter(([, chosen]) => chosen)).toEqual([['self', true]]);
  });

  test('a new one is added without a consent when none was chosen, and refused with half of one', async () => {
    vi.mocked(addTestimonial).mockResolvedValue(idOf(8));
    const fields = {
      action: 'testimonial.add',
      name: 'Marina',
      originalLocale: 'en',
      'quote.en': 'I would go again.',
    };
    expect((await draw(NewPage, '/admin/testimonials/new', { fields })).to).toBe(
      `${LIST}/${idOf(8)}?done=testimonial.add`,
    );
    expect(vi.mocked(addTestimonial).mock.calls[0]?.[2]).toBeNull();
    const half = await draw(NewPage, '/admin/testimonials/new', {
      fields: { ...fields, means: 'spoken' },
    });
    expect(half.status).toBe(422);
    expect(half.main).toContain('value="Marina"');
    expect(half.main).toContain('I would go again.');
    expect(addTestimonial).toHaveBeenCalledTimes(1);
  });
});

test.each(['en', 'ro', 'es'] as const)('the list is drawn in %s', async (locale) => {
  const words = translator(locale);
  const list = await draw(List, `${LIST}?lang=${locale}`, { locale });
  for (const key of [
    'showcase.status.pending',
    'showcase.status.withdrawn',
    'showcase.button.add',
  ]) {
    expect(list.text).toContain(words(key as 'showcase.button.add'));
  }
});
