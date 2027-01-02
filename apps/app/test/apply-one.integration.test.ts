/**
 * The application on one page over HTTP against the built service (docs/slices/P1-19.md: "The flow", "The
 * contract" and rules 1 to 8, 10): a visitor without an account, their code, their pass and what it opens. The
 * build must be current: run `npm run build -w @platform/app` before this file.
 *
 * Each visitor is a browser with a jar of cookies and a network address of its own. The codes are read from the
 * outbox, as a person reads their messages. A form's token is aged as if the page had been read for ten seconds.
 * The posts of a script ask for JSON; the ones of a browser are what the drawn form would send.
 */
import { randomBytes } from 'node:crypto';
import { createServer, request, type Server } from 'node:http';

import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  adminCount,
  adminRow,
  adminRows,
  insertDefinition,
  newAddress,
  plainValuesInDatabase,
  publishPage,
  seedPerson,
  startDraft,
} from '../../../packages/apply/test/support.ts';
import { SHORT } from '../../../packages/apply/test/support-one.ts';
import { fileQuestion, shortText } from '../../../packages/forms/test/support/store.ts';
import { translator } from '../../../packages/i18n/src/index.ts';
import { directoryStore } from '../../../packages/media/src/store.ts';
import { ROUTES } from '../src/routes.ts';
import {
  aged,
  bodyOf,
  formFor,
  formsOf,
  mainOf,
  textOf,
  valueOf,
} from './support/application-page.ts';
import {
  ACCEPT_HTML,
  type Answer,
  type AppWorld,
  closeRegistration,
  formKeyOf,
  headerOf,
  type Instance,
  locationOf,
  LONG_TIMEOUT,
  season as seasonOf,
  send,
  signIn,
  startWorld,
  type TestSeason,
} from './support/application-world.ts';

const words = translator('en');
/** The title of the page of an application that was sent and that nobody has opened. */
const OF_THE_SENT = words('applicationPage.state.sent');
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');

let world: AppWorld;
let season: TestSeason;

beforeAll(async () => {
  world = await startWorld();
  await publishPage(world, 'privacy');
  await publishPage(world, 'rules');
  season = await seasonOf(world, { questions: [] });
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.close();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// A visitor
// ---------------------------------------------------------------------------------------------------------

let visitors = 0;

/** A browser: its cookies, its address, and the account it is signed in as, if any. */
class Visitor {
  readonly jar = new Map<string, string>();
  readonly address: string;
  sub = '';
  readonly instance: Instance;

  constructor(instance: Instance = world.app, address?: string) {
    visitors += 1;
    this.instance = instance;
    this.address =
      address ??
      `203.0.${String(113 + Math.floor(visitors / 250))}.${String((visitors % 250) + 1)}`;
  }

  headers(more: Record<string, string> = {}): Record<string, string> {
    const cookie = [...this.jar].map(([name, value]) => `${name}=${value}`).join('; ');
    return {
      accept: ACCEPT_HTML,
      'accept-language': 'en-GB,en;q=0.9',
      'x-forwarded-for': this.address,
      ...(cookie === '' ? {} : { cookie }),
      ...more,
    };
  }

  keep(answer: Answer): Answer {
    const set = answer.headers['set-cookie'] ?? [];
    for (const line of Array.isArray(set) ? set : [set]) {
      const [pair = ''] = line.split(';');
      const [name = '', value = ''] = pair.split('=');
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(line) || value === 'deleted' || value === '') {
        this.jar.delete(name);
      } else this.jar.set(name, value);
    }
    return answer;
  }

  async get(path: string, headers: Record<string, string> = {}): Promise<Answer> {
    return this.keep(await send(this.instance, { path, headers: this.headers(headers) }));
  }

  async post(
    path: string,
    body: string | Buffer,
    headers: Record<string, string> = {},
  ): Promise<Answer> {
    return this.keep(
      await send(this.instance, {
        method: 'POST',
        path,
        headers: this.headers({
          origin: this.instance.origin,
          'content-type': 'application/x-www-form-urlencoded',
          ...headers,
        }),
        body,
      }),
    );
  }

  /** The token of a drawn page as if it had been read for `ms`. */
  aged(token: string, ms = 10_000): string {
    const value = this.jar.get('applicant-browser') ?? '';
    return aged([formKeyOf(world.formSecret, this.sub, value)], token, ms);
  }

  async signIn(sub: string): Promise<void> {
    const cookie = await signIn(world, sub);
    const at = cookie.indexOf('=');
    this.jar.set(cookie.slice(0, at), cookie.slice(at + 1));
    this.sub = sub;
  }
}

/** The three hidden fields of the form of a season, as `visitor` is given them. */
async function opened(
  visitor: Visitor,
  path = `/apply/${season.slug}`,
): Promise<{ token: string; texts: string; expected: string | undefined }> {
  const answer = await visitor.get(path);
  expect(answer.status, path).toBe(200);
  const form = formsOf(mainOf(answer.body)).find((each) => valueOf(each, 'texts') !== undefined);
  if (form === undefined) throw new Error('no form of an application');
  return {
    token: visitor.aged(valueOf(form, 'token') ?? ''),
    texts: valueOf(form, 'texts') ?? '',
    expected: valueOf(form, 'expected'),
  };
}

type Fields = Record<string, unknown>;

function urlencoded(fields: Fields): string {
  const body = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    for (const each of Array.isArray(value) ? value : [value]) body.append(name, String(each));
  }
  return body.toString();
}

const JSON_ONLY = { accept: 'application/json' };

function jsonOf(answer: Answer): unknown {
  expect(headerOf(answer, 'content-type')).toContain('application/json');
  expect(headerOf(answer, 'cache-control')).toContain('no-store');
  return JSON.parse(answer.body);
}

/** Posts the form as the page's script does; gives the status and the answer. */
async function posted(
  visitor: Visitor,
  fields: Fields,
  path = `/apply/${season.slug}`,
): Promise<{ status: number; json: unknown; answer: Answer }> {
  const answer = await visitor.post(path, urlencoded({ action: 'send', ...fields }), JSON_ONLY);
  return { status: answer.status, json: jsonOf(answer), answer };
}

async function codeTo(address: string): Promise<string> {
  const rows = await adminRows<{ body: string }>(
    world,
    `select body_text as body from email_outbox
      where recipient = $1 and kind = 'applicant.code' order by created_at desc, id desc limit 1`,
    [address],
  );
  const code = /\b(\d{6})\b/.exec(rows[0]?.body ?? '')?.[1];
  if (code === undefined) throw new Error('no code');
  return code;
}

function isTravel(form: Parameters<typeof valueOf>[0]): boolean {
  return valueOf(form, 'action') === 'travel';
}

