// The search of the panel as it is drawn (src/pages/admin/search.astro, src/components/search/;
// docs/slices/P1-22.md, 3.2): the field in the frame and its popover, the page that answers the form, the part of it
// the script asks for, the refusal of too many searches, and where the words do not go. What is found is a stand-in
// here; who finds what is in search.integration.test.ts.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { type Locale, LOCALES, translator } from '@platform/i18n';

import type * as Finding from '../src/components/search/find.ts';
import type { Hit } from '../src/components/search/hits.ts';
import type * as Limiting from '../src/components/search/limit.ts';
import { SEARCH_ID, SEARCH_PATH, WORDS_ID } from '../src/components/search/paths.ts';
import type * as Remembering from '../src/components/search/recent.ts';
import Panel from '../src/layouts/Panel.astro';
import type { AppServices } from '../src/middleware.ts';
import SearchPage from '../src/pages/admin/search.astro';
import type * as Waiting from '../src/panel/waiting.ts';
import { loadSettings } from '../src/settings.ts';

const stand = vi.hoisted(() => ({
  found: undefined as ((asked: string, every: boolean) => Partial<Finding.Found>) | undefined,
  opened: [] as Hit[],
  allowed: true,
  asked: [] as { typed: string; every: boolean }[],
}));

vi.mock('../src/panel/waiting.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Waiting>()),
  readWaits: () => Promise.resolve(undefined),
}));
vi.mock('../src/components/search/find.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof Finding>();
  return {
    ...actual,
    search: (asking: Finding.Asking, typed: string, every: boolean) => {
      stand.asked.push({ typed, every });
      const { found } = stand;
      if (found === undefined) return actual.search(asking, typed, every);
      return Promise.resolve({
        typed: typed.trim(),
        words: [typed.trim().toLowerCase()],
        every,
        groups: [],
        near: [],
        broken: false,
        ...found(typed, every),
      });
    },
  };
});
vi.mock('../src/components/search/recent.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Remembering>()),
  recent: () => Promise.resolve(stand.opened),
}));
vi.mock('../src/components/search/limit.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Limiting>()),
  takeSearch: () => ({ allowed: stand.allowed, retryAfterSeconds: 1 }),
}));

const SETTINGS = loadSettings({
  APP_ORIGIN: 'https://app.example.org',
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
});

const SEASONS = [PLACES.seasonA, PLACES.seasonB].map((id, index) => ({
  id,
  slug: `example-${String(2027 - index)}`,
  name: { en: `Example Camps ${String(2027 - index)}` },
  state: index === 0 ? 'registration_open' : 'archived',
  featured: index === 0,
  today: '2027-03-01',
  registration_opens_on: '2027-02-01',
  registration_closes_on: '2027-05-31',
  training_day: '2027-07-10',
  starts_on: '2027-08-02',
  ends_on: '2027-08-13',
  evaluation_day: null,
}));

