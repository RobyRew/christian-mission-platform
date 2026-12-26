// Remind (docs/slices/P1-22.md, 3.4 and section 6, item 2): the button, the post that asks first and says to how many
// it goes and who is left out and why, the parent whose address the server alone opens, the way back and the line of
// what was done. The stores are stand-ins that keep their calls; every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { remindGuardian } from '@platform/apply/guardian';
import {
  type AskedReminder,
  askReminders,
  sendReminder,
  type SentReminder,
} from '@platform/apply/staff/remind';
import { viewOf } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';

import { loadTable } from '../src/components/applications/load.ts';
import Remind from '../src/components/applications/Remind.astro';
import RemindAsk from '../src/components/applications/RemindAsk.astro';
import {
  cameFrom,
  leftText,
  remindedAddress,
  remindedCount,
  remindedRows,
} from '../src/components/applications/remind.ts';
import RemindDone from '../src/components/applications/RemindDone.astro';
import { FieldFaults } from '../src/components/staff/form.ts';
import type { AppServices } from '../src/middleware.ts';
import RemindPost from '../src/pages/admin/applications/remind.astro';
import { type AppSettings, loadSettings } from '../src/settings.ts';

const ring = vi.hoisted(() => ({ ring: vi.fn() }));

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/apply/staff/remind', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, askReminders: vi.fn(), sendReminder: vi.fn() };
});
vi.mock('@platform/apply/guardian', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, remindGuardian: vi.fn() };
});
vi.mock('../src/keys.ts', () => ({ appKeyRing: () => ring }));
vi.mock('../src/components/applications/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadTable: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const settings: AppSettings = {
  ...loadSettings({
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
  }),
  applySecrets: {
    address: new Uint8Array(32),
    form: new Uint8Array(32),
    counter: new Uint8Array(32),
  },
};
const TUDOR = '5eed0203-0000-4000-8000-0000000000a1';
const LINA = '5eed0203-0000-4000-8000-0000000000a2';
const NOOR = '5eed0203-0000-4000-8000-0000000000a3';
const PATH = '/admin/applications/remind?status=accepted';
const FROM = '/admin?open=1';
const t = translator('en');

