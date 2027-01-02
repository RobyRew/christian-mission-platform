/**
 * The page of the server and the addresses its halves had (docs/slices/P1-23.md, sections 4 and 5; docs/slices/
 * P1-22.md, section 3.9), drawn with the container API over the stand-in of support/server-world.ts:
 *
 * - one headline follows the worst line; "All is well" is not said beside something that was not measured;
 * - what is wrong has what to do about it under it, and the rest is closed;
 * - work that failed has "Try again", which puts it back among what waits and is recorded;
 * - `/admin/system` and `/admin/chat` lead on in one step and keep their posts;
 * - the chat's side is a part of the page, and the whole of it for whoever does not keep the server.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type * as DiskOf from '../src/components/server/disk.ts';
import ChatPage from '../src/pages/admin/chat.astro';
import SystemPage from '../src/pages/admin/system.astro';
import ServerPage from '../src/pages/settings/server/index.astro';
import type * as PersonOf from '../src/portal/person.ts';

import { NOW } from './support/season-settings-world.ts';
import {
  ADMIN,
  ago,
  DAY,
  HOUR,
  PROBES,
  roster,
  type Server,
  server,
  serverLocals,
} from './support/server-world.ts';
import { DIRECTOR, personOf, type Someone } from './support/shell-world.ts';

const held = vi.hoisted<{ disk?: unknown; who?: unknown }>(() => ({}));

vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(personOf(held.who as Someone)),
}));
vi.mock('../src/components/server/disk.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof DiskOf>()),
  readDisk: () => Promise.resolve(held.disk),
}));

const ORIGIN = 'https://app.example.org';
const SERVER = '/settings/server';
const SYSTEM = '/admin/system';
const CHAT = '/admin/chat';
const PAGES: Record<string, unknown> = {
  [SERVER]: ServerPage,
  [SYSTEM]: SystemPage,
  [CHAT]: ChatPage,
};
const DISK = { size: 80e9, used: 48.8e9, free: 31.2e9 };
const LAST_NIGHT_FAILED: Server['backup'] = {
  latest_at: ago(6 * HOUR),
  latest_ok: false,
  good_at: ago(30 * HOUR),
  good_bytes: '2140000000',
  good_copy: '20270613T031000Z',
};
const FAILED: Server['failed'] = [
  { kind: 'receipt-reading', count: 2, latest: ago(3 * HOUR), code: 'FileError' },
  { kind: 'fx-rates', count: 1, latest: ago(4 * HOUR), code: 'TypeError' },
];

interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

async function draw(
  address: string,
  state: Server,
  {
    who = ADMIN,
    form,
    chat = true,
  }: { who?: Someone; form?: Record<string, string>; chat?: boolean } = {},
): Promise<Drawn> {
  held.who = who;
  const url = new URL(address, ORIGIN);
  const text = form === undefined ? undefined : new URLSearchParams(form).toString();
  const request =
    text === undefined
      ? new Request(url)
      : new Request(url, {
          method: 'POST',
          body: text,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(Buffer.byteLength(text)),
            origin: ORIGIN,
          },
        });
  const locals = serverLocals(who, state, { chat });
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(PAGES[url.pathname] as never, {
    request,
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), seeOther: locals.seeOther };
}

const plain = (markup: string): string =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim();
/** The headings of the page itself, under the name of the section. */
const headings = (body: string): string[] =>
  [...body.matchAll(/<h2 class="srv-[^>]*>([\s\S]*?)<\/h2>/g)].map((found) =>
    plain(found[1] ?? ''),
  );
/** The lines of the page: the id of each, whether it is open, and the words of its summary. */
const lines = (body: string): { id: string; open: boolean; says: string }[] =>
  [...body.matchAll(/<details class="srv-line"([^>]*)>\s*<summary>([\s\S]*?)<\/summary>/g)].map(
    ([, attributes = '', summary = '']) => ({
      id: /id="([^"]*)"/.exec(attributes)?.[1] ?? '',
      open: /\bopen\b/.test(attributes),
      says: plain(summary),
    }),
  );