function codesTo(address: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from email_outbox where recipient = $1 and kind = 'applicant.code'`,
    [address],
  );
}

/** A visitor who has applied with a code: their address, their page and their application. */
async function applied(
  changes: Fields = {},
  path = `/apply/${season.slug}`,
): Promise<{ visitor: Visitor; email: string; path: string; person: string }> {
  const visitor = new Visitor();
  const email = typeof changes['email'] === 'string' ? changes['email'] : newAddress('applied');
  const hidden = await opened(visitor, path);
  const fields = { ...SHORT, ...hidden, email, ...changes };
  expect(await posted(visitor, fields, path)).toMatchObject({
    status: 200,
    json: { state: 'code' },
  });
  const sent = await posted(visitor, { ...fields, code: await codeTo(email) }, path);
  expect(sent.json).toMatchObject({ state: 'sent' });
  const { person } = await adminRow<{ person: string }>(
    world,
    'select person_id::text as person from person_contact where email = $1',
    [email],
  );
  return { visitor, email, path: (sent.json as { path: string }).path, person };
}

async function rowsOf(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of [
    'person',
    'person_contact',
    'application',
    'application_medical',
    'application_pastor',
    'dependent',
    'document',
    'media_asset',
    'consent',
    'applicant_pass',
  ]) {
    counts[table] = await adminCount(world, `select count(*) as n from ${table}`);
  }
  return counts;
}

// ---------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------

describe('the flow, 1 to 3: the form without an account', () => {
  test('it opens for anyone, is stored by no one and writes nothing', async () => {
    const before = await rowsOf();
    const answer = await new Visitor().get(`/apply/${season.slug}`);
    expect(answer.status).toBe(200);
    expect(headerOf(answer, 'cache-control')).toContain('no-store');
    expect(textOf(mainOf(answer.body))).toContain(season.name);
    const [cookie = ''] = [answer.headers['set-cookie'] ?? []].flat();
    expect(cookie).toMatch(/^applicant-browser=[\w-]{43};/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/(?:;|$)/i);
    expect(cookie).not.toMatch(/Domain=/i);
    expect(await rowsOf()).toEqual(before);
  });

  test('faults, then a code, then the application: nothing of a person exists before the right code', async () => {
    const visitor = new Visitor();
    const email = newAddress('flow');
    const hidden = await opened(visitor);
    const fields = { ...SHORT, ...hidden, email };
    const before = await rowsOf();

    const faults = await posted(visitor, { ...fields, email: 'ana@', church: '', phone: '12' });
    expect(faults).toMatchObject({
      status: 422,
      json: {
        state: 'faults',
        errors: [
          { field: 'email', code: 'not_an_email' },
          { field: 'phone', code: 'not_a_phone' },
          { field: 'church', code: 'required' },
        ],
      },
    });
    expect(await codesTo(email)).toBe(0);

    expect(await posted(visitor, fields)).toMatchObject({
      status: 200,
      json: { state: 'code', email, minutes: 15, again: 30 },
    });
    const code = await codeTo(email);
    const wrong = code === '000000' ? '111111' : '000000';
    expect(await posted(visitor, { ...fields, code: wrong })).toMatchObject({
      status: 422,
      json: { state: 'code-fault', code: 'wrong' },
    });
    expect(await posted(visitor, { ...fields, code: 'abc' })).toMatchObject({
      status: 422,
      json: { state: 'code-fault', code: 'wrong' },
    });
    // A fault with the right code beside it is told first, and does not use the code up.
    expect(await posted(visitor, { ...fields, church: '', code })).toMatchObject({ status: 422 });
    expect(await rowsOf()).toEqual(before);
    expect(visitor.jar.has('applicant-pass')).toBe(false);

    const sent = await posted(visitor, { ...fields, code });
    expect(sent).toMatchObject({
      status: 200,
      json: { state: 'sent', path: `/apply/${season.slug}?sent=1` },
    });
    const pass = [sent.answer.headers['set-cookie'] ?? []]
      .flat()
      .find((line) => line.startsWith('applicant-pass='));
    expect(pass).toMatch(/HttpOnly/i);
    expect(pass).toMatch(/SameSite=Lax/i);
    expect(pass).toMatch(/Max-Age=86400/i);
    expect(pass).not.toMatch(/Domain=/i);
    const after = await rowsOf();
    expect(after).toMatchObject({
      person: (before['person'] ?? 0) + 1,
      application: (before['application'] ?? 0) + 1,
      applicant_pass: (before['applicant_pass'] ?? 0) + 1,
    });
    const page = await visitor.get(`/apply/${season.slug}`);
    expect(page.status).toBe(200);
    expect(textOf(mainOf(page.body))).toContain('Example Church');
  });

  test('without a script: the page again with what was typed, the code’s part, and a redirect', async () => {
    const visitor = new Visitor();
    const email = newAddress('plain');
    const path = `/apply/${season.slug}`;
    const hidden = await opened(visitor);
    const refused = await visitor.post(
      path,
      urlencoded({ ...SHORT, ...hidden, email, city: '', action: 'send' }),
    );
    expect(refused.status).toBe(422);
    expect(refused.body).toContain('Example Church');
    expect(refused.body).toContain(email);

    const asked = await visitor.post(
      path,
      urlencoded({ ...SHORT, ...hidden, email, action: 'send' }),
    );
    expect(asked.status).toBe(200);
    // What the drawn form sends when its button is pressed carries every answer again.
    const form = formFor(asked.body, 'send');
    expect(valueOf(form, 'code')).toBe('');
    const body = bodyOf(form, 'send', {
      token: visitor.aged(valueOf(form, 'token') ?? ''),
      code: await codeTo(email),
    });
    const sent = await visitor.post(path, body.toString());
    expect(sent.status, textOf(mainOf(sent.status === 303 ? '<main></main>' : sent.body))).toBe(
      303,
    );
    expect(locationOf(sent, world.app)).toBe(`${path}?sent=1`);
  });

  test('a season that takes nothing is 409, one that is not there 404', async () => {
    const closing = await seasonOf(world, { questions: [] });
    const visitor = new Visitor();
    const hidden = await opened(visitor, `/apply/${closing.slug}`);
    await closeRegistration(world, closing.id);
    const email = newAddress('late');
    expect(
      await posted(visitor, { ...SHORT, ...hidden, email }, `/apply/${closing.slug}`),
    ).toMatchObject({ status: 409, json: { state: 'closed' } });
    expect(await codesTo(email)).toBe(0);
    expect((await visitor.get('/apply/no-such-season')).status).toBe(404);
  });

  test('a deployment without the keys of applying answers 503', async () => {
    const poor = await world.start({ APP_FORM_SECRET: '' });
    const visitor = new Visitor(poor);
    expect((await visitor.get(`/apply/${season.slug}`)).status).toBe(503);
    const answer = await visitor.post(`/apply/${season.slug}`, 'action=send', JSON_ONLY);
    expect(answer.status).toBe(503);
    expect(jsonOf(answer)).toEqual({ state: 'unavailable' });
  });
});

/** A post that declares `length` bytes and sends a few: the service answers by what is declared. */
function declared(visitor: Visitor, length: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      new URL(`/apply/${season.slug}`, visitor.instance.origin),
      {
        method: 'POST',
        headers: visitor.headers({
          ...JSON_ONLY,
          origin: visitor.instance.origin,
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(length),
        }),
      },
      (incoming) => {
        const parts: Buffer[] = [];
        incoming.on('data', (part: Buffer) => parts.push(part));
        incoming.on('end', () => {
          resolve([incoming.statusCode, JSON.parse(Buffer.concat(parts).toString('utf8'))]);
          outgoing.destroy();
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.write('church=Example');
  });
}

describe('the picture of the season', () => {
  test('is given to anyone from this service, of a season out of draft alone, and stands on its card', async () => {
    const asset = '7c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e62';
    const bytes = Buffer.from('an invented picture');
    await directoryStore(join(world.files, 'private')).put(
      `${asset}/960.webp`,
      bytes,
      'image/webp',
    );
    await adminRows(
      world,
      `insert into media_asset (id, kind, content_type, hash, byte_size, width, height, state, variants,
                                processed_at)
       values ($1, 'image', 'image/jpeg', repeat('b', 64), 19, 1290, 726, 'ready', $2::jsonb, now())
       returning id`,
      [
        asset,
        JSON.stringify([
          { format: 'webp', width: 640, height: 360, bytes: 19 },
          { format: 'webp', width: 960, height: 540, bytes: 19 },
          { format: 'webp', width: 1290, height: 726, bytes: 19 },
        ]),
      ],
    );
    const slugs = {
      shown: 'example-with-picture',
      draft: 'example-draft-picture',
      // docs/hardening.md, review H7, files: archiving takes the picture off the site and leaves the season naming it.
      archived: 'example-archived-picture',
    };
    for (const [slug, state] of [
      [slugs.shown, 'registration_open'],
      [slugs.draft, 'draft'],
      [slugs.archived, 'archived'],
    ]) {
      const [row] = await adminRows<{ id: string }>(
        world,
        `insert into season (slug, name, kind, time_zone, state, registration_opens_on,
                             registration_closes_on, starts_on, ends_on, hero_asset_id)
         select $1, name, kind, time_zone, $2, registration_opens_on, registration_closes_on, starts_on,
                ends_on, $3
           from season where id = $4 returning id::text as id`,
        [slug, state, asset, season.id],
      );
      // Without published questions there is no form to fill in.
      const bare = await new Visitor().get(`/apply/${slug ?? ''}`);
      expect([bare.status, formsOf(mainOf(bare.body)).length]).toEqual([
        state === 'draft' ? 404 : 200,
        0,
      ]);
      await insertDefinition(world, row?.id ?? '', 1, []);
    }
    const visitor = new Visitor();
    const photo = await visitor.get(`/apply/${slugs.shown}/photo`);
    expect([photo.status, photo.body]).toEqual([200, bytes.toString('utf8')]);
    expect(headerOf(photo, 'content-type')).toBe('image/webp');
    expect(headerOf(photo, 'content-security-policy')).toContain("default-src 'none'");
    const page = await visitor.get(`/apply/${slugs.shown}`);
    expect(page.body).toMatch(/<img[^>]+src="\/apply\/example-with-picture\/photo"/);
    for (const path of [slugs.draft, slugs.archived, 'no-such-season', season.slug]) {
      expect((await visitor.get(`/apply/${path}/photo`)).status, path).toBe(404);
    }
  });
});

describe('what a post of the form is held to', () => {
  const path = (): string => `/apply/${season.slug}`;

  test('a body of another type, over its size or that is no form is refused before anything is read of it', async () => {
    const visitor = new Visitor();
    await visitor.get(path());
    const refusal = async (body: string, type: string): Promise<unknown> => {
      const answer = await visitor.post(path(), body, { ...JSON_ONLY, 'content-type': type });
      return [answer.status, jsonOf(answer)];
    };
    const unread = { state: 'refused', reason: 'unreadable' };
    expect(await refusal('{}', 'application/json')).toEqual([415, unread]);
    expect(await declared(visitor, 1_100_000)).toEqual([413, unread]);
    expect(await refusal('nothing of a form', 'multipart/form-data; boundary=x')).toEqual([
      400,
      unread,
    ]);
  });

  test('a field the form does not have is refused, and markup typed is drawn as text', async () => {
    const visitor = new Visitor();
    const fields = { ...SHORT, ...(await opened(visitor)), email: newAddress('field') };
    expect(await posted(visitor, { ...fields, status: 'accepted' })).toMatchObject({
      status: 422,
      json: { errors: [{ field: 'status', code: 'unknown_field' }] },
    });
    const typed = '"><b>Example</b> Church';
    const page = await visitor.post(
      path(),
      urlencoded({ ...fields, action: 'send', church: typed }),
    );
    expect(page.status).toBe(422);
    expect(page.body).not.toContain(typed);
    expect(valueOf(formFor(page.body, 'send'), 'church')).toBe(typed);
  });

  test('a consent given to a text that has changed since is asked again: 409, and no code', async () => {
    const visitor = new Visitor();
    const email = newAddress('texts');
    const hidden = await opened(visitor);
    await publishPage(world, 'privacy');
    const fields = { ...SHORT, ...hidden, email };
    expect(await posted(visitor, fields)).toMatchObject({
      status: 409,
      json: { state: 'refused', reason: 'texts' },
    });
    expect(await codesTo(email)).toBe(0);
    const page = await visitor.post(path(), urlencoded({ ...fields, action: 'send' }));
    const boxes = formFor(page.body, 'send').controls.filter(
      ({ attributes }) => attributes.get('type') === 'checkbox',
    );
    const ticked = (name: string): boolean | undefined =>
      boxes.find(({ attributes }) => attributes.get('name') === name)?.attributes.has('checked');
    expect(ticked('consents.privacy')).toBe(false);
    expect(ticked('consents.conduct')).toBe(true);
  });

  test('the page and the message are in the language of ?lang=, and so is the person made', async () => {
    const visitor = new Visitor();
    const email = newAddress('language');
    const spanish = `${path()}?lang=es`;
    const drawn = await visitor.get(spanish);
    expect(drawn.body).toContain('<html lang="es"');
    const fields = { ...SHORT, ...(await opened(visitor, spanish)), email };
    expect((await posted(visitor, fields, spanish)).status).toBe(200);
    expect(
      await adminRow(world, `select locale from email_outbox where recipient = $1`, [email]),
    ).toEqual({ locale: 'es' });
    const sent = await posted(visitor, { ...fields, code: await codeTo(email) }, spanish);
    expect(sent.json).toMatchObject({ path: expect.stringContaining('lang=es') as unknown });
    expect(
      await adminRow(
        world,
        `select p.locale from person p join person_contact c on c.person_id = p.id where c.email = $1`,
        [email],
      ),
    ).toEqual({ locale: 'es' });
  });

  test('an imported person’s address opens the application of that person, still without an account', async () => {
    const email = newAddress('imported');
    const imported = await seedPerson(world, { source: 'imported', email, verified: false });
    const { person } = await applied({ email });
    expect(person).toBe(imported);
    expect(
      await adminRow(
        world,
        `select p.account_sub, a.returnee from person p join application a on a.person_id = p.id
          where p.id = $1`,
        [imported],
      ),
    ).toEqual({ account_sub: null, returnee: true });
  });

  test('a draft of the earlier form is drawn into the form, and is the application that is sent', async () => {
    const sub = `user-${randomBytes(6).toString('hex')}`;
    const email = newAddress('draft');
    world.provider.addUser({ id: sub, username: 'example_draft', primaryEmail: email });
    const person = await seedPerson(world, { accountSub: sub, email });
    const draft = await startDraft(world, person, season.id, {
      givenName: 'Ilinca',
      familyName: 'Example',
      birthDate: '1996-03-05',
    });
    const visitor = new Visitor();
    await visitor.signIn(sub);
    const page = await visitor.get(path());
    expect(valueOf(formFor(page.body, 'send'), 'givenName')).toBe('Ilinca');
    expect(await posted(visitor, { ...SHORT, ...(await opened(visitor)) })).toMatchObject({
      json: { state: 'sent' },
    });
    expect(
      await adminRows(
        world,
        'select id::text as id, status from application where person_id = $1',
        [person],
      ),
    ).toEqual([{ id: draft.id, status: 'submitted' }]);
  });

  test('a database that does not answer is 503, to a reading and to a post', async () => {
    const dark = await world.start({
      DATABASE_APP_URL: 'postgresql://app_rw@127.0.0.1:1/nothing',
    });
    const visitor = new Visitor(dark);
    expect((await visitor.get(path())).status).toBe(503);
    const answer = await visitor.post(path(), 'action=send', JSON_ONLY);
    expect([answer.status, jsonOf(answer)]).toEqual([503, { state: 'unavailable' }]);
  });
});

describe('rule 4: the form’s token and the limits', () => {
  test('a post from another browser, of another season, without a token or from another site is refused', async () => {
    const visitor = new Visitor();
    const hidden = await opened(visitor);
    const email = newAddress('foreign');
    const fields = { ...SHORT, ...hidden, email };
    const refused = { status: 400, json: { state: 'refused', reason: 'foreign' } };
    const other = new Visitor();
    await other.get(`/apply/${season.slug}`);
    expect(await posted(other, fields)).toMatchObject(refused);
    expect(await posted(new Visitor(), fields)).toMatchObject(refused);
    expect(await posted(visitor, { ...fields, token: '' })).toMatchObject(refused);
    const elsewhere = await seasonOf(world, { questions: [] });
    expect(await posted(visitor, fields, `/apply/${elsewhere.slug}`)).toMatchObject(refused);
    const site = await visitor.post(`/apply/${season.slug}`, urlencoded(fields), {
      ...JSON_ONLY,
      origin: 'https://another.example.net',
    });
    expect(site.status).toBe(403);
    expect(await codesTo(email)).toBe(0);
    expect(await posted(visitor, fields)).toMatchObject({ status: 200 });
  });

  test('a form drawn less than two seconds or more than a day ago says so', async () => {
    const visitor = new Visitor();
    const answer = await visitor.get(`/apply/${season.slug}`);
    const drawn = valueOf(formFor(answer.body, 'send'), 'token') ?? '';
    const texts = valueOf(formFor(answer.body, 'send'), 'texts');
    const fields = { ...SHORT, texts, email: newAddress('time') };
    expect(await posted(visitor, { ...fields, token: visitor.aged(drawn, 0) })).toMatchObject({
      status: 400,
      json: { reason: 'fast' },
    });
    const old = visitor.aged(drawn, 86_400_000 + 5_000);
    expect(await posted(visitor, { ...fields, token: old })).toMatchObject({
      status: 400,
      json: { reason: 'again' },
    });
  });

  test('a filled honeypot is answered as a code on its way, and none is', async () => {
    const visitor = new Visitor();
    const email = newAddress('honeypot');
    const fields = { ...SHORT, ...(await opened(visitor)), email, website: 'https://example.org' };
    expect(await posted(visitor, fields)).toMatchObject({
      status: 200,
      json: { state: 'code', email, minutes: 15, again: 30 },
    });
    expect(await codesTo(email)).toBe(0);
  });

  test('the fourth code of an address in an hour is 429 with the seconds to wait', async () => {
    const email = newAddress('address.limit');
    for (let asked = 0; asked < 3; asked += 1) {
      const visitor = new Visitor();
      const fields = { ...SHORT, ...(await opened(visitor)), email };
      expect(await posted(visitor, fields), String(asked)).toMatchObject({ status: 200 });
    }
    const visitor = new Visitor();
    const { status, json, answer } = await posted(visitor, {
      ...SHORT,
      ...(await opened(visitor)),
      email,
    });
    expect(status).toBe(429);
    expect((json as { seconds: number }).seconds).toBeGreaterThan(3500);
    expect(headerOf(answer, 'retry-after')).toBe(String((json as { seconds: number }).seconds));
    expect(await codesTo(email)).toBe(3);
  });

  test(
    'a network address asks for 40 codes an hour, whatever the addresses typed',
    async () => {
      const visitor = new Visitor(world.app, '192.0.2.77');
      const hidden = await opened(visitor);
      for (let asked = 0; asked < 40; asked += 1) {
        const email = newAddress('network');
        expect(await posted(visitor, { ...SHORT, ...hidden, email })).toMatchObject({
          status: 200,
        });
      }
      const email = newAddress('network.last');
      expect(await posted(visitor, { ...SHORT, ...hidden, email })).toMatchObject({
        status: 429,
        json: { state: 'limited' },
      });
      expect(await codesTo(email)).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

describe('rule 5: an address that has applied, and one that has not', () => {
  test('are answered alike until the code; then the application that exists is opened', async () => {
    const known = await applied();
    const unknown = newAddress('unknown');
    const answers: unknown[] = [];
    for (const email of [known.email, unknown]) {
      const visitor = new Visitor();
      const fields = { ...SHORT, ...(await opened(visitor)), email };
      const asked = await posted(visitor, fields);
      const wrong = (await codeTo(email)) === '000000' ? '111111' : '000000';
      const refused = await posted(visitor, { ...fields, code: wrong });
      const headers = (answer: Answer): string[] =>
        Object.keys(answer.headers).filter((name) => name !== 'date');
      answers.push([
        asked.status,
        JSON.stringify(asked.json).replace(email, ''),
        headers(asked.answer),
        refused.status,
        refused.json,
        headers(refused.answer),
      ]);
    }
    expect(answers[0]).toEqual(answers[1]);

    const visitor = new Visitor();
    const fields = { ...SHORT, ...(await opened(visitor)), email: known.email };
    await posted(visitor, fields);
    const again = await posted(visitor, { ...fields, code: await codeTo(known.email) });
    expect(again).toMatchObject({
      status: 409,
      json: { state: 'exists', path: `/apply/${season.slug}` },
    });
    expect(
      await adminCount(world, 'select count(*) as n from application where person_id = $1', [
        known.person,
      ]),
    ).toBe(1);
    expect(textOf(mainOf((await visitor.get(`/apply/${season.slug}`)).body))).toContain(
      'Example Church',
    );
  });
});

describe('the pass: editing what was sent, and nothing else', () => {
  test('the form over what was sent saves without a code, until the review starts', async () => {
    const { visitor, person } = await applied();
    const path = `/apply/${season.slug}?edit=1`;
    const hidden = await opened(visitor, path);
    expect(hidden.expected).toMatch(/^\d+$/);
    const fields = { ...SHORT, ...hidden, 'pastor.name': '', 'pastor.reach': '', city: 'Alt Sat' };
    expect(await posted(visitor, fields, path)).toMatchObject({
      status: 200,
      json: { state: 'sent', path: `/apply/${season.slug}?saved=1` },
    });
    expect(
      await adminRow(
        world,
        `select core ->> 'city' as city from application where person_id = $1`,
        [person],
      ),
    ).toEqual({ city: 'Alt Sat' });
    // The page drawn before that save is another version's.
    expect(await posted(visitor, fields, path)).toMatchObject({
      status: 409,
      json: { state: 'refused', reason: 'stale' },
    });
    await adminRows(
      world,
      `update application set status = 'in_review', version = version + 1 where person_id = $1 returning id`,
      [person],
    );
    expect(await posted(visitor, fields, path)).toMatchObject({
      status: 409,
      json: { state: 'refused', reason: 'not-editable' },
    });
    // The form is not drawn any more. Whoever asks to change something reads what to do then, and nobody before: the page
    // does not say that somebody of the office opened the application (docs/slices/P1-24.md, 2.3, rule 10).
    const asked = (await visitor.get(path)).body;
    expect(formsOf(asked).some((form) => valueOf(form, 'texts'))).toBe(false);
    const askUs = words('applicationPage.refused.askUs');
    expect(textOf(mainOf(asked))).toContain(askUs);
    const plain = (await visitor.get(`/apply/${season.slug}`)).body;
    expect(textOf(mainOf(plain))).toContain(words('applicationPage.state.sent'));
    expect(textOf(mainOf(plain))).not.toContain(askUs);
    expect(plain).toContain('?edit=');
  });

  test("a form of one person's application is not another's, in the same browser", async () => {
    const first = await applied();
    const second = await applied();
    const path = `/apply/${season.slug}?edit=1`;
    const hidden = await opened(first.visitor, path);
    // The second person's pass takes the place of the first's in the first one's browser.
    first.visitor.jar.set('applicant-pass', second.visitor.jar.get('applicant-pass') ?? '');
    expect(await posted(first.visitor, { ...SHORT, ...hidden }, path)).toMatchObject({
      status: 400,
      json: { state: 'refused', reason: 'foreign' },
    });
  });

  test('somebody accepted gives their travel with the code of the email alone: of their own application, and only while they are accepted', async () => {
    const [mine, theirs] = [await applied(), await applied()];
    const path = `/apply/${season.slug}`;
    const moved = (person: string, status: string): Promise<unknown> =>
      adminRow(
        world,
        `update application set status = $2, version = version + 1 where person_id = $1 returning id`,
        [person, status],
      );
    const saved = (person: string): Promise<{ place: string; version: number }[]> =>
      adminRows(
        world,
        `select t.arrival_place as place, t.version
           from travel_details t join application a on a.id = t.application_id
          where a.person_id = $1`,
        [person],
      );
    // Nobody who waits is asked for it.
    expect(formsOf(mainOf((await mine.visitor.get(path)).body)).some(isTravel)).toBe(false);
    await moved(mine.person, 'accepted');
    await moved(theirs.person, 'accepted');

    const form = formFor((await mine.visitor.get(path)).body, 'travel');
    const fields = {
      action: 'travel',
      token: mine.visitor.aged(valueOf(form, 'token') ?? ''),
      expected: valueOf(form, 'expected'),
      travelVersion: valueOf(form, 'travelVersion'),
      transport: 'train',
      meeting: 'own_way',
      arrivalOn: season.startsOn,
      arrivalTime: '16:40',
      arrivalPlace: 'Example Station',
      departureOn: season.startsOn,
    };
    // The form of one person is not another's, whatever the post names.
    const foreign = await theirs.visitor.post(path, urlencoded({ ...fields, person: mine.person }));
    expect(foreign.status).toBe(400);
    expect([await saved(mine.person), await saved(theirs.person)]).toEqual([[], []]);

    const given = await mine.visitor.post(path, urlencoded({ ...fields, person: theirs.person }));
    expect(given.status).toBe(303);
    expect(locationOf(given, world.app)).toBe(`${path}?travel=1`);
    expect(await saved(mine.person)).toEqual([{ place: 'Example Station', version: 1 }]);
    expect(await saved(theirs.person)).toEqual([]);

    // A place that was taken back takes the travel with it, and a form kept from before writes nothing.
    await moved(mine.person, 'in_review');
    const page = await mine.visitor.get(path);
    expect(formsOf(mainOf(page.body)).some(isTravel)).toBe(false);
    const late = await mine.visitor.post(
      path,
      urlencoded({ ...fields, travelVersion: '1', arrivalPlace: 'Another Station' }),
    );
    expect(late.status).toBe(404);
    expect(await saved(mine.person)).toEqual([{ place: 'Example Station', version: 1 }]);
  });

  test(
    'a pass of a System Admin opens no page of the panel, of the portal or of the account',
    async () => {
      const { visitor, person } = await applied();
      await adminRows(
        world,
        `insert into role_assignment (person_id, role, scope_type, starts_at)
         values ($1, 'system_admin', 'org', now()) returning id`,
        [person],
      );
      expect((await visitor.get(`/apply/${season.slug}`)).status).toBe(200);
      const none = new Visitor();
      let asked = 0;
      for (const [pattern, entry] of Object.entries(ROUTES)) {
        const guards = Object.entries(entry.methods);
        for (const [method, guard] of guards) {
          if (guard.kind === 'applicant' || guard.kind === 'public' || guard.kind === 'webhook') {
            continue;
          }
          const path = pattern
            .replace('[season]', season.id)
            .replace(/\[[^\]]+\]/g, '3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e61');
          const ask = (who: Visitor): Promise<Answer> =>
            method === 'GET' ? who.get(path) : who.post(path, '');
          const [with_, without] = [await ask(visitor), await ask(none)];
          expect(with_.status, `${method} ${pattern}`).toBe(without.status);
          expect([303, 401], `${method} ${pattern}`).toContain(with_.status);
          if (with_.status === 303) {
            // The card of the door, with the address to come back to.
            expect(locationOf(with_, world.app)).toMatch(/^\/\?returnTo=/);
          }
          asked += 1;
        }
      }
      expect(asked).toBeGreaterThan(100);
    },
    LONG_TIMEOUT,
  );
});

describe('the flow, 4 and 6: coming back, leaving and an account', () => {
  /** What a browser shows at an address: the page its answer leads to, when it leads to one of the service. */
  async function followed(visitor: Visitor, path: string): Promise<Answer> {
    const answer = await visitor.get(path);
    return answer.status === 303 ? visitor.get(locationOf(answer, world.app)) : answer;
  }

  async function entered(visitor: Visitor, fields: Fields): Promise<Answer> {
    const answer = await followed(visitor, '/applications');
    // The page of an application has forms of its own: the one of the action, or the one that asks for a code.
    const forms = formsOf(mainOf(answer.body)).filter((each) => valueOf(each, 'token'));
    const form = forms.find((each) => valueOf(each, 'action') === fields['action']) ?? forms[0];
    const token = visitor.aged(
      valueOf(form ?? { attributes: new Map(), markup: '', controls: [] }, 'token') ?? '',
    );
    return visitor.post('/applications', urlencoded({ token, ...fields }), JSON_ONLY);
  }

  test('the address, its code and the application; the same for an address nobody has, until the code', async () => {
    const known = await applied();
    const unknown = newAddress('comes.back');
    const seen: unknown[] = [];
    for (const email of [known.email, unknown]) {
      const visitor = new Visitor();
      const before = await rowsOf();
      const asked = await entered(visitor, { action: 'code', email });
      seen.push([asked.status, asked.body.replace(email, '')]);
      const code = await codeTo(email);
      const wrong = await entered(visitor, {
        action: 'enter',
        email,
        code: code === '000000' ? '111111' : '000000',
      });
      seen.push([wrong.status, wrong.body]);
      expect(await rowsOf()).toEqual(before);
      const right = await entered(visitor, { action: 'enter', email, code });
      expect(right.status).toBe(200);
      const { path } = jsonOf(right) as { path: string };
      // Their only application, and not a list with one line; the list, which is empty, for the other.
      expect((await visitor.get(path)).status).toBe(email === known.email ? 303 : 200);
      const list = await followed(visitor, path);
      expect(list.status).toBe(200);
      expect(textOf(mainOf(list.body)).includes(OF_THE_SENT)).toBe(email === known.email);
      expect(visitor.jar.has('applicant-pass')).toBe(email === known.email);
    }
    expect(seen.slice(0, 2)).toEqual(seen.slice(2));
    expect(
      await adminCount(world, 'select count(*) as n from person_contact where email = $1', [
        unknown,
      ]),
    ).toBe(0);
  });

  test("the address of an email opens the application, and on another browser after the code, never the season's form", async () => {
    const { visitor, email } = await applied();
    const address = `/applications?season=${season.slug}`;
    const opened = await visitor.get(address);
    expect(opened.status).toBe(303);
    expect(locationOf(opened, world.app)).toBe(`/apply/${season.slug}`);
    expect(textOf(mainOf((await followed(visitor, address)).body))).toContain(OF_THE_SENT);

    const elsewhere = new Visitor();
    const asks = await elsewhere.get(address);
    expect(asks.status).toBe(200);
    expect(textOf(mainOf(asks.body))).toContain(words('applyOne.enter.title'));
    const ask = async (fields: Fields): Promise<Answer> => {
      const page = await elsewhere.get(address);
      const token = elsewhere.aged(valueOf(formFor(page.body, 'code'), 'token') ?? '');
      return elsewhere.post(address, urlencoded({ token, ...fields }), JSON_ONLY);
    };
    expect(jsonOf(await ask({ action: 'code', email }))).toMatchObject({ state: 'code' });
    const right = await ask({ action: 'enter', email, code: await codeTo(email) });
    const { path } = jsonOf(right) as { path: string };
    expect(path).toBe(address);
    expect(locationOf(await elsewhere.get(path), world.app)).toBe(`/apply/${season.slug}`);
  });

  test('"Leave this device" ends the pass, for the browser and for whoever kept a copy of it', async () => {
    const { visitor } = await applied();
    const copy = new Visitor();
    copy.jar.set('applicant-pass', visitor.jar.get('applicant-pass') ?? '');
    expect(locationOf(await copy.get('/applications'), world.app)).toBe(`/apply/${season.slug}`);
    const left = await entered(visitor, { action: 'leave-device' });
    expect(left.status).toBe(303);
    expect(visitor.jar.has('applicant-pass')).toBe(false);
    const kept = await copy.get('/applications');
    expect(kept.status).toBe(200);
    expect(textOf(mainOf(kept.body))).not.toContain(OF_THE_SENT);
  });

  test('a browser with the pass and a fresh sign-in ties the two; the account then has the person', async () => {
    const { visitor, person } = await applied();
    const sub = `user-${randomBytes(6).toString('hex')}`;
    world.provider.addUser({ id: sub, username: `example_${randomBytes(4).toString('hex')}` });
    await visitor.signIn(sub);
    const tied = await entered(visitor, { action: 'tie-account' });
    expect(tied.status).toBe(303);
    expect(visitor.jar.has('applicant-pass')).toBe(false);
    expect(await adminRow(world, 'select account_sub from person where id = $1', [person])).toEqual(
      { account_sub: sub },
    );
    // Whoever is signed in has one front page (docs/slices/P1-23.md, section 2); their application keeps its own.
    expect(locationOf(await visitor.get('/applications'), world.app)).toBe('/');
    expect(textOf(mainOf((await visitor.get(`/apply/${season.slug}`)).body))).toContain(
      OF_THE_SENT,
    );
  });

  test('the page of the application offers the tie as well, and a button with nothing to fill in is pressed at once', async () => {
    const { visitor, person } = await applied();
    const sub = `user-${randomBytes(6).toString('hex')}`;
    world.provider.addUser({ id: sub, username: `example_${randomBytes(4).toString('hex')}` });
    await visitor.signIn(sub);
    const page = await visitor.get(`/apply/${season.slug}`);
    const token = valueOf(formFor(page.body, 'tie-account'), 'token') ?? '';
    const tied = await visitor.post(
      '/applications',
      urlencoded({ token, action: 'tie-account' }),
      JSON_ONLY,
    );
    expect(tied.status).toBe(303);
    expect(await adminRow(world, 'select account_sub from person where id = $1', [person])).toEqual(
      { account_sub: sub },
    );
    // The address of a form is still held to the two seconds.
    const other = new Visitor();
    const asks = await other.get('/applications');
    const hasty = await other.post(
      '/applications',
      urlencoded({
        token: valueOf(formFor(asks.body, 'code'), 'token') ?? '',
        action: 'code',
        email: newAddress('hasty'),
      }),
      JSON_ONLY,
    );
    expect(jsonOf(hasty)).toEqual({ state: 'refused', reason: 'fast' });
  });

  test('an account of the same verified address finds its person by itself, without a button', async () => {
    const { email, person } = await applied();
    const sub = `user-${randomBytes(6).toString('hex')}`;
    world.provider.addUser({ id: sub, username: 'example_same', primaryEmail: email });
    const visitor = new Visitor();
    await visitor.signIn(sub);
    // Whoever is signed in has one front page (docs/slices/P1-23.md, section 2); their application keeps its own.
    expect(locationOf(await visitor.get('/applications'), world.app)).toBe('/');
    expect(textOf(mainOf((await visitor.get(`/apply/${season.slug}`)).body))).toContain(
      OF_THE_SENT,
    );
    expect(await adminRow(world, 'select account_sub from person where id = $1', [person])).toEqual(
      { account_sub: sub },
    );
  });

  test("someone who signs in beside another person's pass reads and writes nothing of theirs", async () => {
    const { visitor, person, email } = await applied({ givenName: 'Zamfira' });
    const sub = `user-${randomBytes(6).toString('hex')}`;
    const own = newAddress('second.person');
    world.provider.addUser({ id: sub, username: 'example_second', primaryEmail: own });
    await visitor.signIn(sub);
    const path = `/apply/${season.slug}`;
    for (const at of [path, `${path}?edit=1`, `${path}?sent=1`]) {
      const page = await visitor.get(at);
      expect(page.status, at).toBe(200);
      for (const theirs of ['Zamfira', 'Satul Exemplu', email]) {
        expect(page.body.includes(theirs), `${at}: ${theirs}`).toBe(false);
      }
      expect(page.body, at).toContain(own);
      // The way to the application the pass opens, and the way out of it, are there.
      expect(
        formsOf(mainOf(page.body)).filter((form) => valueOf(form, 'texts') === undefined).length,
      ).toBe(2);
    }
    expect((await visitor.get(`${path}/dates.ics`)).status).toBe(404);
    const list = textOf(mainOf((await visitor.get('/applications')).body));
    expect(list).not.toContain(season.name);

    const sent = await posted(visitor, {
      ...SHORT,
      ...(await opened(visitor)),
      givenName: 'Bogdan',
    });
    expect(sent.json).toMatchObject({ state: 'sent', path: `${path}?sent=1` });
    expect(
      await adminRow(world, 'select given_name, account_sub from person where id = $1', [person]),
    ).toEqual({ given_name: 'Zamfira', account_sub: null });
    expect(
      await adminRows(
        world,
        `select p.given_name, c.email from person p join person_contact c on c.person_id = p.id
           join application a on a.person_id = p.id where p.account_sub = $1`,
        [sub],
      ),
    ).toEqual([{ given_name: 'Bogdan', email: own }]);
  });

  test('someone signed in without an address proves one for their own account', async () => {
    const sub = `user-${randomBytes(6).toString('hex')}`;
    world.provider.addUser({ id: sub, username: `example_${randomBytes(4).toString('hex')}` });
    const visitor = new Visitor();
    await visitor.signIn(sub);
    const email = newAddress('proves.own');
    const fields = { ...SHORT, ...(await opened(visitor)), email };
    expect((await posted(visitor, fields)).json).toMatchObject({ state: 'code' });
    const sent = await posted(visitor, { ...fields, code: await codeTo(email) });
    expect(sent.json).toMatchObject({ state: 'sent' });
    expect(visitor.jar.has('applicant-pass')).toBe(false);
    expect(
      await adminRow(
        world,
        `select p.account_sub from person p join person_contact c on c.person_id = p.id
          where c.email = $1`,
        [email],
      ),
    ).toEqual({ account_sub: sub });
    const page = await visitor.get(`/apply/${season.slug}?sent=1`);
    expect(textOf(mainOf(page.body))).toContain('Ana');

    // The address of a person with another account is not theirs to prove.
    const other = `user-${randomBytes(6).toString('hex')}`;
    world.provider.addUser({ id: other, username: `example_${randomBytes(4).toString('hex')}` });
    const second = new Visitor();
    await second.signIn(other);
    const again = { ...SHORT, ...(await opened(second)), email };
    await posted(second, again);
    expect(await posted(second, { ...again, code: await codeTo(email) })).toMatchObject({
      status: 409,
      json: { state: 'refused', reason: 'held' },
    });
  });

  test('"Leave this device" stands on the pages that show what the pass opens', async () => {
    const { visitor } = await applied();
    for (const at of [`/apply/${season.slug}?sent=1`, `/apply/${season.slug}`, '/applications']) {
      const page = await followed(visitor, at);
      const token = valueOf(formFor(page.body, 'leave-device'), 'token');
      expect(token, at).toBeDefined();
    }
    const page = await visitor.get(`/apply/${season.slug}?sent=1`);
    const left = await visitor.post(
      '/applications',
      urlencoded({
        token: valueOf(formFor(page.body, 'leave-device'), 'token') ?? '',
        action: 'leave-device',
      }),
    );
    expect(left.status).toBe(303);
    expect(visitor.jar.has('applicant-pass')).toBe(false);
  });

  test('without a pass or a session the files and the dates lead to the page that asks for a code', async () => {
    const visitor = new Visitor();
    const file = `/apply/${season.slug}/file/3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e61`;
    const answer = await visitor.get(file);
    expect(answer.status).toBe(303);
    expect(locationOf(answer, world.app)).toBe('/applications');
    expect((await visitor.get(`/apply/${season.slug}/dates.ics`)).status).toBe(401);
    const { visitor: holder } = await applied();
    expect((await holder.get(`/apply/${season.slug}/dates.ics`)).status).toBe(200);
  });
});

describe('the flow, 5: someone signed in', () => {
  test('the form knows their name and their address, and sends without a code', async () => {
    const sub = `user-${randomBytes(6).toString('hex')}`;
    const email = newAddress('signed.in');
    world.provider.addUser({ id: sub, username: 'example_in', primaryEmail: email });
    const person = await seedPerson(world, { accountSub: sub, email, givenName: 'Ilinca' });
    const visitor = new Visitor();
    await visitor.signIn(sub);
    const drawn = await visitor.get(`/apply/${season.slug}`);
    expect(valueOf(formFor(drawn.body, 'send'), 'givenName')).toBe('Ilinca');
    expect(drawn.body).toContain(email);
    expect(valueOf(formFor(drawn.body, 'send'), 'email')).toBeUndefined();
    const sent = await posted(visitor, { ...SHORT, ...(await opened(visitor)) });
    expect(sent).toMatchObject({ status: 200, json: { state: 'sent' } });
    expect(await codesTo(email)).toBe(0);
    expect(
      await adminCount(world, 'select count(*) as n from application where person_id = $1', [
        person,
      ]),
    ).toBe(1);
  });
});

describe('rule 6: a suspended person', () => {
  test('is told so after the code, or once signed in; until then as anyone', async () => {
    const { email, person } = await applied();
    const sub = `user-${randomBytes(6).toString('hex')}`;
    await adminRows(
      world,
      `update person set account_sub = $2, suspended_at = now(), suspended_by = $3 where id = $1
       returning id`,
      [person, sub, world.staff],
    );
    const refused = { status: 403, json: { state: 'refused', reason: 'suspended' } };
    const visitor = new Visitor();
    const fields = { ...SHORT, ...(await opened(visitor)), email };
    expect(await posted(visitor, fields)).toMatchObject({ json: { state: 'code' } });
    expect(await posted(visitor, { ...fields, code: await codeTo(email) })).toMatchObject(refused);
    expect(visitor.jar.has('applicant-pass')).toBe(false);

    world.provider.addUser({ id: sub, username: 'example_suspended', primaryEmail: email });
    const member = new Visitor();
    await member.signIn(sub);
    expect(await posted(member, { ...SHORT, ...(await opened(member)) })).toMatchObject(refused);
  });

  test('a new account of a suspended record’s address is told the same, and no person is made', async () => {
    const email = newAddress('suspended.record');
    const record = await seedPerson(world, { source: 'imported', email, verified: false });
    await adminRows(
      world,
      'update person set suspended_at = now(), suspended_by = $2 where id = $1 returning id',
      [record, world.staff],
    );
    const sub = `user-${randomBytes(6).toString('hex')}`;
    world.provider.addUser({ id: sub, username: 'example_refused', primaryEmail: email });
    const member = new Visitor();
    await member.signIn(sub);
    expect(await posted(member, { ...SHORT, ...(await opened(member)) })).toMatchObject({
      status: 403,
      json: { state: 'refused', reason: 'suspended' },
    });
    expect(
      await adminCount(world, 'select count(*) as n from person where account_sub = $1', [sub]),
    ).toBe(0);
  });
});

describe('rule 10: the files of the season’s questions', () => {
  /** The fields and one file as `multipart/form-data`. */
  function multipart(fields: Fields, name: string, bytes: Buffer): { body: Buffer; type: string } {
    const boundary = `----test${randomBytes(8).toString('hex')}`;
    const parts: Buffer[] = [];
    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      for (const each of Array.isArray(value) ? value : [value]) {
        parts.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${field}"\r\n\r\n${String(each)}\r\n`,
          ),
        );
      }
    }
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="letter.pdf"\r\n` +
          'Content-Type: application/pdf\r\n\r\n',
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    );
    return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${boundary}` };
  }

  test('one is taken only with the right code, belongs to the person, and is theirs alone to read', async () => {
    const question = fileQuestion(1, { required: true, kinds: ['pdf'] });
    const asking = await seasonOf(world, { questions: [question, shortText(2)] });
    const path = `/apply/${asking.slug}`;
    const visitor = new Visitor();
    const email = newAddress('files');
    const fields = { ...SHORT, ...(await opened(visitor, path)), email, action: 'send' };
    const name = `q.${question.key}.file`;
    const upload = async (more: Fields, bytes = PDF): Promise<unknown> => {
      const { body, type } = multipart({ ...fields, ...more }, name, bytes);
      return jsonOf(await visitor.post(path, body, { ...JSON_ONLY, 'content-type': type }));
    };
    expect((await posted(visitor, fields, path)).json).toEqual({
      state: 'faults',
      errors: [{ field: `q.${question.key}`, code: 'required' }],
    });
    const before = await rowsOf();
    expect(await upload({})).toMatchObject({ state: 'code' });
    expect(await rowsOf()).toEqual(before);
    const code = await codeTo(email);
    // Not what it calls itself: refused before the code is used, and nobody was made for it.
    expect(await upload({ code }, Buffer.from('not a file of any kind'))).toEqual({
      state: 'faults',
      errors: [{ field: `q.${question.key}`, code: 'wrong_type' }],
    });
    expect(await rowsOf()).toEqual(before);
    expect(await upload({ code })).toMatchObject({ state: 'sent' });
    const { asset } = await adminRow<{ asset: string }>(
      world,
      `select d.asset_id::text as asset from document d join application a on a.id = d.application_id
        where a.season_id = $1`,
      [asking.id],
    );
    const own = await visitor.get(`${path}/file/${asset}`);
    expect(own.status).toBe(200);
    expect(headerOf(own, 'content-disposition')).toContain('letter.pdf');
    const { visitor: other } = await applied();
    expect((await other.get(`${path}/file/${asset}`)).status).toBe(404);
  });
});