/** A database that holds the seasons and a name; `broken` refuses everything else. */
function poolOf(broken: boolean) {
  const client = {
    query: (statement: string | { text: string }) => {
      const text = typeof statement === 'string' ? statement : statement.text;
      if (text.includes('from person where id')) {
        return Promise.resolve({ rows: [{ given_name: 'Ana', family_name: 'Example' }] });
      }
      if (/from season\s+order by featured/.test(text)) return Promise.resolve({ rows: SEASONS });
      if (broken && text.includes('unnest')) {
        return Promise.reject(new Error('refused while looking for zebra'));
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
    release: (): void => undefined,
  };
  return { connect: () => Promise.resolve(client), query: client.query };
}

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

interface Ask {
  path?: string;
  form?: Record<string, string>;
  locale?: Locale;
  who?: string;
  page?: unknown;
  props?: Record<string, unknown>;
  broken?: boolean;
}

async function draw(ask: Ask = {}): Promise<{ status: number; headers: Headers; body: string }> {
  const { path = SEARCH_PATH, form, locale = 'en', who = 'system admin', broken = false } = ask;
  const actor = persona(who);
  const locals = {
    settings: SETTINGS,
    requestId: 'example-request-id',
    access: {
      session: {
        sub: 'user-example',
        signedInAt: 1_800_000_000_000,
        handle: 'ana_example',
        verifiedEmail: undefined,
      },
      person: actor.person,
      actor,
      decision: undefined,
    },
    services: () => ({ pool: poolOf(broken) }) as unknown as AppServices,
  } as App.Locals;
  const url = new URL(path, 'https://app.example.org');
  url.searchParams.set('lang', locale);
  const body = form === undefined ? undefined : new URLSearchParams(form).toString();
  const container = await AstroContainer.create();
  const answer = await container.renderToResponse((ask.page ?? SearchPage) as never, {
    request: new Request(
      url,
      body === undefined
        ? {}
        : {
            method: 'POST',
            body,
            headers: {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(body.length),
            },
          },
    ),
    params: {},
    locals: locals,
    ...(ask.props === undefined ? {} : { props: ask.props }),
    partial: false,
  });
  return { status: answer.status, headers: answer.headers, body: await answer.text() };
}

const text = (markup: string): string =>
  markup
    .replace(/<svg[\s\S]*?<\/svg>/g, ' ')
    .replace(/<\/?mark>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** Every address of a page: where a link leads, where a form posts. */
const addresses = (markup: string): string[] =>
  [...markup.matchAll(/\b(?:href|action|src)="([^"]*)"/g)].map(([, address = '']) => address);
const partOf = (markup: string): string => {
  const from = markup.search(/<div[^>]*data-search-part/);
  const to = markup.indexOf('</form>', from);
  return from === -1 ? '' : markup.slice(from, to === -1 ? undefined : to);
};

const HIT: Hit = {
  key: 'application 1',
  name: 'Nora Example',
  detail: '23, in Orchard',
  href: '/admin/applications/1',
  call: 'tel:+447700900200',
  write: 'mailto:nora@example.org',
};

beforeEach(() => {
  stand.found = () => ({});
  stand.opened = [];
  stand.allowed = true;
  stand.asked = [];
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the search in the frame', () => {
  const layout: Ask = { page: Panel, path: '/admin/applications?status=accepted' };

  const buttonsOf = (body: string): string[] =>
    [...body.matchAll(new RegExp(`<button[^>]*popovertarget="${SEARCH_ID}"[^>]*>`, 'g'))].map(
      ([tag]) => tag,
    );
  const small = (tag: string): boolean => tag.includes('sr-open--small');

  test('stands in the side bar as a button of its popover, which on a phone is in the menu', async () => {
    for (const locale of LOCALES) {
      const { body } = await draw({ ...layout, locale, props: { title: 'Example title', locale } });
      const buttons = buttonsOf(body);
      // The side bar's, and "Cancel" in the popover itself.
      expect(buttons).toHaveLength(2);
      expect(buttons.filter(small)).toEqual([]);
      expect(body).toMatch(
        new RegExp(`<div[^>]*id="${SEARCH_ID}"[^>]*popover="auto"[^>]*role="search"`),
      );
      // The key says itself once the script answers it.
      expect(body).toMatch(/<kbd[^>]*\bhidden\b[^>]*data-search-key/);
    }
  });

  test('is a magnifier over the page for whoever has so few places that there is no menu', async () => {
    const { body } = await draw({
      ...layout,
      who: 'treasurer of the organisation',
      path: '/admin/money',
      props: { title: 'Example title', locale: 'en' },
    });
    const buttons = buttonsOf(body);
    expect(buttons).toHaveLength(3);
    expect(buttons.filter(small)).toHaveLength(1);
  });

  test('its form is posted in the season of the frame, and knows the page it was opened from', async () => {
    const { body } = await draw({
      page: Panel,
      path: `/admin/applications?season=${PLACES.seasonB}&status=accepted`,
      props: { title: 'Example title', locale: 'en' },
    });
    const form = /<form class="sr-form"[^>]*>/.exec(body)?.[0] ?? '';
    expect(form).toContain('method="post"');
    expect(form).toContain(`action="${SEARCH_PATH}?`);
    expect(form).toContain(PLACES.seasonB);
    expect(body).toMatch(/name="from" value="\/admin\/applications\?season=[^"]*status=accepted/);
  });

  test('says nothing again that the address says of the last post, or of no language there is', async () => {
    const { body } = await draw({
      page: Panel,
      path: '/admin/applications?done=dropped-by-an-address&status=accepted',
      props: { title: 'Example title', locale: 'en' },
    });
    expect(body).not.toContain('dropped-by-an-address');
    expect(body).toMatch(/name="from" value="\/admin\/applications\?status=accepted[^"]*lang=en"/);
  });

  test('on its own page the frame leads to the field there, and no second one is drawn', async () => {
    const { body } = await draw();
    expect(body).not.toContain(`id="${SEARCH_ID}"`);
    expect(body.match(new RegExp(`id="${WORDS_ID}"`, 'g'))).toHaveLength(1);
    expect(body.match(new RegExp(`<a[^>]*href="#${WORDS_ID}"`, 'g'))).toHaveLength(1);
  });
});

describe('the page of the search', () => {
  test('opened, has the field in focus and what was opened last under it', async () => {
    stand.opened = [HIT];
    const { status, body, headers } = await draw();
    expect(status).toBe(200);
    expect(headers.get('cache-control')).toContain('no-store');
    expect(body).toMatch(new RegExp(`<input[^>]*id="${WORDS_ID}"[^>]*\\bautofocus\\b`));
    expect(text(partOf(body))).toBe('Opened last Nora Example 23, in Orchard');
    expect(stand.asked).toEqual([]);
    stand.opened = [];
    expect(text(partOf((await draw()).body))).toBe('');
  });

  test('posted, says what was found under each kind, the letters typed heavier, the first in focus', async () => {
    stand.found = () => ({
      groups: [
        { label: 'People', hits: [HIT] },
        { label: 'Teams', hits: [{ key: 'team 1', name: 'North', href: '/admin/t' }] },
      ],
    });
    const { status, body } = await draw({ form: { words: ' nor ' } });
    expect(status).toBe(200);
    expect(stand.asked).toEqual([{ typed: ' nor ', every: false }]);
    expect(text(partOf(body))).toBe(
      'People Nora Example 23, in Orchard Teams North In Example Camps 2027 Search every season',
    );
    expect(body).toContain('<mark>Nor</mark>');
    expect(body.match(/<a class="sr-hit-main"[^>]*\bautofocus\b/g)).toHaveLength(1);
    expect(body).toMatch(/href="tel:\+447700900200" aria-label="Call Nora Example"/);
    expect(body).toMatch(/href="mailto:nora@example\.org" aria-label="Write to Nora Example"/);
  });

  test('a line without a number has no call and no letter', async () => {
    stand.found = () => ({
      groups: [{ label: 'Contributions', hits: [{ key: 'c', name: 'Nora Example', href: '/a' }] }],
    });
    const { body } = await draw({ form: { words: 'nora' } });
    expect(partOf(body)).not.toMatch(/tel:|mailto:|sr-round/);
  });

  test('nothing found is said with the names close to it, and the way to every season', async () => {
    stand.found = () => ({ near: [HIT] });
    const { body } = await draw({ form: { words: 'Norra' } });
    expect(text(partOf(body))).toBe(
      'Nothing called “Norra”. Close to it Nora Example 23, in Orchard In Example Camps 2027 Search every season',
    );
  });

  test('the button of every season says the last word over the hidden field', async () => {
    const { body } = await draw({ form: { words: 'nora', every: '1' } });
    expect(stand.asked).toEqual([{ typed: 'nora', every: true }]);
    expect(text(partOf(body))).toContain('In every season Only this season');
    expect(body).toMatch(/name="every" value="1"[^>]*data-search-everywhere/);
  });

  test('what was typed is text, in the field and in the answer, and in no address and no title', async () => {
    const typed = '"><script>alert(1)</script>';
    const { body } = await draw({ form: { words: typed } });
    // An attribute's value keeps `<` as it is and never its own quote; outside of one nothing typed is markup.
    expect(body.replace(/="[^"]*"/g, '=""')).not.toContain('<script>alert');
    expect(body).toMatch(/<input[^>]*value="&quot;><script>alert\(1\)<\/script>"/);
    expect(text(partOf(body))).toContain('&gt;');
    const { body: plain } = await draw({ form: { words: 'zebra', from: '/admin/money' } });
    expect(plain).toMatch(/<input[^>]*value="zebra"/);
    expect(addresses(plain).filter((address) => address.includes('zebra'))).toEqual([]);
    expect(/<title>[\s\S]*?<\/title>/.exec(plain)?.[0]).not.toContain('zebra');
  });

  test('"Cancel" leads back to the page of the panel it was opened from, and nowhere else', async () => {
    const back = async (from: string): Promise<string | undefined> =>
      /<a class="sr-cancel" href="([^"]*)"/.exec(
        (await draw({ form: { words: 'nora', from } })).body,
      )?.[1];
    expect(await back('/admin/money?lang=en')).toBe('/admin/money?lang=en');
    for (const from of [
      'https://evil.example/admin',
      '//evil.example/admin',
      '/\\evil.example/admin',
      '/administrator',
      '/home',
      '/admin/../home',
      '/admin/%2e%2e/home',
      '/admin/./search?every=1',
      SEARCH_PATH,
      'javascript:alert(1)',
      '',
    ]) {
      expect(await back(from), from).toBe('/admin?lang=en');
    }
  });

  test('the part alone is what the script asks for: no frame, and the words for a screen reader', async () => {
    stand.found = () => ({ groups: [{ label: 'People', hits: [HIT] }] });
    const { body } = await draw({ path: `${SEARCH_PATH}?part=1`, form: { words: 'nora' } });
    expect(body).not.toContain('<html');
    expect(body).not.toContain('sr-form');
    expect(body).toContain('data-search-said="1 result"');
    // The field keeps the focus while a person types.
    expect(body).not.toContain('autofocus');
  });
});

