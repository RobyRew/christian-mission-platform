import type { Locator, Page } from '@playwright/test';

import { a11yViolations } from '../support/a11y.ts';
import { expect, test } from '../support/fixtures.ts';
import {
  HOME_SEASON,
  resetHome,
  setFeaturedState,
  unfeatureSeason,
} from '../support/home-fixture.ts';
import {
  ABOUT_HERO,
  ABOUT_TEAM,
  CONTENT_PAGES,
  type ContentPageKey,
  DONATE_BAND,
  GIVE_STEPS_HEADING,
  LEGAL_TEXTS,
  OTHER_WAYS,
  PAGE_BLOCKS,
  publishContent,
  publishContentPages,
  RULE_CARDS,
  RULE_DO_TITLE_RO,
  RULES_HEADING,
  withdrawContent,
} from '../support/pages-fixture.ts';
import {
  APP_ORIGIN,
  DONATE_BUTTON_ID,
  HOME_TAG,
  ORGANISATION,
  WEB_DOWN_ORIGIN,
  WEB_HOME_ORIGIN,
  WEB_LIVE_ORIGIN,
  WEB_ORIGIN,
} from '../support/servers.ts';

// docs/slices/P1-07.md, acceptance tests 16 to 24: the content pages in the browser, against the fifth
// instance of the site with the seeded database and the revisions of support/pages-fixture.ts, against the
// first instance, which has no database, against the second, which has no database and is indexed, and
// against the sixth, whose database cannot be reached. What Mission showed is read where it stands now: the season and
// its contribution on the home page (home.spec.ts), its days on Get ready here, and its old address in redirects.spec.ts.

const LOCALES = ['en', 'ro', 'es'] as const;
type Locale = (typeof LOCALES)[number];

/** The state of the database the tests of the fifth instance change is one: they run one after another. */
test.describe.configure({ mode: 'default' });

// ---------------------------------------------------------------------------------------------------------
// The words of the pages, as packages/i18n and the seed give them
// ---------------------------------------------------------------------------------------------------------

/** The pages' names (`nav.*`; Donate's is `shell.donate`), their titles and, without a hero first, their `h1`. */
const NAMES: Record<ContentPageKey, Record<Locale, string>> = {
  // Its own name (`pages.about.title`); in Spanish "Quiénes somos" is its first part (docs/slices/P1-22.md, 3.14).
  about: { en: 'About us', ro: 'Despre noi', es: 'Sobre nosotros' },
  // Its own name (`ready.title`): Get ready stands at this address (docs/slices/P1-22.md, 3.14).
  rules: { en: 'Get ready', ro: 'Pregătește-te', es: 'Prepárate' },
  'get-involved': { en: 'Donate', ro: 'Donează', es: 'Dona' },
  privacy: { en: 'Privacy', ro: 'Confidențialitate', es: 'Privacidad' },
  terms: { en: 'Terms', ro: 'Termeni', es: 'Condiciones' },
};

/** `pages.<key>.description`: the description of a page whose first block is not a hero (decision 15). */
const DESCRIPTIONS: Record<Exclude<ContentPageKey, 'about'>, Record<Locale, string>> = {
  rules: {
    en: 'The dates of the season, what to bring, our rules and the materials.',
    ro: 'Datele sezonului, ce să iei cu tine, regulile noastre și materialele.',
    es: 'Las fechas de la temporada, qué llevar, nuestras normas y los materiales.',
  },
  'get-involved': {
    en: 'Give to a camp, or help without money.',
    ro: 'Donează pentru o tabără sau ajută fără bani.',
    es: 'Dona para un campamento o ayuda sin dinero.',
  },
  privacy: {
    en: 'What this site and its applications do with personal data.',
    ro: 'Ce fac acest site și aplicațiile sale cu datele personale.',
    es: 'Qué hacen este sitio y sus aplicaciones con los datos personales.',
  },
  terms: {
    en: 'The terms for using this site and its applications.',
    ro: 'Termenii de utilizare a acestui site și a aplicațiilor sale.',
    es: 'Las condiciones de uso de este sitio y de sus aplicaciones.',
  },
};

const EMPTY_TEXT: Record<Locale, string> = {
  en: 'This page is being written. Please come back soon.',
  ro: 'Această pagină este în lucru. Te rugăm să revii în curând.',
  es: 'Estamos escribiendo esta página. Vuelve pronto, por favor.',
};

