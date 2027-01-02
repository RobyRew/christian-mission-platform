// The search and the filters of All people (docs/slices/P1-23.md, section 7), posted to the address the list had: every
// post leaves by 303 for the address of the list it makes, where the text stands sealed for the person who typed it
// (docs/slices/P1-13.md, decision 8: no name in an address). Drawn with the container API and a stand-in of the loader.
//
// Every name is invented.
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { openFind } from '../src/components/people/directory/find.ts';
import { readScreen } from '../src/components/people/directory/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import PeoplePage from '../src/pages/admin/people/index.astro';
import { loadSettings } from '../src/settings.ts';
import { everyoneScreen } from './support/everyone-world.ts';

vi.mock('../src/components/people/directory/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readScreen: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const PATH = '/admin/people';
const LIST = '/everyone';
const SOMEONE_ELSE = '5eed0b0b-0000-4000-8000-000000000009';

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

const ADMIN = PERSONAS.map((each) =>
  each.name === 'system admin' ? actorOf(each) : undefined,
).find((each) => each !== undefined);

const SESSION: Session = {
  sub: 'user-example',
  signedInAt: Date.now() - 60_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
  authenticatedAt: Date.now() - 60_000,
  acr: undefined,
  amr: ['pwd'],
};

interface Answer {
  status: number;
  seeOther: string | undefined;
  body: string;
}

async function post(form: Record<string, string>, query = ''): Promise<Answer> {
  if (ADMIN === undefined) throw new Error('The harness has no system admin');
  const locals = {
    settings: loadSettings(FULL),
    requestId: 'example-request-id',
    access: { session: SESSION, person: ADMIN.person, actor: ADMIN, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
    seeOther: undefined,
  } as unknown as App.Locals;
  const body = new URLSearchParams(form).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(PeoplePage, {
    request: new Request(new URL(`${PATH}${query}`, APP_ORIGIN), {
      method: 'POST',
      headers: {
        'accept-language': 'en',
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(body.length),
      },
      body,
    }),
    locals,
    partial: false,
  });
  return { status: response.status, seeOther: locals.seeOther, body: await response.text() };
}

const addressOf = (answer: Answer): URL => new URL(answer.seeOther ?? 'about:blank', APP_ORIGIN);

/** The words an address keeps, as `person` opens them. */
const wordsOf = (address: URL, person: string | undefined): string | undefined =>
  openFind(
    FULL['APP_SESSION_SECRET'] ?? '',
    person ?? '',
    address.searchParams.get('find') ?? undefined,
  );

beforeEach(() => {
  vi.mocked(readScreen).mockReset();
  vi.mocked(readScreen).mockResolvedValue(everyoneScreen());
});

describe('the search posted from All people', () => {
  test('leads to the list with the words sealed for who typed them, and reads and draws nothing', async () => {
    const answer = await post({ q: ' Trestovar ' });
    const address = addressOf(answer);
    expect(address.pathname).toBe(LIST);
    expect([...address.searchParams.keys()]).toEqual(['find']);
    expect(answer.seeOther).not.toMatch(/trestovar/i);
    expect(wordsOf(address, ADMIN?.person)).toBe('Trestovar');
    expect(wordsOf(address, SOMEONE_ELSE)).toBeUndefined();
    expect(readScreen).not.toHaveBeenCalled();
    expect(answer.body).not.toContain('<main');
  });

  test('keeps the chip, the filters and the language of the address, and begins at the first page', async () => {
    const answer = await post({ q: 'Trestovar' }, '?group=before&language=ro&page=3&lang=ro');
    const { find, ...rest } = Object.fromEntries(addressOf(answer).searchParams);
    expect(find).toBeTruthy();
    expect(rest).toEqual({ group: 'before', language: 'ro', lang: 'ro' });
  });

  test('without words, or with blanks alone, takes the search away and keeps the rest', async () => {
    for (const q of ['', '   ']) {
      const answer = await post({ q }, '?group=new&find=sealed');
      expect(answer.seeOther).toBe(`${LIST}?group=new`);
    }
  });

  test('with words out of form is 422, says so at the field and keeps what was typed', async () => {
    const typed = `Trestovar ${'x'.repeat(100)}`;
    const answer = await post({ q: typed });
    expect(answer.status).toBe(422);
    expect(answer.seeOther).toBeUndefined();
    expect(answer.body).toContain('Type 1 to 100 characters on one line.');
    expect(answer.body).toContain(`value="${typed}"`);
    for (const [, address] of answer.body.matchAll(/\b(?:href|action)="([^"]*)"/g)) {
      expect(address).not.toContain('Trestovar');
    }
  });
});

describe('the filters posted from All people', () => {
  test('make the address of the list, and keep the search it had', async () => {
    const answer = await post(
      { filters: 'yes', group: 'before', language: 'es', state: 'all', source: '' },
      '?find=sealed&group=before&page=2&lang=es',
    );
    expect(addressOf(answer).pathname).toBe(LIST);
    expect(Object.fromEntries(addressOf(answer).searchParams)).toEqual({
      group: 'before',
      language: 'es',
      find: 'sealed',
      lang: 'es',
    });
  });

  test('that no list has make the list without them', async () => {
    const answer = await post({ filters: 'yes', group: 'nobody', came: 'sometime', state: 'gone' });
    expect(answer.seeOther).toBe(LIST);
  });
});
