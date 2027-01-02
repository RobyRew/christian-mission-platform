// docs/slices/P1-21.md, "The staff's part": "Pictures to share" of a season's page, drawn with the container API
// from the properties it takes, and the numbers and words beside it (components/season-pictures). The reads, the
// posts and the two image routes over HTTP are in season-pictures.integration.test.ts.
import { readFileSync } from 'node:fs';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { LOCALES, type Locale, translator } from '@platform/i18n';
import { pictureCount } from '@platform/season/pictures/formats';
import type { PhotoCandidate, SeasonPhoto } from '@platform/season/pictures/photos';
import type { PublicPicture } from '@platform/season/pictures/public';
import { pictureAlt } from '@platform/season/pictures/words';

import {
  CANDIDATES_SHOWN,
  type OpenPictures,
  type SeasonPictures as Pictures,
  skippedOf,
} from '../src/components/season-pictures/load.ts';
import { partPath } from '../src/components/season-pictures/paths.ts';
import SeasonPictures from '../src/components/season-pictures/SeasonPictures.astro';
import { outcomeOf, picturesText } from '../src/components/season-pictures/words.ts';

const SEASON = '5eed0006-0000-4000-8000-0000000000b1';
const PAGE = `/admin/seasons/${SEASON}`;
/** The page the part stands on (docs/slices/P1-23.md, section 5), with the part open. */
const PART = `/season/website?season=${SEASON}&open=pictures`;
const ORIGIN = 'https://app.example.org';
const t = translator('en');

const asset = (number: number): string =>
  `5eed0006-0000-4000-8000-${String(number).padStart(12, '0')}`;

const season = {
  id: SEASON,
  featured: true,
  name: { en: 'Example Summer', ro: 'Vară Exemplu', es: 'Verano Ejemplo' },
  place: { en: 'Example Valley' },
  state: 'registration_open' as const,
  startsOn: '2031-08-03',
  endsOn: '2031-08-14',
  registrationOpensOn: '2031-01-10',
  registrationClosesOn: '2031-05-31',
};

function photo(number: number, rest: Partial<SeasonPhoto> = {}): SeasonPhoto {
  return {
    asset: asset(number),
    position: 1,
    source: 'gallery',
    alt: { en: `Field ${String(number)}` },
    usable: true,
    ...rest,
  };
}

function candidate(number: number, rest: Partial<PhotoCandidate> = {}): PhotoCandidate {
  return {
    asset: asset(number),
    source: 'gallery',
    alt: { en: `Field ${String(number)}` },
    ...rest,
  };
}

function picture(rest: Partial<PublicPicture>): PublicPicture {
  return {
    season: SEASON,
    style: 'waves',
    photo: null,
    language: 'en',
    format: 'story',
    name: `${'a'.repeat(32)}.jpg`,
    width: 1080,
    height: 1920,
    ...rest,
  };
}

/** The part open, with the counts that belong to its lists. */
function opened(open: Partial<OpenPictures> = {}, drawn = 0): Pictures {
  const chosen = open.chosen ?? [];
  return {
    counts: {
      chosen: chosen.length,
      usable: chosen.filter((each) => each.usable).length,
      drawn,
    },
    open: { chosen, candidates: [], skipped: 0, older: false, drawn: [], ...open },
  };
}

async function draw(
  pictures: Pictures,
  options: { query?: string; locale?: Locale; featured?: boolean; gallery?: string } = {},
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(SeasonPictures, {
    props: {
      season: { ...season, featured: options.featured ?? true },
      pictures,
      locale: options.locale ?? 'en',
      url: new URL(`${PAGE}${options.query ?? '?open=pictures'}`, ORIGIN),
      organisation: 'Example Mission',
      host: 'www.example.org',
      gallery: options.gallery,
    },
  });
}

/** The markup's text with entities read, its spaces made one. */
function words(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&#39;', "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function attribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`)
    .exec(tag)?.[1]
    ?.replaceAll('&#38;', '&')
    .replaceAll('&amp;', '&');
}

const tagsOf = (markup: string, name: string): string[] =>
  markup.match(new RegExp(`<${name}\\b[^>]*>`, 'g')) ?? [];

/** Each form: where it posts, what it says and the words of its button. */
function formsOf(markup: string) {
  return [...markup.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)].map(([form]) => {
    const inputs = tagsOf(form, 'input').map((input) => [
      attribute(input, 'name'),
      attribute(input, 'value'),
    ]);
    const [button = ''] = tagsOf(form, 'button');
    return {
      action: attribute(form, 'action'),
      method: attribute(form, 'method'),
      inputs: Object.fromEntries(inputs) as Record<string, string | undefined>,
      button: words(form),
      describedby: attribute(button, 'aria-describedby'),
      primary: button.includes('rw-btn--primary'),
    };
  });
}

