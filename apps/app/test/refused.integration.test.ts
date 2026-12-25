/**
 * The refusals of `app` as a browser is shown them (docs/slices/P1-12.md, part 3, ruling 51; acceptance test
 * 32), over HTTP against the built service: a read that asks for HTML is drawn a page with the refusal's
 * status at the address asked for; every other request is answered the one word; the words of a 404 are the
 * same for what does not exist and for what is not the reader's; `/refused` by its own address is the 404. The one
 * post answered with a page is that of a form whose sign-in grew old: its own page asks for the second step over it
 * (docs/slices/P1-22.md, 3.1; step-up.integration.test.ts).
 *
 * The build must be current: run `npm run build -w @platform/app` before this file. The staff of this file
 * hold a role written past the services; whether the account has a second factor is what the stand-in of
 * the provider's Management API answers (support/application-world.ts). No read of `app` asks for a recent
 * sign-in, so that refusal is seen here as the word a post is answered with.
 *
 * The pages' own sentences are compared with one another and never quoted: their message keys are the
 * pages' (ruling 55).
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { asAdmin, dayIn } from '../../../packages/apply/test/support.ts';
import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { blocksOf, formsOf, linksOf, mainOf, textOf } from './support/application-page.ts';
import {
  type Account,
  account,
  type Answer,
  type AppWorld,
  type Browser,
  browser,
  type Factors,
  headerOf,
  LONG_TIMEOUT,
  member,
  type Member,
  season,
  send,
  startWorld,
  type TestSeason,
} from './support/application-world.ts';

const SECOND_FACTOR = '/account/second-factor';

let world: AppWorld;
let nobody: Browser;
let applicant: Member;
/** A System Admin whose account has a second factor, one whose account has none, one not known. */
let admin: Member;
let unenrolled: Member;
let unknown: Member;
/** A System Admin whose role waits for the second factor. */
let waiting: Member;
let hidden: TestSeason;

/**
 * A person who holds the role System Admin for the organisation, the factors of the account as given. With
 * `waits`, the role waits for the second factor, as `ops first-admin` writes the first one (P1-20); `begins`
 * is the start of the role in SQL.
 */
async function staff(
  factors: Factors,
  waits = false,
  begins = `now() - interval '1 day'`,
): Promise<Member> {
  const who = await member(world, { givenName: 'Staff' });
  world.factors.set(who.sub, factors);
  await asAdmin(world, (client) =>
    client.query(
      `insert into role_assignment (person_id, role, scope_type, granted_by, reason, active, starts_at)
       values ($1, 'system_admin', 'org', $2, 'A role of the refusal test', $3, ${begins})`,
      [who.person, world.staff, !waits],
    ),
  );
  return who;
}

