// Hardening P1-18 (docs/hardening.md, "the pages moved into the panel"): where the address of the preview of a page
// leads (to which version, in which language, and with which language of the editor), the phone's link back of the
// questions preview, and the names the panel's trail gives a resource and a version of the questions. The pages are drawn
// with the container API; the stores are stand-ins and every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, TARGET_A } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { definitionSchema } from '@platform/forms/definition';
import { getDefinition, listVersions, type StoredDefinition } from '@platform/forms/store';
import { translator } from '@platform/i18n';
import { getResource, hasLyrics, taggableSeasons } from '@platform/resources/store';
import { getSeason, type Season } from '@platform/season/store';

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import PagePreview from '../src/pages/admin/pages/[key]/preview.astro';
import QuestionsPreview from '../src/pages/admin/seasons/[season]/questions/[version]/preview.astro';
import MaterialPage from '../src/pages/materials/[resource].astro';
import { loadSettings } from '../src/settings.ts';

const standIn = vi.hoisted(() => {
  const empty = (): Promise<{ rows: never[]; rowCount: number }> =>
    Promise.resolve({ rows: [], rowCount: 0 });
  const client = { query: empty, release: (): void => undefined };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query: empty,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { client, pool };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('@platform/season/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getSeason: vi.fn() };
});

vi.mock('@platform/forms/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, listVersions: vi.fn(), getDefinition: vi.fn() };
});

