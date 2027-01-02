// The automatic emails (docs/slices/P1-23.md, sections 4 and 5; docs/slices/P1-22.md, section 3.9), drawn with the
// container API: `/settings/emails` with every email by the moment it is sent, `/season/emails` with those a season may
// have words of its own for, the page of one email with its letter, "Send me one", and the addresses of before, which
// lead on in one step and keep the posts. The table of the words is stood in for (support/emails-world.ts), and every
// name, text and address is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { RECIPIENT_DAILY_LIMIT } from '@platform/email/outbox';
import { TEMPLATES } from '@platform/email/templates/catalogue';
import { type Locale, translator } from '@platform/i18n';
import type * as Store from '@platform/season/store';
import { getSeason } from '@platform/season/store';

import { TEST_LIMIT, testBucket } from '../src/components/email-templates/send.ts';
import OldList from '../src/pages/admin/email-templates/index.astro';
import Posts from '../src/pages/admin/email-templates/[key].astro';
import OldSeasonList from '../src/pages/admin/seasons/[season]/email-templates/index.astro';
import SeasonPosts from '../src/pages/admin/seasons/[season]/email-templates/[key].astro';
import SeasonList from '../src/pages/season/emails/index.astro';
import SeasonOne from '../src/pages/season/emails/[key].astro';
import List from '../src/pages/settings/emails/index.astro';
import One from '../src/pages/settings/emails/[key].astro';
import type * as PersonOf from '../src/portal/person.ts';

import { emailsLocals, held, type Held, SAVED, wordsRow } from './support/emails-world.ts';
import { attributesOf, decoded, tags, textOf } from './support/markup.ts';
import { NOW, SEASON_ID, settingsSeason } from './support/season-settings-world.ts';
import { ADMIN } from './support/server-world.ts';
import { DIRECTOR, personOf, type Someone } from './support/shell-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(personOf(DIRECTOR)),
}));
vi.mock('@platform/season/store', async (importOriginal) => ({
  ...(await importOriginal<typeof Store>()),
  getSeason: vi.fn(),
}));

const APP_ORIGIN = 'https://app.example.org';
const KEY = 'application.accepted';
const POSTS = `/admin/email-templates/${KEY}`;
const SEASON_POSTS = `/admin/seasons/${SEASON_ID}/email-templates/${KEY}`;
/** The season the frame shows is another one: a link to this season's settings names it. */
const OTHER = '5eed0006-0000-4000-8000-0000000000e9';
const t = translator('en');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.mocked(getSeason).mockImplementation((_client, id) =>
    Promise.resolve(id === SEASON_ID ? settingsSeason() : null),
  );
});
afterEach(() => {
  vi.useRealTimers();
});

type Page = Parameters<AstroContainer['renderToResponse']>[0];
interface Drawn {
  status: number;
  body: string;
  to: string | undefined;
  headers: Headers;
}

async function open(
  page: Page,
  path: string,
  {
    state = held(),
    body,
    who = DIRECTOR,
  }: { state?: Held; body?: Record<string, string>; who?: Someone } = {},
): Promise<Drawn> {
  const url = new URL(path, APP_ORIGIN);
  const text = body === undefined ? undefined : new URLSearchParams(body).toString();
  const init =
    text === undefined
      ? {}
      : {
          method: 'POST',
          body: text,
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            'content-length': String(Buffer.byteLength(text, 'utf8')),
            origin: APP_ORIGIN,
          },
        };
  const locals = emailsLocals(who, state);
  const key = /\/(?:emails|email-templates)\/([^/]+)$/.exec(url.pathname)?.[1];
  const season = /\/seasons\/([^/]+)\//.exec(url.pathname)?.[1];
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(url, init),
    params: { ...(key === undefined ? {} : { key }), ...(season === undefined ? {} : { season }) },
    locals,
    partial: false,
  });
  const { status, headers } = response;
  return { status, body: await response.text(), to: locals.seeOther, headers };
}