/** Whether the closed line "Choose a photograph" is drawn open; undefined when it is not there. */
function chooser(markup: string): boolean | undefined {
  const fold = tagsOf(markup, 'details').find((tag) => attribute(tag, 'id') === 'pictures-choose');
  return fold === undefined ? undefined : /\sopen(?=[\s>=])/.test(fold);
}

describe('the closed part', () => {
  const closed = (chosen: number, usable: number, drawn: number): Pictures => ({
    counts: { chosen, usable, drawn },
    open: null,
  });

  test('is one row that leads to the page with the part open, and draws no form and no image', async () => {
    const markup = await draw(closed(2, 2, 48), { query: '?lang=ro', locale: 'ro' });
    const [link = ''] = tagsOf(markup, 'a');
    expect(attribute(link, 'href')).toBe(`${PART}&lang=ro#pictures`);
    expect(tagsOf(markup, 'h2')).toHaveLength(1);
    expect(tagsOf(markup, 'section').map((tag) => attribute(tag, 'id'))).toEqual(['pictures']);
    for (const tag of ['form', 'img', 'details']) expect(tagsOf(markup, tag), tag).toEqual([]);
  });

  test('says what is chosen and what is drawn', () => {
    const say = (locale: Locale, featured: boolean, pictures: Pictures): string =>
      picturesText(translator(locale), locale, featured, pictures.counts);
    expect(say('en', true, closed(2, 2, 48))).toBe('2 photographs, 48 of 48 drawn');
    expect(say('en', true, closed(1, 1, 12))).toBe('1 photograph, 12 of 39 drawn');
    // One left the site: its pictures are neither there nor awaited.
    expect(say('en', true, closed(2, 1, 39))).toBe('2 photographs, 39 of 39 drawn');
    expect(say('en', true, closed(0, 0, 0))).toBe(`0 of ${String(pictureCount(0))} drawn`);
    // Between a photograph removed and the next round, more may stand than are wanted.
    expect(say('en', true, closed(0, 0, 33))).toBe('30 of 30 drawn');
    expect(say('en', false, closed(0, 0, 0))).toBe(t('season.hero.none'));
    expect(say('en', false, closed(3, 3, 0))).toBe('3 photographs');
  });
});