vi.mock('@platform/resources/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getResource: vi.fn(), hasLyrics: vi.fn(), taggableSeasons: vi.fn() };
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

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no ${name}`);
  return { ...actor, secondFactor: true };
}

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_editor',
  verifiedEmail: undefined,
};

function accessOf(actor: Actor): Access {
  return { session: SESSION, person: actor.person, actor, decision: undefined };
}

interface Drawn {
  status: number;
  body: string;
  /** The path the page left for the middleware's 303, if any. */
  seeOther: string | undefined;
}

/** The answer of `page` to a GET of `path`, in the session of `actor`. */
async function draw(
  page: typeof PagePreview,
  path: string,
  params: Record<string, string>,
  options: { actor?: Actor; acceptLanguage?: string } = {},
): Promise<Drawn> {
  const headers = new Headers();
  if (options.acceptLanguage !== undefined) headers.set('accept-language', options.acceptLanguage);
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: accessOf(options.actor ?? persona('editor')),
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(new URL(path, APP_ORIGIN), { method: 'GET', headers }),
    params,
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), seeOther: locals.seeOther };
}

interface Anchor {
  href: string;
  text: string;
  classes: string[];
}

function anchorsOf(markup: string): Anchor[] {
  const found: Anchor[] = [];
  for (const match of markup.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a>/g)) {
    const attributes = match[1] ?? '';
    const href = /\bhref="([^"]*)"/.exec(attributes)?.[1];
    if (href === undefined) continue;
    found.push({
      href: href.replace(/&amp;/g, '&'),
      text: (match[2] ?? '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
      classes: (/\bclass="([^"]*)"/.exec(attributes)?.[1] ?? '').split(/\s+/),
    });
  }
  return found;
}

/** The way back before the title. */
const wayBack = (markup: string) =>
  anchorsOf(markup).find((anchor) => anchor.classes.includes('pn-back'));
const backOf = (markup: string): string | undefined => wayBack(markup)?.href;

beforeEach(() => {
  vi.mocked(withContext).mockImplementation((async (
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The layout reads the season of the frame and the person's name in their own context: none here.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return Promise.resolve(undefined);
    return work(standIn.client);
  }) as unknown as typeof withContext);
});

// ---------------------------------------------------------------------------------------------------------
// The preview of a page
// ---------------------------------------------------------------------------------------------------------

// The page stands in its editor (docs/slices/P1-23.md, section 4), and the address of the preview leads on to it. What
// the preview answered for no revision, for one out of form and for each language is held for the page in the frame by
// page-canvas.render.test.ts.
const KEY = 'home';
const PREVIEW = `/admin/pages/${KEY}/preview`;

describe('the address of the preview of a page leads on to the page', () => {
  /** Where the address leads, its query as pairs. */
  const leads = async (query: string, acceptLanguage?: string) => {
    const drawn = await draw(
      PagePreview,
      `${PREVIEW}${query}`,
      { key: KEY },
      acceptLanguage === undefined ? {} : { acceptLanguage },
    );
    const to = new URL(drawn.seeOther ?? '/nowhere', APP_ORIGIN);
    expect(to.pathname, query).toBe(`/website/${KEY}`);
    return Object.fromEntries(to.searchParams);
  };

  test('without a revision, or with the draft, to the page that is written', async () => {
    expect(await leads('')).toEqual({});
    expect(await leads('?revision=draft')).toEqual({});
  });

  test('with a revision to that version, and with one out of form to the page', async () => {
    expect(await leads('?revision=4')).toEqual({ show: 'versions', version: '4' });
    for (const asked of ['abc', '0', '-1', '04', '1.5', ''])
      expect(await leads(`?revision=${asked}`), `revision=${asked}`).toEqual({});
  });

  test('with the language it was drawn in as the one that is written in, where it is one of the three', async () => {
    // The page opens with its English words, so that language is not written into the address.
    for (const lang of ['en', 'ro', 'es'])
      expect(await leads(`?lang=${lang}`), lang).toEqual(lang === 'en' ? {} : { text: lang });
    for (const lang of ['fr', 'EN', 'xx', ''])
      expect(await leads(`?lang=${lang}`), `lang=${lang}`).toEqual({});
    // The language of the browser is no choice, and is not written into the address.
    expect(await leads('', 'ro')).toEqual({});
  });

  test('with the language of the editor it was opened from, and with none where it named none', async () => {
    expect(await leads('?revision=draft&lang=es&editor=ro')).toEqual({ text: 'es', lang: 'ro' });
    expect(await leads('?revision=draft&lang=es')).toEqual({ text: 'es' });
  });

  test('a key that is no page of the site is 404, and leads nowhere', async () => {
    const drawn = await draw(PagePreview, '/admin/pages/example-page/preview', {
      key: 'example-page',
    });
    expect([drawn.status, drawn.seeOther]).toEqual([404, undefined]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The preview of a version of the questions
// ---------------------------------------------------------------------------------------------------------

const SEASON = TARGET_A.season ?? '';
const QUESTIONS = `/admin/seasons/${SEASON}/questions`;
const VERSION_ID = '5eed0111-0000-4000-8000-000000000001';

function season(): Season {
  return {
    id: SEASON,
    slug: 'example-season',
    name: { en: 'Example Season', ro: 'Sezonul Exemplu', es: 'Temporada Ejemplo' },
    place: null,
    kind: 'mission',
    timeZone: 'Europe/Madrid',
    featured: false,
    state: 'draft',
    autoAdvance: true,
    version: 3,
    registrationOpensOn: null,
    registrationClosesOn: null,
    trainingDay: null,
    startsOn: null,
    endsOn: null,
    evaluationDay: null,
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: null,
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    startsAt: null,
    hero: null,
    createdAt: new Date('2026-11-01T09:00:00.000Z'),
    updatedAt: new Date('2026-11-01T09:00:00.000Z'),
  };
}

function version(): StoredDefinition {
  return {
    id: VERSION_ID,
    seasonId: SEASON,
    kind: 'application',
    version: 1,
    status: 'published',
    definition: definitionSchema.parse({
      questions: [
        {
          key: 'qshorttext1',
          type: 'short_text',
          label: { en: 'Example words', ro: 'Cuvinte exemplu', es: 'Palabras de ejemplo' },
          required: false,
          class: 'C2',
          maxLength: 100,
        },
      ],
    }),
    createdBy: persona('coordinator of season A').person,
    createdAt: new Date('2026-12-01T09:00:00.000Z'),
    updatedAt: new Date('2026-12-01T10:00:00.000Z'),
    publishedAt: new Date('2026-12-01T10:00:00.000Z'),
    publishedBy: persona('coordinator of season A').person,
  };
}

function questionsHold(): void {
  vi.mocked(getSeason).mockImplementation((_client, id) =>
    Promise.resolve(id === SEASON ? season() : null),
  );
  vi.mocked(listVersions).mockResolvedValue([
    { id: VERSION_ID, version: 1, status: 'published', publishedAt: version().publishedAt },
  ]);
  vi.mocked(getDefinition).mockImplementation((_client, id) =>
    Promise.resolve(id === VERSION_ID ? version() : null),
  );
}

describe('the preview of a version of the questions', () => {
  const asked = { season: SEASON, version: '1' };
  const coordinator = { actor: persona('coordinator of season A') };

  test("the phone's link back leads to the version in the editor's language", async () => {
    questionsHold();
    const romanian = await draw(
      QuestionsPreview,
      `${QUESTIONS}/1/preview?lang=es&editor=ro`,
      asked,
      coordinator,
    );
    expect(romanian.status).toBe(200);
    expect(backOf(romanian.body)).toBe(`${QUESTIONS}/1?lang=ro`);

    const spanish = await draw(
      QuestionsPreview,
      `${QUESTIONS}/1/preview?lang=ro&editor=es`,
      asked,
      coordinator,
    );
    expect(backOf(spanish.body)).toBe(`${QUESTIONS}/1?lang=es`);

    // The control: opened with no language to come back to, the link names none.
    const none = await draw(QuestionsPreview, `${QUESTIONS}/1/preview?lang=es`, asked, coordinator);
    expect(backOf(none.body)).toBe(`${QUESTIONS}/1`);
  });

  // The season stands in the frame (docs/slices/P1-23.md, section 3), so that the way back does not say it.
  test('the way back names the version', async () => {
    questionsHold();
    const drawn = await draw(
      QuestionsPreview,
      `${QUESTIONS}/1/preview?lang=en`,
      asked,
      coordinator,
    );
    expect(drawn.status).toBe(200);
    expect(wayBack(drawn.body)?.text).toBe(t('questions.versions.number', { number: '1' }));
  });
});

// ---------------------------------------------------------------------------------------------------------
// The names of the records
// ---------------------------------------------------------------------------------------------------------

describe('a record is called by its own name', () => {
  test('a resource, by its title in the heading', async () => {
    const id = '5eed0097-0000-4000-8000-000000000001';
    vi.mocked(getResource).mockResolvedValue({
      id,
      kind: 'lesson',
      title: { en: 'Example lesson of the sheep' },
      description: null,
      position: 1,
      access: 'public',
      offline: false,
      version: 1,
      publishedAt: null,
      createdAt: new Date('2026-12-01T09:00:00.000Z'),
      updatedAt: new Date('2026-12-02T09:00:00.000Z'),
      seasons: [],
      items: [],
    });
    vi.mocked(hasLyrics).mockResolvedValue(false);
    vi.mocked(taggableSeasons).mockResolvedValue([]);
    const drawn = await draw(MaterialPage, `/materials/${id}?lang=en`, { resource: id });
    expect(drawn.status).toBe(200);
    const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(drawn.body)?.[1] ?? '';
    expect(heading).toContain('Example lesson of the sheep');
    expect(heading).not.toContain(id);
  });
});
