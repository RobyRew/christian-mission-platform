// docs/slices/P1-12.md, part 2 (decision 22, ruling 19; acceptance 26 and the page's answers of 28): the
// guardian's page at `/guardian/[token]`, drawn with the container API, with stand-ins of packages/apply's
// `viewGuardianRequest` and `confirmGuardianConsent`, of the key ring's holder and of the transaction under
// a context. Each state of the link gets its answer: a live link the page with its four answers, every link
// that cannot be used one and the same 410 page, a malformed token that page with nothing read, the post
// the thanks page, and the page without its keys or its database a 503 with a sentence. The page loads the
// key ring before it takes a connection, and a ring that does not load is a 503 (ruling 31); a post refused
// (400, 413, 415, 422) records nothing (ruling 32). The integration test (guardian.integration.test.ts) runs
// the same route against the database's definer functions.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';

import {
  confirmGuardianConsent,
  type GuardianView,
  type GuardianVillage,
  viewGuardianRequest,
  viewGuardianVillage,
} from '@platform/apply/guardian';
import { guardianTokenHash, newGuardianToken } from '@platform/apply/token';
import { withContext } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';
import { LEGAL_PATHS } from '@platform/core/identity';
import { type Locale, LOCALES, translator } from '@platform/i18n';

import { guardianBucket } from '../src/components/guardian/handle.ts';
import type { Access } from '../src/guard.ts';
import { appKeyRing } from '../src/keys.ts';
import type { AppServices } from '../src/middleware.ts';
import GuardianPage from '../src/pages/guardian/[token].astro';
import { type AppSettings, loadSettings } from '../src/settings.ts';

/**
 * What the stand-ins hand out: a connection that answers every statement with no row, a pool, a ring with
 * an active key of every kind, and the holder's load of the ring (`loadRing`), which each test may make
 * fail. `order` lists, in turn, each load of the ring and each connection taken for a transaction. `rows` answers
 * what is read on the pool itself, which is the season's public row: none, unless a test gives one.
 */
const standIn = vi.hoisted(() => {
  const client = {
    query: (): Promise<{ rows: never[]; rowCount: number }> =>
      Promise.resolve({ rows: [], rowCount: 0 }),
    release: (): void => undefined,
  };
  const rows = vi.fn<(text: string, values?: unknown[]) => unknown[]>();
  const pool = {
    totalCount: 0,
    connect: (): Promise<typeof client> => Promise.resolve(client),
    query: (text: string, values?: unknown[]): Promise<{ rows: unknown[] }> =>
      Promise.resolve().then(() => ({ rows: rows(text, values) })),
    on: (): unknown => pool,
    end: (): Promise<void> => Promise.resolve(),
  };
  const ring = {
    standIn: 'key ring',
    active: (kind: string): { id: string; kind: string } => ({ id: 'example-key', kind }),
  };
  const order: ('ring' | 'connection')[] = [];
  return { client, pool, ring, order, rows, loadRing: vi.fn<() => Promise<unknown>>() };
});

vi.mock('@platform/apply/guardian', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    viewGuardianRequest: vi.fn(),
    viewGuardianVillage: vi.fn(),
    confirmGuardianConsent: vi.fn(),
  };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

// The record of a read (ruling 38) is a stand-in that keeps each call: the connection and what is recorded.
vi.mock('@platform/db/records', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, recordAccess: vi.fn() };
});

// The holder reads no key: its ring is what `standIn.loadRing` gives, the stand-in's by default. Its
// `withRing` takes the ring as the package's does, through `ring()`. `readKeySettings` stays the package's
// own, so the settings without the C3 keys are those of a deployment.
vi.mock('@platform/apply/keys', async (importOriginal) => {
  const actual: object = await importOriginal();
  class StandInHolder {
    ring(): Promise<unknown> {
      standIn.order.push('ring');
      return standIn.loadRing();
    }
    reload(): Promise<unknown> {
      return this.ring();
    }
    async withRing<T>(write: (ring: unknown) => Promise<T>): Promise<T> {
      return write(await this.ring());
    }
  }
  return { ...actual, KeyRingHolder: StandInHolder };
});

// The container gives a request no peer, so every post of this file would count in the one bucket of the
// unknown peer and the eleventh would be refused: each request is counted under an address of its own. The
// limit itself is tested over HTTP (guardian.integration.test.ts).
vi.mock('@platform/core/http/client-address', async (importOriginal) => {
  const actual: object = await importOriginal();
  let requests = 0;
  return {
    ...actual,
    limitKey: (): string => {
      requests += 1;
      return `example-client-${String(requests)}`;
    },
  };
});

vi.mock('../src/database.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, appPool: () => standIn.pool };
});

const APP_ORIGIN = 'https://app.example.org';
const WEB_ORIGIN = 'https://example.org';
const ORG_NAME = 'Lantern Hollow Fellowship';

/** Every setting of `app` with invented values, the C3 keys included. */
const FULL: Readonly<Record<string, string>> = {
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
  ORG_NAME,
  C3_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
  C3_MASTER_KEY_ID: 'example-master-1',
};

/** `FULL` without the two C3 settings: a deployment that starts without them. */
const WITHOUT_KEYS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(FULL).filter(([name]) => !name.startsWith('C3_')),
);

const SIGNED_OUT: Access = {
  session: undefined,
  person: undefined,
  actor: undefined,
  decision: undefined,
};

/** The season's name in each language, and the applicant's given name: invented, the name with markup. */
const SEASON: Record<Locale, string> = {
  en: 'Summer mission 2027',
  ro: 'Misiunea de vară 2027',
  es: 'Misión de verano 2027',
};
const GIVEN_NAME = 'Ilinca <i>Ana';

/** The four consents the page asks, by their texts in the message files (decision 18). */
const CONSENT_TEXTS = [
  'consent.guardian_processing.text',
  'consent.guardian_rules.text',
  'consent.guardian_photo.text',
  'consent.guardian_chat.text',
] as const;

/** The public row of that season as the page reads it, without its costs and its training's place. */
const SEASON_ROW = {
  id: '5e0a7c31-94b2-4d0e-8f61-7a2b9c4d5e61',
  slug: 'summer-2027',
  name: SEASON,
  place: { en: 'Alba', ro: 'Alba' },
  state: 'registration_open',
  time_zone: 'Europe/Bucharest',
  registration_opens_on: '2027-01-10',
  registration_closes_on: '2027-05-31',
  training_day: '2027-07-24',
  starts_on: '2027-08-02',
  ends_on: '2027-08-13',
  evaluation_day: null,
  answers_on: '2027-06-10',
  contribution_due_on: '2027-06-30',
  travel_due_on: '2027-07-01',
  stated_age: 16,
  accepts: true,
};

function viewOf(locale: Locale, live = true): GuardianView {
  return {
    request: '0b6f1c52-8d7e-4a43-9a51-3f2c1e0d9b11',
    givenName: GIVEN_NAME,
    seasonName: { ...SEASON },
    locale,
    live,
  };
}

/** The services of the process as a route sees them: the pool is the stand-in's. */
function servicesOf(): AppServices {
  return { pool: standIn.pool } as unknown as AppServices;
}

function localsOf(settings: AppSettings): App.Locals {
  return {
    settings,
    requestId: 'example-request-id',
    access: SIGNED_OUT,
    services: servicesOf,
  };
}