const line = (body: string, id: string) => lines(body).find((each) => each.id === id);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubEnv('CHAT_SERVICE_SECRET', 'example-chat-secret-of-thirty-two-signs-0001');
  held.disk = DISK;
});

describe('the headline', () => {
  test('"All is well" alone, and every line closed, when nothing is wrong', async () => {
    const { status, body } = await draw(SERVER, server());
    expect(status).toBe(200);
    expect(headings(body)).toEqual(['All is well']);
    expect(lines(body).map(({ id }) => id)).toEqual([
      'site',
      'certificates',
      'backup',
      'mail',
      'work',
      'disk',
      'files',
      'accounts',
      'chat',
      'versions',
      'email',
    ]);
    expect(lines(body).filter(({ open }) => open)).toEqual([]);
    expect(line(body, 'disk')?.says).toBe('Space on the server 61% used');
  });

  test('is the worst of what is wrong, and the rest stands under it', async () => {
    held.disk = { size: 80e9, used: 74.4e9, free: 5.6e9 };
    const { body } = await draw(SERVER, server({ backup: LAST_NIGHT_FAILED, failed: FAILED }));
    expect(headings(body)).toEqual([
      "Last night's backup failed",
      'The disk is nearly full',
      'Some work in the background failed',
      'The rest is well',
    ]);
    expect(body.match(/class="srv-headline"/g)).toHaveLength(1);
    expect(plain(body)).toContain('It is tried again tonight.');
    expect(plain(body)).toContain('93% of 80 GB is used, 5.6 GB are free.');
    // A number and its unit stay on one line.
    expect(body).toContain('80\u00a0GB is used, 5.6\u00a0GB are free.');
    // A part of what is wrong is not named again among the rest.
    const rest = plain(body.slice(body.indexOf('id="server-rest"')));
    expect(rest).not.toContain('Backups');
    expect(rest).toContain('Certificates');
  });

  test('says "All is well" beside nothing that was not measured', async () => {
    held.disk = undefined;
    const { body } = await draw(SERVER, server({ probes: [PROBES.uptime('app.example.org')] }));
    expect(headings(body)).toEqual(['Nothing is wrong']);
    expect(plain(body)).not.toContain('All is well');
    expect(plain(body)).toContain('Not measured: Certificates and Space on the server.');
    expect(line(body, 'disk')?.says).toBe('Space on the server Not measured');
    expect(line(body, 'certificates')?.says).toBe('Certificates Not measured');
  });

  test('says "well now" when a service did not answer all day', async () => {
    const { body } = await draw(
      SERVER,
      server({
        probes: [
          PROBES.uptime('app.example.org', { ok: 283 }),
          PROBES.certificate('app.example.org'),
        ],
      }),
    );
    expect(headings(body)).toEqual(['All is well now']);
    expect(line(body, 'site')?.says).toContain('98.3%');
  });

  test('goes by the emails of a week, and the line by those of 30 days', async () => {
    const old = { day: '2027-05-25', family: 'campaign', state: 'bounced', total: 4 };
    const first = await draw(SERVER, server({ mail: [old] }));
    expect(headings(first.body)).toEqual(['All is well']);
    expect(line(first.body, 'mail')?.says).toContain('4 did not arrive');
    const second = await draw(SERVER, server({ mail: [{ ...old, day: '2027-06-12' }] }));
    expect(headings(second.body)[0]).toBe('4 emails did not arrive');
  });

  test('keeps quiet about the chat where the platform speaks to no chat service', async () => {
    const untaken = server({ rosters: [roster({ failure: 'unreachable', sent_at: null })] });
    expect(headings((await draw(SERVER, untaken)).body)[0]).toBe(
      'The chat did not take its groups',
    );
    const without = await draw(SERVER, untaken, { chat: false });
    expect(headings(without.body)).toEqual(['All is well']);
  });

  test('is one sentence with its status when the figures cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const broken = server();
    Object.defineProperty(broken, 'probes', {
      get: () => {
        throw new Error('no answer');
      },
    });
    const { status, body } = await draw(SERVER, broken);
    vi.restoreAllMocks();
    expect(status).toBe(500);
    expect(headings(body)).toEqual([]);
    expect(plain(body)).not.toContain('All is well');
  });
});