/** The groups of a list: the heading of each, and its rows as they are read. */
function groupsOf(markup: string): { heading: string; rows: { href: string; text: string }[] }[] {
  return [...markup.matchAll(/<section class="em-group"[^>]*>([\s\S]*?)<\/section>/g)].map(
    ([, group = '']) => ({
      heading: textOf(/<h2\b[^>]*>([\s\S]*?)<\/h2>/.exec(group)?.[1] ?? ''),
      rows: [...group.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((row) => ({
        href: attributesOf(row[1] ?? '').get('href') ?? '',
        text: textOf(row[2] ?? ''),
      })),
    }),
  );
}
const rowOf = (markup: string, name: string): { href: string; text: string } => {
  const row = groupsOf(markup)
    .flatMap(({ rows }) => rows)
    .find(({ text }) => text.startsWith(name));
  if (row === undefined) throw new Error(`No row ${name}`);
  return row;
};
/** The letter of one language, as it is read. */
function letterIn(markup: string, language: Locale): string {
  const start = markup.indexOf(`data-letter="${language}"`);
  return textOf(markup.slice(start, markup.indexOf('</section>', start)));
}
const fieldOf = (markup: string, name: string): Map<string, string> | undefined =>
  [...tags(markup, 'input'), ...tags(markup, 'textarea')].find(
    (each) => each.attributes.get('name') === name,
  )?.attributes;

describe('the emails of the organisation', () => {
  test('one list by the moment they are sent, the reminder among them, each row opening its email', async () => {
    const { status, body } = await open(List, '/settings/emails');
    expect(status).toBe(200);
    const groups = groupsOf(body);
    expect(groups.map(({ heading }) => heading)).toEqual([
      'After an application',
      'Before the camp',
      'During the camp',
      'Afterwards',
      'About the account',
    ]);
    expect(groups[1]?.rows[0]).toEqual({
      href: '/settings/emails/trip.reminder',
      text: 'Reminder of what is missing Words: Fixed Languages: All three',
    });
    expect(groups[0]?.rows[0]?.text).toBe(
      'Application received Words: Standard Languages: All three',
    );
  });

  test('a row says whose words it uses, which seasons have their own, and which text a language lacks', async () => {
    const state = held({
      rows: [wordsRow(), wordsRow({ key: 'application.declined', season_id: SEASON_ID })],
    });
    const { body } = await open(List, '/settings/emails', { state });
    expect(rowOf(body, 'Application accepted').text).toBe(
      'Application accepted Words: Yours Languages: Missing in Romanian: Paragraph 2',
    );
    expect(rowOf(body, 'Application declined').text).toBe(
      'Application declined Summer Camps 2027 has its own words Words: Standard Languages: All three',
    );
  });

  test('more than two texts a language lacks are counted', async () => {
    const paragraphs = ['One', 'Two', 'Three'].map((en) => ({ en, ro: en }));
    const state = held({ rows: [wordsRow({ paragraphs })] });
    const { body } = await open(List, '/settings/emails', { state });
    expect(rowOf(body, 'Application accepted').text).toContain('Missing in Spanish: 3 texts');
  });
});

describe('the emails of a season', () => {
  test('stand inside its settings: one without words of its own says that it uses the organisation’s', async () => {
    const state = held({
      rows: [wordsRow({ season_id: SEASON_ID }), wordsRow({ key: 'application.declined' })],
    });
    const { status, body } = await open(SeasonList, '/season/emails', { state });
    expect(status).toBe(200);
    expect(body).toContain('Settings of Summer Camps 2027');
    expect(rowOf(body, 'Application accepted')).toMatchObject({
      href: `/season/emails/${KEY}`,
      text: 'Application accepted Words: Its own Languages: Missing in Romanian: Paragraph 2',
    });
    expect(rowOf(body, 'Application declined').text).toContain("Words: The organisation's");
    expect(rowOf(body, 'Application received').text).toContain("Words: The organisation's");
    // Only what a season may have words of its own for.
    expect(groupsOf(body).map(({ heading }) => heading)).toEqual(['After an application']);
  });

  test('the page of one posts to the season and starts from the organisation’s words', async () => {
    const state = held({ rows: [wordsRow()] });
    const { body } = await open(SeasonOne, `/season/emails/${KEY}`, { state });
    const form = tags(body, 'form').find((each) => each.attributes.get('id') === 'email');
    expect(form?.attributes.get('action')).toBe(SEASON_POSTS);
    expect(fieldOf(body, 'heading.en')?.get('value')).toBe('{givenName}, you have a place');
    expect(decoded(body)).toContain(t('templates.editor.use.organisation'));
    // Nothing of its own to give up yet.
    expect(decoded(body)).not.toContain(t('templates.editor.button.below'));
  });

  test('the button back to the shared words says what it does, and not whose words they are', () => {
    for (const locale of ['en', 'ro', 'es'] as const) {
      const say = translator(locale);
      const button = say('templates.editor.button.below');
      expect(button.length, button).toBeLessThanOrEqual(18);
      // The mark of a row says that the words are the organisation's: the same words on a button read as a mark.
      expect(button).not.toBe(say('templates.editor.level.organisation'));
      expect(button).not.toBe(say('templates.editor.use.organisation'));
    }
    // Not "Ia": its capital is drawn as a small l, and "la textele comune" is a label again.
    expect(translator('ro')('templates.editor.button.below')).toMatch(/^Pune /);
    expect(translator('es')('templates.editor.button.below')).toMatch(/^Usar /);
  });

  test('an email it may have no words of its own for is 404', async () => {
    const { status, body } = await open(SeasonOne, '/season/emails/trip.reminder');
    expect(status).toBe(404);
    expect(body).not.toContain('data-letter');
  });
});

describe('the page of one email', () => {
  test('has the words in three languages beside the letter as the person will read it', async () => {
    const { status, body } = await open(One, `/settings/emails/${KEY}`, {
      state: held({ rows: [wordsRow()] }),
    });
    expect(status).toBe(200);
    expect(letterIn(body, 'en')).toContain('Sam , you have a place');
    expect(letterIn(body, 'en')).toContain('Summer Camps 2027');
    expect(letterIn(body, 'en')).toContain('The contribution is due by 1 July 2027.');
    // The Romanian letter has the English paragraph it lacks, and the language says that one is missing.
    expect(letterIn(body, 'ro')).toContain('Open your page and tell us how you travel.');
    expect(body).toContain('Romanian, 1 missing');
    // The subject of an answer is the platform's: it has no field, and the page says why.
    expect(fieldOf(body, 'subject.en')).toBeUndefined();
    expect(body).toContain(t('templates.editor.use.shared'));
  });

  test('offers what may be written in each text and nothing else: no team, village or leader', async () => {
    const { body } = await open(One, `/settings/emails/${KEY}`);
    const offered = new Set(
      tags(body, 'button').flatMap((each) => each.attributes.get('data-hole') ?? []),
    );
    expect([...offered]).toEqual([...TEMPLATES[KEY].holes]);
    expect([...offered].sort()).toEqual(['givenName', 'organisation', 'season']);
  });

  test('a paragraph more can be written without a script: the next empty one is drawn', async () => {
    const { body } = await open(One, `/settings/emails/${KEY}`, {
      state: held({ rows: [wordsRow()] }),
    });
    const spare = tags(body, 'div').filter((each) => each.attributes.has('data-spare'));
    expect(spare.map((each) => each.attributes.get('data-part'))).toEqual(
      [2, 3, 4, 5, 6, 7].map((index) => `paragraphs.${String(index)}`),
    );
    expect(spare.filter((each) => !each.attributes.has('hidden'))).toHaveLength(1);
  });

  test('an email whose words are fixed is its letter alone, which can be sent to try', async () => {
    const { status, body } = await open(One, '/settings/emails/trip.reminder');
    expect(status).toBe(200);
    expect(body).toContain(t('templates.editor.use.fixed'));
    expect(letterIn(body, 'en')).toContain('What you still have to do');
    expect(fieldOf(body, 'heading.en')).toBeUndefined();
    expect(body).toContain(t('templates.editor.button.test'));
  });

  test('"Back to standard" asks its question, and is there only when the words are somebody’s', async () => {
    const own = await open(One, `/settings/emails/${KEY}`, { state: held({ rows: [wordsRow()] }) });
    expect(own.body).toContain(t('templates.editor.reset.title'));
    expect(own.body).toContain(`name="expected" value="${SAVED.toISOString()}"`);
    const none = await open(One, `/settings/emails/${KEY}`);
    expect(none.body).not.toContain(t('templates.editor.reset.title'));
  });

  test('a name that stands in no list is 404', async () => {
    for (const named of ['invoice.reminder', 'notice.health_report', 'constructor']) {
      const { status } = await open(One, `/settings/emails/${named}`);
      expect(status, named).toBe(404);
    }
  });
});

const WORDS = {
  shown: 'en',
  expected: SAVED.toISOString(),
  'heading.en': 'Welcome {givenName}',
  'paragraphs.0.en': 'We meet at {season}.',
  'action.en': 'Open',
};

describe('"Send me one"', () => {
  const send = (state: Held, over: Record<string, string> = {}): Promise<Drawn> =>
    open(Posts, POSTS, { state, body: { send: 'one', ...WORDS, ...over } });

  test('sends what stands in the form to the person’s own address, saves nothing, and keeps what was typed', async () => {
    const state = held({ rows: [wordsRow()] });
    const { status, body, to } = await send(state);
    expect([status, to]).toEqual([200, undefined]);
    expect(state.queued).toHaveLength(1);
    expect(state.queued[0]).toMatchObject({
      kind: 'template.test',
      recipient: 'mircea@example.org',
      locale: 'en',
      subject: 'An update on your application for Summer Camps 2027',
    });
    expect(state.queued[0]?.text).toContain('Welcome Sam');
    expect(state.queued[0]?.text).toContain('We meet at Summer Camps 2027.');
    expect(state.queued[0]?.text).toContain('The contribution is due by 1 July 2027.');
    expect(state.rows).toEqual([wordsRow()]);
    expect(state.recorded).toEqual([
      { action: 'email_template.test', entity: `email_template.${KEY}`, season: null },
    ]);
    expect(body).toContain('Sent to mircea@example.org.');
    expect(fieldOf(body, 'heading.en')?.get('value')).toBe('Welcome {givenName}');
  });

  test('checks the words as a save does: an address of another site goes nowhere', async () => {
    const state = held({ rows: [wordsRow()] });
    const { status, body } = await send(state, {
      'paragraphs.0.en': 'Pay at https://pay.elsewhere.example/login',
    });
    expect(status).toBe(422);
    expect(state.queued).toEqual([]);
    expect(state.recorded).toEqual([]);
    expect(body).toContain(t('templates.editor.fault.address'));
  });

  test('without a confirmed address nothing is sent, and what was typed stays', async () => {
    const state = held({ rows: [wordsRow()], address: null });
    const { status, body } = await send(state);
    expect(status).toBe(409);
    expect(state.queued).toEqual([]);
    expect(body).toContain(t('templates.editor.refused.address'));
    expect(fieldOf(body, 'heading.en')?.get('value')).toBe('Welcome {givenName}');
  });

  // What an address is sent over the day's limit of the queue never goes, so the page must not say that it went.
  test('pressed again and again is refused before the day of the address is full, and what was typed stays', async () => {
    const state = held({ rows: [wordsRow()] });
    const press = () => open(Posts, POSTS, { state, who: ADMIN, body: { send: 'one', ...WORDS } });
    for (let n = 0; n < TEST_LIMIT.capacity; n += 1) expect((await press()).status).toBe(200);
    const { status, body, headers } = await press();
    expect(status).toBe(429);
    expect(Number(headers.get('Retry-After'))).toBeGreaterThan(3 * 3600 - 120);
    expect(state.queued).toHaveLength(TEST_LIMIT.capacity);
    expect(state.recorded).toHaveLength(TEST_LIMIT.capacity);
    expect(body).toContain(t('templates.editor.refused.many'));
    expect(body).not.toContain('Sent to');
    expect(fieldOf(body, 'heading.en')?.get('value')).toBe('Welcome {givenName}');
    // Another person is not held back.
    expect((await send(state)).status).toBe(200);
  });

  test('leaves the person some of the emails of a day, however often it is pressed', () => {
    let at = 0;
    const bucket = testBucket(() => at);
    let sent = 0;
    for (; at < 24 * 3_600_000; at += 60_000) if (bucket.take('somebody').allowed) sent += 1;
    expect(sent).toBeGreaterThan(TEST_LIMIT.capacity);
    expect(sent).toBeLessThan(RECIPIENT_DAILY_LIMIT);
  });

  test('a fixed email is sent as it is, whatever the post holds', async () => {
    const state = held();
    const { status, body } = await open(Posts, '/admin/email-templates/trip.reminder', {
      state,
      body: { send: 'one', shown: 'ro', 'heading.en': 'Other words' },
    });
    expect(status).toBe(200);
    expect(state.queued[0]).toMatchObject({ locale: 'ro' });
    expect(state.queued[0]?.text).not.toContain('Other words');
    // Nothing was typed that the page could keep: its letter is the email as it stands.
    expect(letterIn(body, 'ro')).toContain(translator('ro')('email.trip.reminder.heading'));
  });
});

describe('a save', () => {
  test('leads to the page of the email, with the language it was written in', async () => {
    const state = held({ rows: [wordsRow()] });
    const { to } = await open(Posts, POSTS, { state, body: { action: 'save', ...WORDS } });
    expect(to).toBe(`/settings/emails/${KEY}?done=save`);
    expect(state.rows[0]?.heading).toEqual({ en: 'Welcome {givenName}' });
    const spanish = await open(Posts, POSTS, {
      state: held({ rows: [wordsRow()] }),
      body: { action: 'save', ...WORDS, shown: 'es' },
    });
    expect(spanish.to).toBe(`/settings/emails/${KEY}?done=save&shown=es`);
  });

  test('of a season leads to the season’s, and leaves the organisation’s as they are', async () => {
    const state = held({ rows: [wordsRow()] });
    const { to } = await open(SeasonPosts, SEASON_POSTS, {
      state,
      body: { action: 'save', ...WORDS, expected: '' },
    });
    expect(to).toBe(`/season/emails/${KEY}?done=save`);
    expect(state.rows).toHaveLength(2);
    expect(state.rows.find((row) => row.season_id === null)).toEqual(wordsRow());
  });

  test('over words somebody else saved meanwhile is 409, and what was typed is shown to copy', async () => {
    const state = held({ rows: [wordsRow()] });
    const { status, body } = await open(Posts, POSTS, {
      state,
      body: { action: 'save', ...WORDS, expected: '2027-01-01T00:00:00.000Z' },
    });
    expect(status).toBe(409);
    expect(state.rows).toEqual([wordsRow()]);
    // The form has the words as they are now; those typed stand beside it.
    expect(fieldOf(body, 'heading.en')?.get('value')).toBe('{givenName}, you have a place');
    const typed = body.slice(body.indexOf('em-typed'), body.indexOf('</details>'));
    expect(textOf(typed)).toContain('Welcome {givenName}');
  });

  test('with a fault names each field in the order of the form, and keeps what was typed', async () => {
    const { status, body } = await open(Posts, POSTS, {
      state: held({ rows: [wordsRow()] }),
      body: { action: 'save', ...WORDS, 'action.en': '', 'heading.en': 'Hello {team}' },
    });
    expect(status).toBe(422);
    const links = [...body.matchAll(/<a href="#(tpl-[^"]+)"/g)].map(([, id]) => id);
    expect(links).toEqual(['tpl-heading-en', 'tpl-action-en']);
    expect(fieldOf(body, 'heading.en')?.get('value')).toBe('Hello {team}');
  });
});

// docs/slices/P1-24.md, rule 6: whoever is accepted may not know their team yet.
describe('words that name a village, a team or a leader that is still a secret', () => {
  const SECRETS: Held['secrets'] = [
    { season: SEASON_ID, kind: 'place', name: 'Valea Exemplu' },
    { season: SEASON_ID, kind: 'leader', name: 'Radu Example' },
    { season: OTHER, kind: 'team', name: 'Riverside' },
  ];
  const NAMES = { 'paragraphs.1.en': 'You go to valea EXEMPLU, with Radu Example.' };
  const question = (body: string): string =>
    /<dialog[^>]*\sopen[\s\S]*?<\/dialog>/.exec(body)?.[0] ?? '';
  const save = (state: Held, over: Record<string, string>, of: 'season' | 'organisation') => {
    const [page, at] =
      of === 'season' ? ([SeasonPosts, SEASON_POSTS] as const) : ([Posts, POSTS] as const);
    return open(page, at, { state, body: { action: 'save', ...WORDS, ...over } });
  };
  const ofSeason = { season_id: SEASON_ID };

  test.each([
    ['season', ofSeason],
    ['organisation', {}],
  ] as const)('are asked about before they are saved as the %s’s', async (level, over) => {
    const state = held({ rows: [wordsRow(over)], secrets: SECRETS });
    const asked = await save(state, NAMES, level);
    expect([asked.status, asked.to]).toEqual([200, undefined]);
    expect([state.rows, state.recorded]).toEqual([[wordsRow(over)], []]);
    const sheet = question(asked.body);
    expect(textOf(sheet)).toContain('Valea Exemplu');
    expect(textOf(sheet)).toContain('Radu Example');
    expect(textOf(sheet)).toContain(t('secretWords.readers.people'));
    // Everything typed goes with the answer, and stands in the form behind it.
    const fields = tags(sheet, 'input').map(({ attributes }) => [
      attributes.get('name'),
      attributes.get('value'),
    ]);
    expect(fields).toContainEqual(['paragraphs.1.en', NAMES['paragraphs.1.en']]);
    expect(fields).toContainEqual(['expected', SAVED.toISOString()]);
    expect(fieldOf(asked.body, 'heading.en')?.get('value')).toBe(WORDS['heading.en']);

    const kept = await save(state, { ...NAMES, confirm: 'no' }, level);
    expect([kept.status, kept.to, question(kept.body)]).toEqual([200, undefined, '']);
    expect(kept.body).toContain(NAMES['paragraphs.1.en']);
    expect(state.rows).toEqual([wordsRow(over)]);

    expect((await save(state, { ...NAMES, confirm: 'yes' }, level)).to).toContain('?done=save');
    expect(state.recorded).toHaveLength(1);
    expect(JSON.stringify(state.rows)).toContain(NAMES['paragraphs.1.en']);
  });

  test('are looked for in every text and language, in the season alone for its own words', async () => {
    for (const field of ['heading.en', 'paragraphs.0.ro', 'action.es']) {
      const state = held({ rows: [wordsRow()], secrets: SECRETS });
      const { body } = await save(state, { [field]: 'Valea Exemplu' }, 'organisation');
      expect(textOf(question(body)), field).toContain('Valea Exemplu');
    }
    const team = { 'heading.en': 'Welcome to Riverside' };
    const every = held({ rows: [wordsRow()], secrets: SECRETS });
    expect(question((await save(every, team, 'organisation')).body)).not.toBe('');
    const one = held({ rows: [wordsRow(ofSeason)], secrets: SECRETS });
    expect((await save(one, team, 'season')).to).toContain('?done=save');
    // The subject, where it is the office's own.
    const consent = '/admin/email-templates/guardian.consent_request';
    const typed = {
      ...WORDS,
      expected: '',
      'subject.en': 'About Valea Exemplu',
      'heading.en': 'A question for you',
      'paragraphs.0.en': 'Please answer it.',
    };
    const { body } = await open(Posts, consent, {
      state: held({ secrets: SECRETS }),
      body: { action: 'save', ...typed },
    });
    expect(textOf(question(body))).toContain('Valea Exemplu');
  });

  test('a name that stood in the words before is not asked about again', async () => {
    const before = wordsRow({ heading: { en: 'Welcome to Valea Exemplu' } });
    const state = held({ rows: [before], secrets: SECRETS });
    const { to } = await save(state, { 'heading.en': 'See you in Valea Exemplu' }, 'organisation');
    expect(to).toContain('?done=save');
  });

  test('over words somebody else saved meanwhile nothing is asked', async () => {
    const state = held({ rows: [wordsRow()], secrets: SECRETS });
    const { status, body } = await save(
      state,
      { ...NAMES, expected: '2027-01-01T00:00:00.000Z' },
      'organisation',
    );
    expect([status, question(body)]).toEqual([409, '']);
  });
});

describe('an archived season', () => {
  const words = wordsRow({ season_id: SEASON_ID, heading: { en: 'Kept as it was' } });
  beforeEach(() => {
    vi.mocked(getSeason).mockResolvedValue(settingsSeason({ state: 'archived' }));
  });

  test('draws an email as it stood, with nothing to change in it', async () => {
    const { status, body } = await open(SeasonOne, `/season/emails/${KEY}`, {
      state: held({ rows: [words] }),
    });
    expect(status).toBe(200);
    expect(letterIn(body, 'en')).toContain('Kept as it was');
    expect(body).toContain(t('season.knows.archived'));
    expect(fieldOf(body, 'heading.en')).toBeUndefined();
    expect(body).not.toContain('value="save"');
    expect(body).not.toContain('value="reset"');
  });

  test.each([
    ['save', { ...WORDS }],
    ['save', { ...WORDS, confirm: 'yes' }],
    ['reset', { expected: SAVED.toISOString(), confirm: 'yes' }],
  ])('refuses a %s that comes by its address', async (action, fields) => {
    const state = held({ rows: [words] });
    const { status, to, body } = await open(SeasonPosts, SEASON_POSTS, {
      state,
      body: { action, ...fields },
    });
    expect([status, to]).toEqual([409, undefined]);
    expect([state.rows, state.recorded]).toEqual([[words], []]);
    expect(textOf(body).split(t('season.knows.archived'))).toHaveLength(2);
    expect(letterIn(body, 'en')).toContain('Kept as it was');
  });

  test('"Send me one" sends it as it stood, whatever the post holds', async () => {
    const state = held({ rows: [words] });
    const { status } = await open(SeasonPosts, SEASON_POSTS, {
      state,
      body: { send: 'one', ...WORDS },
    });
    expect(status).toBe(200);
    expect(state.queued[0]?.text).toContain('Kept as it was');
    expect(state.queued[0]?.text).not.toContain('Welcome');
  });
});

describe('the addresses of before', () => {
  test('lead on in one step, with the language of the page and of the letter', async () => {
    const led = async (page: Page, path: string): Promise<string | undefined> =>
      (await open(page, path)).to;
    expect(await led(OldList, '/admin/email-templates?lang=ro')).toBe('/settings/emails?lang=ro');
    expect(await led(Posts, `${POSTS}?shown=es`)).toBe(`/settings/emails/${KEY}?shown=es`);
    expect(await led(OldSeasonList, `/admin/seasons/${SEASON_ID}/email-templates`)).toBe(
      '/season/emails',
    );
    expect(await led(SeasonPosts, SEASON_POSTS)).toBe(`/season/emails/${KEY}`);
    // A season that is not the one in the frame is named, so that its emails open and not those of the other.
    expect(await led(OldSeasonList, `/admin/seasons/${OTHER}/email-templates`)).toBe(
      `/season/emails?season=${OTHER}`,
    );
  });

  test('a name that is no email is answered there', async () => {
    const { status, to } = await open(Posts, '/admin/email-templates/invoice.reminder');
    expect([status, to]).toEqual([404, undefined]);
  });
});
