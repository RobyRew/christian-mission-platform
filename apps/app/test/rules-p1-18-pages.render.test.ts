// Hardening P1-18 (docs/hardening.md, "the pages moved into the panel"): the preview of a page (which
// revision it shows without ?revision=, which language without ?lang=, where its links back lead), the
// phone's link back of the questions preview, and the names the panel's trail gives a page, a resource and
// a version of the questions. The pages are drawn with the container API; the stores are stand-ins and
// every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, TARGET_A } from '@platform/core/access/harness';
import { currentRevision, getDraft, getRevision, type Revision } from '@platform/content/store';
import { withContext } from '@platform/db/context';
import { definitionSchema } from '@platform/forms/definition';
import { getDefinition, listVersions, type StoredDefinition } from '@platform/forms/store';
import { translator } from '@platform/i18n';
import { getResource, hasLyrics, taggableSeasons } from '@platform/resources/store';
import { getSeason, type Season } from '@platform/season/store';

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import { utcText } from '../src/components/staff/words.ts';
import PagePreview from '../src/pages/admin/pages/[key]/preview.astro';
import ResourcePage from '../src/pages/admin/resources/[resource]/index.astro';
import QuestionsPreview from '../src/pages/admin/seasons/[season]/questions/[version]/preview.astro';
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