describe('the body of a post, before anything of it is known', () => {
  /** Posts `bytes` bytes that are no form, `declared` in full, sent only as far as the service reads them. */
  function large(visitor: Visitor, path: string, bytes: number, hold = false): Promise<unknown[]> {
    return new Promise((resolve, reject) => {
      const outgoing = request(
        new URL(path, visitor.instance.origin),
        {
          method: 'POST',
          headers: visitor.headers({
            ...JSON_ONLY,
            origin: visitor.instance.origin,
            'content-type': 'multipart/form-data; boundary=x',
            'content-length': String(bytes),
          }),
        },
        (incoming) => {
          const parts: Buffer[] = [];
          incoming.on('data', (part: Buffer) => parts.push(part));
          incoming.on('end', () => {
            resolve([incoming.statusCode, JSON.parse(Buffer.concat(parts).toString('utf8'))]);
            outgoing.destroy();
          });
        },
      );
      outgoing.on('error', reject);
      outgoing.write('--x');
      if (hold) held.push(() => outgoing.destroy());
      else setTimeout(() => outgoing.destroy(), 5_000).unref();
    });
  }
  const held: (() => void)[] = [];
  const unread = { state: 'refused', reason: 'unreadable' };

  test('one that brings files is read only from a browser the form was drawn for, one at a time from an address', async () => {
    const asking = await seasonOf(world, {
      questions: [fileQuestion(1, { required: true, kinds: ['image'] })],
    });
    const path = `/apply/${asking.slug}`;
    const visitor = new Visitor();
    const page = await visitor.get(path);
    const action = /<form[^>]+action="([^"]+)"[^>]*data-one-form/.exec(page.body)?.[1] ?? '';
    expect(action).toMatch(/\?form=/);
    const stranger = new Visitor();
    await stranger.get(path);
    // Without the token, with a made-up one, or with one drawn for another browser: the cap of the answers.
    expect(await large(visitor, path, 5_000_000)).toEqual([413, unread]);
    expect(await large(visitor, `${path}?form=made.up`, 5_000_000)).toEqual([413, unread]);
    expect(await large(stranger, action, 5_000_000)).toEqual([413, unread]);
    // More than the answers and one file at their largest is too much from anyone.
    expect(await large(visitor, action, 40_000_000)).toEqual([413, unread]);

    // Being read: a second one from the same address waits its turn, the answers alone do not.
    const first = large(visitor, action, 5_000_000, true).catch(() => 'left');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await large(visitor, action, 5_000_000)).toEqual([503, { state: 'unavailable' }]);
    expect(await posted(visitor, { ...SHORT, token: '' }, path)).toMatchObject({ status: 400 });
    for (const leave of held) leave();
    expect(await first).toBe('left');
  });

  test(
    'a post refused for its token spends the limit of its address as any other, and the limit is told first',
    async () => {
      const visitor = new Visitor(world.app, '192.0.2.201');
      const statuses: number[] = [];
      for (let sent = 0; sent < 121; sent += 1) {
        statuses.push((await posted(visitor, { givenName: 'Ana' })).status);
      }
      expect(new Set(statuses.slice(0, 120))).toEqual(new Set([400]));
      expect(statuses.at(-1)).toBe(429);
      // Nothing of the body is waited for: the answer comes to a post that never ends.
      expect(await large(visitor, `/apply/${season.slug}`, 900_000)).toMatchObject([
        429,
        { state: 'limited' },
      ]);
      // Without a script the page is drawn again with what was typed.
      const drawn = await visitor.post(
        `/apply/${season.slug}`,
        urlencoded({ action: 'send', church: 'Example Church', ...(await opened(visitor)) }),
      );
      expect(drawn.status).toBe(429);
      expect(valueOf(formFor(drawn.body, 'send'), 'church')).toBe('Example Church');
    },
    LONG_TIMEOUT,
  );

  test('one of more fields than the form can have is refused whole, with one word', async () => {
    const visitor = new Visitor();
    const fields = { ...SHORT, ...(await opened(visitor)), email: newAddress('many') };
    const names = Array.from({ length: 100_000 }, (_, at) => `&a${String(at)}=`).join('');
    for (const accept of [JSON_ONLY, {}]) {
      const answer = await visitor.post(
        `/apply/${season.slug}`,
        urlencoded({ action: 'send', ...fields }) + names,
        accept,
      );
      expect(answer.status).toBe(400);
      expect(answer.body.length).toBeLessThan(200_000);
      expect(answer.body).not.toContain('a99999');
    }
    // As many as fit are one fault.
    const few: Fields = {};
    for (let at = 0; at < 50; at += 1) few[`a${String(at)}`] = '1';
    expect((await posted(visitor, { ...fields, ...few })).json).toEqual({
      state: 'faults',
      errors: [{ field: 'a0', code: 'unknown_field' }],
    });
  });
});