function personaOf(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no ${name}`);
  return { ...actor, secondFactor: true };
}

const query = vi.fn(() => Promise.resolve({ rows: [], rowCount: 0 }));

interface Drawn {
  status: number;
  body: string;
  text: string;
  seeOther: string | undefined;
}

/** What the middleware leaves for a page: the session of a director, or of another. */
function localsOf(who = 'director'): App.Locals {
  const actor = personaOf(who);
  return {
    settings,
    requestId: 'example-request-id',
    access: {
      session: {
        sub: 'user-example',
        signedInAt: 1_800_000_000_000,
        handle: 'example_director',
        verifiedEmail: undefined,
      },
      person: actor.person,
      actor,
      decision: undefined,
    },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
}

async function post(form: readonly (readonly [string, string])[], path = PATH): Promise<Drawn> {
  const body = new URLSearchParams(form.map(([name, value]) => [name, value])).toString();
  const locals = localsOf();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(RemindPost, {
    request: new Request(new URL(path, APP_ORIGIN), {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(Buffer.byteLength(body, 'utf8')),
        origin: APP_ORIGIN,
      },
      body,
    }),
    locals,
    partial: false,
  });
  const html = await response.text();
  return { status: response.status, body: html, text: textOf(html), seeOther: locals.seeOther };
}

function textOf(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ');
}

/** The fields the question posts again, by name, and what its first button says. */
function questionOf(drawn: Drawn): { fields: [string, string][]; does: string } | undefined {
  const form = /<dialog[^>]*class="pk-question"[\s\S]*?<\/dialog>/.exec(drawn.body)?.[0];
  if (form === undefined) return undefined;
  return {
    fields: [...form.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)].map(
      ([, name = '', value = '']) => [name, value.replace(/&#38;|&amp;/g, '&')],
    ),
    does: textOf(/<button[^>]*value="yes"[\s\S]*?<\/button>/.exec(form)?.[0] ?? '').trim(),
  };
}

const PEOPLE: Readonly<Record<string, AskedReminder>> = {
  [TUDOR]: {
    id: TUDOR,
    givenName: 'Tudor',
    familyName: 'Pop',
    recipient: 'person',
    things: ['contribution', 'travel'],
    left: null,
    remindedAt: null,
  },
  [LINA]: {
    id: LINA,
    givenName: 'Lina',
    familyName: 'Harrow',
    recipient: 'person',
    things: ['travel'],
    left: 'today',
    remindedAt: new Date('2027-05-30T06:12:00Z'),
  },
  [NOOR]: {
    id: NOOR,
    givenName: 'Noor',
    familyName: 'Haddad',
    recipient: 'guardian',
    things: ['guardian'],
    left: null,
    remindedAt: null,
  },
};
const UNKNOWN = { givenName: '', familyName: '', recipient: 'person', things: [] } as const;

beforeEach(() => {
  vi.resetAllMocks();
  ring.ring.mockResolvedValue({ keys: 'of the test' });
  query.mockResolvedValue({ rows: [], rowCount: 0 });
  vi.mocked(withContext).mockImplementation((_pool, _context, work) =>
    Promise.resolve((work as (client: unknown) => unknown)({ query })),
  );
  vi.mocked(askReminders).mockImplementation((_client, { applications }) =>
    Promise.resolve({
      people: applications.map(
        (id) => PEOPLE[id] ?? { id, ...UNKNOWN, things: [], left: 'not_found', remindedAt: null },
      ),
      preview: applications.includes(TUDOR)
        ? { application: TUDOR, locale: 'ro', text: 'Bună, Tudor! Un text exemplu.' }
        : null,
    }),
  );
  vi.mocked(sendReminder).mockResolvedValue({ left: null, guardian: null });
  vi.mocked(remindGuardian).mockResolvedValue('issued');
  vi.mocked(loadTable).mockResolvedValue({
    view: viewOf(new URLSearchParams()),
    rows: [],
    total: 0,
    counts: null,
    choices: { seasons: [], regions: [], countries: [], churches: [] },
    search: null,
  });
});

describe('the first press asks and sends nothing', () => {
  test('several: to how many it goes, with what, the first email, and who is left out and why', async () => {
    const drawn = await post([
      ['item', `${TUDOR}:3`],
      ['item', `${LINA}:1`],
      ['item', `${NOOR}:2`],
    ]);
    expect(drawn.status).toBe(200);
    expect(sendReminder).not.toHaveBeenCalled();
    expect(drawn.text).toContain('Remind 2 people');
    expect(drawn.text).toContain(t('applications.remind.each'));
    expect(drawn.text).toContain(t('applications.remind.someParents'));
    // How many miss each thing, counting those who get an email alone.
    expect(drawn.text).toMatch(/Contribution 1 Travel details 1 Parent's agreement 1/);
    expect(drawn.text).toContain('To Tudor, in Romanian');
    expect(drawn.body).toMatch(/<p lang="ro">Bună, Tudor! Un text exemplu\.<\/p>/);
    expect(drawn.text).toContain('Lina Harrow is left out: already had an email from us today.');
    const question = questionOf(drawn);
    expect(question?.does).toBe('Send to 2 people');
    // Over the table they were ticked in.
    expect(loadTable).toHaveBeenCalledTimes(1);
    // The two that go, and apart the one that stays.
    expect(question?.fields).toEqual([
      ['item', `${TUDOR}:3`],
      ['left', `${LINA}:1`],
      ['item', `${NOOR}:2`],
    ]);
  });

  test('one person: by name, with the way back to the page it came from', async () => {
    const drawn = await post([
      ['item', TUDOR],
      ['from', FROM],
    ]);
    expect(drawn.text).toContain('Remind Tudor Pop');
    expect(drawn.text).toContain(t('applications.remind.eachOne', { name: 'Tudor' }));
    expect(questionOf(drawn)?.does).toBe(t('applications.remind.send'));
    expect(questionOf(drawn)?.fields).toEqual([
      ['from', FROM],
      ['item', TUDOR],
    ]);
    expect(drawn.body).toMatch(/<a class="[^"]*pk-button--quiet[^"]*" href="\/admin\?open=1"/);
  });

  test('a parent: that their address is shown to nobody, and no words of an email', async () => {
    const drawn = await post([['item', NOOR]]);
    expect(drawn.text).toContain("Ask Noor Haddad's parent again");
    expect(drawn.text).toContain(t('applications.remind.parent'));
    expect(drawn.body).not.toContain('class="rm-mail"');
  });

  test('with nobody to remind it says why, and has no button that sends', async () => {
    const drawn = await post([
      ['item', LINA],
      ['from', FROM],
    ]);
    expect(drawn.status).toBe(409);
    expect(questionOf(drawn)).toBeUndefined();
    expect(drawn.text).toContain(t('applications.remind.nobody'));
    expect(drawn.text).toContain('Lina Harrow is left out: already had an email from us today.');
    expect(drawn.body).toContain(`href="${FROM}"`);
  });

  test('somebody out of reach is told without a name', async () => {
    const drawn = await post([
      ['item', TUDOR],
      ['item', '5eed0203-0000-4000-8000-0000000000ff'],
    ]);
    expect(drawn.text).toContain(t('applications.item.unseen'));
  });
});

describe('the answer', () => {
  const yes = (...rows: [string, string][]): Promise<Drawn> => post([...rows, ['confirm', 'yes']]);

  test('sends each on its own under campaigns.send, and leads back with how many', async () => {
    const drawn = await yes(['item', `${TUDOR}:3`], ['left', `${LINA}:1`], ['item', `${NOOR}:2`]);
    expect(drawn.seeOther).toBe('/people?season=all&status=accepted&done=remind&count=2');
    expect(vi.mocked(sendReminder).mock.calls.map(([, sent]) => sent.application)).toEqual([
      TUDOR,
      NOOR,
    ]);
    for (const [, context] of vi.mocked(withContext).mock.calls) {
      expect(context).toMatchObject({ actor: { purpose: 'campaigns.send' } });
    }
  });

  test('leads back to the page it came from, keeping what that address said', async () => {
    const drawn = await yes(['item', TUDOR], ['from', FROM]);
    expect(drawn.seeOther).toBe('/admin?open=1&done=remind&count=1');
  });

  test('a parent’s link goes out under guardian-consent, with the keys loaded before', async () => {
    const claim = { reminder: LINA, person: TUDOR, application: NOOR };
    vi.mocked(sendReminder).mockResolvedValue({ left: null, guardian: claim });
    const drawn = await yes(['item', NOOR]);
    expect(drawn.seeOther).toContain('done=remind&count=1');
    expect(remindGuardian).toHaveBeenCalledTimes(1);
    expect(vi.mocked(remindGuardian).mock.calls[0]?.[2]).toMatchObject(claim);
    expect(vi.mocked(withContext).mock.calls.map(([, context]) => context)).toEqual([
      expect.objectContaining({ actor: expect.anything() as object }),
      { system: 'guardian-consent' },
    ]);
  });

  test('a parent without an address is named, beside how many did leave', async () => {
    vi.mocked(sendReminder).mockImplementation((_client, { application }) =>
      Promise.resolve<SentReminder>({
        left: null,
        guardian:
          application === NOOR ? { reminder: LINA, person: TUDOR, application: NOOR } : null,
      }),
    );
    vi.mocked(remindGuardian).mockResolvedValue('no-email');
    const drawn = await yes(['item', TUDOR], ['item', NOOR]);
    expect(drawn.status).toBe(409);
    expect(drawn.seeOther).toBeUndefined();
    expect(drawn.text).toContain('1 reminder is on its way.');
    expect(drawn.text).toContain(
      `Noor Haddad is left out: ${t('applications.remind.left.noEmail')}.`,
    );
  });

  test('keys that do not load give the day back, and the others are still sent', async () => {
    vi.mocked(sendReminder).mockImplementation((_client, { application }) =>
      Promise.resolve<SentReminder>({
        left: null,
        guardian:
          application === NOOR ? { reminder: LINA, person: TUDOR, application: NOOR } : null,
      }),
    );
    ring.ring.mockRejectedValue(new Error('no keys'));
    const drawn = await yes(['item', NOOR], ['item', TUDOR]);
    expect(remindGuardian).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith('select reminder_give_back($1)', [LINA]);
    expect(drawn.text).toContain('1 reminder is on its way.');
    expect(drawn.text).toContain(
      `Noor Haddad is left out: ${t('applications.remind.left.failed')}.`,
    );
  });

  test('no goes back: to the page it came from, or to the table with the same rows ticked', async () => {
    const away = await post([
      ['item', TUDOR],
      ['from', FROM],
      ['confirm', 'no'],
    ]);
    expect(away.seeOther).toBe(FROM);
    const table = await post([
      ['item', `${TUDOR}:3`],
      ['left', `${LINA}:1`],
      ['confirm', 'no'],
    ]);
    expect(table.status).toBe(200);
    expect(loadTable).toHaveBeenCalledTimes(1);
    expect(questionOf(table)).toBeUndefined();
    expect(sendReminder).not.toHaveBeenCalled();
  });

  test('a post out of form is refused and sends nothing', async () => {
    const drawn = await yes();
    expect(drawn.status).toBe(422);
    expect(drawn.text).toContain(t('applications.remind.selection'));
    // The words of the other post ask for a new status, which a reminder has none of.
    expect(drawn.text).not.toContain(t('applications.refused.selection'));
    expect(sendReminder).not.toHaveBeenCalled();
  });
});

describe('what a post names', () => {
  const form = (...items: string[]): URLSearchParams =>
    new URLSearchParams(items.map((item) => ['item', item]));

  test('an id alone or with a version, each once, fifty at most', () => {
    expect(remindedRows(form(TUDOR, `${LINA}:7`))).toEqual([TUDOR, LINA]);
    for (const wrong of [form(), form('nothing'), form(TUDOR, `${TUDOR}:2`)]) {
      expect(() => remindedRows(wrong)).toThrow(FieldFaults);
    }
    const many = Array.from(
      { length: 51 },
      (_, index) => `5eed0203-0000-4000-8000-${String(index).padStart(12, '0')}`,
    );
    expect(() => remindedRows(form(...many))).toThrow(FieldFaults);
    expect(remindedRows(form(...many.slice(1)))).toHaveLength(50);
  });

  test.each([
    ['/admin', '/admin'],
    ['/admin/seasons/x/checklists?team=2', '/admin/seasons/x/checklists?team=2'],
    ['/admin?q=Mănăstire', '/admin?q=M%C4%83n%C4%83stire'],
    ['/admin/..//elsewhere.example.org/admin/', undefined],
    ['/admin\\..\\home', undefined],
    ['/admin\n', undefined],
    ['//elsewhere.example.org/admin', undefined],
    ['https://elsewhere.example.org/admin', undefined],
    ['/admin/../home', undefined],
    ['/administrator', undefined],
    ['/home', undefined],
  ])('the way back %s is %s', (from, kept) => {
    expect(cameFrom(new URLSearchParams({ from }))).toBe(kept);
  });

  test('the line of what was done is read from the address, and from no other', () => {
    const at = (path: string): number | undefined => remindedCount(new URL(path, APP_ORIGIN));
    expect(at(remindedAddress('/admin?done=status&count=9', 3))).toBe(3);
    expect(at('/admin?done=status&count=3')).toBeUndefined();
    expect(at('/admin?done=remind&count=0')).toBeUndefined();
    expect(at('/admin?done=remind&count=4000')).toBeUndefined();
  });

  test('every reason has words of its own in each language', () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const said = new Set(
        (
          [
            'archived',
            'nothing',
            'suspended',
            'declined',
            'today',
            'accepted_now',
            'limit',
            'muted',
            'address',
            'no_email',
            'failed',
          ] as const
        ).flatMap((reason) =>
          (reason === 'today' ? [false, true] : [false]).map((parent) =>
            leftText(translator(locale), locale, {
              name: 'Lina Harrow',
              reason,
              parent,
              remindedAt: new Date('2027-05-30T06:12:00Z'),
            }),
          ),
        ),
      );
      expect(said.size, locale).toBe(12);
    }
  });
});

describe('the parts other pages place', () => {
  const draw = async (
    component: Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToString']>[0],
    props: Record<string, unknown>,
    path = '/admin',
    who?: string,
  ): Promise<string> =>
    (await AstroContainer.create()).renderToString(component, {
      props,
      request: new Request(new URL(path, APP_ORIGIN)),
      locals: localsOf(who),
    });

  test('the button opens its own page again with the question, and forgets the last line', async () => {
    const html = await draw(Remind, {
      application: TUDOR,
      from: '/admin?open=1&done=remind&count=2',
      locale: 'en',
    });
    expect(html.replace(/&#38;|&amp;/g, '&')).toContain(`href="/admin?open=1&remind=${TUDOR}"`);
    expect(textOf(html).trim()).toBe('Remind');
    const again = await draw(Remind, { application: NOOR, from: FROM, parent: true, locale: 'en' });
    expect(textOf(again).trim()).toBe('Send again');
  });

  test('the question stands over the page that was pressed on, and posts back to it', async () => {
    const drawn = await draw(RemindAsk, { locale: 'en' }, `/admin?open=1&remind=${TUDOR}`);
    expect(vi.mocked(askReminders).mock.calls[0]?.[1].applications).toEqual([TUDOR]);
    expect(sendReminder).not.toHaveBeenCalled();
    expect(drawn).toContain('action="/admin/applications/remind"');
    const question = questionOf({ status: 200, body: drawn, text: '', seeOther: undefined });
    expect(question?.fields).toEqual([
      ['item', TUDOR],
      ['from', '/admin?open=1'],
    ]);
    expect(drawn).toMatch(/<a class="[^"]*pk-button--quiet[^"]*" href="\/admin\?open=1"/);
  });

  test('somebody who cannot be reminded is said there with the reason', async () => {
    const drawn = await draw(RemindAsk, { locale: 'en' }, `/admin?remind=${LINA}`);
    expect(drawn).not.toContain('<dialog');
    expect(textOf(drawn)).toContain('Lina Harrow is left out: already had an email from us today.');
  });

  test('for somebody who sends no email the address asks nothing', async () => {
    const path = `/admin?remind=${TUDOR}`;
    const who = 'treasurer of the organisation';
    expect(textOf(await draw(RemindAsk, { locale: 'en' }, path, who)).trim()).toBe('');
    expect(askReminders).not.toHaveBeenCalled();
  });

  test('an address that asks nothing draws nothing and reads nothing', async () => {
    for (const path of ['/admin', '/admin?remind=nobody']) {
      expect(textOf(await draw(RemindAsk, { locale: 'en' }, path)).trim(), path).toBe('');
    }
    expect(askReminders).not.toHaveBeenCalled();
  });

  test('the line says how many left, and nothing on another address', async () => {
    expect(
      textOf(await draw(RemindDone, { locale: 'en' }, '/admin?done=remind&count=3')),
    ).toContain('3 reminders are on their way.');
    expect(textOf(await draw(RemindDone, { locale: 'en' }, '/admin?done=status')).trim()).toBe('');
  });
});