describe('the open part', () => {
  test('with none chosen says what the pictures have, and offers the candidates', async () => {
    const markup = await draw(
      opened({ candidates: [candidate(1, { source: 'hero', alt: null }), candidate(2)] }),
    );
    const said = words(markup);
    expect(said).toContain(t('season.pictures.none'));
    expect(said).toContain(t('season.pictures.consent'));
    expect(said).not.toContain(t('season.pictures.sent'));
    expect(chooser(markup)).toBe(false);
    const forms = formsOf(markup);
    expect(forms.map((form) => [form.method, form.action, form.inputs, form.button])).toEqual(
      [1, 2].map((number) => [
        'post',
        `${PAGE}/pictures`,
        { action: 'add', asset: asset(number) },
        t('season.pictures.use'),
      ]),
    );
    const images = tagsOf(markup, 'img');
    expect(images.map((image) => attribute(image, 'src'))).toEqual(
      [1, 2].map((number) => `${PAGE}/pictures/photo/${asset(number)}`),
    );
    // A hero marked as decorative has no words of its own: it is named as the hero picture.
    expect(images.map((image) => attribute(image, 'alt'))).toEqual([
      t('season.section.hero'),
      'Field 2',
    ]);
    // Each button is told apart by the photograph it stands under.
    expect(forms.map((form) => form.describedby)).toEqual(
      images.map((image) => attribute(image, 'id')),
    );
    expect(forms.some((form) => form.primary)).toBe(false);
  });

  test('with one chosen offers its removal, and the candidates beside it', async () => {
    const markup = await draw(opened({ chosen: [photo(1)], candidates: [candidate(2)] }, 39));
    expect(formsOf(markup).map((form) => form.inputs)).toEqual([
      { action: 'remove', asset: asset(1) },
      { action: 'add', asset: asset(2) },
    ]);
    const said = words(markup);
    expect(said).toContain(t('season.pictures.sent'));
    expect(said).not.toContain(t('season.pictures.none'));
    expect(said).not.toContain(t('season.pictures.gone'));
    expect(said).toContain('39 of 39 drawn');
  });

  test('with three chosen offers no photograph and says to remove one', async () => {
    const chosen = [1, 2, 3].map((number) => photo(number, { position: number }));
    const markup = await draw(opened({ chosen, candidates: [candidate(4)] }));
    expect(formsOf(markup).map((form) => form.inputs['action'])).toEqual([
      'remove',
      'remove',
      'remove',
    ]);
    expect(chooser(markup)).toBeUndefined();
    expect(words(markup)).toContain(t('season.pictures.full'));
  });

  test('a photograph that left the site says so, and can be removed alone', async () => {
    const gone = photo(1, { position: 2, source: null, alt: null, usable: false });
    const markup = await draw(opened({ chosen: [gone] }));
    expect(words(markup)).toContain(t('season.pictures.gone'));
    expect(attribute(tagsOf(markup, 'img')[0] ?? '', 'alt')).toBe('Photo 2');
    expect(formsOf(markup).map((form) => form.inputs)).toEqual([
      { action: 'remove', asset: asset(1) },
    ]);
  });

  test('with none to choose points to the gallery, for someone who may open it', async () => {
    const without = await draw(opened());
    expect(words(without)).toContain(t('season.pictures.candidatesNone'));
    expect(words(without)).not.toContain(t('season.pictures.consent'));
    expect(tagsOf(without, 'a')).toEqual([]);
    const linked = await draw(opened(), { gallery: '/website/pictures', query: '?lang=en' });
    expect(tagsOf(linked, 'a').map((link) => attribute(link, 'href'))).toEqual([
      '/website/pictures?lang=en',
    ]);
  });

  test('links the older and the newer candidates, with the chooser open there', async () => {
    const links = async (open: Partial<OpenPictures>, query: string) => {
      const markup = await draw(opened({ candidates: [candidate(1)], ...open }), { query });
      return {
        open: chooser(markup),
        links: tagsOf(markup, 'a').map((link) => attribute(link, 'href')),
      };
    };
    expect(await links({ older: true }, '?open=pictures')).toEqual({
      open: false,
      links: [`${PART}&older=${String(CANDIDATES_SHOWN)}#pictures`],
    });
    expect(await links({ skipped: 24, older: true }, '?open=pictures&older=24')).toEqual({
      open: true,
      links: [`${PART}&older=0#pictures`, `${PART}&older=48#pictures`],
    });
  });

  // The page's link was drawn before somebody chose or withdrew the last of them: the gallery is not empty, so the
  // part neither says so nor asks for a picture there.
  test('an older page that emptied leads back to the newer ones and says nothing else', async () => {
    const markup = await draw(opened({ skipped: 24 }), {
      query: '?open=pictures&older=24',
      gallery: '/website/pictures',
    });
    expect(chooser(markup)).toBe(true);
    expect(words(markup)).not.toContain(t('season.pictures.candidatesNone'));
    expect(words(markup)).not.toContain(t('season.pictures.consent'));
    expect(tagsOf(markup, 'a').map((link) => attribute(link, 'href'))).toEqual([
      `${PART}&older=0#pictures`,
    ]);
  });

  // Who chooses answers for everybody in the photograph (04 §4 rule 2): what becomes of it and whose agreement to
  // hold are read before the first button, in each language, and the photograph is shown to its edges.
  test('says before the first button that anyone may post the pictures, and shows photographs uncut', async () => {
    const said: Record<Locale, RegExp> = {
      en: /Anyone can download .* social networks\. Use a photograph only if everyone in it agreed/,
      ro: /Oricine poate descărca .* rețelele sociale\. Folosește o fotografie numai dacă toți cei din ea/,
      es: /Cualquiera puede descargar .* redes sociales\. Usa una foto solo si todas las personas/,
    };
    for (const locale of LOCALES) {
      const markup = await draw(opened({ candidates: [candidate(1)] }), { locale });
      expect(words(markup.slice(0, markup.indexOf('<form'))), locale).toMatch(said[locale]);
    }
    const sheet = readFileSync(
      new URL('../src/components/season-pictures/season-pictures.css', import.meta.url),
      'utf8',
    );
    const [rule = ''] = /\.sp-photo img \{[^}]*\}/.exec(sheet) ?? [];
    expect(rule).toContain('object-fit: contain;');
  });

  test('shows what people can share, each a link to itself, named by its format, style and words', async () => {
    const link = picture({
      format: 'link',
      name: `${'b'.repeat(32)}.jpg`,
      width: 1200,
      height: 630,
    });
    const story = picture({ style: 'photo-2', photo: asset(1) });
    const chosen = [photo(1, { position: 2 }), photo(2, { position: 1 })];
    const markup = await draw(opened({ chosen, drawn: [link, story] }, 48));
    const shown = markup.slice(markup.indexOf('id="pictures-drawn"'));
    expect(tagsOf(shown, 'a').map((tag) => attribute(tag, 'href'))).toEqual([
      `${PAGE}/pictures/file/${link.name}`,
      `${PAGE}/pictures/file/${story.name}`,
    ]);
    const [first = '', second = ''] = tagsOf(shown, 'img').map(
      (tag) => attribute(tag, 'alt') ?? '',
    );
    expect(first).toBe('Link, Waves: Example Mission, Example Summer');
    // The words of the drawing itself (packages/season/src/pictures/words.ts), after the picture's name.
    const alt = pictureAlt(season, {
      format: 'story',
      language: 'en',
      organisation: 'Example Mission',
      host: 'www.example.org',
    });
    expect(second).toBe(`Story, Photo 2: ${alt}`);
    expect(alt).toContain('Example Valley');
  });

  test('on a season that is not on the home page says when they are drawn', async () => {
    const markup = await draw(opened({ chosen: [photo(1)] }), { featured: false });
    expect(words(markup)).toContain(t('season.pictures.waiting'));
    expect(words(markup)).not.toMatch(/\d+ of \d+/);
  });

  test('is drawn in each language, and a photograph without words there says its own language', async () => {
    for (const locale of LOCALES) {
      const own = translator(locale);
      const markup = await draw(
        opened({
          chosen: [photo(1, { alt: { en: 'A field', ro: 'Un câmp' } })],
          candidates: [candidate(2)],
        }),
        { locale, query: `?open=pictures&lang=${locale}` },
      );
      expect(words(markup)).toContain(own('season.pictures.title'));
      expect(formsOf(markup).map((form) => form.action)).toEqual(
        Array.from({ length: 2 }, () => `${PAGE}/pictures?lang=${locale}`),
      );
      const image = tagsOf(markup, 'img')[0] ?? '';
      expect([attribute(image, 'alt'), attribute(image, 'lang')]).toEqual(
        locale === 'ro' ? ['Un câmp', 'ro'] : ['A field', 'en'],
      );
    }
  });
});