describe('what is refused, and what goes wrong', () => {
  test('too many searches are answered 429 with the time to wait, and nothing is read', async () => {
    stand.allowed = false;
    const { status, headers, body } = await draw({ form: { words: 'nora' } });
    expect(status).toBe(429);
    expect(headers.get('retry-after')).toBe('1');
    expect(stand.asked).toEqual([]);
    expect(text(partOf(body))).toBe('Too many searches at once. Wait a moment.');
  });

  test('the address of a page with many filters is no reason to refuse the search over it', async () => {
    const from = `/admin/applications?team=${'north,'.repeat(1500)}`;
    const { status } = await draw({ form: { words: 'nora', from } });
    expect(status).toBe(200);
    expect(stand.asked).toEqual([{ typed: 'nora', every: false }]);
  });

  test('a form that is too large is not read', async () => {
    const { status } = await draw({ form: { words: 'a'.repeat(33_000) } });
    expect(status).toBe(413);
    expect(stand.asked).toEqual([]);
  });

  test('a kind that cannot be read leaves the others, and the log says neither the words nor the error', async () => {
    stand.found = undefined;
    const said: string[] = [];
    const keep = (chunk: unknown): boolean => {
      said.push(String(chunk));
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(keep);
    vi.spyOn(process.stderr, 'write').mockImplementation(keep);
    for (const method of ['log', 'error', 'warn', 'info'] as const) {
      vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
        said.push(parts.map(String).join(' '));
      });
    }
    // "audit" is the name of a page too, which needs no database.
    const { status, body } = await draw({ form: { words: 'audit' }, broken: true });
    await draw({ form: { words: 'zebra' }, broken: true });
    vi.restoreAllMocks();
    expect(status).toBe(200);
    expect(text(partOf(body))).toContain('Some of it could not be read.');
    expect(text(partOf(body))).toContain('Called “Audit trail” before');
    expect(said.join('\n')).toContain('search not read');
    expect(said.join('\n')).not.toMatch(/zebra|audit trail/i);
  });
});

test('its words are written in each language', async () => {
  stand.found = () => ({ near: [HIT] });
  for (const locale of LOCALES) {
    const t = translator(locale);
    const { body } = await draw({ locale, form: { words: 'Norra' } });
    for (const key of ['search.title', 'search.near', 'search.every', 'search.cancel'] as const) {
      expect(text(body), `${locale}: ${key}`).toContain(t(key));
    }
  }
});