const HOME_BUTTON: Record<Locale, string> = {
  en: 'Home page',
  ro: 'Pagina principală',
  es: 'Página principal',
};

/**
 * The days of the season on the line of Get ready beside the ones a visitor applies and travels on: when the answers
 * are sent, the training day and the day the teams look back, which has one name here and in the calendar's file.
 */
const LINE_DAYS: Record<Locale, readonly string[]> = {
  en: ['All answers sent', 'Training day', 'Looking back'],
  ro: ['Toate răspunsurile trimise', 'Ziua de instruire', 'Privim înapoi'],
  es: ['Todas las respuestas enviadas', 'Día de formación', 'Miramos atrás'],
};

/** Where the apply action of the seeded season leads while its registration is open (P1-06, decision 6). */
const APPLY = `${APP_ORIGIN}/apply/${HOME_SEASON.slug}`;

/** Where the donate form posts: to the site, which passes it on (packages/core/src/donate.ts). */
const DONATE_ADDRESS = '/donate';

// ---------------------------------------------------------------------------------------------------------
// What each page shows with the fixture's revisions
// ---------------------------------------------------------------------------------------------------------

interface PageView {
  key: ContentPageKey;
  path: string;
  h1: Record<Locale, string>;
  description: Record<Locale, string>;
  /** Texts of the page in English, read at the bare address. */
  english: readonly string[];
  /** Texts the page has in Romanian, read with `?lang=ro`. */
  romanian: readonly string[];
  /** Texts the page has in English only, which `?lang=ro` shows in English. */
  untranslated: readonly string[];
}

const VIEWS: Record<ContentPageKey, Omit<PageView, 'key' | 'path'>> = {
  // The first block is a hero whose headline resolves: it carries the `h1` and gives the description in the
  // languages its sentence is written in; in another one the page's own stands (decision 15).
  about: {
    h1: ABOUT_HERO.headline,
    description: {
      en: ABOUT_HERO.sentence,
      ro: 'Cine suntem, ce facem și oamenii care fac acest lucru.',
      es: 'Quiénes somos, qué hacemos y las personas que lo hacen.',
    },
    english: [ABOUT_TEAM.en, 'Camp coordinator'],
    romanian: [ABOUT_TEAM.ro],
    untranslated: [ABOUT_HERO.sentence, 'Camp coordinator'],
  },
  rules: {
    h1: NAMES.rules,
    description: DESCRIPTIONS.rules,
    english: [RULES_HEADING.en, 'Serve as a team', 'What to wear'],
    romanian: [RULES_HEADING.ro, RULE_DO_TITLE_RO],
    untranslated: ['What to wear', 'A sleeping bag'],
  },
  'get-involved': {
    h1: NAMES['get-involved'],
    description: DESCRIPTIONS['get-involved'],
    english: [GIVE_STEPS_HEADING.en, DONATE_BAND.sentence, OTHER_WAYS.text],
    romanian: [GIVE_STEPS_HEADING.ro],
    untranslated: [DONATE_BAND.sentence, OTHER_WAYS.text],
  },
  privacy: {
    h1: NAMES.privacy,
    description: DESCRIPTIONS.privacy,
    english: [LEGAL_TEXTS.privacy.first.en, LEGAL_TEXTS.privacy.second],
    romanian: [LEGAL_TEXTS.privacy.first.ro],
    untranslated: [LEGAL_TEXTS.privacy.second],
  },
  terms: {
    h1: NAMES.terms,
    description: DESCRIPTIONS.terms,
    english: [LEGAL_TEXTS.terms.first.en, LEGAL_TEXTS.terms.second],
    romanian: [LEGAL_TEXTS.terms.first.ro],
    untranslated: [LEGAL_TEXTS.terms.second],
  },
};

const PAGES: readonly PageView[] = CONTENT_PAGES.map(({ key, path }) => ({
  key,
  path,
  ...VIEWS[key],
}));

// ---------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------

