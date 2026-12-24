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
  MISSION_LEAVE,
  MISSION_QUESTION,
  MISSION_STEPS_HEADING,
  MISSION_TRAIN,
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

// docs/slices/P1-07.md, acceptance tests 16 to 24: the six content pages in the browser, against the fifth
// instance of the site with the seeded database and the revisions of support/pages-fixture.ts, against the
// first instance, which has no database, against the second, which has no database and is indexed, and
// against the sixth, whose database cannot be reached.

const LOCALES = ['en', 'ro', 'es'] as const;
type Locale = (typeof LOCALES)[number];

/** The state of the database the tests of the fifth instance change is one: they run one after another. */
test.describe.configure({ mode: 'default' });

// ---------------------------------------------------------------------------------------------------------
// The words of the pages, as packages/i18n and the seed give them
// ---------------------------------------------------------------------------------------------------------

/** The pages' names (`nav.*`), which are their titles and, without a hero first, their `h1`. */
const NAMES: Record<ContentPageKey, Record<Locale, string>> = {
  about: { en: 'About', ro: 'Despre noi', es: 'Quiénes somos' },
  mission: { en: 'Mission', ro: 'Misiunea', es: 'La misión' },
  rules: { en: 'Rules & packing', ro: 'Reguli și bagaj', es: 'Normas y equipaje' },
  'get-involved': { en: 'Get involved', ro: 'Implică-te', es: 'Participa' },
  privacy: { en: 'Privacy', ro: 'Confidențialitate', es: 'Privacidad' },
  terms: { en: 'Terms', ro: 'Termeni', es: 'Condiciones' },
};