interface Drawn {
  status: number;
  headers: Headers;
  body: string;
}

/** The page's answer to `method` on the link of `token`, with `body` posted and `headers` sent. */
async function draw(
  token: string,
  options: {
    method?: 'GET' | 'POST';
    body?: URLSearchParams;
    headers?: Record<string, string>;
    env?: Readonly<Record<string, string>>;
    path?: string;
  } = {},
): Promise<Drawn> {
  const method = options.method ?? 'GET';
  const url = new URL(options.path ?? `/guardian/${encodeURIComponent(token)}`, APP_ORIGIN);
  const headers = new Headers(options.headers);
  if (method === 'POST') {
    headers.set('origin', APP_ORIGIN);
    // The form's media type, unless the test sends another.
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/x-www-form-urlencoded');
    }
  }
  const request = new Request(url, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: options.body.toString() }),
  });
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(GuardianPage, {
    request,
    params: { token },
    locals: localsOf(loadSettings(options.env ?? FULL)),
    partial: false,
  });
  return { status: response.status, headers: response.headers, body: await response.text() };
}

// ---------------------------------------------------------------------------------------------------------
// Reading the markup
// ---------------------------------------------------------------------------------------------------------

/** The text of escaped markup as a reader sees it, for the entities a renderer writes. */
function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** The visible text of a page: its markup without its tags and the content of its style elements. */
function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' '),
  );
}

interface Tag {
  name: string;
  attributes: Map<string, string>;
  /** Where the tag starts in the markup. */
  at: number;
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(/([^\s=/>]+)(?:\s*=\s*"([^"]*)")?/g)) {
    const [, name, value] = match;
    if (name !== undefined) attributes.set(name.toLowerCase(), decoded(value ?? ''));
  }
  return attributes;
}

/** Every opening tag `name` of the markup, with its attributes. */
function tags(markup: string, name: string): Tag[] {
  const found: Tag[] = [];
  for (const match of markup.matchAll(new RegExp(`<${name}\\b([^>]*)>`, 'gi'))) {
    found.push({ name, attributes: attributesOf(match[1] ?? ''), at: match.index });
  }
  return found;
}

/** Whether the tag at `at` lies inside a `label` element. */
function insideLabel(markup: string, at: number): boolean {
  const before = markup.slice(0, at);
  return before.lastIndexOf('<label') > before.lastIndexOf('</label>');
}

/** The answers of the page: its checkboxes and radio buttons. */
function answerInputs(markup: string): Tag[] {
  return tags(markup, 'input').filter((input) => {
    const type = input.attributes.get('type');
    return type === 'checkbox' || type === 'radio';
  });
}

/** The form that holds the tag at `at`: its own markup and attributes. */
function formAround(
  markup: string,
  at: number,
): { markup: string; attributes: Map<string, string> } {
  const start = markup.lastIndexOf('<form', at);
  const end = markup.indexOf('</form>', at);
  if (start < 0 || end < 0) throw new Error('The control lies in no form.');
  const [form] = tags(markup.slice(start), 'form');
  if (form === undefined) throw new Error('The form has no opening tag.');
  return { markup: markup.slice(start, end), attributes: form.attributes };
}

/** The page's `h1` elements: each one's attributes and its visible text. */
function headings(markup: string): { attributes: Map<string, string>; text: string }[] {
  return [...markup.matchAll(/<h1\b([^>]*)>([\s\S]*?)<\/h1>/gi)].map((match) => ({
    attributes: attributesOf(match[1] ?? ''),
    text: textOf(match[2] ?? '').trim(),
  }));
}

/**
 * A page drawn without a form (thanks, unusable link, limit, 503): one heading, `title`, which takes the
 * focus when the page loads (it is focusable by script and by `autofocus`, not by the Tab key).
 */
function expectFocusedHeading(markup: string, title: string): void {
  const all = headings(markup);
  expect(all).toHaveLength(1);
  const [heading] = all;
  expect(heading?.text).toBe(title);
  expect(heading?.attributes.has('autofocus')).toBe(true);
  expect(heading?.attributes.get('tabindex')).toBe('-1');
}

/** The submit button of the page that posts `outcome`. */
function buttonOf(markup: string, outcome: 'given' | 'declined'): Tag {
  const [button] = tags(markup, 'button').filter(
    (candidate) => candidate.attributes.get('value') === outcome,
  );
  if (button === undefined) throw new Error(`No button posts the outcome ${outcome}.`);
  return button;
}

/** The classes of a tag. */
function classesOf(tag: Tag): string[] {
  return (tag.attributes.get('class') ?? '').split(/\s+/).filter((name) => name !== '');
}

/** The languages of the page's menu: those its links lead to this page in, in their order. */
function languagesOf(markup: string, token: string): string[] {
  const page = new URL(`/guardian/${token}`, APP_ORIGIN);
  return tags(markup, 'a')
    .map((link) => new URL(link.attributes.get('href') ?? '', page))
    .filter((target) => target.origin === APP_ORIGIN && target.pathname === page.pathname)
    .flatMap((target) => target.searchParams.getAll('lang'));
}

/** The title of the document. */
function titleOf(markup: string): string {
  return decoded(/<title>([^<]*)<\/title>/i.exec(markup)?.[1] ?? '');
}

/** The radio buttons of `field`, by the value each posts, and whether each is drawn chosen. */
function radiosOf(markup: string, field: string): Map<string, boolean> {
  return new Map(
    answerInputs(markup)
      .filter((input) => input.attributes.get('name') === field)
      .map((input) => [input.attributes.get('value') ?? '', input.attributes.has('checked')]),
  );
}

const YES = /^(yes|true|1|on|given)$/i;
const NO = /^(no|false|0|off|declined)$/i;

/**
 * The post a guardian's browser makes from the page: `outcome` given ticks the required answers, says yes
 * to the photographs and no to the chat; declined sends only what the form holds hidden. The button is the
 * one whose value names the outcome.
 */
function postOf(
  markup: string,
  outcome: 'given' | 'declined',
): { body: URLSearchParams; action: string } {
  const buttons = tags(markup, 'button').filter(
    (button) => (button.attributes.get('type') ?? 'submit') === 'submit',
  );
  const button = buttons.find(
    (candidate) =>
      /decl/i.test(candidate.attributes.get('value') ?? '') === (outcome === 'declined'),
  );
  if (button === undefined) throw new Error(`No button posts the outcome ${outcome}.`);
  const form = formAround(markup, button.at);
  const body = new URLSearchParams();
  for (const input of tags(form.markup, 'input')) {
    const name = input.attributes.get('name');
    const type = input.attributes.get('type') ?? 'text';
    const value = input.attributes.get('value') ?? 'on';
    if (name === undefined) continue;
    if (type === 'hidden') body.append(name, value);
    if (outcome === 'declined') continue;
    if (type === 'checkbox' && !/chat/i.test(name)) body.append(name, value);
    if (type === 'radio') {
      const wanted = /chat/i.test(name) ? NO : YES;
      if (wanted.test(value)) body.append(name, value);
    }
  }
  const buttonName = button.attributes.get('name');
  if (buttonName !== undefined) body.append(buttonName, button.attributes.get('value') ?? '');
  return { body, action: form.attributes.get('action') ?? '' };
}

