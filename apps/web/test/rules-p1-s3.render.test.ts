/**
 * The rules of the newsletter box on the public site (docs/hardening.md, "P1-S3 and P1-S4"): the answer of a
 * sending that passes the guards, the order of the guards and the box's own bucket, and where the footer
 * draws the box. Drawn with a stubbed database, a stubbed bot check and the bucket of the test; addresses are
 * invented.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test, vi } from 'vitest';

import type { Queryable } from '@platform/db/context';

import Site from '../src/layouts/Site.astro';
import {
  FORM_BUCKET,
  FORM_LIMIT,
  formBucket,
  NEWSLETTER_BUCKET,
  NEWSLETTER_LIMIT,
  takeFor,
} from '../src/forms/limit.ts';
import { HAND_OVER, handleNewsletterPost, STEP_FIELD } from '../src/forms/newsletter.ts';
import type { FormState, PostContext } from '../src/forms/post.ts';
import { CHALLENGE_FIELD, HONEYPOT_FIELD, TOKEN_FIELD } from '../src/forms/post.ts';
import { issueToken } from '../src/forms/token.ts';
import type * as PicturesModule from '../src/pictures.ts';
import { testLocals, testSettings } from './support/locals.ts';

// Every page reads the drawn pictures for its preview (docs/slices/P1-21.md); these tests draw it without any.
vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});

const FORM_SECRET = Buffer.alloc(32, 0x5a).toString('base64');
const SETTINGS = testSettings({
  DATABASE_WEB_URL: 'postgresql://web_ro:secret@db.example.org:5432/platform',
  TURNSTILE_SITE_KEY: '1x00000000000000000000BB',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  WEB_FORM_SECRET: FORM_SECRET,
});
const FORMS = SETTINGS.forms;

const DRAWN = 1_800_000_000_000;
const LATER = DRAWN + 10_000;
const FORM = 'application/x-www-form-urlencoded';

/** A database that records each statement and answers as `submit_newsletter_request` does. */
function database(answer: 'stored' | 'duplicate' = 'stored'): {
  client: Queryable;
  statements: string[];
} {
  const statements: string[] = [];
  const client: Queryable = {
    query: (text: string) => {
      statements.push(text);
      return Promise.resolve({ rows: [{ outcome: answer }] });
    },
  };
  return { client, statements };
}