/** The address of `path` in `locale`: English at the bare path, the others with `?lang=` (D-08). */
function addressOf(origin: string, path: string, locale: Locale): string {
  return locale === 'en' ? `${origin}${path}` : `${origin}${path}?lang=${locale}`;
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The `hreflang` and address of each alternate the page declares, in order. */
function alternatesOf(page: Page): Promise<(string | null)[][]> {
  return page
    .locator('link[rel="alternate"]')
    .evaluateAll((links) =>
      links.map((link) => [link.getAttribute('hreflang'), link.getAttribute('href')]),
    );
}

/** The four alternates of `path` (decision 2): the three languages, then x-default at the bare path. */
function expectedAlternates(origin: string, path: string): string[][] {
  return [
    ['en', `${origin}${path}?lang=en`],
    ['ro', `${origin}${path}?lang=ro`],
    ['es', `${origin}${path}?lang=es`],
    ['x-default', `${origin}${path}`],
  ];
}

/** Waits until nothing on the page is still moving, so that a check reads the page as it rests. */
async function settled(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
}

/** The words of the links of `scope`, in order. */
async function linkWords(scope: Locator): Promise<string[]> {
  return (await scope.getByRole('link').allInnerTexts()).map((name) => name.trim());
}

/** What the empty state of a page shows (decision 5; acceptance test 20). */
async function expectEmptyState(
  page: Page,
  origin: string,
  view: { key: ContentPageKey; path: string },
  locale: Locale,
): Promise<void> {
  const response = await page.goto(addressOf(origin, view.path, locale));

  expect(response?.status()).toBe(200);
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page).toHaveTitle(`${NAMES[view.key][locale]} · ${ORGANISATION}`);
  await expect(page.getByRole('banner')).toContainText(ORGANISATION);
  await expect(page.getByRole('contentinfo')).toContainText(ORGANISATION);
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('h1')).toHaveText(NAMES[view.key][locale]);
  await expect(page.getByRole('main')).toContainText(EMPTY_TEXT[locale]);
  await expect(
    page.getByRole('main').getByRole('link', { name: HOME_BUTTON[locale] }),
  ).toHaveAttribute('href', '/');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    addressOf(origin, view.path, locale),
  );
  expect(await alternatesOf(page)).toEqual(expectedAlternates(origin, view.path));
}

// ---------------------------------------------------------------------------------------------------------
// The fifth instance: the seeded database with the fixture's revisions
// ---------------------------------------------------------------------------------------------------------