// ---------------------------------------------------------------------------------------------------------
// What every answer holds
// ---------------------------------------------------------------------------------------------------------

/** What the page and the log must never carry: the token's digest, as hex and as base64url. */
function digestsOf(token: string): string[] {
  const hash = guardianTokenHash(token);
  if (hash === undefined) return [];
  const bytes = Buffer.from(hash);
  return [bytes.toString('hex'), bytes.toString('base64url'), bytes.toString('base64')];
}

/** Acceptance 26 and 30 for any answer of the page: no script, no `style` attribute, no digest. */
function expectPlain(drawn: Drawn, token: string): void {
  expect(drawn.body).not.toMatch(/<script\b/i);
  expect(drawn.body).not.toMatch(/<[^>]+\sstyle\s*=/i);
  for (const digest of digestsOf(token)) expect(drawn.body).not.toContain(digest);
}

/** The frame's legal links (acceptance 26): the public site's privacy and terms pages. */
function expectLegalLinks(markup: string): void {
  const targets = tags(markup, 'a')
    .map((link) => link.attributes.get('href') ?? '')
    .filter((href) => URL.canParse(href))
    .map((href) => new URL(href));
  for (const path of [LEGAL_PATHS.privacy, LEGAL_PATHS.terms]) {
    expect(targets.some((target) => target.origin === WEB_ORIGIN && target.pathname === path)).toBe(
      true,
    );
  }
}

/** What the process wrote to its standard output and error while the test ran: its log lines. */
const written: string[] = [];

function logged(): string {
  return written.join('\n');
}

function expectNothingLogged(token: string): void {
  const log = logged();
  expect(log).not.toContain(token);
  for (const digest of digestsOf(token)) expect(log).not.toContain(digest);
  expect(log).not.toContain('Ilinca');
}

/** The hash the stand-in was handed, as bytes. */
function hashOf(value: unknown): Buffer {
  if (!(value instanceof Uint8Array)) throw new Error('The page handed no digest.');
  return Buffer.from(value);
}

/** The token of a page whose markup is compared with another's, written the same way. */
function withoutToken(markup: string, token: string): string {
  return markup.split(token).join('<token>').split(encodeURIComponent(token)).join('<token>');
}

const contexts: unknown[] = [];

beforeEach(() => {
  contexts.length = 0;
  written.length = 0;
  standIn.order.length = 0;
  standIn.loadRing.mockReset();
  standIn.loadRing.mockResolvedValue(standIn.ring);
  standIn.rows.mockReset();
  standIn.rows.mockReturnValue([]);
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
      written.push(String(chunk));
      return true;
    });
  }
  vi.mocked(viewGuardianRequest).mockReset();
  vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('en'));
  vi.mocked(viewGuardianVillage).mockReset();
  vi.mocked(viewGuardianVillage).mockResolvedValue(null);
  vi.mocked(confirmGuardianConsent).mockReset();
  vi.mocked(confirmGuardianConsent).mockResolvedValue('recorded');
  vi.mocked(recordAccess).mockReset();
  vi.mocked(recordAccess).mockResolvedValue(undefined);
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(((
    _target: unknown,
    context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    contexts.push(context);
    standIn.order.push('connection');
    return work(standIn.client);
  }) as typeof withContext);
});

// ---------------------------------------------------------------------------------------------------------
// Acceptance 26: the page of a live link
// ---------------------------------------------------------------------------------------------------------