/** A stub of the vendor's server that passes or fails a token; the count of its calls. */
function vendor(success: boolean): { fetch: typeof fetch; calls: () => number } {
  let calls = 0;
  const stub: typeof fetch = (): Promise<Response> => {
    calls += 1;
    return Promise.resolve(
      new Response(JSON.stringify({ success }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  };
  return { fetch: stub, calls: () => calls };
}

function token(): string {
  if (FORMS === undefined) throw new Error('The test settings carry no form settings');
  return issueToken('newsletter', FORMS.formSecret, DRAWN);
}

interface Post {
  fields?: Record<string, string>;
  contentType?: string;
  address?: string;
}

function contextOf(post: Post): PostContext {
  const body = new URLSearchParams({
    [TOKEN_FIELD]: token(),
    [HONEYPOT_FIELD]: '',
    [CHALLENGE_FIELD]: 'XXXX.DUMMY.TOKEN.XXXX',
    email: 'visitor@example.org',
    ...post.fields,
  });
  return {
    clientAddress: post.address ?? '192.0.2.1',
    request: new Request('https://www.example.org/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': post.contentType ?? FORM },
      body,
    }),
    locals: { settings: SETTINGS, locale: 'en', requestId: 'test' },
  };
}

/** One post through the handler with a bucket, a database and a bot check of the test's own. */
async function send(
  post: Post,
  parts: {
    bucket?: ReturnType<typeof formBucket>;
    db?: ReturnType<typeof database>;
    bot?: ReturnType<typeof vendor>;
  } = {},
): Promise<FormState> {
  const db = parts.db ?? database();
  const bot = parts.bot ?? vendor(true);
  return handleNewsletterPost(contextOf(post), {
    database: db.client,
    fetch: bot.fetch,
    bucket: parts.bucket ?? formBucket(),
    now: () => LATER,
  });
}

describe('P1-S3: a sending that passes the guards', () => {
  test('gets the same thanks view whatever the address and whatever the store answered, stored only by submit_newsletter_request', async () => {
    const fresh = database('stored');
    const known = database('duplicate');
    const one = await send({ fields: { email: 'one@example.org' } }, { db: fresh });
    const two = await send({ fields: { email: 'known@example.org' } }, { db: known });
    expect(one.view).toBe('thanks');
    expect(one.status).toBe(200);
    expect(two).toEqual(one);
    for (const db of [fresh, known]) {
      expect(db.statements).toHaveLength(1);
      expect(db.statements[0]).toMatch(/select submit_newsletter_request\(/);
      expect(db.statements[0]).not.toMatch(/insert|update|delete/i);
    }
  });
});

describe('P1-S3: the guards of the box, in their order', () => {
  /** What a post that is stopped by an earlier guard leaves untouched. */
  const untouched = (db: ReturnType<typeof database>, bot: ReturnType<typeof vendor>) => {
    expect(db.statements).toHaveLength(0);
    expect(bot.calls()).toBe(0);
  };

  test('the body is read before anything: a body of another type is refused whatever else is wrong', async () => {
    const db = database();
    const bot = vendor(false);
    const state = await send(
      {
        contentType: 'text/plain',
        fields: { [TOKEN_FIELD]: 'x', [HONEYPOT_FIELD]: 'x', email: '' },
      },
      { db, bot },
    );
    expect(state.status).toBe(415);
    untouched(db, bot);
  });

  test('the token comes before the honeypot: a bad token with the honeypot filled is a refusal and spends nothing', async () => {
    const bucket = formBucket();
    const db = database();
    const bot = vendor(false);
    const state = await send(
      { fields: { [TOKEN_FIELD]: 'bad.token', [HONEYPOT_FIELD]: 'x', email: 'no' } },
      { bucket, db, bot },
    );
    expect(state.view).toBe('form');
    expect(state.status).toBe(400);
    expect(state.notice).toBe('send_again');
    expect(bucket.take('192.0.2.1').allowed).toBe(true);
    untouched(db, bot);
  });

  test('the honeypot comes before the fill time and the field: the thanks view, a token of the bucket spent, nothing stored', async () => {
    const bucket = formBucket();
    const db = database();
    const bot = vendor(false);
    const tooFast = issueToken('newsletter', FORMS?.formSecret ?? Buffer.alloc(32), LATER);
    const state = await send(
      { fields: { [TOKEN_FIELD]: tooFast, [HONEYPOT_FIELD]: 'x', email: 'no' } },
      { bucket, db, bot },
    );
    expect(state.view).toBe('thanks');
    untouched(db, bot);
    // Four more posts of the same address empty a bucket of five: the honeypot spent one.
    const rest = [];
    for (let index = 0; index < 5; index += 1) rest.push(bucket.take('192.0.2.1').allowed);
    expect(rest).toEqual([true, true, true, true, false]);
  });

  test('the fill time comes before the field: a token drawn a second ago with a bad address is fill_time', async () => {
    const db = database();
    const bot = vendor(false);
    const tooFast = issueToken('newsletter', FORMS?.formSecret ?? Buffer.alloc(32), LATER - 1000);
    const state = await send({ fields: { [TOKEN_FIELD]: tooFast, email: 'no' } }, { db, bot });
    expect(state.status).toBe(400);
    expect(state.notice).toBe('fill_time');
    untouched(db, bot);
  });

  test('the field comes before the limit: a bad address is refused with the bucket empty and spends nothing', async () => {
    const bucket = formBucket();
    const state = await send({ fields: { email: 'not an address' } }, { bucket });
    expect(state.status).toBe(422);
    expect(state.notice).toBe('fields');
    for (let index = 0; index < 5; index += 1) {
      expect(bucket.take('192.0.2.1').allowed).toBe(true);
    }
  });

  test('the limit comes before the bot check: a sixth post is a 429 with a wait and the vendor is not asked', async () => {
    const bucket = formBucket();
    const bot = vendor(false);
    const db = database();
    for (let index = 0; index < 5; index += 1) {
      const state = await send({}, { bucket, db: database(), bot: vendor(true) });
      expect(state.view).toBe('thanks');
    }
    const sixth = await send({}, { bucket, db, bot });
    expect(sixth.status).toBe(429);
    expect(sixth.notice).toBe('limit');
    expect(sixth.retryAfter).toBeGreaterThanOrEqual(1);
    untouched(db, bot);
    // Another address has a bucket of its own.
    expect((await send({ address: '192.0.2.2' }, { bucket })).view).toBe('thanks');
  });

  test('the bot check comes before the insert: a failed challenge stores nothing; a passed one stores once', async () => {
    const failing = vendor(false);
    const db = database();
    const refused = await send({}, { db, bot: failing });
    expect(refused.status).toBe(400);
    expect(refused.notice).toBe('bot_check');
    expect(failing.calls()).toBe(1);
    expect(db.statements).toHaveLength(0);
    const passing = database();
    expect((await send({}, { db: passing })).view).toBe('thanks');
    expect(passing.statements).toHaveLength(1);
  });
});

describe('P1-S3: the box has a bucket of its own, five and five an hour', () => {
  test('the figures are five at once and five an hour, and the bucket is not the contact forms’', () => {
    expect(NEWSLETTER_LIMIT.capacity).toBe(5);
    expect(NEWSLETTER_LIMIT.refillPerSecond).toBeCloseTo(5 / 3600, 12);
    expect(NEWSLETTER_LIMIT).toEqual(FORM_LIMIT);
    expect(NEWSLETTER_BUCKET).not.toBe(FORM_BUCKET);
  });

  test('the handler takes from it by default: six posts of one address, the sixth refused, the contact bucket untouched', async () => {
    const address = '198.51.100.77';
    const states: FormState[] = [];
    for (let index = 0; index < 6; index += 1) {
      const db = database();
      const post = contextOf({ address });
      states.push(
        await handleNewsletterPost(post, {
          database: db.client,
          fetch: vendor(true).fetch,
          now: () => LATER,
        }),
      );
    }
    expect(states.map((state) => state.status)).toEqual([200, 200, 200, 200, 200, 429]);
    const contact = takeFor(contextOf({ address }), new Set(), FORM_BUCKET);
    expect(contact.allowed).toBe(true);
  });

  test('five more tokens come back with an hour: a bucket of the figures refuses the sixth and allows one after 12 minutes', () => {
    let clock = 0;
    const bucket = formBucket(() => clock);
    for (let index = 0; index < 5; index += 1) expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(false);
    clock += 12 * 60_000 + 1000;
    expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(false);
  });
});

describe('P1-S3: the footer box', () => {
  async function footer(path: string, settings = SETTINGS): Promise<string> {
    const locals: App.Locals = {
      ...testLocals('en', { path, settings }),
      featured: Promise.resolve(null),
    };
    const container = await AstroContainer.create();
    const markup = await container.renderToString(Site, {
      props: { title: 'Page' },
      locals,
      request: new Request(`https://www.example.org${path}`),
      slots: { default: '<p>The page.</p>' },
    });
    return /<footer\b[\s\S]*?<\/footer>/i.exec(markup)?.[0] ?? '';
  }

  // The field stands in the footer itself since docs/slices/P1-22.md, section 2, "The site": before, a link led to the
  // page of the box, and the footer held no form.
  test('drawn on a page when form settings exist, not on /newsletter, not without form settings', async () => {
    const box = /<form\b[^>]*action="\/newsletter"/;
    expect(await footer('/about')).toMatch(box);
    expect(await footer('/')).toMatch(box);
    expect(await footer('/newsletter')).not.toMatch(/<(form|input)\b/);
    const without = testSettings();
    expect(without.forms).toBeUndefined();
    expect(await footer('/about', without)).not.toMatch(/<(form|input)\b/);
  });

  test('it hands the address over and holds no token and no bot check, so a page stays cacheable', async () => {
    const markup = await footer('/about');
    const fields = [...markup.matchAll(/<input\b[^>]*>/g)].map(([field]) => field);
    expect(fields.map((field) => /\sname="([^"]*)"/.exec(field)?.[1])).toEqual([
      STEP_FIELD,
      'email',
    ]);
    expect(fields[0]).toContain(`value="${HAND_OVER}"`);
    expect(markup).not.toContain('turnstile');
    expect(markup).not.toContain(TOKEN_FIELD);
    expect(markup).not.toContain('<script');
  });

  test('the page of the box draws the address again beside its consent; nothing is stored and nobody is asked', async () => {
    const db = database();
    const bot = vendor(true);
    const over = { [STEP_FIELD]: HAND_OVER, [TOKEN_FIELD]: '', [CHALLENGE_FIELD]: '' };
    const state = await send({ fields: { ...over, email: ' visitor@example.org ' } }, { db, bot });
    expect(state).toMatchObject({ view: 'form', status: 200, errors: [] });
    expect(state.values).toEqual({ email: 'visitor@example.org' });
    const wrong = await send({ fields: { ...over, email: 'not an address' } }, { db, bot });
    expect(wrong).toMatchObject({ view: 'form', status: 422, notice: 'fields' });
    expect(db.statements).toHaveLength(0);
    expect(bot.calls()).toBe(0);
  });
});