test.describe('the content pages with the seeded database', { tag: HOME_TAG }, () => {
  test.beforeAll(async () => {
    // The seeded season featured in `registration_open`, with the seed's name, cost notes and region names,
    // whatever an earlier spec left; then the fixture's revision of each page.
    await resetHome();
    await publishContentPages();
  });

  // 16. Each path in the frame, in the three languages.
  for (const view of PAGES) {
    for (const locale of LOCALES) {
      test(`${view.path} answers in the frame with its title, description and addresses (${locale})`, async ({
        page,
      }) => {
        const address = addressOf(WEB_HOME_ORIGIN, view.path, locale);
        const response = await page.goto(address);

        expect(response?.status()).toBe(200);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.getByRole('banner')).toContainText(ORGANISATION);
        await expect(page.getByRole('contentinfo')).toContainText(ORGANISATION);
        await expect(page.locator('h1')).toHaveCount(1);
        await expect(page.locator('h1')).toHaveText(view.h1[locale]);
        // The title keeps the page's name (decision 15).
        await expect(page).toHaveTitle(`${NAMES[view.key][locale]} · ${ORGANISATION}`);
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          view.description[locale],
        );
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', address);
        expect(await alternatesOf(page)).toEqual(expectedAlternates(WEB_HOME_ORIGIN, view.path));

        const main = page.getByRole('main');
        if (locale === 'en') {
          for (const text of view.english) await expect(main).toContainText(text);
        }
        if (locale === 'ro') {
          for (const text of view.romanian) await expect(main).toContainText(text);
          for (const text of view.untranslated) await expect(main).toContainText(text);
        }
        await expect(main).not.toContainText('{season');
      });
    }
  }

  // 17: the days of the season, which Mission listed, stand on the line of Get ready.
  for (const locale of LOCALES) {
    test(`Get ready names the days of the featured season (${locale})`, async ({ page }) => {
      await page.goto(addressOf(WEB_HOME_ORIGIN, '/rules', locale));
      const dates = page.locator('#dates');

      for (const day of LINE_DAYS[locale]) await expect(dates).toContainText(day);
      await expect(dates).toContainText('Example Community Hall');
    });
  }

  // 18, and docs/slices/P1-22.md, 3.14: Get ready draws every list of the page `rules`, in the part it belongs to.
  for (const locale of ['en', 'ro'] as const) {
    test(`Get ready draws every list of the rules in its part (${locale})`, async ({ page }) => {
      await page.goto(addressOf(WEB_HOME_ORIGIN, '/rules', locale));

      for (const [index, card] of RULE_CARDS.entries()) {
        const packing = card.tone === 'bring' || card.tone === 'note';
        const part = page.locator(packing ? '#bring' : '#rules');
        const drawn = part.locator(`#rule-ipagerule${String(index)}0`);
        await expect(drawn).toHaveCount(1);
        await expect(drawn.getByRole('listitem')).toHaveText([...card.items]);
        // The list with the name of its part does not say it twice; every other one is headed by its title.
        const title = locale === 'ro' && card.tone === 'do' ? RULE_DO_TITLE_RO : card.title;
        await expect(part.getByRole('heading', { name: title, exact: true })).toHaveCount(
          card.tone === 'bring' && locale === 'ro' ? 0 : 1,
        );
      }
      // The training day's text names {season.training_day}, which the featured season gives.
      await expect(page.locator('#rules')).toContainText(
        /Every team meets on \S.* to prepare together\./,
      );
    });
  }

  test('Get ready links to its parts at the top, and each link brings its part into sight', async ({
    page,
  }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/rules`);
    const links = page.getByRole('navigation', { name: 'On this page' }).getByRole('link');

    await expect(links.first()).toHaveText('How it goes');
    for (const link of await links.all()) {
      const target = page.locator((await link.getAttribute('href')) ?? 'none');
      await link.click();
      await expect(target.getByRole('heading', { level: 2 })).toBeInViewport();
    }
  });

  test('Get ready has the month of its dates at an address, and a day of it opens its row', async ({
    page,
    blockedRequests,
  }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/rules?month=2027-08#month`);
    const dates = page.locator('#dates');

    await expect(dates.getByRole('table')).toBeInViewport();
    const day = dates.getByRole('table').getByRole('link').first();
    const row = page.locator((await day.getAttribute('href')) ?? 'none');
    await expect(row).not.toHaveAttribute('open');
    await day.click();
    await expect(row).toHaveAttribute('open', '');
    await dates.getByRole('link', { name: 'See them in a list' }).click();
    await expect(page).toHaveURL(`${WEB_HOME_ORIGIN}/rules#dates`);
    await expect(dates.getByRole('table')).toHaveCount(0);
    expect(blockedRequests).toEqual([]);
  });

  test('Get ready opens the fold a named row waits in, and an address cut short is no error', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${WEB_HOME_ORIGIN}/rules`);
    const row = page.locator('#dates details:not([data-agenda-row]) [data-agenda-row]').first();
    await expect(row).toBeHidden();
    const id = await row.getAttribute('id');

    await page.goto('about:blank');
    await page.goto(`${WEB_HOME_ORIGIN}/rules#${id ?? 'none'}`);
    await expect(row).toBeInViewport();
    await expect(row).toHaveAttribute('open', '');

    // A percent sign and what is left of a letter: `decodeURIComponent` throws on it.
    await page.goto('about:blank');
    await page.goto(`${WEB_HOME_ORIGIN}/rules#%E0%A4%A`);
    await expect(page.locator('#dates')).toBeVisible();
    expect(errors).toEqual([]);
  });

  // 19. Donate, at the address of Get involved (docs/slices/P1-22.md, 3.14).
  test('Donate holds the one button, in ink, and the bar’s Apply steps aside while it is in sight', async ({
    page,
  }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/get-involved`);
    const head = page.locator('#give');

    await expect(head).toContainText(DONATE_BAND.sentence);
    await expect(head.locator(`#${DONATE_BAND.key}`)).toHaveCount(1);
    const form = page.getByRole('main').locator('form');
    await expect(form).toHaveCount(1);
    await expect(form).toHaveAttribute('method', /^post$/i);
    await expect(form).toHaveAttribute('action', DONATE_ADDRESS);
    await expect(form.locator('input[name="hosted_button_id"]')).toHaveValue(DONATE_BUTTON_ID);
    await expect(head.getByRole('button', { name: 'Donate' })).toBeInViewport();
    // The provider is named before the visitor leaves for it.
    await expect(head).toContainText('Opens PayPal in this window.');
    await expect(page.getByRole('banner').getByRole('link', { name: 'Apply' })).toBeHidden();
    // A phone's bar has no room for it: the menu holds it there (docs/slices/P1-23.md, section 2).
    await page.setViewportSize({ width: 768, height: 1024 });
    // The foot of the page, since the second part may stand in one screen with the button.
    await page.getByRole('contentinfo').scrollIntoViewIfNeeded();
    await expect(page.getByRole('banner').getByRole('link', { name: 'Apply' })).toBeVisible();
  });

  test('Donate links to its parts at the top, and each link brings its part into sight', async ({
    page,
  }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/get-involved`);
    const links = page.getByRole('navigation', { name: 'On this page' }).getByRole('link');

    await expect(links).toHaveText(['Other ways to give', 'Help without money']);
    for (const link of await links.all()) {
      const target = page.locator((await link.getAttribute('href')) ?? 'none');
      await link.click();
      await expect(target.getByRole('heading', { level: 2 })).toBeInViewport();
    }
  });

  test('Donate shows "other ways to give" in the open, at its own address and at the one of its block', async ({
    page,
    blockedRequests,
  }) => {
    for (const id of ['other', OTHER_WAYS.key]) {
      await page.goto('about:blank');
      await page.goto(`${WEB_HOME_ORIGIN}/get-involved#${id}`);
      await expect(page.locator(`#${id}`)).toBeInViewport();
      await expect(page.locator(`#${id}`)).toContainText(OTHER_WAYS.text);
    }
    // Nobody has written what a gift does, so nothing stands in its place.
    await expect(page.locator('#does')).toHaveCount(0);
    await expect(page.getByRole('main')).not.toContainText('What a gift does');
    expect(blockedRequests).toEqual([]);
  });

  test('Donate offers help without money, each way one tap', async ({ page }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/get-involved#join`);
    const ways = page.locator('[data-ways-in]').getByRole('link');

    await expect(page.locator('#join')).toBeInViewport();
    expect(
      (await ways.evaluateAll((links) => links.map((link) => link.getAttribute('href')))).slice(
        0,
        2,
      ),
    ).toEqual([APPLY, '/about?subject=place#write']);
    await expect(ways.first()).toContainText('From 16 years. Applications are open until 31 May.');
    for (const way of await ways.all()) {
      expect((await way.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });

  test('Privacy says since when, and links to each of its parts', async ({ page }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/privacy`);
    const main = page.getByRole('main');

    await expect(main).toContainText(/Since \d{1,2} \p{L}+ \d{4}/u);
    const links = page.getByRole('navigation', { name: 'On this page' }).getByRole('link');
    await expect(links).toHaveCount(2);
    for (const link of await links.all()) {
      // A finger's height beside the words too (docs/slices/P1-22.md, 3.15).
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      const target = page.locator((await link.getAttribute('href')) ?? 'none');
      await link.click();
      await expect(target.getByRole('heading', { level: 2 })).toBeInViewport();
      await expect(target.getByRole('heading', { level: 2 })).toHaveText(
        (await link.textContent())?.trim() ?? '',
      );
    }
  });

  // The heading of a text page scrolls inside itself at a desk, and what stands past its box is cut: the ring of a
  // link at its left edge needs room there.
  test('Privacy leaves room around its heading for the ring of a link', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${WEB_HOME_ORIGIN}/privacy`);
    const head = page.locator('[data-page-header]');
    const link = head.getByRole('navigation', { name: 'On this page' }).getByRole('link').first();

    await expect(head).toHaveCSS('overflow-y', 'auto');
    const box = await head.boundingBox();
    const at = await link.boundingBox();
    expect((at?.x ?? 0) - (box?.x ?? 0)).toBeGreaterThanOrEqual(5);
  });

  test.describe('with scripts switched off', () => {
    test.use({ javaScriptEnabled: false });

    // The script of the bar gives it the glass once the page has scrolled; the words of the page pass under it.
    test('the bar has its glass from the start, and a link to a part of Donate brings it into sight', async ({
      page,
    }) => {
      await page.goto(`${WEB_HOME_ORIGIN}/get-involved`);
      await expect(page.locator('[data-site-bar] > [aria-hidden="true"]')).toHaveCSS(
        'opacity',
        '1',
      );
      await page
        .getByRole('navigation', { name: 'On this page' })
        .getByRole('link', { name: 'Help without money' })
        .click();
      await expect(page.locator('#help').getByRole('heading', { level: 2 })).toBeInViewport();
    });
  });

  // 22. With content, the pages are in the sitemap, each with its alternates.
  test('the sitemap lists every page, each with its alternates', async ({ request }) => {
    const written = async (): Promise<string> =>
      (await request.get(`${WEB_HOME_ORIGIN}/sitemap.xml`)).text();
    // The pages with something to show are read once a minute (src/shown-pages.ts).
    await expect
      .poll(written, { timeout: 90_000, intervals: [2_000] })
      .toContain(`${WEB_HOME_ORIGIN}/terms`);
    const sitemap = await written();
    for (const { path } of CONTENT_PAGES) {
      const entry = new RegExp(
        `<url>\\s*<loc>${escaped(`${WEB_HOME_ORIGIN}${path}`)}</loc>([\\s\\S]*?)</url>`,
      ).exec(sitemap);
      expect(entry, `the sitemap's entry for ${path}`).not.toBeNull();
      const links = [...(entry?.[1] ?? '').matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map(
        (match) => [match[1], match[2]],
      );
      expect(links).toEqual(expectedAlternates(WEB_HOME_ORIGIN, path));
    }
  });

  // 24, the pages with content.
  for (const view of PAGES) {
    for (const locale of LOCALES) {
      test(`${view.path} passes the accessibility checks and asks no other host (${locale})`, async ({
        page,
        blockedRequests,
      }) => {
        await page.goto(addressOf(WEB_HOME_ORIGIN, view.path, locale));
        await settled(page);

        expect(await a11yViolations(page)).toEqual([]);
        expect(blockedRequests).toEqual([]);
      });
    }
  }

  test.describe('without a featured season', () => {
    test.beforeAll(async () => {
      await unfeatureSeason();
    });
    test.afterAll(async () => {
      await setFeaturedState(HOME_SEASON.state);
    });

    // 17, the second half: a text that names a day of the season is left out, and the rest of the page stands.
    test('Get ready keeps what needs no season and leaves out a text that names one', async ({
      page,
    }) => {
      const response = await page.goto(`${WEB_HOME_ORIGIN}/rules`);
      const main = page.getByRole('main');

      expect(response?.status()).toBe(200);
      await expect(page.locator('h1')).toHaveText(NAMES.rules.en);
      await expect(main).toContainText(RULE_CARDS[0].items[0]);
      await expect(main).not.toContainText('Every team meets on');
      await expect(main).not.toContainText('{season');
    });

    // 24, without a featured season.
    for (const locale of LOCALES) {
      test(`Get ready passes the accessibility checks without a featured season (${locale})`, async ({
        page,
        blockedRequests,
      }) => {
        await page.goto(addressOf(WEB_HOME_ORIGIN, '/rules', locale));
        await settled(page);

        expect(await a11yViolations(page)).toEqual([]);
        expect(blockedRequests).toEqual([]);
      });
    }
  });

  test.describe('a page without a published revision', () => {
    test.beforeAll(async () => {
      await withdrawContent('terms');
    });
    test.afterAll(async () => {
      await publishContent('terms', PAGE_BLOCKS.terms);
    });

    // 20, with the database.
    for (const locale of LOCALES) {
      test(`Terms answers 200 in the frame with its name and the empty state (${locale})`, async ({
        page,
      }) => {
        await expectEmptyState(page, WEB_HOME_ORIGIN, { key: 'terms', path: '/terms' }, locale);
        await expect(page.getByRole('main')).not.toContainText(LEGAL_TEXTS.terms.first.en);
      });
    }

    test('Terms in the empty state passes the accessibility checks', async ({
      page,
      blockedRequests,
    }) => {
      await page.goto(`${WEB_HOME_ORIGIN}/terms`);
      await settled(page);

      expect(await a11yViolations(page)).toEqual([]);
      expect(blockedRequests).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The first instance: no database
// ---------------------------------------------------------------------------------------------------------

test.describe('the content pages without a database', () => {
  // 20, without `DATABASE_WEB_URL`: every page in the empty state.
  for (const view of CONTENT_PAGES) {
    test(`${view.path} answers 200 in the frame with the empty state`, async ({ page }) => {
      await expectEmptyState(page, WEB_ORIGIN, view, 'en');
    });
  }

  test('/rules answers the empty state in Romanian and Spanish', async ({ page }) => {
    await expectEmptyState(page, WEB_ORIGIN, { key: 'rules', path: '/rules' }, 'ro');
    await expectEmptyState(page, WEB_ORIGIN, { key: 'rules', path: '/rules' }, 'es');
  });

  // 24, the empty state.
  for (const view of CONTENT_PAGES) {
    test(`${view.path} in the empty state passes the accessibility checks and asks no other host`, async ({
      page,
      blockedRequests,
    }) => {
      await page.goto(`${WEB_ORIGIN}${view.path}`);
      await settled(page);

      expect(await a11yViolations(page)).toEqual([]);
      expect(blockedRequests).toEqual([]);
    });
  }

  for (const locale of ['ro', 'es'] as const) {
    test(`/get-involved in the empty state passes the accessibility checks (${locale})`, async ({
      page,
    }) => {
      await page.goto(addressOf(WEB_ORIGIN, '/get-involved', locale));
      await settled(page);

      expect(await a11yViolations(page)).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// The second instance: no database, and indexed
// ---------------------------------------------------------------------------------------------------------

test.describe('the content pages without a database on a deployment that is indexed', () => {
  // 20 again, after the review of part 1, ruling 8: this deployment lets its pages be indexed, so the
  // `noindex, nofollow` of the empty state comes from the page alone, and its address and alternates stay.
  test('the home page of this deployment asks nothing of a search engine', async ({ page }) => {
    await page.goto(`${WEB_LIVE_ORIGIN}/`);

    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${WEB_LIVE_ORIGIN}/`,
    );
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });

  // This deployment has a donate action, and "Donate" leads to this page: its button is content.
  test('/get-involved draws the button and the ways to help without money, and may be indexed', async ({
    page,
  }) => {
    await page.goto(`${WEB_LIVE_ORIGIN}/get-involved`);

    await expect(page.locator('h1')).toHaveText(NAMES['get-involved'].en);
    await expect(page.locator('#give form')).toHaveCount(1);
    await expect(page.locator('#help')).toHaveCount(1);
    await expect(page.getByRole('main')).not.toContainText(EMPTY_TEXT.en);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });

  for (const view of CONTENT_PAGES.filter(({ key }) => key !== 'get-involved')) {
    test(`${view.path} answers 200 in the frame with the empty state, not to be indexed`, async ({
      page,
    }) => {
      await expectEmptyState(page, WEB_LIVE_ORIGIN, view, 'en');
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// The sixth instance: a database that cannot be reached
// ---------------------------------------------------------------------------------------------------------

test.describe('the content pages while the database cannot be reached', () => {
  // 21.
  for (const view of CONTENT_PAGES) {
    test(`${view.path} answers 500 with the error page, not to be indexed and with no address`, async ({
      page,
    }) => {
      const response = await page.goto(`${WEB_DOWN_ORIGIN}${view.path}`);

      expect(response?.status()).toBe(500);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.locator('h1')).toHaveText('Something went wrong');
      await expect(page.getByRole('main')).toContainText(
        'This page could not be shown. Please try again in a moment.',
      );
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
        'content',
        'noindex, nofollow',
      );
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
      await expect(page.locator('link[rel="alternate"]')).toHaveCount(0);
      await expect(page.getByRole('main')).not.toContainText(EMPTY_TEXT.en);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// 22. The navigation and the sitemap
// ---------------------------------------------------------------------------------------------------------

/**
 * The pages of the site in the navigation's order (src/navigation.ts), as the preview page draws its frame with every
 * one: the bar, the menu and the footer name the same three (docs/slices/P1-22.md, section 2, "The site").
 */
const SITE_PAGES = ['Get ready', 'About us', 'Donate'];
const FRAME = `${WEB_ORIGIN}/preview/shell`;

test.describe('the navigation of the frame', () => {
  test.describe('on a wide screen', () => {
    test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

    test('the bar and the footer show the three pages of the site, and the footer the legal ones', async ({
      page,
    }) => {
      await page.goto(FRAME);

      const footer = page.getByRole('contentinfo');
      expect(await linkWords(footer.getByRole('navigation', { name: 'Footer' }))).toEqual([
        ...SITE_PAGES,
        'Sign in',
      ]);
      for (const [name, path] of [
        ['Privacy', '/privacy'],
        ['Terms', '/terms'],
        ['Get ready', '/rules'],
      ] as const) {
        await expect(footer.getByRole('link', { name, exact: true })).toHaveAttribute('href', path);
      }

      const bar = page.getByRole('banner').getByRole('navigation', { name: 'Main menu' });
      expect(await linkWords(bar)).toEqual(SITE_PAGES);
      await expect(page.getByRole('banner').getByRole('button', { name: 'Menu' })).toBeHidden();
    });
  });

  test('the menu sheet lists the pages of the site and not the legal pages', async ({ page }) => {
    await page.goto(FRAME);
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();

    // Each name has the line of what the page holds under it.
    const names = (await linkWords(menu.getByRole('navigation'))).map((row) => row.split('\n')[0]);
    expect(names).toEqual(SITE_PAGES);
    await expect(menu.getByRole('link', { name: /^Donate/ })).toHaveAttribute(
      'href',
      '/get-involved#give',
    );
  });

  // docs/slices/P1-07.md held that a page file is all a page needs to appear; it now needs something to
  // show as well, so that no link of the frame leads to "This page is being written".
  test('a site with nothing published names no page, in the frame and the sitemap', async ({
    page,
    request,
  }) => {
    await page.goto(`${WEB_ORIGIN}/about`);
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('navigation')).toHaveCount(0);

    const written = await (await request.get(`${WEB_ORIGIN}/sitemap.xml`)).text();
    expect([...written.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1])).toEqual(
      ['/', '/newsletter'].map((path) => `${WEB_ORIGIN}${path}`),
    );
  });
});

// ---------------------------------------------------------------------------------------------------------
// 23. Eight cards of fifteen items on a narrow phone
// ---------------------------------------------------------------------------------------------------------

interface CardsLayout {
  /** The number of items of each card of the block that holds eight cards; null without such a block. */
  items: number[] | null;
  /** Each pair of elements that overlap, and each element that reaches past its card. */
  faults: string[];
  scrollWidth: number;
  clientWidth: number;
}

/**
 * The layout of the `rule_cards` block of the long preview: the section that holds eight cards, the cards
 * of which must not overlap one another, and inside each card the title and the items, which must not
 * overlap one another or reach past the card.
 */
function cardsLayout(page: Page): Promise<CardsLayout> {
  return page.evaluate((): CardsLayout => {
    const root = document.documentElement;
    const sections = [...document.querySelectorAll('main section[id]')];
    const block = sections.find((section) => section.querySelectorAll('article').length === 8);
    if (block === undefined) {
      return {
        items: null,
        faults: [],
        scrollWidth: root.scrollWidth,
        clientWidth: root.clientWidth,
      };
    }
    const overlap = (a: DOMRect, b: DOMRect): boolean =>
      a.left < b.right - 0.5 &&
      b.left < a.right - 0.5 &&
      a.top < b.bottom - 0.5 &&
      b.top < a.bottom - 0.5;
    const faults: string[] = [];
    const cards = [...block.querySelectorAll('article')];
    const boxes = cards.map((card) => card.getBoundingClientRect());
    boxes.forEach((first, i) => {
      boxes.slice(i + 1).forEach((second, offset) => {
        if (overlap(first, second))
          faults.push(`card ${String(i)} and card ${String(i + offset + 1)}`);
      });
    });
    cards.forEach((card, i) => {
      const frame = card.getBoundingClientRect();
      const parts = [...card.querySelectorAll('h2, h3, h4'), ...card.querySelectorAll('li')].map(
        (element) => element.getBoundingClientRect(),
      );
      parts.forEach((first, a) => {
        parts.slice(a + 1).forEach((second, offset) => {
          if (overlap(first, second)) {
            faults.push(`card ${String(i)}: parts ${String(a)} and ${String(a + offset + 1)}`);
          }
        });
      });
      for (const element of card.querySelectorAll('*')) {
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (getComputedStyle(element).position === 'absolute') continue;
        if (
          rect.left < frame.left - 1 ||
          rect.right > frame.right + 1 ||
          rect.top < frame.top - 1 ||
          rect.bottom > frame.bottom + 1
        ) {
          faults.push(`card ${String(i)}: ${element.tagName.toLowerCase()} outside the card`);
        }
      }
    });
    return {
      items: cards.map((card) => card.querySelectorAll('li').length),
      faults,
      scrollWidth: root.scrollWidth,
      clientWidth: root.clientWidth,
    };
  });
}

test.describe('the rule cards at their limits', () => {
  for (const width of [320, 375]) {
    test.describe(`on a screen ${String(width)} wide`, () => {
      test.use({ viewport: { width, height: 667 } });

      test('lay out eight cards of fifteen items with nothing overlapping and no sideways scroll', async ({
        page,
      }) => {
        await page.goto(`${WEB_ORIGIN}/preview/blocks?long`);
        await page.waitForLoadState('networkidle');

        const layout = await cardsLayout(page);
        expect(layout.items).toEqual(Array.from({ length: 8 }, () => 15));
        expect(layout.faults).toEqual([]);
        expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
      });
    });
  }
});
