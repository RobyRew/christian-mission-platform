// The step before an erasure (/account/data?step=erase) and the requests about one's data: the erasure takes two steps,
// the second of which asks for a tick. Before, the first kind left was chosen under the page's one orange button, so that
// once a copy had been asked for one tap asked for the erasure. The step before a correction (?step=correct) asks what is
// wrong, and what was typed stays on the page when it is not taken. The requests themselves are drawn in the person's own
// settings, whose test holds that nothing there is chosen beforehand (you.render.test.ts, "My data"). The page is drawn
// with the container API over a stand-in of its read. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PortalError, WordsRefused } from '@platform/apply/portal/errors';
import { askRequest, CORRECTION_LONGEST, type OwnRequest } from '@platform/apply/portal/requests';
import { withContext } from '@platform/db/context';
import { translator } from '@platform/i18n';
import type pg from 'pg';

import { actOnOwnRequest, ErasureUnconfirmed } from '../src/components/portal/actions.ts';
import { loadOwnRequests } from '../src/components/portal/load.ts';
import type { Session } from '../src/guard.ts';
import type { AppServices } from '../src/middleware.ts';
import DataPage from '../src/pages/account/data.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/apply/portal/requests', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, askRequest: vi.fn() };
});
vi.mock('../src/components/portal/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadOwnRequests: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
const PERSON = '5eed0202-0000-4000-8000-000000000001';
const SETTINGS = loadSettings({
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
});
const SESSION: Session = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example_reader',
  verifiedEmail: undefined,
};
const t = translator('en');

const ASKED: OwnRequest = {
  id: '5eed0202-0001-4000-8000-000000000001',
  kind: 'export',
  words: null,
  state: 'open',
  createdAt: '2026-12-13T10:00:00.000Z',
  closedAt: null,
};

async function drawn(path: string, form?: Record<string, string>) {
  const container = await AstroContainer.create();
  const locals: Record<string, unknown> = {
    settings: SETTINGS,
    requestId: 'example-request-id',
    access: { session: SESSION, person: PERSON, actor: undefined, decision: undefined },
    services: () => ({ pool: {} }) as unknown as AppServices,
  };
  const body = form === undefined ? undefined : new URLSearchParams(form).toString();
  const response = await container.renderToResponse(DataPage, {
    request: new Request(new URL(path, APP_ORIGIN), {
      headers: {
        'accept-language': 'en',
        ...(body === undefined
          ? {}
          : {
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(body.length),
            }),
      },
      ...(body === undefined ? {} : { method: 'POST', body }),
    }),
    locals: locals as unknown as App.Locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), to: locals['seeOther'] };
}

/** The tags of the inputs a person chooses with. */
function choices(body: string): string[] {
  return (body.match(/<input\b[^>]*>/g) ?? []).filter((tag) =>
    /type="(?:radio|checkbox)"/.test(tag),
  );
}

beforeEach(() => {
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => work({ query: () => Promise.resolve({ rows: [], rowCount: 0 }) })) as typeof withContext);
  vi.mocked(loadOwnRequests).mockResolvedValue([]);
});