test('an address opens a part, and one that names none opens nothing', async () => {
  const { body } = await draw(`${SERVER}?part=backup`, server());
  expect(
    lines(body)
      .filter(({ open }) => open)
      .map(({ id }) => id),
  ).toEqual(['backup']);
  const none = await draw(`${SERVER}?part=__proto__`, server());
  expect(lines(none.body).filter(({ open }) => open)).toEqual([]);
});

describe('the work that failed', () => {
  test('is named by what it does, with the button that has it tried again and the code beside it', async () => {
    const { body } = await draw(SERVER, server({ failed: FAILED }));
    const list = body.slice(
      body.indexOf('<ul class="srv-failed"'),
      body.indexOf('</ul>', body.indexOf('<ul class="srv-failed"')),
    );
    expect(plain(list)).toMatch(/Reading of receipts .*2 failed FileError Try again/);
    expect(plain(list)).toMatch(/Exchange rates .*TypeError Try again/);
    expect(list.match(/<form method="post" action="\/admin\/system"/g)).toHaveLength(2);
    expect(list).toContain('name="kind" value="fx-rates"');
  });

  test('"Try again" puts the kind back among what waits, is recorded, and comes back to the page', async () => {
    const state = server({ failed: [...FAILED] });
    const { seeOther } = await draw(SYSTEM, state, { form: { action: 'retry', kind: 'fx-rates' } });
    expect(state.retried).toEqual(['fx-rates']);
    expect(state.recorded).toEqual([{ action: 'job.retry', entity: 'job', id: 'fx_rates' }]);
    expect(seeOther).toBe('/settings/server?done=retry&part=work#work');
    const after = await draw('/settings/server?done=retry&part=work', state);
    expect(plain(after.body)).toContain('It is tried again now.');
  });

  test('says that it was done meanwhile when nothing of the kind waits to be tried', async () => {
    const state = server();
    const { seeOther } = await draw(SYSTEM, state, { form: { action: 'retry', kind: 'fx-rates' } });
    expect(seeOther).toBe('/settings/server?done=gone&part=work#work');
    expect(state.recorded).toEqual([]);
  });

  test.each([
    ['a kind that is none', { action: 'retry', kind: 'fx rates; drop' }],
    ['no kind', { action: 'retry' }],
    ['an action that is none', { action: 'delete' }],
  ])('refuses %s with 400 and draws the page again', async (_, form) => {
    const state = server({ failed: [...FAILED] });
    const { status, body, seeOther } = await draw(SYSTEM, state, { form });
    expect(status).toBe(400);
    expect(seeOther).toBeUndefined();
    expect(state.retried).toEqual([]);
    expect(headings(body)[0]).toBe('Some work in the background failed');
  });
});

describe('how often the email about the server comes', () => {
  test('is the last line, and its post keeps the address it had', async () => {
    const { body } = await draw(SERVER, server());
    expect(lines(body).at(-1)?.id).toBe('email');
    const state = server();
    const { seeOther } = await draw(SYSTEM, state, {
      form: { action: 'cadence', cadence: 'weekly' },
    });
    expect(state.cadence).toEqual(['weekly']);
    expect(seeOther).toBe('/settings/server?done=cadence');
  });
});

describe('the addresses its halves had', () => {
  test('lead on in one step, with the season and the language of the address and nothing else of it', async () => {
    expect((await draw(`${SYSTEM}?lang=ro&x=1`, server())).seeOther).toBe(
      '/settings/server?lang=ro',
    );
    expect((await draw(`${CHAT}?lang=es&q=Rut`, server())).seeOther).toBe(
      '/settings/server?part=chat&lang=es#chat',
    );
  });
});