describe('test 26: the page of a live link', () => {
  test.each(LOCALES)(
    'draws the four answers with their texts in the request language %s, none given in advance',
    async (locale) => {
      const { token } = newGuardianToken();
      vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf(locale));
      // The browser asks for another language: the request's language is the one drawn (ruling 19).
      const other = locale === 'en' ? 'es' : 'en';
      const drawn = await draw(token, { headers: { 'accept-language': other } });
      expect(drawn.status).toBe(200);
      expect(drawn.headers.get('cache-control')).toContain('no-store');
      expect(drawn.headers.get('x-robots-tag')).toContain('noindex');
      const [html] = tags(drawn.body, 'html');
      expect(html?.attributes.get('lang')).toBe(locale);
      // The language menu leads to this page in each language: the request's is the applicant's guess.
      expect(languagesOf(drawn.body, token)).toEqual([...LOCALES]);

      const t = translator(locale);
      const text = textOf(drawn.body);
      for (const key of CONSENT_TEXTS) expect(text).toContain(t(key));
      expect(text).toContain(SEASON[locale]);
      expect(text).toContain(GIVEN_NAME);
      // What No means, under the photographs and the chat answers, tied to their groups (ruling 34).
      for (const field of ['photo', 'chat'] as const) {
        const id = `guardian-${field}-no`;
        const [sentence] = tags(drawn.body, 'p').filter((p) => p.attributes.get('id') === id);
        expect(sentence).toBeDefined();
        expect(text).toContain(t(`guardian.${field}.no`));
        const groups = tags(drawn.body, 'fieldset').filter(
          (fieldset) => fieldset.attributes.get('aria-describedby') === id,
        );
        expect(groups).toHaveLength(1);
        // Neither is chosen in advance: what nobody answered is not recorded as an answer.
        expect(radiosOf(drawn.body, field)).toEqual(
          new Map([
            ['yes', false],
            ['no', false],
          ]),
        );
      }
      // Each consent in the request's language once: nothing else is recorded, and nothing is said of it.
      expect(text.split(t('consent.guardian_rules.text'))).toHaveLength(2);
      // Who to ask, and that the answer can be taken back.
      const contact = tags(drawn.body, 'a').filter((link) => {
        const href = link.attributes.get('href') ?? '';
        return URL.canParse(href) && new URL(href).pathname === '/about';
      });
      expect(contact).toHaveLength(1);
      expect(text).toContain(t('guardian.questions'));
      expect(text).toContain(t('guardian.change'));
      // The participation rules, linked on the public site in the request's language.
      const rulesLinks = tags(drawn.body, 'a').filter((link) => {
        const href = link.attributes.get('href') ?? '';
        return URL.canParse(href) && new URL(href).pathname === '/rules';
      });
      expect(rulesLinks).toHaveLength(1);
      const rules = new URL(rulesLinks[0]?.attributes.get('href') ?? '');
      expect(rules.origin).toBe(WEB_ORIGIN);
      expect(rules.searchParams.get('lang')).toBe(locale);
      expect(text).toContain(t('guardian.rules.link'));
      // Give consent is the view's main action; Decline is not, and skips the check of the required
      // boxes, which a decline does not need.
      const giveButton = buttonOf(drawn.body, 'given');
      const declineButton = buttonOf(drawn.body, 'declined');
      expect(classesOf(giveButton)).toContain('rw-btn--primary');
      expect(classesOf(declineButton)).not.toContain('rw-btn--primary');
      expect(declineButton.attributes.has('formnovalidate')).toBe(true);
      expect(giveButton.attributes.has('formnovalidate')).toBe(false);
      // The given name is text, never markup (an attribute's value may hold `<` as it is).
      expect(drawn.body.replace(/="[^"]*"/g, '=""')).not.toContain('<i>Ana');

      const inputs = answerInputs(drawn.body);
      const names = new Set(inputs.map((input) => input.attributes.get('name')));
      expect(names.size).toBe(4);
      expect(names.has(undefined)).toBe(false);
      // The form requires the four: the two boxes (decision 22), and a yes or a no to each choice.
      const required = inputs
        .filter((input) => input.attributes.has('required'))
        .map((input) => input.attributes.get('name') ?? '');
      expect(required).toEqual(inputs.map((input) => input.attributes.get('name')));
      // Each answer has its label: one naming it by `for`, or one around it.
      for (const input of inputs) {
        const id = input.attributes.get('id');
        const named =
          id !== undefined &&
          tags(drawn.body, 'label').some((label) => label.attributes.get('for') === id);
        expect(named || insideLabel(drawn.body, input.at)).toBe(true);
      }
      // A button gives consent and one declines, each posting to this page.
      const give = postOf(drawn.body, 'given');
      const decline = postOf(drawn.body, 'declined');
      for (const action of [give.action, decline.action]) {
        const target = new URL(action, new URL(`/guardian/${token}`, APP_ORIGIN));
        expect(target.origin).toBe(APP_ORIGIN);
        expect(target.pathname).toBe(`/guardian/${token}`);
      }
      expectPlain(drawn, token);
      expectLegalLinks(drawn.body);
    },
  );

  test('reads the request once, by the digest of the token, under the context guardian-consent', async () => {
    const { token, hash } = newGuardianToken();
    await draw(token);
    expect(viewGuardianRequest).toHaveBeenCalledTimes(1);
    const [, given] = vi.mocked(viewGuardianRequest).mock.calls[0] ?? [];
    expect(hashOf(given).equals(Buffer.from(hash))).toBe(true);
    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts) expect(context).toEqual({ system: 'guardian-consent' });
  });

  test('a read changes nothing: no consent is recorded by a GET', async () => {
    const { token } = newGuardianToken();
    await draw(token);
    expect(confirmGuardianConsent).not.toHaveBeenCalled();
  });

  test('in a language chosen in the menu the words of the request, which are recorded, stand under their translation', async () => {
    const { token } = newGuardianToken();
    vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('ro'));
    const path = `/guardian/${token}?lang=es`;
    const drawn = await draw(token, { path });
    expect(drawn.status).toBe(200);
    const [html] = tags(drawn.body, 'html');
    expect(html?.attributes.get('lang')).toBe('es');
    const text = textOf(drawn.body);
    const [es, ro] = [translator('es'), translator('ro')];
    expect(text).toContain(SEASON.es);
    expect(text).toContain(es('guardian.recorded', { language: 'Română' }));
    for (const key of CONSENT_TEXTS) {
      expect(text).toContain(es(key));
      expect(text).toContain(ro(key));
    }
    const marked = tags(drawn.body, 'p').filter((p) => p.attributes.get('lang') === 'ro');
    expect(marked).toHaveLength(CONSENT_TEXTS.length);
    // Each control is described by both.
    for (const input of answerInputs(drawn.body)) {
      const name = input.attributes.get('name') ?? '';
      expect(input.attributes.get('aria-describedby')?.split(' ')).toEqual([
        `guardian-${name}-text`,
        `guardian-${name}-recorded`,
      ]);
    }
    expectPlain(drawn, token);

    // The answer is recorded under the request's language (ruling 19), and thanked for in the chosen one.
    const { body } = postOf(drawn.body, 'given');
    const thanks = await draw(token, { method: 'POST', body, path });
    expect(vi.mocked(confirmGuardianConsent).mock.calls[0]?.[2].locale).toBe('ro');
    expect(textOf(thanks.body)).toContain(es('guardian.thanks.given', { name: GIVEN_NAME }));
  });

  test("the season's facts stand before what is asked, and nothing but its name when none or several have it", async () => {
    // A day that has gone by is not promised any more: the page is read before all of them.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-01T12:00:00Z') });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { token } = newGuardianToken();
    const slugs: { slug: string }[] = [];
    standIn.rows.mockImplementation((text, values) => {
      if (text.includes('where name =')) {
        expect(values).toEqual([JSON.stringify(SEASON)]);
        return slugs;
      }
      if (text.includes('from season s')) return [SEASON_ROW];
      if (text.includes('season_cost')) {
        return [{ region: { en: 'Europe' }, amount: '18000', currency: 'EUR', note: null }];
      }
      return [{ training_venue: 'Example Hall', hero_asset_id: null, hero_alt: null }];
    });
    const facts = ['Alba', 'Example Hall', '€180', '2027'];

    slugs.push({ slug: 'summer-2027' });
    const one = await draw(token);
    const text = textOf(one.body).replaceAll(SEASON.en, '');
    const asked = text.indexOf(translator('en')('consent.guardian_processing.text'));
    for (const fact of facts) {
      const at = text.indexOf(fact);
      expect(at, fact).toBeGreaterThan(0);
      expect(at, fact).toBeLessThan(asked);
    }
    // They have applied: the last day to apply is not theirs to know.
    expect(text).not.toContain(translator('en')('applyOne.season.closes'));
    // What the season promises is said once each, before what is asked (docs/slices/P1-22.md, P-297).
    for (const fact of ['From 16 years', 'By 30 June 2027', 'By 1 July 2027', 'By 10 June 2027']) {
      expect(text.split(fact).length - 1, fact).toBe(1);
      expect(text.indexOf(fact), fact).toBeLessThan(asked);
    }
    expectPlain(one, token);

    slugs.push({ slug: 'another-2027' });
    const several = await draw(token);
    standIn.rows.mockImplementation(() => {
      throw new Error('the season is not read');
    });
    const failed = await draw(token);
    for (const drawn of [several, failed]) {
      expect(drawn.status).toBe(200);
      const said = textOf(drawn.body);
      expect(said).toContain(SEASON.en);
      for (const fact of ['Alba', 'Example Hall', '€180']) expect(said).not.toContain(fact);
      expect(answerInputs(drawn.body)).toHaveLength(6);
    }
    expectNothingLogged(token);
  });

  test('with an address for answers to email, a guardian can write to it', async () => {
    const { token } = newGuardianToken();
    const drawn = await draw(token, { env: { ...FULL, MAIL_REPLY_TO: 'team@example.org' } });
    const mail = tags(drawn.body, 'a').map((link) => link.attributes.get('href'));
    expect(mail).toContain('mailto:team@example.org');
  });

  test('logs neither the token, nor its digest, nor the given name', async () => {
    const { token } = newGuardianToken();
    await draw(token);
    expectNothingLogged(token);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Acceptance 28 (the page's part): a link that cannot be used
// ---------------------------------------------------------------------------------------------------------

describe('test 28: a link that cannot be used', () => {
  test('an unknown, an expired, a used and a superseded token answer one and the same 410 page', async () => {
    const { token } = newGuardianToken();
    vi.mocked(viewGuardianRequest).mockResolvedValue(null);
    const unknown = await draw(token);
    // The view says only whether the link is live: expired, used and superseded are each `live: false`.
    vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('ro', false));
    const notLive = await draw(token);
    for (const drawn of [unknown, notLive]) {
      expect(drawn.status).toBe(410);
      expect(drawn.headers.get('cache-control')).toContain('no-store');
      expect(drawn.headers.get('x-robots-tag')).toContain('noindex');
      expect(answerInputs(drawn.body)).toEqual([]);
      // Its heading says that the link can no longer be used, and takes the focus.
      expectFocusedHeading(drawn.body, translator('en')('guardian.gone.title'));
      // One sentence of what to do next, the same whatever the reason (ruling 33).
      expect(textOf(drawn.body)).toContain(translator('en')('guardian.gone.text'));
      expect(textOf(drawn.body)).not.toContain('Ilinca');
      expect(textOf(drawn.body)).not.toContain(SEASON.ro);
      expectPlain(drawn, token);
      expectLegalLinks(drawn.body);
    }
    expect(notLive.body).toBe(unknown.body);
  });

  // docs/slices/P1-24.md, section 3: the link a parent agreed with is read again until the season's last day.
  describe('a link used to agree', () => {
    const trip = (more: Partial<GuardianVillage> = {}): GuardianVillage => ({
      request: viewOf('ro').request,
      givenName: 'Ilinca',
      seasonName: SEASON,
      locale: 'ro',
      village: undefined,
      opened: false,
      ...more,
    });

    test('says before the hour that they may ask, and nothing of a village', async () => {
      const { token } = newGuardianToken();
      const ro = translator('ro');
      vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('ro', false));
      vi.mocked(viewGuardianVillage).mockResolvedValue(trip());
      const drawn = await draw(token);
      expect(drawn.status).toBe(200);
      expect(drawn.headers.get('cache-control')).toContain('no-store');
      expectFocusedHeading(drawn.body, ro('guardian.thanks.title'));
      expect(textOf(drawn.body)).toContain(ro('guardian.trip.ask', { name: 'Ilinca' }));
      expect(textOf(drawn.body)).not.toContain(ro('guardian.trip.notOpened', { name: 'Ilinca' }));
      expect(answerInputs(drawn.body)).toEqual([]);
      // Its read is recorded as that of a live link.
      expect(recordAccess).toHaveBeenCalledTimes(1);
      expectPlain(drawn, token);
    });

    test('names the village from the hour on, and says while the child has not opened it', async () => {
      const { token } = newGuardianToken();
      const ro = translator('ro');
      const goes = ro('guardian.trip.goes', { name: 'Ilinca', village: 'Trei Fântâni' });
      const waits = ro('guardian.trip.notOpened', { name: 'Ilinca' });
      vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('ro', false));
      vi.mocked(viewGuardianVillage).mockResolvedValue(trip({ village: 'Trei Fântâni' }));
      const before = await draw(token);
      expectFocusedHeading(before.body, goes);
      expect(textOf(before.body)).toContain(waits);
      vi.mocked(viewGuardianVillage).mockResolvedValue(
        trip({ village: 'Trei Fântâni', opened: true }),
      );
      const after = await draw(token);
      expectFocusedHeading(after.body, goes);
      expect(textOf(after.body)).not.toContain(waits);
      // The title of the tab, which the browser's history keeps, names nobody and no village.
      expect(/<title>([^<]*)</.exec(after.body)?.[1]).not.toMatch(/Ilinca|Trei/);
    });

    test('a post on it changes nothing and is answered as an unusable link', async () => {
      const { token } = newGuardianToken();
      vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('ro', false));
      vi.mocked(viewGuardianVillage).mockResolvedValue(trip({ village: 'Trei Fântâni' }));
      const drawn = await draw(token, {
        method: 'POST',
        body: new URLSearchParams({ outcome: 'declined', confirmed: 'yes' }),
      });
      expect(drawn.status).toBe(410);
      expect(textOf(drawn.body)).not.toContain('Trei');
      expect(confirmGuardianConsent).not.toHaveBeenCalled();
    });
  });

  test("the page of an unusable link is drawn in the browser's language, never the request's", async () => {
    const { token } = newGuardianToken();
    const ro = translator('ro');
    // The positive control of the words: the sentence differs between the browser's language and English.
    expect(ro('guardian.gone.text')).not.toBe(translator('en')('guardian.gone.text'));
    const browser = { 'accept-language': 'ro-RO,ro;q=0.9' };
    vi.mocked(viewGuardianRequest).mockResolvedValue(null);
    const unknown = await draw(token, { headers: browser });
    // A request in Spanish that can no longer be used: its language is not shown.
    vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('es', false));
    const notLive = await draw(token, { headers: browser });
    for (const drawn of [unknown, notLive]) {
      expect(drawn.status).toBe(410);
      const [html] = tags(drawn.body, 'html');
      expect(html?.attributes.get('lang')).toBe('ro');
      expect(textOf(drawn.body)).toContain(ro('guardian.gone.text'));
      expectFocusedHeading(drawn.body, ro('guardian.gone.title'));
    }
    expect(notLive.body).toBe(unknown.body);
  });

  test.each([
    ['too short', 'abc'],
    ['44 characters', `${'A'.repeat(43)}B`],
    ['a character outside base64url', `${'A'.repeat(42)}!`],
    ['base64 rather than base64url', `${'A'.repeat(41)}+/`],
    ['a non-canonical last character', `${'A'.repeat(42)}B`],
  ])(
    'a token of the wrong form (%s) answers the same page and reads nothing',
    async (_, malformed) => {
      const { token } = newGuardianToken();
      vi.mocked(viewGuardianRequest).mockResolvedValue(null);
      const unknown = await draw(token);
      vi.mocked(viewGuardianRequest).mockClear();
      vi.mocked(withContext).mockClear();

      const drawn = await draw(malformed);
      expect(drawn.status).toBe(410);
      expect(viewGuardianRequest).not.toHaveBeenCalled();
      expect(withContext).not.toHaveBeenCalled();
      expect(withoutToken(drawn.body, malformed)).toBe(withoutToken(unknown.body, token));
      expectNothingLogged(malformed);
    },
  );

  test('a post on a malformed token answers the same page and records nothing', async () => {
    const malformed = 'not-a-token';
    const drawn = await draw(malformed, {
      method: 'POST',
      body: new URLSearchParams({ outcome: 'given' }),
    });
    expect(drawn.status).toBe(410);
    expect(confirmGuardianConsent).not.toHaveBeenCalled();
    expect(withContext).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------
// Acceptance 26 and 28: the guardian's answer
// ---------------------------------------------------------------------------------------------------------

describe('test 28: the post', () => {
  test('giving consent records it with the answers chosen and answers the thanks page', async () => {
    const { token, hash } = newGuardianToken();
    vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('es'));
    const page = await draw(token);
    const { body } = postOf(page.body, 'given');
    const drawn = await draw(token, { method: 'POST', body });

    expect(confirmGuardianConsent).toHaveBeenCalledTimes(1);
    const [, ring, answer] = vi.mocked(confirmGuardianConsent).mock.calls[0] ?? [];
    expect(ring).toBe(standIn.ring);
    expect(answer?.outcome).toBe('given');
    expect(answer?.answers).toEqual({ photo: true, chat: false });
    expect(hashOf(answer?.tokenHash).equals(Buffer.from(hash))).toBe(true);
    for (const context of contexts) expect(context).toEqual({ system: 'guardian-consent' });

    expect(drawn.status).toBe(200);
    expect(drawn.headers.get('cache-control')).toContain('no-store');
    expect(drawn.headers.get('x-robots-tag')).toContain('noindex');
    // The thanks page asks nothing more.
    expect(answerInputs(drawn.body)).toEqual([]);
    expect(drawn.body).not.toBe(page.body);
    // In the request's language: the heading, focused, and the sentence of a consent given.
    const t = translator('es');
    expectFocusedHeading(drawn.body, t('guardian.thanks.title'));
    const text = textOf(drawn.body);
    expect(text).toContain(t('guardian.thanks.given', { name: GIVEN_NAME }));
    expect(text).not.toContain(t('guardian.thanks.declined', { name: GIVEN_NAME }));
    // What was answered, and what comes next.
    expect(text).toContain(`${t('guardian.photo.title')}: ${t('forms.yes')}.`);
    expect(text).toContain(`${t('guardian.chat.title')}: ${t('forms.no')}.`);
    expect(text).toContain(t('guardian.thanks.givenNext', { name: GIVEN_NAME }));
    expect(text).toContain(t('guardian.change'));
    // The link is used up: its address in another language is the page of a link that cannot be used.
    expect(languagesOf(page.body, token)).toEqual([...LOCALES]);
    expect(languagesOf(drawn.body, token)).toEqual([]);
    // The given name in the sentence is text, never markup (an attribute's value may hold `<` as it is).
    expect(drawn.body.replace(/="[^"]*"/g, '=""')).not.toContain('<i>Ana');
    expectPlain(drawn, token);
    expectLegalLinks(drawn.body);
    expectNothingLogged(token);
  });

  test('declining asks once and writes nothing; going back keeps what was answered', async () => {
    const { token } = newGuardianToken();
    const page = await draw(token);
    const { body } = postOf(page.body, 'given');
    body.delete('rules');
    body.set('outcome', 'declined');
    const asking = await draw(token, { method: 'POST', body });

    expect(confirmGuardianConsent).not.toHaveBeenCalled();
    expect(asking.status).toBe(200);
    const t = translator('en');
    expectFocusedHeading(asking.body, t('guardian.declineTitle', { name: GIVEN_NAME }));
    // What a decline means and what it records, said where it is decided (ruling 34).
    expect(textOf(asking.body)).toContain(t('guardian.declineText', { name: GIVEN_NAME }));
    expect(answerInputs(asking.body)).toEqual([]);
    // The browser's history keeps the title, which names nobody (docs/panel.md).
    expect(titleOf(asking.body)).toBe(t('guardian.title'));
    // The log names the step of the form, not what was pressed.
    expect(logged()).toContain('"answer":"form"');
    expect(logged()).not.toMatch(/asking|declin/);
    expectPlain(asking, token);

    const back = postOf(asking.body, 'given').body;
    expect(back.get('outcome')).toBe('back');
    const form = await draw(token, { method: 'POST', body: back });
    expect(confirmGuardianConsent).not.toHaveBeenCalled();
    expect(form.status).toBe(200);
    const kept = answerInputs(form.body)
      .filter((input) => input.attributes.has('checked'))
      .map((input) => [input.attributes.get('name'), input.attributes.get('value')]);
    expect(kept).toEqual([
      ['processing', 'yes'],
      ['photo', 'yes'],
      ['chat', 'no'],
    ]);
  });

  test('declining a second time records a decline', async () => {
    const { token, hash } = newGuardianToken();
    const page = await draw(token);
    const asking = await draw(token, {
      method: 'POST',
      body: postOf(page.body, 'declined').body,
    });
    const { body } = postOf(asking.body, 'declined');
    const drawn = await draw(token, { method: 'POST', body });

    expect(confirmGuardianConsent).toHaveBeenCalledTimes(1);
    const [, , answer] = vi.mocked(confirmGuardianConsent).mock.calls[0] ?? [];
    expect(answer?.outcome).toBe('declined');
    expect(hashOf(answer?.tokenHash).equals(Buffer.from(hash))).toBe(true);
    expect(drawn.status).toBe(200);
    expect(answerInputs(drawn.body)).toEqual([]);
    // The sentence of a decline, not of a consent given.
    const t = translator('en');
    expectFocusedHeading(drawn.body, t('guardian.thanks.title'));
    const text = textOf(drawn.body);
    expect(text).toContain(t('guardian.thanks.declined', { name: GIVEN_NAME }));
    expect(text).toContain(t('guardian.thanks.declinedNext', { name: GIVEN_NAME }));
    expect(text).not.toContain(t('guardian.thanks.given', { name: GIVEN_NAME }));
    expectPlain(drawn, token);
  });

  test('a post on a link that is no longer live answers the page of a link that cannot be used and records nothing', async () => {
    const { token } = newGuardianToken();
    const page = await draw(token);
    const { body } = postOf(page.body, 'given');
    vi.mocked(viewGuardianRequest).mockResolvedValue(null);
    const unusable = await draw(token);

    // Expired, used or superseded: the request is found, and is not live.
    vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('es', false));
    const drawn = await draw(token, { method: 'POST', body });
    expect(drawn.status).toBe(410);
    expect(drawn.body).toBe(unusable.body);
    expect(confirmGuardianConsent).not.toHaveBeenCalled();
  });

  test.each([
    ['en', /answered.* nothing more to do/],
    ['ro', /răspuns deja.* nimic de făcut/],
    ['es', /ya has respondido.* nada más/],
  ] as const)(
    'a button pressed twice ends at the page of a used link, which in %s says that whoever answered is done',
    async (locale, done) => {
      const { token } = newGuardianToken();
      const { body } = postOf((await draw(token)).body, 'given');
      vi.mocked(confirmGuardianConsent)
        .mockResolvedValueOnce('recorded')
        .mockResolvedValueOnce('gone');
      const headers = { 'accept-language': locale };
      expect((await draw(token, { method: 'POST', body, headers })).status).toBe(200);
      const second = await draw(token, { method: 'POST', body, headers });
      expect(second.status).toBe(410);
      expect(textOf(second.body)).toMatch(done);
    },
  );

  test('a post the request no longer takes (gone) answers the page of a link that cannot be used', async () => {
    const { token } = newGuardianToken();
    const page = await draw(token);
    const { body } = postOf(page.body, 'given');
    vi.mocked(viewGuardianRequest).mockResolvedValue(null);
    const unusable = await draw(token);

    vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('en'));
    vi.mocked(confirmGuardianConsent).mockResolvedValue('gone');
    const drawn = await draw(token, { method: 'POST', body });
    expect(drawn.status).toBe(410);
    expect(drawn.body).toBe(unusable.body);
    expectNothingLogged(token);
  });

  test('a post loads the key ring before it takes its connection for the transaction (ruling 31)', async () => {
    const { token } = newGuardianToken();
    const page = await draw(token);
    const { body } = postOf(page.body, 'given');
    standIn.order.length = 0;
    const drawn = await draw(token, { method: 'POST', body });
    expect(drawn.status).toBe(200);
    expect(confirmGuardianConsent).toHaveBeenCalledTimes(1);
    expect(standIn.order.slice(0, 2)).toEqual(['ring', 'connection']);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 32: the refusals of a post
// ---------------------------------------------------------------------------------------------------------

/**
 * The summary above the answers of a form drawn with faults (in English): a section named by its heading,
 * and one link for each field at fault, in the form's order, to that field's control.
 */
function expectSummary(markup: string, fields: readonly string[]): void {
  const start = markup.search(/<section\b[^>]*aria-labelledby="guardian-summary"/i);
  expect(start).toBeGreaterThanOrEqual(0);
  const section = markup.slice(start, markup.indexOf('</section>', start));
  const [heading] = tags(section, 'h2').filter(
    (h2) => h2.attributes.get('id') === 'guardian-summary',
  );
  expect(heading).toBeDefined();
  expect(textOf(section)).toContain(translator('en')('guardian.summary'));
  const targets = tags(section, 'a').map((link) => link.attributes.get('href'));
  expect(targets).toEqual(fields.map((field) => `#guardian-${field}`));
  const ids = new Set(answerInputs(markup).map((input) => input.attributes.get('id')));
  for (const field of fields) expect(ids.has(`guardian-${field}`)).toBe(true);
}

describe('ruling 32: a post that is refused records nothing', () => {
  test.each(['processing', 'rules'] as const)(
    'a consent given with %s left out answers 422 with the form and its fault',
    async (field) => {
      const { token } = newGuardianToken();
      const page = await draw(token);
      const { body } = postOf(page.body, 'given');
      // The positive control of the body: both required answers are there before one is taken out.
      expect(body.get('processing')).toBe('yes');
      expect(body.get('rules')).toBe('yes');
      expect(body.get('outcome')).toBe('given');
      body.delete(field);

      const drawn = await draw(token, { method: 'POST', body });
      expect(drawn.status).toBe(422);
      expect(confirmGuardianConsent).not.toHaveBeenCalled();
      // The form again, its four answers, and the fault of the answer left out and of no other.
      expect(answerInputs(drawn.body)).toHaveLength(6);
      const faulty = answerInputs(drawn.body)
        .filter((input) => input.attributes.get('aria-invalid') === 'true')
        .map((input) => input.attributes.get('name'));
      expect(faulty).toEqual([field]);
      const [fault] = tags(drawn.body, 'p').filter(
        (paragraph) => paragraph.attributes.get('id') === `guardian-${field}-error`,
      );
      expect(fault).toBeDefined();
      expect(textOf(drawn.body)).toContain(translator('en')('guardian.error.agree'));
      expectSummary(drawn.body, [field]);
      // The choices are drawn again as posted: yes to the photographs, no to the chat.
      expect(radiosOf(drawn.body, 'photo')).toEqual(
        new Map([
          ['yes', true],
          ['no', false],
        ]),
      );
      expect(radiosOf(drawn.body, 'chat')).toEqual(
        new Map([
          ['yes', false],
          ['no', true],
        ]),
      );
      expectPlain(drawn, token);
      expectNothingLogged(token);
    },
  );

  test.each(['photo', 'chat'] as const)(
    'a consent given without an answer to %s answers 422 and asks for a yes or a no',
    async (field) => {
      const { token } = newGuardianToken();
      const page = await draw(token);
      const { body } = postOf(page.body, 'given');
      expect(['yes', 'no']).toContain(body.get(field));
      body.delete(field);

      const drawn = await draw(token, { method: 'POST', body });
      expect(drawn.status).toBe(422);
      expect(confirmGuardianConsent).not.toHaveBeenCalled();
      expectSummary(drawn.body, [field]);
      expect(textOf(drawn.body)).toContain(translator('en')('guardian.error.choice'));
      expect([...radiosOf(drawn.body, field).values()]).toEqual([false, false]);
      expectNothingLogged(token);
    },
  );

  test.each([
    ['given', 'processing', 'on'],
    ['given', 'photo', 'maybe'],
    ['declined', 'chat', 'maybe'],
  ] as const)(
    'a post (%s) whose %s holds a value other than yes or no answers 422 with its fault and records nothing',
    async (outcome, field, value) => {
      const { token } = newGuardianToken();
      const page = await draw(token);
      const { body } = postOf(page.body, outcome);
      body.set(field, value);

      const drawn = await draw(token, { method: 'POST', body });
      expect(drawn.status).toBe(422);
      expect(confirmGuardianConsent).not.toHaveBeenCalled();
      const faulty = answerInputs(drawn.body)
        .filter((input) => input.attributes.get('aria-invalid') === 'true')
        .map((input) => input.attributes.get('name'));
      expect(new Set(faulty)).toEqual(new Set([field]));
      expectSummary(drawn.body, [field]);
      expectPlain(drawn, token);
    },
  );

  test.each([
    [
      415,
      'a media type other than the form',
      (body: URLSearchParams) => ({ body, headers: { 'content-type': 'text/plain' } }),
    ],
    [
      413,
      'a body over the limit',
      (body: URLSearchParams) => {
        const large = new URLSearchParams(body);
        large.append('padding', 'x'.repeat(9_000));
        return { body: large, headers: {} };
      },
    ],
    [
      400,
      'no outcome',
      (body: URLSearchParams) => {
        const without = new URLSearchParams(body);
        without.delete('outcome');
        return { body: without, headers: {} };
      },
    ],
  ])('%i: a post with %s draws the form again and records nothing', async (status, _, change) => {
    const { token } = newGuardianToken();
    const page = await draw(token);
    const { body, headers } = change(postOf(page.body, 'given').body);

    const drawn = await draw(token, { method: 'POST', body, headers });
    expect(drawn.status).toBe(status);
    expect(confirmGuardianConsent).not.toHaveBeenCalled();
    expect(answerInputs(drawn.body).length).toBeGreaterThan(0);
    // A notice, announced, asks the guardian to choose a button again.
    const notices = tags(drawn.body, 'p').filter((p) => p.attributes.get('role') === 'alert');
    expect(notices).toHaveLength(1);
    expect(textOf(drawn.body)).toContain(translator('en')('guardian.again'));
    expectPlain(drawn, token);
    expectNothingLogged(token);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Acceptance 28 (the page's part): without the C3 keys or the database
// ---------------------------------------------------------------------------------------------------------

/** A 503 page (ruling 31): the words of `guardian.unavailable` in English, and no form. */
function expectUnavailable(drawn: Drawn, token: string): void {
  expect(drawn.status).toBe(503);
  expect(drawn.headers.get('x-robots-tag')).toContain('noindex');
  const t = translator('en');
  const text = textOf(drawn.body);
  expectFocusedHeading(drawn.body, t('guardian.unavailable.title'));
  expect(text).toContain(t('guardian.unavailable.text'));
  expect(drawn.body).not.toMatch(/<form\b/i);
  expect(answerInputs(drawn.body)).toEqual([]);
  expectPlain(drawn, token);
  expectNothingLogged(token);
}

describe('ruling 31: the page loads the key ring before it answers', () => {
  test('a GET whose ring does not load answers 503 with the words of guardian.unavailable and reads nothing', async () => {
    const { token } = newGuardianToken();
    standIn.loadRing.mockRejectedValue(
      Object.assign(new Error(`the keys of ${token} do not open`), { name: 'C3Error' }),
    );
    const drawn = await draw(token);
    expectUnavailable(drawn, token);
    expect(standIn.loadRing).toHaveBeenCalled();
    expect(withContext).not.toHaveBeenCalled();
    expect(viewGuardianRequest).not.toHaveBeenCalled();
  });

  test("a GET whose ring holds no active key of the guardian's kind answers 503", async () => {
    const { token } = newGuardianToken();
    const asked: string[] = [];
    standIn.loadRing.mockResolvedValue({
      active: (kind: string): never => {
        asked.push(kind);
        throw new Error('no active key');
      },
    });
    const drawn = await draw(token);
    expectUnavailable(drawn, token);
    expect(asked).toEqual(['guardian']);
    expect(withContext).not.toHaveBeenCalled();
  });

  test('a GET loads the ring before it takes its connection, and draws the form', async () => {
    const { token } = newGuardianToken();
    const drawn = await draw(token);
    expect(drawn.status).toBe(200);
    expect(standIn.order).toEqual(['ring', 'connection']);
  });

  test('a post whose ring does not load answers 503 and records nothing', async () => {
    const { token } = newGuardianToken();
    const page = await draw(token);
    const { body } = postOf(page.body, 'given');
    vi.mocked(withContext).mockClear();
    standIn.loadRing.mockRejectedValue(new Error('the keys do not open'));
    const drawn = await draw(token, { method: 'POST', body });
    expectUnavailable(drawn, token);
    expect(withContext).not.toHaveBeenCalled();
    expect(confirmGuardianConsent).not.toHaveBeenCalled();
  });
});

describe('test 28: the page without its keys or its database', () => {
  test('without the C3 keys a GET answers 503 with a sentence and reads nothing', async () => {
    const { token } = newGuardianToken();
    vi.mocked(viewGuardianRequest).mockResolvedValue(null);
    const unusable = await draw(token);
    vi.mocked(viewGuardianRequest).mockClear();
    vi.mocked(withContext).mockClear();

    const drawn = await draw(token, { env: WITHOUT_KEYS });
    expectUnavailable(drawn, token);
    expect(viewGuardianRequest).not.toHaveBeenCalled();
    expect(withContext).not.toHaveBeenCalled();
    const [main] = /<main\b[\s\S]*<\/main>/i.exec(drawn.body) ?? [];
    expect(textOf(main ?? '')).toContain(translator('en')('guardian.unavailable.text'));
    expect(drawn.body).not.toBe(unusable.body);
    expectLegalLinks(drawn.body);
  });

  test('without the C3 keys a POST answers 503 and records nothing', async () => {
    const { token } = newGuardianToken();
    const drawn = await draw(token, {
      env: WITHOUT_KEYS,
      method: 'POST',
      body: new URLSearchParams({ outcome: 'given' }),
    });
    expect(drawn.status).toBe(503);
    expect(confirmGuardianConsent).not.toHaveBeenCalled();
  });

  test('without the database a GET and a POST answer 503, and the log keeps the token out', async () => {
    const { token } = newGuardianToken();
    const page = await draw(token);
    const { body } = postOf(page.body, 'given');
    const refused = Object.assign(new Error(`connect ECONNREFUSED for ${token}`), {
      code: 'ECONNREFUSED',
    });
    vi.mocked(withContext).mockRejectedValue(refused);

    const read = await draw(token);
    const posted = await draw(token, { method: 'POST', body });
    for (const drawn of [read, posted]) {
      expectUnavailable(drawn, token);
      expect(drawn.body).not.toContain('ECONNREFUSED');
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 38: the page records what it reads
// ---------------------------------------------------------------------------------------------------------

describe('ruling 38: the page records what it reads', () => {
  test('a GET of a live link records one read of the request, on the connection of its read', async () => {
    const { token } = newGuardianToken();
    const drawn = await draw(token);
    expect(drawn.status).toBe(200);

    expect(recordAccess).toHaveBeenCalledTimes(1);
    const [client, access] = vi.mocked(recordAccess).mock.calls[0] ?? [];
    // The stand-in's connection is handed out only inside `withContext`: the record is in the read's
    // transaction, under the context guardian-consent.
    expect(client).toBe(standIn.client);
    expect(access).toEqual({
      kind: 'read',
      subject: 'guardian_consent_request',
      filter: { request: viewOf('en').request },
      rowCount: 1,
    });
    expect(withContext).toHaveBeenCalledTimes(1);
    expect(contexts).toEqual([{ system: 'guardian-consent' }]);
    // The record follows the read it describes.
    const [read] = vi.mocked(viewGuardianRequest).mock.invocationCallOrder;
    const [recorded] = vi.mocked(recordAccess).mock.invocationCallOrder;
    expect(read).toBeDefined();
    expect(recorded).toBeGreaterThan(read ?? Number.POSITIVE_INFINITY);
  });

  test('a GET of an unknown, a no longer live or a malformed link records nothing', async () => {
    const { token } = newGuardianToken();
    vi.mocked(viewGuardianRequest).mockResolvedValue(null);
    expect((await draw(token)).status).toBe(410);
    vi.mocked(viewGuardianRequest).mockResolvedValue(viewOf('en', false));
    expect((await draw(token)).status).toBe(410);
    expect((await draw('not-a-token')).status).toBe(410);
    // The positive control: the reads of the first two did take place.
    expect(viewGuardianRequest).toHaveBeenCalledTimes(2);
    expect(recordAccess).not.toHaveBeenCalled();
  });

  test('a post records no read', async () => {
    const { token } = newGuardianToken();
    const page = await draw(token);
    const { body } = postOf(page.body, 'given');
    vi.mocked(recordAccess).mockClear();

    const drawn = await draw(token, { method: 'POST', body });
    expect(drawn.status).toBe(200);
    expect(confirmGuardianConsent).toHaveBeenCalledTimes(1);
    expect(recordAccess).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------------------
// Decision 22: the limit per address, and the process's one key ring
// ---------------------------------------------------------------------------------------------------------

describe('decision 22: the limit of posts per address', () => {
  test('a bucket of 10 at once, refilled at 10 an hour', () => {
    let now = 1_000_000;
    const bucket = guardianBucket(() => now);
    const address = 'example-address';
    for (let index = 1; index <= 10; index += 1) {
      expect(bucket.take(address).allowed, `post ${String(index)}`).toBe(true);
    }
    // One post comes back every 6 minutes.
    const refused = bucket.take(address);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBe(360);
    now += 359_000;
    expect(bucket.take(address).allowed).toBe(false);
    now += 1_000;
    expect(bucket.take(address).allowed).toBe(true);
    expect(bucket.take(address).allowed).toBe(false);
    // An hour after the bucket was emptied it is full again, and holds no more than 10.
    now += 3_600_000;
    for (let index = 1; index <= 10; index += 1) {
      expect(bucket.take(address).allowed, `post ${String(index)} an hour later`).toBe(true);
    }
    expect(bucket.take(address).allowed).toBe(false);
    // Another address has a bucket of its own.
    expect(bucket.take('another-example-address').allowed).toBe(true);
  });
});

describe('the key ring of app: one holder per process', () => {
  test('every call hands out the same holder, whatever settings object it is given', () => {
    const first = appKeyRing(loadSettings(FULL));
    expect(first).toBeDefined();
    expect(appKeyRing(loadSettings(FULL))).toBe(first);
    expect(appKeyRing(loadSettings(FULL))).toBe(first);
    // Without the C3 keys there is no holder.
    expect(appKeyRing(loadSettings(WITHOUT_KEYS))).toBeUndefined();
  });
});