beforeAll(async () => {
  world = await startWorld();
  nobody = browser(world);
  applicant = await member(world);
  admin = await staff('totp');
  unenrolled = await staff('none');
  unknown = await staff('fault');
  waiting = await staff('none', true);
  hidden = await season(world, {
    state: 'draft',
    opensOn: await dayIn(world, 'Europe/Bucharest', 5),
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.close();
}, LONG_TIMEOUT);

/** The word of an answer that is no page. */
function wordOf(answer: Answer): unknown {
  expect(headerOf(answer, 'content-type')).toContain('application/json');
  return JSON.parse(answer.body);
}

/** An answer that is a refusal's page: at its own address, not stored, not indexed, with its heading. */
function pageOf(answer: Answer, status: number): { text: string; blocks: string[]; title: string } {
  expect(answer.status).toBe(status);
  expect(headerOf(answer, 'content-type')).toContain('text/html');
  expect(headerOf(answer, 'location')).toBe('');
  expect(headerOf(answer, 'cache-control')).toContain('no-store');
  expect(headerOf(answer, 'x-robots-tag')).toBe('noindex');
  expect(headerOf(answer, 'content-security-policy')).toContain("default-src 'self'");
  const main = mainOf(answer.body);
  expect([...main.matchAll(/<h1\b/gi)]).toHaveLength(1);
  const title = textOf(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(main)?.[1] ?? '');
  expect(title).not.toBe('');
  // Words for a person, not the guard's: a heading of one word with a hyphen is the code itself.
  expect(title).not.toMatch(/^[a-z]+(-[a-z]+)*$/);
  return { text: textOf(main), blocks: blocksOf(main), title };
}

/** The paths of the same service a page links to. */
function pathsOf(answer: Answer, path: string): string[] {
  return linksOf(answer.body, new URL(path, world.app.origin))
    .filter((link) => link.href.origin === world.app.origin)
    .map((link) => link.href.pathname);
}

// ---------------------------------------------------------------------------------------------------------
// 404
// ---------------------------------------------------------------------------------------------------------

describe('ruling 51: the page of a 404', () => {
  test(
    'an address that names nothing, with and without a session: 404 with a page, and the address asked for in its links',
    async () => {
      for (const who of [nobody, applicant]) {
        const path = '/nothing-at-all/below';
        const answer = await who.get(`${path}?from=here`);
        pageOf(answer, 404);
        const paths = pathsOf(answer, path);
        // The frame's language links lead back to what was asked for, never to the page that draws it.
        expect(paths).toContain(path);
        expect(answer.body).not.toContain('/refused');
        // No session is read for such an address, so the bar names nobody who is signed in.
        expect(answer.body).not.toContain(`@${applicant.handle}`);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    "the same words for what is not there and what is not the reader's",
    async () => {
      const words = new Map<string, string>();
      for (const path of [
        '/nothing-at-all',
        '/admin/nothing-at-all',
        '/refused',
        // A season of the staff's screens out of form: its route is there, the season is not.
        '/admin/seasons/not-an-id',
      ]) {
        words.set(path, pageOf(await applicant.get(path), 404).text);
      }
      const [first] = words.values();
      for (const [path, text] of words) expect(text, path).toBe(first);
      expect(pageOf(await nobody.get('/nothing-at-all'), 404).text).toBe(first);

      // A season that is a draft answers as one that does not exist.
      const absent = pageOf(await applicant.get('/apply/no-such-season'), 404);
      const draft = pageOf(await applicant.get(`/apply/${hidden.slug}`), 404);
      const misspelt = pageOf(await applicant.get('/apply/Not-A-Slug'), 404);
      expect(draft.text).toBe(absent.text);
      expect(misspelt.text).toBe(absent.text);
      expect((await applicant.get(`/apply/${hidden.slug}`)).body).not.toContain(hidden.name);
    },
    LONG_TIMEOUT,
  );

  test(
    '/refused opened by itself is the 404, whatever its query says and whoever opens it',
    async () => {
      const plain = pageOf(await nobody.get('/nothing-at-all'), 404);
      for (const path of ['/refused', '/refused?error=forbidden&status=200']) {
        for (const who of [nobody, applicant, admin]) {
          expect(pageOf(await who.get(path), 404).text).toBe(plain.text);
        }
      }
      const posted = await admin.post('/refused', new URLSearchParams({ error: 'forbidden' }));
      expect([posted.status, wordOf(posted)]).toEqual([405, { error: 'method-not-allowed' }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'in the language asked for, and in the one of the browser',
    async () => {
      const english = pageOf(await nobody.get('/nothing-at-all'), 404);
      const spoken = await nobody.get('/nothing-at-all?lang=ro');
      const browsers = await nobody.get('/nothing-at-all', { 'accept-language': 'ro-RO,ro;q=0.9' });
      expect(spoken.body).toMatch(/<html[^>]*\blang="ro"/);
      expect(pageOf(browsers, 404).text).toBe(pageOf(spoken, 404).text);
      expect(pageOf(spoken, 404).title).not.toBe(english.title);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 403 and 503
// ---------------------------------------------------------------------------------------------------------

describe('ruling 51: the pages of the other refusals', () => {
  /** The frame names the account refused and offers its sign-out. */
  function expectFrameOf(answer: Answer, who: Account): void {
    expect(textOf(answer.body)).toContain(`@${who.handle}`);
    expect(
      formsOf(answer.body).filter(
        (form) =>
          form.attributes.get('action') === IDENTITY_PATHS.signOut &&
          form.attributes.get('method')?.toLowerCase() === 'post',
      ),
    ).not.toEqual([]);
  }

  test(
    'forbidden: 403 with the handle and the sign-out, and no way to a second factor, which would change nothing',
    async () => {
      for (const who of [applicant, await account(world)]) {
        const answer = await who.get('/admin');
        pageOf(answer, 403);
        expectFrameOf(answer, who);
        const paths = pathsOf(answer, '/admin');
        expect(paths).not.toContain(SECOND_FACTOR);
        expect(paths).toContain('/admin');
        expect(answer.body).not.toContain('/refused');
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'forbidden for someone whose staff role waits: 403 that says so, with one way to the second step and back',
    async () => {
      const plain = pageOf(await applicant.get('/admin'), 403);
      for (const path of ['/admin', '/admin/people?state=suspended', '/admin/roles']) {
        const answer = await waiting.get(path);
        const page = pageOf(answer, 403);
        expect(page.title).not.toBe(plain.title);
        expectFrameOf(answer, waiting);
        const ways = linksOf(mainOf(answer.body), new URL(path, world.app.origin));
        expect(ways.map((way) => way.href.pathname)).toEqual([SECOND_FACTOR]);
        expect(ways[0]?.href.searchParams.get('returnTo')).toBe(path);
      }
      // The guard's word is the same, and what is no page of the panel says nothing of a role.
      const word = await waiting.get('/admin', { accept: 'application/json' });
      expect([word.status, wordOf(word)]).toEqual([403, { error: 'forbidden' }]);
      const elsewhere = pageOf(await waiting.get('/portal/resources'), 403);
      expect(elsewhere.title).toBe(plain.title);
    },
    LONG_TIMEOUT,
  );

  test(
    'forbidden is as before for a waiting role that has not begun, and for one that does not open the page',
    async () => {
      const plain = pageOf(await applicant.get('/admin'), 403);
      const later = await staff('none', true, `now() + interval '10 days'`);
      expect(pageOf(await later.get('/admin'), 403).title).toBe(plain.title);

      const editor = await member(world, { givenName: 'Editor' });
      world.factors.set(editor.sub, 'totp');
      await asAdmin(world, (client) =>
        client.query(
          `insert into role_assignment (person_id, role, scope_type, season_id, granted_by, reason, active)
           values ($1, 'editor', 'org', null, $2, 'A role of the refusal test', true),
                  ($1, 'treasurer', 'season', $3, $2, 'A role of the refusal test', false)`,
          [editor.person, world.staff, hidden.id],
        ),
      );
      expect(pageOf(await editor.get('/admin/system'), 403).title).toBe(plain.title);
      // The control: a page the treasurer's role opens.
      const opened = pageOf(await editor.get('/admin/money'), 403);
      expect(opened.title).not.toBe(plain.title);
    },
    LONG_TIMEOUT,
  );

  test(
    'forbidden is as before for an ended or a revoked role that waited, and when the roles cannot be read',
    async () => {
      const plain = pageOf(await applicant.get('/admin'), 403);
      for (const change of [
        `ends_at = now() - interval '1 hour'`,
        `revoked_at = now(), revoked_by = '${world.staff}'`,
      ]) {
        const who = await staff('none', true);
        await asAdmin(world, (client) =>
          client.query(`update role_assignment set ${change} where person_id = $1`, [who.person]),
        );
        expect(pageOf(await who.get('/admin'), 403).title).toBe(plain.title);
      }
      // The guard reads the one row of the assignment first; the read for the page's words fails.
      await asAdmin(world, async (client) => {
        await client.query('create sequence test_reads');
        await client.query('grant usage on sequence test_reads to app_rw');
        await client.query(`create function test_second_read() returns boolean language plpgsql as $$
          begin
            if nextval('public.test_reads') > 1 then
              raise exception 'refused by the test' using errcode = '58030';
            end if;
            return true;
          end $$`);
        await client.query(`create policy test_second_read on role_assignment as restrictive
          for select to app_rw using (person_id <> '${waiting.person}' or test_second_read())`);
      });
      try {
        expect(pageOf(await waiting.get('/admin'), 403).title).toBe(plain.title);
        const [reads] = await asAdmin(
          world,
          async (client) =>
            (await client.query<{ n: string }>('select last_value::text as n from test_reads'))
              .rows,
        );
        expect(reads?.n).toBe('2');
      } finally {
        await asAdmin(world, async (client) => {
          await client.query('drop policy test_second_read on role_assignment');
          await client.query('drop function test_second_read()');
          await client.query('drop sequence test_reads');
        });
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'second-factor: 403 with the link to its page, and the page is let through once there is one',
    async () => {
      const answer = await unenrolled.get('/admin');
      pageOf(answer, 403);
      expectFrameOf(answer, unenrolled);
      expect(pathsOf(answer, '/admin')).toContain(SECOND_FACTOR);
      // Let through, `/admin` leads to the app's one address, whose page it draws.
      const passed = await admin.get('/admin');
      expect([passed.status, headerOf(passed, 'location')]).toEqual([303, '/']);
      expect((await admin.get('/')).status).toBe(200);
    },
    LONG_TIMEOUT,
  );

  test(
    'identity-provider-unavailable: 503 with a page, and no claim that a factor is missing',
    async () => {
      const answer = await unknown.get('/admin');
      pageOf(answer, 503);
      expectFrameOf(answer, unknown);
    },
    LONG_TIMEOUT,
  );

  test(
    'each refusal has a heading of its own, and none names the permission, the role or the person refused',
    async () => {
      const pages = [
        pageOf(await nobody.get('/nothing-at-all'), 404),
        pageOf(await applicant.get('/admin'), 403),
        pageOf(await unenrolled.get('/admin'), 403),
        pageOf(await unknown.get('/admin'), 503),
      ];
      expect(new Set(pages.map((page) => page.title)).size).toBe(pages.length);
      for (const page of pages) {
        for (const internal of [
          'system.manage',
          'system_admin',
          applicant.person,
          applicant.sub,
          applicant.email,
        ]) {
          expect(page.text).not.toContain(internal);
        }
      }
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The one word
// ---------------------------------------------------------------------------------------------------------

describe('ruling 51: every other answer stays the one word', () => {
  test(
    'a read that does not ask for HTML, under each refusal',
    async () => {
      for (const accept of ['*/*', 'application/json', 'image/avif,image/webp,*/*;q=0.8']) {
        const asked = { accept };
        for (const [who, path, status, error] of [
          [nobody, '/nothing-at-all', 404, 'not-found'],
          [applicant, '/admin/seasons/not-an-id', 404, 'not-found'],
          [applicant, '/admin', 403, 'forbidden'],
          [unenrolled, '/admin', 403, 'second-factor'],
          [unknown, '/admin', 503, 'identity-provider-unavailable'],
        ] as const) {
          const answer = await who.get(path, asked);
          expect([answer.status, wordOf(answer)], `${path} as ${accept}`).toEqual([
            status,
            { error },
          ]);
        }
      }
      const bare = await send(world.app, { path: '/nothing-at-all' });
      expect([bare.status, wordOf(bare)]).toEqual([404, { error: 'not-found' }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a post, though the browser asks for HTML',
    async () => {
      const body = new URLSearchParams({ action: 'send' });
      const answers = [
        [await applicant.post('/nothing-at-all', body), 404, 'not-found'],
        [await applicant.post('/admin/seasons/new', body), 403, 'forbidden'],
        [await unenrolled.post('/admin/seasons/new', body), 403, 'second-factor'],
        [await admin.post('/admin/roles', body, { accept: '*/*' }), 403, 'recent-sign-in'],
        [await applicant.post('/more', body), 405, 'method-not-allowed'],
        [
          await applicant.post('/apply/no-such-season', body, {
            origin: 'https://elsewhere.example.org',
          }),
          403,
          'origin',
        ],
        [await nobody.post('/account', body, { accept: '*/*' }), 401, 'unauthenticated'],
      ] as const;
      for (const [answer, status, error] of answers) {
        expect([answer.status, wordOf(answer)]).toEqual([status, { error }]);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'but for a form sent after its session ended, which is the card of the door with that status',
    async () => {
      const answer = await nobody.post('/account?lang=en', new URLSearchParams({ action: 'send' }));
      expect([answer.status, headerOf(answer, 'cache-control')]).toEqual([401, 'no-store']);
      expect(answer.body).toContain('Nothing was saved.');
      expect(answer.body).toContain(
        `/auth/sign-in?returnTo=${encodeURIComponent('/account?lang=en')}`,
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'a read of a route that is no page without a session is told so, not sent to the sign-in nor drawn a page',
    async () => {
      const answer = await nobody.get(`/apply/${hidden.slug}/dates.ics`);
      expect([answer.status, wordOf(answer)]).toEqual([401, { error: 'unauthenticated' }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a HEAD of a browser has the status of the page and no body',
    async () => {
      const answer = await send(world.app, {
        method: 'HEAD',
        path: '/nothing-at-all',
        headers: { accept: 'text/html' },
      });
      expect(answer.status).toBe(404);
      expect(headerOf(answer, 'content-type')).toContain('text/html');
      expect(answer.body).toBe('');
    },
    LONG_TIMEOUT,
  );
});