/** `pages.<key>.description`: the description of a page whose first block is not a hero (decision 15). */
const DESCRIPTIONS: Record<Exclude<ContentPageKey, 'about'>, Record<Locale, string>> = {
  mission: {
    en: 'The next mission: its dates, the contribution and how to take part.',
    ro: 'Următoarea misiune: datele, contribuția și cum poți participa.',
    es: 'La próxima misión: sus fechas, la aportación y cómo participar.',
  },
  rules: {
    en: 'How we serve together, what to wear and what to bring.',
    ro: 'Cum slujim împreună, ce să porți și ce să iei cu tine.',
    es: 'Cómo servimos juntos, qué ponerse y qué llevar.',
  },
  'get-involved': {
    en: 'Ways to take part, to give and to prepare.',
    ro: 'Moduri de a participa, de a dărui și de a te pregăti.',
    es: 'Formas de participar, de donar y de prepararse.',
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

/** The seeded season's name (packages/db/src/seed/data.ts). */
const SEASON_NAME: Record<Locale, string> = {
  en: 'Summer Camps 2027',
  ro: 'Tabere de vară 2027',
  es: 'Campamentos de verano 2027',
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

const MISSION_NONE: Record<Locale, string> = {
  en: 'The next mission has not been announced yet.',
  ro: 'Următoarea misiune nu a fost anunțată încă.',
  es: 'La próxima misión aún no se ha anunciado.',
};

/** The labels of the season's days, in decision 7's order (`mission.date.*`). */
const DATE_LABELS: Record<Locale, readonly string[]> = {
  en: [
    'Registration opens',
    'Apply by',
    'Training day',
    'The mission begins',
    'The mission ends',
    'Evaluation day',
  ],
  ro: [
    'Înscrierile se deschid',
    'Înscrieri până pe',
    'Ziua de instruire',
    'Misiunea începe',
    'Misiunea se încheie',
    'Ziua de evaluare',
  ],
  es: [
    'Se abren las inscripciones',
    'Se cierran las inscripciones',
    'Día de formación',
    'Comienza la misión',
    'Termina la misión',
    'Día de evaluación',
  ],
};

/** The words a screen reader hears before a card's title (`blocks.ruleCards.<tone>`). */
const TONE_WORDS: Record<Locale, Record<(typeof RULE_CARDS)[number]['tone'], string>> = {
  en: { do: 'Do', dont: "Don't", bring: 'Bring', note: 'Good to know' },
  ro: { do: 'De făcut', dont: 'De evitat', bring: 'De adus', note: 'Bine de știut' },
  es: { do: 'Qué hacer', dont: 'Qué evitar', bring: 'Qué llevar', note: 'Conviene saber' },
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
  // With a featured season its name is the `h1` (the lead's ruling 1).
  mission: {
    h1: SEASON_NAME,
    // After the days of the season, as in every preview of it (docs/slices/P1-21.md, "Link previews").
    description: {
      en: `2\u2009–\u200913 August 2027. ${DESCRIPTIONS.mission.en}`,
      ro: `2–13 august 2027. ${DESCRIPTIONS.mission.ro}`,
      es: `2–13 de agosto de 2027. ${DESCRIPTIONS.mission.es}`,
    },
    english: [MISSION_STEPS_HEADING.en, MISSION_TRAIN.text, MISSION_QUESTION.question],
    romanian: [MISSION_STEPS_HEADING.ro],
    untranslated: [MISSION_TRAIN.text, MISSION_QUESTION.question],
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

/** The season's section of the Mission page. */
const seasonSection = (page: Page): Locator => page.locator('[data-mission-season]');

/** Opens the disclosure of every date, and gives its labels, in order. */
async function dateLabels(page: Page): Promise<string[]> {
  const dates = seasonSection(page).locator('details');
  await expect(dates).not.toHaveAttribute('open');
  await dates.locator('summary').click();
  const labels = await dates.locator('dt > span:first-child > span:first-child').allInnerTexts();
  return labels.map((label) => label.trim());
}

/** The contribution of the region whose chip is pressed: the one amount in sight, with its note. */
async function contributionOf(page: Page, region: string): Promise<string> {
  const section = seasonSection(page);
  await section
    .locator('label')
    .filter({ hasText: new RegExp(`^\\s*${escaped(region)}\\s*$`) })
    .click();
  await expect(section.getByRole('radio', { name: region, exact: true })).toBeChecked();
  const amounts = section.locator('#contribution-amounts li:visible');
  await expect(amounts).toHaveCount(1);
  return (await amounts.innerText()).trim();
}

/** A card of a `rule_cards` block, by the name a screen reader gives it: its tone's word, then its title. */
function ruleCard(scope: Page | Locator, word: string, title: string): Locator {
  return scope.getByRole('article', {
    name: new RegExp(`^${escaped(word)}\\b.*${escaped(title)}$`),
  });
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

test.describe('the six pages with the seeded database', { tag: HOME_TAG }, () => {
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
        // The title keeps the page's name, the Mission page's too (decision 15).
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

  // 17. The Mission page with the seeded featured season.
  test('Mission shows the featured season: its name, three large facts, one contribution at a time and every date', async ({
    page,
  }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/mission`);
    const main = page.getByRole('main');
    const section = seasonSection(page);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(SEASON_NAME.en);
    // The page's own name is not drawn as a heading beside the season's (the lead's ruling 1).
    await expect(main.getByRole('heading', { name: NAMES.mission.en, exact: true })).toHaveCount(0);

    for (const label of ['When', 'Apply by', 'Contribution']) {
      await expect(
        section.locator('dt').filter({ hasText: new RegExp(`^${label}$`) }),
      ).toBeVisible();
    }
    expect(await dateLabels(page)).toEqual(DATE_LABELS.en);
    // The hour and the place are the training day's own line.
    const training = section.locator('details dt').filter({ hasText: 'Training day' });
    await expect(training).toContainText('Example Community Hall');
    await expect(training).toContainText('1 Example Street, Example Town');
    await expect(training).toContainText(/10[:.]00/);

    const regions = section.getByRole('radio');
    await expect(regions).toHaveCount(3);
    expect(await contributionOf(page, 'East')).toContain('A voluntary contribution');
    expect(await contributionOf(page, 'West')).toMatch(/100/);
    expect(await contributionOf(page, 'Americas')).toMatch(/300/);

    // The apply action while registration is open: one anchor, as the primary action of the page.
    const anchor = page.locator('[data-apply-anchor]');
    await expect(anchor).toHaveCount(1);
    await expect(anchor).toHaveAttribute('href', APPLY);

    // The season section comes before the page's blocks (decision 7).
    const steps = main.getByRole('heading', { name: MISSION_STEPS_HEADING.en });
    const stepsTop = (await steps.boundingBox())?.y ?? 0;
    expect((await section.boundingBox())?.y ?? Number.POSITIVE_INFINITY).toBeLessThan(stepsTop);

    // The page ends with something to press.
    await expect(page.locator('[data-closing-action]').getByRole('link')).toHaveAttribute(
      'href',
      APPLY,
    );
  });

  for (const locale of LOCALES) {
    test(`Mission writes {season.start} in a block as a long date (${locale})`, async ({
      page,
    }) => {
      // Spanish has no text of its own for the step: it shows the English, marked as English, and a date
      // inside it takes the form of the text's language (the design pass of 2026-12-07).
      await page.goto(addressOf(WEB_HOME_ORIGIN, '/mission', locale));
      const words = locale === 'ro' ? MISSION_LEAVE.ro : MISSION_LEAVE.en;
      const month = locale === 'ro' ? 'august' : 'August';
      await expect(page.getByRole('main')).toContainText(
        new RegExp(`${escaped(words.before)}\\d{1,2} ${month} 20\\d\\d${escaped(words.after)}`),
      );
    });
  }

  test('Mission shows the region without an amount by its note, in Romanian', async ({ page }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/mission?lang=ro`);

    expect(await dateLabels(page)).toEqual(DATE_LABELS.ro);
    expect(await contributionOf(page, 'Est')).toContain('O contribuție benevolă');
    await expect(seasonSection(page).getByRole('radio', { name: 'Americi' })).toHaveCount(1);
  });

  // 18. The Rules page: a card of each tone.
  for (const locale of ['en', 'ro'] as const) {
    test(`Rules draws a card of each tone, each named with its tone (${locale})`, async ({
      page,
    }) => {
      await page.goto(addressOf(WEB_HOME_ORIGIN, '/rules', locale));
      const main = page.getByRole('main');

      await expect(main.getByRole('article')).toHaveCount(RULE_CARDS.length);
      for (const card of RULE_CARDS) {
        const title = locale === 'ro' && card.tone === 'do' ? RULE_DO_TITLE_RO : card.title;
        const drawn = ruleCard(main, TONE_WORDS[locale][card.tone], title);
        await expect(drawn).toHaveCount(1);
        await expect(drawn.getByRole('listitem')).toHaveCount(card.items.length);
        for (const item of card.items) await expect(drawn).toContainText(item);
      }
      // The training day's text names {season.training_day}, which the featured season gives.
      await expect(main).toContainText(/Every team meets on \S.* to prepare together\./);
    });
  }

  // 19. Get involved: the ways in, the giving section, the rows of who is already coming.
  test('Get involved offers three ways right under its head, each one tap', async ({ page }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/get-involved`);
    const ways = page.locator('[data-ways-in]').getByRole('link');

    await expect(ways).toHaveCount(3);
    expect(
      await ways.evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
    ).toEqual([APPLY, '#give', '/contact/location']);
    for (const way of await ways.all()) {
      expect((await way.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });

  test('Get involved holds the donate form in its giving section, as the site has a donate button', async ({
    page,
  }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/get-involved`);
    const section = page.locator('#give');

    await expect(section).toContainText(DONATE_BAND.sentence);
    await expect(section.locator(`#${DONATE_BAND.key}`)).toHaveCount(1);
    const form = section.locator('form');
    await expect(form).toHaveCount(1);
    await expect(form).toHaveAttribute('method', /^post$/i);
    await expect(form).toHaveAttribute('action', DONATE_ADDRESS);
    await expect(form.locator('input[name="hosted_button_id"]')).toHaveValue(DONATE_BUTTON_ID);
    await expect(section.getByRole('button', { name: 'Donate' })).toBeVisible();
    // The provider is named before the visitor leaves for it.
    await expect(section).toContainText('Opens PayPal');
  });

  test('Get involved folds "other ways to give" under the giving section, which a link into it opens', async ({
    page,
    blockedRequests,
  }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/get-involved`);
    const target = page.locator(`#${OTHER_WAYS.key}`);
    await expect(target).toBeHidden();
    await page.locator('#give summary').click();
    await expect(target).toContainText(OTHER_WAYS.text);
    await expect(target).toBeVisible();

    await page.goto('about:blank');
    await page.goto(`${WEB_HOME_ORIGIN}/get-involved#${OTHER_WAYS.key}`);
    await expect(target).toBeInViewport();
    expect(blockedRequests).toEqual([]);
  });

  test("Get involved leads to the Rules page for the packing list, and draws none of that page's cards", async ({
    page,
  }) => {
    await page.goto(`${WEB_HOME_ORIGIN}/get-involved`);
    const main = page.getByRole('main');

    await expect(main.getByRole('article')).toHaveCount(0);
    // To the packing list itself, not to the head of the page above it.
    await main.getByRole('link', { name: 'What to bring' }).click();
    await expect(page).toHaveURL(/\/rules#rule-/);
    await expect(page.locator(`[id="${new URL(page.url()).hash.slice(1)}"]`)).toBeInViewport();
  });

  // 22. With content, the pages are in the sitemap, each with its alternates.
  test('the sitemap lists the six pages, each with its alternates', async ({ request }) => {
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

  // 24, the six pages with content.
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

    // 17, the second half.
    test('Mission says the next mission is not announced and keeps the blocks without a variable', async ({
      page,
    }) => {
      const response = await page.goto(`${WEB_HOME_ORIGIN}/mission`);
      const main = page.getByRole('main');

      expect(response?.status()).toBe(200);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.locator('h1')).toHaveText(NAMES.mission.en);
      await expect(main).toContainText(MISSION_NONE.en);
      await expect(main).not.toContainText(SEASON_NAME.en);
      await expect(seasonSection(page)).toHaveCount(0);
      await expect(page.locator('[data-apply-anchor]')).toHaveCount(0);

      await expect(main).toContainText(MISSION_QUESTION.question);
      await expect(main).toContainText(MISSION_TRAIN.text);
      await expect(main).not.toContainText(MISSION_LEAVE.en.before.trim());
      await expect(main).not.toContainText('{season');
    });

    // 24, the Mission page without a featured season.
    for (const locale of LOCALES) {
      test(`Mission passes the accessibility checks without a featured season (${locale})`, async ({
        page,
        blockedRequests,
      }) => {
        await page.goto(addressOf(WEB_HOME_ORIGIN, '/mission', locale));
        await expect(page.getByRole('main')).toContainText(MISSION_NONE[locale]);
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

test.describe('the six pages without a database', () => {
  // 20, without `DATABASE_WEB_URL`: every page in the empty state, Mission included.
  for (const view of CONTENT_PAGES) {
    test(`${view.path} answers 200 in the frame with the empty state`, async ({ page }) => {
      await expectEmptyState(page, WEB_ORIGIN, view, 'en');
      await expect(page.getByRole('main')).not.toContainText(MISSION_NONE.en);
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

test.describe('the six pages without a database on a deployment that is indexed', () => {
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

  // This deployment has a donate action, and "Donate" leads to Get involved: its giving section is content.
  test('/get-involved draws the ways in and the giving section, and may be indexed', async ({
    page,
  }) => {
    await page.goto(`${WEB_LIVE_ORIGIN}/get-involved`);

    await expect(page.locator('h1')).toHaveText(NAMES['get-involved'].en);
    await expect(page.locator('#give form')).toHaveCount(1);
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

test.describe('the six pages while the database cannot be reached', () => {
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
 * The pages of the site in the navigation's order (src/navigation.ts), as the preview page draws its frame
 * with every one. The bar holds the first four (after the review of part 1, ruling 10).
 */
const SITE_PAGES = [
  'Mission',
  'About',
  'Resources',
  'Get involved',
  'Rules & packing',
  'Calendar',
  'Testimonials',
  'Gallery',
  'Contact',
];
/** The menu's order: the four large rows, then the small links. */
const MENU_PAGES = [
  'Mission',
  'About',
  'Get involved',
  'Calendar',
  'Resources',
  'Rules & packing',
  'Testimonials',
  'Gallery',
  'Contact',
];
const FRAME = `${WEB_ORIGIN}/preview/shell`;

test.describe('the navigation of the frame', () => {
  test.describe('on a wide screen', () => {
    test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

    test('the bar shows the first four pages of the site and the footer every page and the legal ones', async ({
      page,
    }) => {
      await page.goto(FRAME);

      const footer = page.getByRole('contentinfo');
      expect(await linkWords(footer.getByRole('navigation', { name: 'Footer' }))).toEqual([
        ...SITE_PAGES,
        'Donate',
        'Sign in',
      ]);
      for (const [name, path] of [
        ['Privacy', '/privacy'],
        ['Terms', '/terms'],
        ['Rules & packing', '/rules'],
      ] as const) {
        await expect(footer.getByRole('link', { name, exact: true })).toHaveAttribute('href', path);
      }

      const bar = page.getByRole('banner').getByRole('navigation', { name: 'Main menu' });
      expect(await linkWords(bar)).toEqual(SITE_PAGES.slice(0, 4));
      await expect(page.getByRole('banner').getByRole('button', { name: 'Menu' })).toBeHidden();
    });
  });

  test('the menu sheet lists the pages of the site and not the legal pages', async ({ page }) => {
    await page.goto(FRAME);
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu).toBeVisible();

    expect(await linkWords(menu.getByRole('navigation'))).toEqual(MENU_PAGES);
    await expect(menu.getByRole('link', { name: 'Get involved', exact: true })).toHaveAttribute(
      'href',
      '/get-involved',
    );
  });

  // docs/slices/P1-07.md held that a page file is all a page needs to appear; it now needs something to
  // show as well, so that no link of the frame leads to "This page is being written".
  test('a site with nothing published lists its contact page alone, in the frame and the sitemap', async ({
    page,
    request,
  }) => {
    await page.goto(`${WEB_ORIGIN}/about`);
    await page.getByRole('banner').getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    expect(await linkWords(menu.getByRole('navigation'))).toEqual(['Contact']);

    const written = await (await request.get(`${WEB_ORIGIN}/sitemap.xml`)).text();
    expect([...written.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1])).toEqual(
      ['/', '/contact', '/contact/location', '/newsletter'].map((path) => `${WEB_ORIGIN}${path}`),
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
