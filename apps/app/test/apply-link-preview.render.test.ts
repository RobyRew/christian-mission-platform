// The link previews of the two addresses of `app` that are open to anyone (docs/slices/P1-21.md, "Link previews"),
// and that no other page of the service has one: the link of a guardian, an invitation or an applicant says nothing
// about the person it was sent to. The database is a stand-in that answers with the rows a test gives; the pages
// are drawn with the container API. Every name is invented.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import type { Queryable } from '@platform/db/context';
import { createLogger } from '@platform/core/log';
import { translate } from '@platform/i18n';

import type { OneDrawn } from '../src/components/apply/handle.ts';
import { linkPreview, type PreviewOf } from '../src/components/apply/link-preview.ts';
import SeasonPage from '../src/components/apply/one/SeasonPage.astro';
import type { ApplySeason } from '../src/components/apply/season.ts';
import App from '../src/layouts/App.astro';
import type { AppServices } from '../src/middleware.ts';
import { loadSettings } from '../src/settings.ts';

const APP_ORIGIN = 'https://app.example.org';
const WEB_ORIGIN = 'https://example.org';

/** Every setting of `app` with invented values. */
const SETTINGS = loadSettings({
  APP_ORIGIN,
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN,
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
});

const SEASON: ApplySeason = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  slug: 'larkspur-2031',
  name: { en: 'Larkspur Summer', ro: 'Vara Larkspur' },
  place: { en: 'Example Valley' },
  state: 'announced',
  timeZone: 'Europe/Bucharest',
  registrationOpensOn: '2031-03-01',
  registrationClosesOn: '2031-04-30',
  trainingDay: null,
  startsOn: '2031-08-03',
  endsOn: '2031-08-14',
  evaluationDay: null,
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
  accepts: false,
};

const OWN = `${'a'.repeat(32)}.jpg`;
const CARD = `${'c'.repeat(32)}.jpg`;
const row = (season: string | null, name: string) => ({
  season_id: season,
  style: 'waves',
  photo_asset_id: null,
  photo: null,
  language: 'en',
  format: 'link',
  name,
  width: 1200,
  height: 630,
});
/** What a read of the pictures answers while SEASON is the featured one. */
const FEATURED = [row(SEASON.id, OWN), row(null, CARD)];

function client(rows: readonly unknown[]): Queryable {
  return { query: () => Promise.resolve({ rows }) };
}
const silent = createLogger({ service: 'app', write: () => undefined });

function preview(given: Partial<PreviewOf> = {}) {
  return linkPreview({
    title: 'Join Larkspur Summer',
    description: 'A sentence.',
    url: new URL(`/apply/${SEASON.slug}`, APP_ORIGIN),
    locale: 'en',
    season: SEASON,
    settings: SETTINGS,
    client: () => client(FEATURED),
    log: silent,
    ...given,
  });
}

describe('linkPreview', () => {
  test('has the season’s picture on the public site’s host while it is the featured one', async () => {
    const { picture, title } = await preview();
    expect(title).toBe('Join Larkspur Summer · Example Mission');
    expect(picture).toEqual({
      address: `${WEB_ORIGIN}/files/${OWN}`,
      width: 1200,
      height: 630,
      alt: 'Example Mission, Larkspur Summer',
    });
  });

  test('has the organisation’s card for another season and for the list of them', async () => {
    const other = { ...SEASON, id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' };
    for (const season of [other, null]) {
      const { picture } = await preview({ season });
      expect(picture?.address).toBe(`${WEB_ORIGIN}/files/${CARD}`);
      expect(picture?.alt).toBe('Example Mission');
    }
  });

  test('has no picture before one is drawn, and when they cannot be read', async () => {
    expect((await preview({ client: () => client([]) })).picture).toBeUndefined();
    const failed = await preview({
      client: () => {
        throw new Error('no database');
      },
    });
    expect(failed.picture).toBeUndefined();
    expect(failed.description).toBe('A sentence.');
  });

  test('keeps nothing of the address but the page and the language it named', async () => {
    const at = (query: string) => new URL(`/apply/${SEASON.slug}${query}`, APP_ORIGIN);
    expect((await preview({ url: at('?pass=a-secret&from=mail') })).address).toBe(
      `${APP_ORIGIN}/apply/${SEASON.slug}`,
    );
    expect((await preview({ url: at('?lang=en&pass=a-secret') })).address).toBe(
      `${APP_ORIGIN}/apply/${SEASON.slug}?lang=en`,
    );
  });
});

/** The page of the season as `handleApply` gave it, with the address asked for. */
async function drawn(given: Exclude<OneDrawn, { view: 'answer' }>, query = ''): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(SeasonPage, {
    props: { drawn: given },
    request: new Request(`${APP_ORIGIN}/apply/${SEASON.slug}${query}`),
    locals: {
      settings: SETTINGS,
      requestId: 'example-request-id',
      access: { session: undefined, person: undefined, actor: undefined, decision: undefined },
      services: () => ({ pool: client(FEATURED) }) as unknown as AppServices,
    } as unknown as App.Locals,
  });
}

const meta = (markup: string, name: string): string | undefined =>
  new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`).exec(markup)?.[1];

describe('/apply/<season>', () => {
  test('before its registration says the sentence the page shows', async () => {
    const markup = await drawn({
      view: 'closed',
      status: 200,
      locale: 'en',
      season: SEASON,
      why: { why: 'early', opensOn: '2031-03-01' },
    });
    const sentence = translate('en', 'applyPage.early.on', {
      season: 'Larkspur Summer',
      date: '1 March 2031',
    });
    expect(meta(markup, 'og:title')).toBe('Join Larkspur Summer · Example Mission');
    expect(meta(markup, 'og:description')).toBe(sentence);
    expect(meta(markup, 'og:image')).toBe(`${WEB_ORIGIN}/files/${OWN}`);
    expect(meta(markup, 'twitter:card')).toBe('summary_large_image');
    expect(meta(markup, 'robots')).toBe('noindex');
  });

  test.each(['missing', 'unavailable'] as const)('has no preview when it is %s', async (view) => {
    const markup = await drawn({ view, status: 404, locale: 'en' });
    expect(markup).not.toContain('og:');
    expect(markup).not.toContain('twitter:');
  });
});

describe('every other page', () => {
  test('gets nothing from the frame that a preview could be made of', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(App, {
      props: { title: 'A page', locale: 'en' },
      request: new Request(`${APP_ORIGIN}/guardian/a-token`),
      locals: { settings: SETTINGS } as unknown as App.Locals,
      slots: { default: '<p>The page.</p>' },
    });
    expect(markup).toContain('<title>A page</title>');
    for (const mark of ['og:', 'twitter:', 'name="description"']) {
      expect(markup).not.toContain(mark);
    }
  });

  test('gives the frame no preview: two files of the service name one', () => {
    const root = fileURLToPath(new URL('../src/', import.meta.url));
    const naming = readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((path) => path.endsWith('.astro') && path !== 'layouts/App.astro')
      .filter((path) => readFileSync(`${root}${path}`, 'utf8').includes('linkPreview'))
      .sort();
    expect(naming).toEqual(['components/apply/one/SeasonPage.astro', 'pages/apply/index.astro']);
  });
});