describe('the chat’s side', () => {
  const PERSON = { person: 'person-example', given_name: 'Daria', family_name: 'Exemplu' };

  test('is a part of the page: its rosters, the search, the requests', async () => {
    const { body } = await draw(`${SERVER}?part=chat`, server());
    expect(line(body, 'chat')).toEqual({ id: 'chat', open: true, says: 'Chat 63 people' });
    for (const words of ['Rosters', 'Reset chat access', 'Reset requests']) {
      expect(plain(body)).toContain(words);
    }
  });

  test('a search is a post that draws the whole page with its part open and the name in no address', async () => {
    const state = server({ people: [PERSON] });
    const { status, body, seeOther } = await draw(CHAT, state, {
      form: { action: 'search', q: 'Daria' },
    });
    expect([status, seeOther]).toEqual([200, undefined]);
    expect(headings(body)).toEqual(['All is well']);
    expect(line(body, 'chat')?.open).toBe(true);
    expect(plain(body)).toContain('Daria Exemplu Reset chat access');
    for (const [, address = ''] of body.matchAll(/\b(?:href|action)="([^"]*)"/g)) {
      expect(address).not.toContain('Daria');
    }
    expect(state.read).toContain('chat.people');
  });

  test('a reset comes back to the part, and says what follows', async () => {
    const { seeOther } = await draw(CHAT, server(), {
      form: { action: 'reset', person: '5eed0114-0000-4000-8000-000000000001' },
    });
    expect(seeOther).toBe('/settings/server?done=reset&part=chat#chat');
    const { body } = await draw('/settings/server?done=reset&part=chat', server());
    expect(plain(body)).toContain('The reset was requested.');
  });

  test('a refused reset is drawn with its status in the part', async () => {
    const { status, body } = await draw(CHAT, server(), {
      form: { action: 'reset', person: 'nobody' },
    });
    expect(status).toBe(400);
    expect(line(body, 'chat')?.open).toBe(true);
    expect(body).toMatch(/role="alert"/);
  });

  test('is a page of its own for whoever restores access and does not keep the server', async () => {
    const state = server();
    const { status, body, seeOther } = await draw(CHAT, state, { who: DIRECTOR });
    expect([status, seeOther]).toEqual([200, undefined]);
    expect(lines(body)).toEqual([]);
    expect(headings(body)).toEqual(['Rosters', 'Reset chat access', 'Reset requests']);
    expect(state.read).not.toContain('system.storage_people');
    const reset = await draw(CHAT, server(), {
      who: DIRECTOR,
      form: { action: 'reset', person: '5eed0114-0000-4000-8000-000000000001' },
    });
    expect(reset.seeOther).toBe('/admin/chat?done=reset');
  });

  test('a request given up counts for a week, unless the person asked again', async () => {
    const reset = (over: object): object => ({
      id: 'reset-example',
      person: 'person-example',
      given_name: 'Daria',
      family_name: 'Exemplu',
      by_given_name: 'Ana',
      by_family_name: 'Exemplu',
      requested_at: ago(2 * DAY),
      sent_at: null,
      effective_at: null,
      failure: 'unreachable',
      tries: 10,
      ...over,
    });
    const first = async (resets: object[]): Promise<string | undefined> =>
      headings((await draw(SERVER, server({ resets }))).body)[0];
    expect(await first([reset({})])).toMatch(/reset/i);
    expect(await first([reset({ requested_at: ago(8 * DAY) })])).toBe('All is well');
    expect(
      await first([reset({ requested_at: ago(DAY), sent_at: ago(DAY), tries: 1 }), reset({})]),
    ).toBe('All is well');
  });
});

test.each(['en', 'ro', 'es'])(
  'in %s no line of the page is a key or keeps a hole',
  async (lang) => {
    held.disk = { size: 80e9, used: 74.4e9, free: 5.6e9 };
    const state = server({ backup: LAST_NIGHT_FAILED, failed: FAILED });
    const { body } = await draw(`${SERVER}?lang=${lang}`, state);
    const main = plain(body.slice(body.indexOf('<div class="srv">'), body.indexOf('</main>')));
    expect(main).not.toMatch(/[{}]|\b(?:server|system|chat\.panel)\.[a-z]/);
  },
);