describe('/account/data', () => {
  test('the step of the erasure names what is lost and asks for a tick that is not given', async () => {
    const { body } = await drawn('/account/data?step=erase');
    expect(body).toContain(t('portal.data.erase.lost.application'));
    expect(body).toContain(t('portal.data.erase.lost.chat'));
    const [box, ...others] = choices(body);
    expect(others).toEqual([]);
    expect(box).toContain('name="confirm"');
    expect(box).toContain('required');
    expect(box).not.toMatch(/\schecked/);
  });

  test('a post of the step without the tick asks for nothing and draws it again', async () => {
    const { status, body } = await drawn('/account/data', { action: 'ask', kind: 'erasure' });
    expect(status).toBe(400);
    expect(body).toContain(t('portal.data.erase.missing'));
    expect(askRequest).not.toHaveBeenCalled();
  });

  test('the step of a correction is one field and its button, posted to the address without its step', async () => {
    const { body } = await drawn('/account/data?step=correct');
    const form =
      /<form method="post" action="\/account\/data"[\s\S]*?<\/form>/.exec(body)?.[0] ?? '';
    expect(form).toContain('name="kind" value="correction"');
    expect(form).toMatch(/<label for="correct-words"[^>]*>\s*What is wrong\?/);
    const field = /<textarea[^>]*>/.exec(form)?.[0];
    expect(field).toContain('name="words"');
    expect(field).toContain('required');
    expect(field).toContain(`maxlength="${String(CORRECTION_LONGEST)}"`);
    expect(field).not.toContain('aria-invalid');
    expect(form).toContain(t('portal.data.correct.button'));
  });

  test('a correction is asked for with its words, which no address and no log is given', async () => {
    vi.mocked(askRequest).mockResolvedValue({ ...ASKED, kind: 'correction' });
    const log = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const typed = 'My city is <wrong';
    const taken = await drawn('/account/data', { action: 'ask', kind: 'correction', words: typed });
    expect(askRequest).toHaveBeenCalledWith(expect.anything(), PERSON, {
      kind: 'correction',
      words: typed,
    });
    expect(taken.to).toBe('/me?done=asked#data');
    // Not taken: the step again, with the typed words in the field alone and the sentence beside it.
    for (const [fault, sentence] of [
      ['missing', t('portal.data.correct.missing')],
      ['long', t('forms.error.too_long', { max: String(CORRECTION_LONGEST) })],
      ['markup', t('forms.error.markup')],
      ['control_character', t('forms.error.control_character')],
    ] as const) {
      vi.mocked(askRequest).mockRejectedValue(new WordsRefused(fault));
      const refused = await drawn('/account/data', {
        action: 'ask',
        kind: 'correction',
        words: typed,
      });
      expect([refused.status, refused.to]).toEqual([400, undefined]);
      expect(refused.body).toMatch(/aria-describedby="correct-fault"[^>]*>My city is &lt;wrong</);
      expect(refused.body.match(/My city/g)).toHaveLength(1);
      expect(/id="correct-fault"[^>]*>([^<]*(?:&lt;)?[^<]*)</.exec(refused.body)?.[1]?.trim()).toBe(
        sentence.replaceAll('<', '&lt;'),
      );
    }
    // A failure of the server keeps them out of its line too.
    vi.mocked(askRequest).mockRejectedValue(new Error(`failed on ${typed}`));
    expect(
      (await drawn('/account/data', { action: 'ask', kind: 'correction', words: typed })).status,
    ).toBe(500);
    const lines = log.mock.calls.map(([line]) => String(line)).join('');
    log.mockRestore();
    expect(lines).toContain('data page failed');
    expect(lines).not.toContain('My city');
  });

  test('a correction that was asked for from another page meanwhile comes back with what was typed', async () => {
    vi.mocked(askRequest).mockRejectedValue(new PortalError('exists'));
    const typed = 'My city is wrong';
    const again = await drawn('/account/data', { action: 'ask', kind: 'correction', words: typed });
    expect([again.status, again.to]).toEqual([409, undefined]);
    expect(again.body).toMatch(/aria-describedby="correct-fault"[^>]*>My city is wrong</);
    expect(again.body).toContain(t('portal.data.error.exists'));
    // A copy has nothing that was typed: its refusal is a sentence and the way back, whatever the post brought along.
    const copy = await drawn('/account/data', { action: 'ask', kind: 'export', words: typed });
    expect(copy.status).toBe(409);
    expect(copy.body).not.toContain('correct-fault');
    expect(copy.body).not.toContain(typed);
  });
});

describe('actOnOwnRequest', () => {
  const CLIENT = { query: vi.fn() } as unknown as pg.PoolClient;
  const post = (fields: Record<string, string>) =>
    actOnOwnRequest(CLIENT, PERSON, new URLSearchParams(fields));

  test('asks for the erasure with the tick alone, and for a copy without one', async () => {
    vi.mocked(askRequest).mockResolvedValue(ASKED);
    for (const confirm of [undefined, 'no', '']) {
      const fields = {
        action: 'ask',
        kind: 'erasure',
        ...(confirm === undefined ? {} : { confirm }),
      };
      await expect(post(fields)).rejects.toBeInstanceOf(ErasureUnconfirmed);
    }
    expect(askRequest).not.toHaveBeenCalled();
    await post({ action: 'ask', kind: 'erasure', confirm: 'yes' });
    expect(askRequest).toHaveBeenCalledWith(CLIENT, PERSON, { kind: 'erasure' });
    await post({ action: 'ask', kind: 'export' });
    expect(askRequest).toHaveBeenLastCalledWith(CLIENT, PERSON, { kind: 'export' });
    // Words that came with another kind go nowhere.
    await post({ action: 'ask', kind: 'export', words: 'My city is wrong.' });
    expect(askRequest).toHaveBeenLastCalledWith(CLIENT, PERSON, { kind: 'export' });
  });
});