vi.mock('@platform/content/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getDraft: vi.fn(), getRevision: vi.fn(), currentRevision: vi.fn() };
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
  return { status: response.status, body: await response.text() };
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

/** The words of the panel's trail, in order. */
function trailOf(markup: string): string[] {
  const trail = /<nav class="pn-trail"[^>]*>([\s\S]*?)<\/nav>/.exec(markup)?.[1] ?? '';
  return [...trail.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((item) =>
    (item[1] ?? '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/** The link back of the phone's row. */
function backOf(markup: string): string | undefined {
  return anchorsOf(markup).find((anchor) => anchor.classes.includes('pn-back'))?.href;
}

beforeEach(() => {
  vi.mocked(withContext).mockImplementation((async (
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The layout reads the season of the frame and the person's name in their own context: none here.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return Promise.resolve(0);
    return work(standIn.client);
  }) as unknown as typeof withContext);
});

// ---------------------------------------------------------------------------------------------------------
// The preview of a page
// ---------------------------------------------------------------------------------------------------------

const KEY = 'home';
const PREVIEW = `/admin/pages/${KEY}/preview`;

function revision(overrides: Partial<Revision> = {}): Revision {
  return {
    id: '5eed0098-0000-4000-8000-000000000001',
    pageKey: KEY,
    number: 4,
    status: 'published',
    version: 1,
    blocks: [],
    leftOut: [],
    createdAt: new Date('2026-11-01T09:00:00.000Z'),
    updatedAt: new Date('2026-11-01T09:00:00.000Z'),
    publishedAt: new Date('2026-11-01T09:00:00.000Z'),
    ...overrides,
  };
}

const DRAFT = revision({
  id: '5eed0098-0000-4000-8000-000000000002',
  number: 5,
  status: 'draft',
  publishedAt: null,
  updatedAt: new Date('2026-12-02T09:00:00.000Z'),
});
const CURRENT = revision();

/** What the band says of the draft, and of the current revision. */
const SAYS_DRAFT = t('content.preview.draft', { time: utcText('en', DRAFT.updatedAt) });
const SAYS_CURRENT = t('content.preview.revision', {
  number: '4',
  time: utcText('en', CURRENT.publishedAt ?? CURRENT.updatedAt),
});

function pagesHold(draft: Revision | null, current: Revision | null): void {
  vi.mocked(getDraft).mockResolvedValue(draft);
  vi.mocked(currentRevision).mockResolvedValue(current);
  vi.mocked(getRevision).mockImplementation((_client, _key, number) =>
    Promise.resolve(current !== null && number === current.number ? current : null),
  );
}

function bandOf(markup: string): string {
  const band = /<section class="pv-band"[^>]*>([\s\S]*?)<\/section>/.exec(markup)?.[1] ?? '';
  return band.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
}

describe('the preview of a page without ?revision=', () => {
  test('shows the draft when one exists, else the current revision, else 404', async () => {
    pagesHold(DRAFT, CURRENT);
    const withDraft = await draw(PagePreview, `${PREVIEW}?lang=en`, { key: KEY });
    expect(withDraft.status).toBe(200);
    expect(bandOf(withDraft.body)).toContain(SAYS_DRAFT);
    expect(bandOf(withDraft.body)).not.toContain(SAYS_CURRENT);

    pagesHold(null, CURRENT);
    const withoutDraft = await draw(PagePreview, `${PREVIEW}?lang=en`, { key: KEY });
    expect(withoutDraft.status).toBe(200);
    expect(bandOf(withoutDraft.body)).toContain(SAYS_CURRENT);
    expect(bandOf(withoutDraft.body)).not.toContain(SAYS_DRAFT);

    pagesHold(null, null);
    expect((await draw(PagePreview, `${PREVIEW}?lang=en`, { key: KEY })).status).toBe(404);
  });

  test('an explicit revision is still read as asked, and an out-of-form one is 404 though a draft exists', async () => {
    pagesHold(DRAFT, CURRENT);
    const named = await draw(PagePreview, `${PREVIEW}?revision=4&lang=en`, { key: KEY });
    expect(named.status).toBe(200);
    expect(bandOf(named.body)).toContain(SAYS_CURRENT);
    for (const asked of ['abc', '0', '-1', '04', '1.5', '']) {
      const drawn = await draw(PagePreview, `${PREVIEW}?revision=${asked}&lang=en`, { key: KEY });
      expect(drawn.status, `revision=${asked}`).toBe(404);
    }
  });
});

describe('the preview of a page without ?lang=', () => {
  test('is drawn in the language the request resolves to, and an explicit lang wins', async () => {
    pagesHold(DRAFT, CURRENT);
    const requested = await draw(PagePreview, PREVIEW, { key: KEY }, { acceptLanguage: 'ro' });
    expect(requested.status).toBe(200);
    expect(requested.body).toMatch(/<html lang="ro"/);
    expect(requested.body).toMatch(/<div class="pv-page" lang="ro"/);

    const explicit = await draw(
      PagePreview,
      `${PREVIEW}?lang=es`,
      { key: KEY },
      { acceptLanguage: 'ro' },
    );
    expect(explicit.status).toBe(200);
    expect(explicit.body).toMatch(/<div class="pv-page" lang="es"/);
  });

  test('a lang outside en, ro and es is 404, and the three are drawn', async () => {
    pagesHold(DRAFT, CURRENT);
    for (const lang of ['en', 'ro', 'es']) {
      expect((await draw(PagePreview, `${PREVIEW}?lang=${lang}`, { key: KEY })).status, lang).toBe(
        200,
      );
    }
    for (const lang of ['fr', 'EN', 'xx', '']) {
      const drawn = await draw(PagePreview, `${PREVIEW}?lang=${lang}`, { key: KEY });
      expect(drawn.status, `lang=${lang}`).toBe(404);
    }
  });
});

describe('the links back of the preview of a page', () => {
  const EDITOR = `/admin/pages/${KEY}`;
  const HISTORY = `/admin/pages/${KEY}/history`;

  test('carry the editor language from ?editor=, in the band and on the phone', async () => {
    pagesHold(DRAFT, CURRENT);
    const drawn = await draw(PagePreview, `${PREVIEW}?revision=draft&lang=en&editor=ro`, {
      key: KEY,
    });
    expect(drawn.status).toBe(200);
    const anchors = anchorsOf(drawn.body);
    const hrefOf = (text: string): string[] =>
      anchors.filter((anchor) => anchor.text === text).map((anchor) => anchor.href);
    expect(hrefOf(t('content.back.editor'))).toContain(`${EDITOR}?lang=ro`);
    expect(hrefOf(t('content.editor.history'))).toContain(`${HISTORY}?lang=ro`);
    expect(backOf(drawn.body)).toBe(`${EDITOR}?lang=ro`);
  });

  test('name no language when the preview was opened with none to come back to', async () => {
    pagesHold(DRAFT, CURRENT);
    const drawn = await draw(PagePreview, `${PREVIEW}?revision=draft&lang=en`, { key: KEY });
    const anchors = anchorsOf(drawn.body);
    const hrefOf = (text: string): string[] =>
      anchors.filter((anchor) => anchor.text === text).map((anchor) => anchor.href);
    expect(hrefOf(t('content.back.editor'))).toContain(EDITOR);
    expect(hrefOf(t('content.editor.history'))).toContain(HISTORY);
    expect(backOf(drawn.body)).toBe(EDITOR);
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

  // The season stands in the frame (docs/slices/P1-22.md, section 2): the trail begins at the section it is set in.
  test('the trail names the version, under the questions of Settings', async () => {
    questionsHold();
    const drawn = await draw(
      QuestionsPreview,
      `${QUESTIONS}/1/preview?lang=en`,
      asked,
      coordinator,
    );
    expect(drawn.status).toBe(200);
    const crumbs = trailOf(drawn.body);
    expect(crumbs.slice(0, 2)).toEqual([t('panel.place.settings'), t('panel.page.questions')]);
    expect(crumbs).toContain(t('questions.versions.number', { number: '1' }));
    expect(crumbs).not.toContain('Example Season');
  });
});

// ---------------------------------------------------------------------------------------------------------
// The trail of the pages
// ---------------------------------------------------------------------------------------------------------

describe('the trail of the panel', () => {
  test('names a page by its name under /admin/pages/[key]', async () => {
    pagesHold(DRAFT, CURRENT);
    const drawn = await draw(PagePreview, `${PREVIEW}?revision=draft&lang=en`, { key: KEY });
    expect(drawn.status).toBe(200);
    const crumbs = trailOf(drawn.body);
    expect(crumbs).toContain(t('content.page.home'));
    expect(crumbs.join(' ')).not.toContain(KEY);
  });

  test('names a resource by its title under /admin/resources/[resource]', async () => {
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
    const drawn = await draw(ResourcePage, `/admin/resources/${id}?lang=en`, { resource: id });
    expect(drawn.status).toBe(200);
    const crumbs = trailOf(drawn.body);
    expect(crumbs).toContain('Example lesson of the sheep');
    expect(crumbs.join(' ')).not.toContain(id);
  });
});