describe('what a post answers', () => {
  const at = (query: string): URL => new URL(`${PAGE}${query}`, ORIGIN);

  test('each outcome has its line, and any other value none', () => {
    const lines = (query: string, featured = true) => outcomeOf(t, at(query), featured);
    expect(lines('?done=pictures.add')).toEqual({
      refused: false,
      lines: [t('season.pictures.done.add')],
    });
    // Nothing is drawn for a season that is not on the home page, so the line does not say it is.
    expect(lines('?done=pictures.add', false)).toEqual({
      refused: false,
      lines: [t('season.pictures.done.added'), t('season.pictures.waiting')],
    });
    expect(lines('?done=pictures.remove')?.lines).toEqual([t('season.pictures.done.remove')]);
    for (const [code, key] of [
      ['asset', 'season.pictures.refused.asset'],
      ['position', 'season.pictures.full'],
      ['stale', 'season.pictures.refused.stale'],
      ['failed', 'season.pictures.refused.failed'],
    ] as const) {
      expect(lines(`?error=pictures.${code}`), code).toEqual({ refused: true, lines: [t(key)] });
    }
    for (const query of ['', '?done=save', '?error=hero.stale', '?error=pictures.toString']) {
      expect(lines(query), query).toBeUndefined();
    }
  });

  test('the part says it, a refusal as one, with the chooser open after a photograph was added', async () => {
    const pictures = opened({ chosen: [photo(1)], candidates: [candidate(2)] });
    const added = await draw(pictures, { query: '?open=pictures&done=pictures.add' });
    expect(words(added)).toContain(t('season.pictures.done.add'));
    expect(chooser(added)).toBe(true);
    const removed = await draw(pictures, { query: '?open=pictures&done=pictures.remove' });
    expect(chooser(removed)).toBe(false);
    const refused = await draw(pictures, { query: '?open=pictures&error=pictures.stale' });
    const [line = ''] = /<div class="sp-outcome [^>]*>[\s\S]*?<\/div>/.exec(refused) ?? [];
    expect(words(line)).toBe(t('season.pictures.refused.stale'));
    expect(attribute(line, 'class')).toBe('sp-outcome sp-outcome--refused');
    expect(attribute(line, 'role')).toBe('status');
    expect(added).not.toContain('sp-outcome--refused');
  });

  test('the address of the part keeps the language and nothing else of the page', () => {
    expect(partPath(SEASON, at('?lang=es&done=save'), { done: 'pictures.add' })).toBe(
      `${PART}&done=pictures.add&lang=es#pictures`,
    );
  });

  test('only whole pages of candidates are passed over', () => {
    const skipped = (value: string): number => skippedOf(at(`?older=${value}`));
    expect(['24', '48', '0', '25', '-24', '2400', '2424', '1e2', ''].map(skipped)).toEqual([
      24, 48, 0, 0, 0, 2400, 0, 0, 0,
    ]);
  });
});