describe('rule 4: the bot check, when its keys are set', () => {
  let vendor: Server;
  let checks: URLSearchParams[] = [];
  let checked: Instance;

  beforeAll(async () => {
    vendor = createServer((request, response) => {
      const parts: Buffer[] = [];
      request.on('data', (part: Buffer) => parts.push(part));
      request.on('end', () => {
        const body = new URLSearchParams(Buffer.concat(parts).toString('utf8'));
        checks.push(body);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            success: body.get('response') === 'a-person',
            action: 'apply',
            hostname: '127.0.0.1',
          }),
        );
      });
    });
    await new Promise<void>((resolve) => {
      vendor.listen(0, '127.0.0.1', resolve);
    });
    const address = vendor.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    checked = await world.start({
      TURNSTILE_SITE_KEY: 'site-key-of-the-tests',
      TURNSTILE_SECRET_KEY: 'secret-key-of-the-tests',
      TURNSTILE_ORIGIN: `http://127.0.0.1:${String(address.port)}`,
    });
  }, LONG_TIMEOUT);

  afterAll(() => {
    vendor.close();
  });

  test('a code is sent only once it passes, and the pages that draw it alone name its origin', async () => {
    const visitor = new Visitor(checked);
    const email = newAddress('bot.check');
    const fields = { ...SHORT, ...(await opened(visitor)), email };
    checks = [];
    for (const challenge of [undefined, 'a-program']) {
      expect(await posted(visitor, { ...fields, challenge })).toMatchObject({
        status: 400,
        json: { state: 'refused', reason: 'challenge' },
      });
    }
    expect(await codesTo(email)).toBe(0);
    expect(await posted(visitor, { ...fields, challenge: 'a-person' })).toMatchObject({
      status: 200,
      json: { state: 'code' },
    });
    // An empty one is refused without a call.
    expect(checks.map((check) => check.get('response'))).toEqual(['a-program', 'a-person']);
    const policy = async (path: string): Promise<string> =>
      headerOf(await visitor.get(path), 'content-security-policy');
    const origin = new URL(checked.origin).protocol;
    expect(origin).toBe('http:');
    for (const path of [`/apply/${season.slug}`, '/applications']) {
      expect(await policy(path)).toMatch(/frame-src [^;]*http:\/\/127\.0\.0\.1:\d+/);
    }
    expect(await policy('/account')).not.toMatch(/frame-src [^;]*127\.0\.0\.1/);
  });
});

describe('rules 3 and 9: what is written down', () => {
  test('no address, code, health answer or pastor is in a line of the log, and none is plain in the database', async () => {
    const needles = {
      needs: 'An invented allergy to lavender',
      pastor: 'Eufrosina Exemplara',
      email: '',
    };
    const { email } = await applied({
      'medical.hasNeeds': 'yes',
      'medical.needs': needles.needs,
      'pastor.name': needles.pastor,
    });
    const code = await codeTo(email);
    const output = world.app.output();
    expect(output).toContain('application action');
    for (const needle of [email, needles.needs, needles.pastor, `"${code}"`]) {
      expect(output).not.toContain(needle);
    }
    expect(await plainValuesInDatabase(world, [needles.needs, needles.pastor])).toEqual([]);
  });
});
