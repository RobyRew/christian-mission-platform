// Hardening review H6 (docs/hardening.md), P1-18-pages.1: the empty state of a version of a season's questions and of
// its preview, drawn with the container API. With no page to show (the stand-in connection has no season, so each
// reading finds none), the empty state links the settings of a season, which open for the Director and for a Coordinator
// of one season alike (docs/slices/P1-23.md, section 5), and never the list of seasons, which refused the Coordinator.
// The questions themselves are drawn in those settings: a read of their old address leads on. Every value is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, TARGET_A } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';

import type { Access, Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import QuestionsPage from '../src/pages/admin/seasons/[season]/questions/index.astro';
import VersionPage from '../src/pages/admin/seasons/[season]/questions/[version]/index.astro';
import PreviewPage from '../src/pages/admin/seasons/[season]/questions/[version]/preview.astro';
import { loadSettings } from '../src/settings.ts';

/** The stand-in of the connection: every statement is answered with no row. */
const standIn = vi.hoisted(() => {
  const query = (): Promise<{ rows: never[]; rowCount: number }> =>
    Promise.resolve({ rows: [], rowCount: 0 });
  const client = { query, release: (): void => undefined };
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query,
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  return { client, pool };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const SEASON = TARGET_A.season ?? '';

/** Every setting of `app` with invented values. */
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

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_staff',
  verifiedEmail: undefined,
};

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no ${name}`);
  return { ...actor, secondFactor: true };
}

beforeEach(() => {
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    // The frame reads the person and what they have not read in their own context: nothing here.
    if ((context as { actor?: { purpose?: string } }).actor?.purpose === '')
      return Promise.resolve(undefined);
    return work(standIn.client);
  }) as unknown as typeof withContext);
});

type Page = Parameters<AstroContainer['renderToResponse']>[0];

interface Drawn {
  name: string;
  page: Page;
  path: string;
  params: Record<string, string>;
}

const QUESTIONS: Drawn = {
  name: 'the questions',
  page: QuestionsPage,
  path: `/admin/seasons/${SEASON}/questions`,
  params: { season: SEASON },
};
const PAGES: Drawn[] = [
  {
    name: 'a version',
    page: VersionPage,
    path: `/admin/seasons/${SEASON}/questions/99`,
    params: { season: SEASON, version: '99' },
  },
  {
    name: 'a preview',
    page: PreviewPage,
    path: `/admin/seasons/${SEASON}/questions/99/preview`,
    params: { season: SEASON, version: '99' },
  },
];

/** The page as `actor` is answered: its status, its text and where it leads. */
async function open(
  actor: Actor,
  drawn: Drawn,
): Promise<{ status: number; body: string; to: string | undefined }> {
  const access: Access = { session: SESSION, person: actor.person, actor, decision: undefined };
  const locals: App.Locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access,
    services: () => ({ pool: standIn.pool }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(drawn.page, {
    request: new Request(new URL(drawn.path, APP_ORIGIN), {
      headers: { 'accept-language': 'en' },
    }),
    params: drawn.params,
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), to: locals.seeOther };
}

const hrefs = (markup: string): string[] =>
  [...markup.matchAll(/<a\b[^>]*\bhref="([^"]*)"/gi)].map((match) => match[1] ?? '');

describe('hardening H6, P1-18-pages.1: the empty state of the questions links only pages the person sees', () => {
  describe.each(['director', 'coordinator of season A'])('the %s', (name) => {
    test.each(PAGES)('on $name is led to the settings of a season', async (drawn) => {
      const { status, body } = await open(persona(name), drawn);
      const empty = /<div class="pk-empty"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i.exec(body)?.[1] ?? '';
      expect(empty, 'the page draws its empty state').not.toBe('');
      expect(status).toBe(404);
      expect(hrefs(empty)).toEqual(['/season']);
      expect(hrefs(body)).not.toContain('/admin/seasons');
    });

    test('on the address of the questions is led on to the settings', async () => {
      const { to } = await open(persona(name), QUESTIONS);
      expect(new URL(to ?? '', APP_ORIGIN).pathname).toBe('/season/form');
    });
  });
});
