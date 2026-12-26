// The question before an act that reaches people or cannot be taken back (docs/panel.md, "Asking before it is
// done"): the component, and the pages that ask with it: the change of an application's status (docs/slices/
// P1-13.md, decision 28), a season's next state (docs/slices/P1-01.md, part 2, ruling 48), an announcement
// (docs/slices/P2-08.md, choice 6) and the teams' opening (docs/slices/P2-03.md, choice 3).
//
// The first press draws the question and does nothing, "yes" does what was asked with every field of the
// first press, and "no" draws the form as it was typed. The stores are stand-ins; every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { type AskedApplication, askStatus } from '@platform/apply/staff/ask';
import { changeStatus } from '@platform/apply/staff/decide';
import type { Row } from '@platform/apply/staff/list';
import { viewOf } from '@platform/apply/staff/view';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import {
  type Announcement,
  announcementReach,
  listAnnouncements,
  removeAnnouncement,
  writeAnnouncement,
} from '@platform/email/campaigns/announcements';
import { CampaignError } from '@platform/email/campaigns/errors';
import { countSubscribers, requestNewsletterNotice } from '@platform/email/campaigns/newsletter';
import { translator } from '@platform/i18n';
import { type ChangeResult, changeState } from '@platform/season/change';
import type { ReadinessItem } from '@platform/season/errors';
import { getSeason, listSeasons, type Season } from '@platform/season/store';
import { type Candidate, statsOf } from '@platform/season/teams/board';
import { TeamError } from '@platform/season/teams/errors';
import {
  closeOpening,
  planOpening,
  readOpening,
  type TeamOpening,
} from '@platform/season/teams/opening';

import { type DetailScreen, readDetailScreen } from '../src/components/applications/load.ts';
import { peopleView, readPeople } from '../src/components/applications/people.ts';
import { loadAnnouncements } from '../src/components/campaigns/load.ts';
import { answerOf, keptFields, whoText } from '../src/components/panel/question.ts';
import Question from '../src/components/panel/Question.astro';
import QuestionFold from '../src/components/panel/QuestionFold.astro';
import { loadStatePage } from '../src/components/season-editor/load.ts';
import { dayText } from '../src/components/season-editor/words.ts';
import { loadTeamsPage } from '../src/components/teams/load.ts';
import type { AppServices } from '../src/middleware.ts';
import SelectionStatus from '../src/pages/admin/applications/status.astro';
import DetailStatus from '../src/pages/admin/applications/[application]/status.astro';
import Announcements from '../src/pages/admin/seasons/[season]/announcements.astro';
import StatePage from '../src/pages/admin/seasons/[season]/state.astro';
import Teams from '../src/pages/admin/seasons/[season]/teams/index.astro';
import { loadSettings } from '../src/settings.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/apply/staff/ask', () => ({ askStatus: vi.fn() }));
vi.mock('@platform/apply/staff/decide', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, changeStatus: vi.fn(), undoable: vi.fn() };
});
vi.mock('../src/components/applications/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, readDetailScreen: vi.fn() };
});
vi.mock('../src/components/applications/people.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, peopleView: vi.fn(), readPeople: vi.fn() };
});
vi.mock('@platform/email/campaigns/announcements', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    announcementReach: vi.fn(),
    listAnnouncements: vi.fn(),
    removeAnnouncement: vi.fn(),
    writeAnnouncement: vi.fn(),
  };
});
vi.mock('../src/components/campaigns/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadAnnouncements: vi.fn() };
});
vi.mock('@platform/email/campaigns/newsletter', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, countSubscribers: vi.fn(), requestNewsletterNotice: vi.fn() };
});
vi.mock('@platform/season/change', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, changeState: vi.fn() };
});
vi.mock('@platform/season/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, getSeason: vi.fn(), listSeasons: vi.fn() };
});
vi.mock('../src/components/season-editor/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadStatePage: vi.fn() };
});
vi.mock('@platform/season/teams/opening', () => ({
  closeOpening: vi.fn(),
  planOpening: vi.fn(),
  readOpening: vi.fn(),
}));
vi.mock('../src/components/teams/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadTeamsPage: vi.fn() };
});

const APP_ORIGIN = 'https://app.example.org';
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
const SEASON = '5eed0118-0000-4000-8000-0000000000a1';
const t = translator('en');
/** A pool whose connection answers nothing: the state's change takes one of its own. */
const POOL = {
  connect: () =>
    Promise.resolve({
      query: () => Promise.resolve({ rows: [], rowCount: 0 }),
      release: () => undefined,
    }),
};

function director(): Actor {
  const who = PERSONAS.find((each) => each.name === 'director');
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error('The harness has no director');
  return { ...actor, secondFactor: true };
}

interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

/** The answer of `page` to a post of `form` at `path`. */
async function post(
  page: Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToResponse']>[0],
  path: string,
  params: Record<string, string>,
  form: URLSearchParams,
): Promise<Drawn> {
  const text = form.toString();
  const actor = director();
  const locals: App.Locals = {
    settings: loadSettings(FULL),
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
    services: () => ({ pool: POOL }) as unknown as AppServices,
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request: new Request(new URL(path, APP_ORIGIN), {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(Buffer.byteLength(text, 'utf8')),
        origin: APP_ORIGIN,
      },
      body: text,
    }),
    params,
    locals,
    partial: false,
  });
  return { status: response.status, body: await response.text(), seeOther: locals.seeOther };
}

const decoded = (text: string): string =>
  text
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

function attribute(tag: string, name: string): string | undefined {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return value === undefined ? undefined : decoded(value);
}

interface Asked {
  title: string;
  /** What the question says, without its markup. */
  text: string;
  /** The buttons of the question, in their order. */
  buttons: { value: string | undefined; words: string; classes: string }[];
  /** The way back, when it is a link. */
  back: string | undefined;
  /** What its form posts when a button is pressed: the hidden fields, the ticked boxes and the button. */
  answer(confirm: 'yes' | 'no', change?: { untick?: string }): URLSearchParams;
}

function plainText(markup: string): string {
  return decoded(markup.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/** The question a page drew, or undefined. A sheet of the list of people is none. */
function questionOf(markup: string): Asked | undefined {
  const start = markup.search(/<dialog(?![^>]*\bap-sheet\b)[^>]*\bpk-question\b/);
  if (start < 0) return undefined;
  const section = markup.slice(start, markup.indexOf('</form>', start));
  // Not the button without a word, which only takes the Enter pressed in a field.
  const buttons = [...section.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)]
    .map((found) => ({
      value: attribute(found[0], 'value'),
      words: plainText(found[0]),
      classes: attribute(found[0], 'class') ?? '',
    }))
    .filter((button) => button.words !== '');
  return {
    title: plainText(/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(section)?.[1] ?? ''),
    text: plainText(section),
    buttons,
    back: attribute(/<a [^>]*pk-button--quiet[^>]*>/.exec(section)?.[0] ?? '', 'href'),
    answer(confirm, change = {}) {
      const form = new URLSearchParams();
      for (const [tag] of section.matchAll(/<input\b[^>]*>/g)) {
        const name = attribute(tag, 'name') ?? '';
        const box = attribute(tag, 'type') === 'checkbox';
        if (box && (!/\schecked\b/.test(tag) || name === change.untick)) continue;
        form.append(name, attribute(tag, 'value') ?? (box ? 'on' : ''));
      }
      form.append('confirm', confirm);
      return form;
    },
  };
}

function asked(drawn: Drawn): Asked {
  const question = questionOf(drawn.body);
  if (question === undefined) throw new Error('The page drew no question');
  return question;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => unknown,
  ) =>
    Promise.resolve(work({ query: () => Promise.resolve({ rows: [], rowCount: 0 }) }))) as never);
});

// ---------------------------------------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------------------------------------

describe('the question', () => {
  const props = {
    title: 'Remove this?',
    lines: ['It cannot be undone.'],
    does: 'Remove',
    kind: 'danger',
    action: '/admin/example',
    fields: [
      ['action', 'remove'],
      ['id', 'a"b'],
    ],
    locale: 'en',
  };
  async function draw(more: Record<string, unknown> = {}): Promise<string> {
    const container = await AstroContainer.create();
    return container.renderToString(Question, {
      props: { ...props, ...more },
      slots: { default: '<input type="checkbox" name="email" checked>' },
    });
  }

  test('is a sheet the server draws open, names itself by the act and says what follows', async () => {
    const markup = await draw();
    const opening = /<dialog[^>]*>/.exec(markup)?.[0] ?? '';
    expect(opening).toMatch(/\sopen\b/);
    expect(opening).not.toMatch(/\spopover/);
    expect(opening).toMatch(/aria-labelledby="question"/);
    expect(opening).toMatch(/aria-describedby="question-lines"/);
    expect(markup).toMatch(/<h2[^>]*id="question"[^>]*>\s*Remove this\?/);
    expect(markup).toMatch(/id="question-lines"[^>]*>\s*<p[^>]*>It cannot be undone\.<\/p>/);
  });

  test('takes the focus on its title, where a repeated Enter answers nothing', async () => {
    const markup = await draw();
    const title = /<h2[^>]*>/.exec(markup)?.[0] ?? '';
    expect(title).toMatch(/tabindex="-1"/);
    expect(title).toMatch(/\sautofocus/);
    expect(markup.match(/\sautofocus/g)).toHaveLength(1);
  });

  test.each(['the sheet of a page', 'that of a row'])(
    '%s begins its form with a button that sends nothing, for Enter in a field',
    async (which) => {
      const container = await AstroContainer.create();
      const markup =
        which === 'that of a row'
          ? await container.renderToString(QuestionFold, {
              props: { ...props, opens: 'Remove', id: 'example-ask' },
            })
          : await draw();
      const form = markup.slice(markup.indexOf('<form'));
      const first = /<(?:button|input)\b[^>]*>/.exec(form)?.[0] ?? '';
      expect(first).toMatch(/^<button\b/);
      expect(first).toMatch(/type="submit"/);
      expect(first).toMatch(/formmethod="dialog"/);
      expect(first).toMatch(/tabindex="-1"/);
      expect(first).toMatch(/aria-hidden="true"/);
      // A button that is switched off is passed over by a browser, which presses the next one: the act.
      expect(first).not.toMatch(/\s(?:disabled|name|value)\b/);
    },
  );

  test('puts the email it shows over what follows from the act', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(Question, {
      props,
      slots: { about: '<p>The email.</p>', default: '<p>The box.</p>' },
    });
    const places = ['The email.', 'It cannot be undone.', 'The box.', 'value="yes"'].map((words) =>
      markup.indexOf(words),
    );
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  test('posts the fields of the first press and what stands in it, with the answer of the button', async () => {
    const question = questionOf(await draw());
    expect(question?.buttons.map(({ value, words }) => [value, words])).toEqual([
      ['yes', 'Remove'],
      ['no', t('panel.question.no')],
    ]);
    expect([...(question?.answer('yes') ?? [])]).toEqual([
      ['action', 'remove'],
      ['id', 'a"b'],
      ['email', 'on'],
      ['confirm', 'yes'],
    ]);
  });

  test('goes back by a link where nothing was typed', async () => {
    const question = questionOf(await draw({ back: '/admin/example?lang=ro' }));
    expect(question?.buttons.map((button) => button.value)).toEqual(['yes']);
    expect(question?.back).toBe('/admin/example?lang=ro');
  });

  test('waits closed in a row: the button of the act opens its sheet, and the way back closes it', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(QuestionFold, {
      props: { ...props, opens: 'Remove', id: 'example-ask' },
    });
    const sheet = /<dialog[^>]*>/.exec(markup)?.[0] ?? '';
    expect(sheet).not.toMatch(/\sopen\b/);
    expect(sheet).toMatch(/popover="auto"/);
    expect(sheet).toMatch(/id="example-ask-sheet"/);
    expect(sheet).toMatch(/aria-labelledby="example-ask"/);
    const opener = /<button[^>]*>([\s\S]*?)<\/button>/.exec(markup);
    expect(opener?.[0]).toMatch(/type="button"[^>]*popovertarget="example-ask-sheet"/);
    expect(plainText(opener?.[1] ?? '')).toBe('Remove');
    // Its way back posts nothing, and no script has a part in it.
    const question = questionOf(markup);
    expect(question?.buttons.map((button) => [button.value, button.words])).toEqual([
      ['yes', 'Remove'],
      [undefined, t('panel.question.no')],
    ]);
    expect(markup).toMatch(
      /<button type="button" popovertarget="example-ask-sheet" popovertargetaction="hide"/,
    );
    expect(markup).not.toContain('<script');
  });

  test('an answer is one of its two words, and the kept fields leave out the answer and what is drawn', () => {
    const form = new URLSearchParams('to=declined&item=a&item=b&email=on&confirm=no');
    expect(answerOf(form)).toBe('no');
    expect(answerOf(new URLSearchParams('confirm=yes'))).toBe('yes');
    expect(answerOf(new URLSearchParams('confirm=on'))).toBe('ask');
    expect(answerOf(new URLSearchParams())).toBe('ask');
    expect(keptFields(form, ['email'])).toEqual([
      ['to', 'declined'],
      ['item', 'a'],
      ['item', 'b'],
    ]);
  });

  test('names five people at most in a sentence, and says how many more than that are', () => {
    const names = ['Ana', 'Bogdan', 'Clara', 'Dan', 'Elena', 'Florin'];
    expect(whoText('en', names.slice(0, 5))).toBe('Ana, Bogdan, Clara, Dan, and Elena');
    expect(whoText('en', names)).toBe('6');
  });
});

// ---------------------------------------------------------------------------------------------------------
// The status of applications
// ---------------------------------------------------------------------------------------------------------

const ELENA = '5eed0118-0000-4000-8000-000000000001';
const PAVEL = '5eed0118-0000-4000-8000-000000000002';
const LUCIA = '5eed0118-0000-4000-8000-000000000003';

const PEOPLE: Readonly<Record<string, AskedApplication>> = {
  [ELENA]: {
    id: ELENA,
    givenName: 'Elena',
    familyName: 'Example',
    reason: null,
    reachable: true,
    accepted: false,
  },
  [PAVEL]: {
    id: PAVEL,
    givenName: 'Pavel',
    familyName: 'Sample',
    reason: null,
    reachable: false,
    accepted: false,
  },
  [LUCIA]: {
    id: LUCIA,
    givenName: 'Lucia',
    familyName: 'Instance',
    reason: 'stale',
    reachable: true,
    accepted: false,
  },
};

function rowOf(id: string): Row {
  const person = PEOPLE[id];
  return {
    id,
    version: 4,
    status: 'in_review',
    season: SEASON,
    givenName: person?.givenName ?? '',
    familyName: person?.familyName ?? '',
    region: null,
    country: 'RO',
    city: null,
    church: null,
    age: 30,
    minor: false,
    belowAge: false,
    consentMissing: false,
    returning: false,
    dependents: 0,
    submittedAt: new Date('2027-01-10T10:00:00Z'),
    updatedAt: new Date('2027-01-10T10:00:00Z'),
    own: false,
  };
}

function detailScreen(): DetailScreen {
  return {
    page: {
      detail: {
        id: ELENA,
        version: 4,
        status: 'in_review',
        season: {
          id: SEASON,
          slug: 'example-summer',
          name: { en: 'Example Summer' },
          startsOn: '2027-07-01',
          answersOn: null,
          state: 'registration_open',
        },
        region: null,
        own: false,
        age: 30,
        minor: false,
        consentMissing: false,
        returning: false,
        email: 'elena.example@example.org',
        language: 'ro',
        submittedAt: new Date('2027-01-10T10:00:00Z'),
        updatedAt: new Date('2027-01-10T10:00:00Z'),
        withdrawnAt: null,
        core: { givenName: 'Elena', familyName: 'Example' },
        questions: { questions: [] },
        extra: {},
        sensitiveQuestions: { questions: [] },
        dependents: [],
        consents: [],
        guardian: { request: null, consentGiven: false },
        documents: [],
        history: [],
      },
      reason: null,
    },
    rights: {
      decide: true,
      consent: false,
      files: false,
      ways: { health: 'none', sensitive: 'none', guardian: 'none', pastor: 'none', notes: 'none' },
    },
    groups: {},
    trip: undefined,
  } as unknown as DetailScreen;
}

/** The ids of the rows a drawn table has ticked. */
function tickedIn(markup: string): string[] {
  return [...markup.matchAll(/<input\b[^>]*\sname="item"[^>]*>/g)]
    .map((found) => found[0])
    .filter((tag) => tag.includes('type="checkbox"') && /\schecked\b/.test(tag))
    .map((tag) => (attribute(tag, 'value') ?? '').split(':')[0] ?? '');
}

describe('the status of applications', () => {
  beforeEach(() => {
    vi.mocked(askStatus).mockImplementation((_client, { rows }) => {
      const people = rows.map(({ id }) => PEOPLE[id]).filter((person) => person !== undefined);
      const first = people.find((person) => person.reason === null && person.reachable);
      return Promise.resolve({
        people,
        message:
          first === undefined
            ? null
            : {
                application: first.id,
                locale: 'ro',
                subject: 'Un subiect exemplu',
                text: 'Example Mission\n\nUn titlu exemplu\n\nUn text exemplu.\n\nUn subsol exemplu.\n',
              },
      });
    });
    vi.mocked(changeStatus).mockResolvedValue(undefined);
    vi.mocked(peopleView).mockResolvedValue({ view: VIEW, season: undefined, seasons: [] });
    vi.mocked(readPeople).mockResolvedValue({
      view: VIEW,
      rows: [ELENA, PAVEL, LUCIA].map(rowOf),
      total: 3,
      counts: null,
      choices: { seasons: [], regions: [], countries: [], churches: [] },
      search: null,
      groups: null,
      remind: [],
      views: [],
      lines: new Map(),
      teams: null,
      contributions: null,
    });
    vi.mocked(readDetailScreen).mockResolvedValue(detailScreen());
  });

  const VIEW = viewOf(new URLSearchParams('status=in_review'));
  const LIST = '/admin/applications/status?status=in_review';
  const RECORD = `/admin/applications/${ELENA}/status?status=in_review`;
  const selection = (to: string, ids: readonly string[], email = true): URLSearchParams =>
    new URLSearchParams([
      ['to', to],
      ...ids.map((id): [string, string] => ['item', `${id}:4`]),
      ...(email ? [['email', 'on'] as [string, string]] : []),
    ]);
  const record = (to: string): URLSearchParams =>
    new URLSearchParams({ to, expected: '4', email: 'on' });

  test.each(['declined', 'withdrawn'] as const)(
    '%s from the record asks first, by name, and is made by the answer',
    async (to) => {
      const params = { application: ELENA };
      const first = await post(DetailStatus, RECORD, params, record(to));
      expect(first.status).toBe(200);
      expect(first.seeOther).toBeUndefined();
      expect(changeStatus).not.toHaveBeenCalled();
      const question = asked(first);
      expect(question.title).toBe(t(`applications.ask.one.${to}`, { name: 'Elena Example' }));
      expect(question.text).toContain(t('applications.ask.later'));
      // The email is read before it goes, in the person's language: its own words, without the frame of every email.
      expect(first.body).not.toMatch(/Un titlu exemplu|Un subsol exemplu/);
      expect(first.body).toMatch(/lang="ro"[\s\S]*Un subiect exemplu[\s\S]*Un text exemplu\./);
      expect(question.buttons[0]?.words).toBe(
        t(to === 'declined' ? 'applications.move.decline' : 'applications.move.withdraw'),
      );
      // The record it was asked from stands behind it, with its strip.
      expect(first.body).toContain('id="ap-answer"');

      const done = await post(DetailStatus, RECORD, params, question.answer('yes'));
      // The page that opens says of whom something was done; after an answer with nobody left, that too.
      expect(done.seeOther).toBe(
        `/people/${ELENA}?status=in_review&changed=${ELENA}${
          to === 'declined' ? '&done=last' : ''
        }`,
      );
      expect(changeStatus).toHaveBeenCalledTimes(1);
      expect(vi.mocked(changeStatus).mock.calls[0]?.[1]).toMatchObject({
        application: ELENA,
        to,
        expected: 4,
        email: true,
      });
    },
  );

  test('going back to the record keeps the box of the email as it was left', async () => {
    const params = { application: ELENA };
    const first = await post(DetailStatus, RECORD, params, record('declined'));
    const back = await post(
      DetailStatus,
      RECORD,
      params,
      asked(first).answer('no', { untick: 'email' }),
    );
    expect(back.status).toBe(200);
    expect(questionOf(back.body)).toBeUndefined();
    expect(changeStatus).not.toHaveBeenCalled();
    const box = /<input[^>]*\sid="ap-strip-email"[^>]*>/.exec(back.body)?.[0] ?? '';
    expect(box).toMatch(/\sname="email"/);
    expect(box).not.toMatch(/\schecked\b/);
    // The button they pressed takes the focus again.
    expect(back.body).toMatch(/<button[^>]*\svalue="declined"[^>]*\sautofocus/);
  });

  test.each(['accepted', 'waitlisted'] as const)(
    'one person to %s is one press, from the record and from the list',
    async (to) => {
      const one = await post(DetailStatus, RECORD, { application: ELENA }, record(to));
      expect(one.seeOther).toContain(`changed=${ELENA}`);
      const row = await post(SelectionStatus, LIST, {}, selection(to, [ELENA]));
      expect(row.seeOther).toContain('done=status&count=1');
      expect(changeStatus).toHaveBeenCalledTimes(2);
      expect(askStatus).not.toHaveBeenCalled();
    },
  );

  test('one row of the list asks before it declines', async () => {
    const first = await post(SelectionStatus, LIST, {}, selection('declined', [ELENA]));
    expect(asked(first).title).toBe(t('applications.ask.one.declined', { name: 'Elena Example' }));
    expect(changeStatus).not.toHaveBeenCalled();
  });

  test('several ask first whatever the status, with who gets an email, who does not and who stays', async () => {
    const first = await post(
      SelectionStatus,
      LIST,
      {},
      selection('accepted', [ELENA, LUCIA, PAVEL]),
    );
    expect(first.status).toBe(200);
    expect(changeStatus).not.toHaveBeenCalled();
    const question = asked(first);
    expect(question.title).toBe(
      t('applications.ask.many.other', { count: '2', status: t('applications.status.accepted') }),
    );
    expect(question.text).toContain('Elena Example and Pavel Sample.');
    expect(question.text).toContain(t('applications.ask.unreachable', { names: 'Pavel Sample' }));
    expect(question.text).toContain(`Lucia Instance: ${t('applications.item.stale')}`);
    expect(question.text).toContain(t('applications.ask.email.one', { count: '1' }));
    // The answer changes the two that may change, and the third is posted apart.
    const answer = question.answer('yes');
    expect(answer.getAll('item')).toEqual([`${ELENA}:4`, `${PAVEL}:4`]);
    expect(answer.getAll('left')).toEqual([`${LUCIA}:4`]);
    const done = await post(SelectionStatus, LIST, {}, answer);
    expect(done.seeOther).toBe('/people?season=all&status=in_review&done=status&count=2');
    expect(vi.mocked(changeStatus).mock.calls.map(([, change]) => change.application)).toEqual([
      ELENA,
      PAVEL,
    ]);
  });

  test('many are a number in the sentences, and their names fold with why each gets no email or stays', async () => {
    const many = Array.from({ length: 14 }, (_, index): AskedApplication => ({
      id: `5eed0118-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`,
      givenName: `Given${String(index)}`,
      familyName: 'Example',
      reason: index < 8 ? null : 'move',
      reachable: index === 0,
      accepted: false,
    }));
    vi.mocked(askStatus).mockResolvedValue({ people: many, message: null });
    const drawn = await post(
      SelectionStatus,
      LIST,
      {},
      selection(
        'accepted',
        many.map((person) => person.id),
      ),
    );
    const question = asked(drawn);
    expect(question.text).toContain(t('applications.ask.unreachable', { names: '7' }));
    const folds = [...drawn.body.matchAll(/<details class="mk-fold[\s\S]*?<\/details>/g)].map(
      (found) => plainText(found[0]),
    );
    expect(folds).toHaveLength(2);
    expect(folds[0]).toContain(`${t('applications.ask.people')} 8`);
    expect(folds[0]).toContain(`Given7 Example: ${t('panel.question.without')}`);
    expect(folds[0]).toMatch(/Given0 Example Given1/);
    expect(folds[1]).toContain(`${t('applications.ask.left')} 6`);
    expect(folds[1]).toContain(`Given13 Example: ${t('applications.item.move')}`);
  });

  test('reopening someone accepted asks, from the record and from the list; from any other status it is one press', async () => {
    const reopen = async (accepted: boolean): Promise<Drawn[]> => {
      vi.mocked(askStatus).mockResolvedValue({
        people: [{ ...PEOPLE[ELENA], accepted } as AskedApplication],
        message: null,
      });
      return [
        await post(DetailStatus, RECORD, { application: ELENA }, record('in_review')),
        await post(SelectionStatus, LIST, {}, selection('in_review', [ELENA])),
      ];
    };
    for (const drawn of await reopen(true)) {
      const question = asked(drawn);
      expect(question.title).toBe(t('applications.ask.one.in_review', { name: 'Elena Example' }));
      expect(question.text).toContain(t('applications.ask.team'));
      expect(question.buttons[0]?.words).toBe(t('applications.move.reopen'));
    }
    expect(changeStatus).not.toHaveBeenCalled();
    const [fromRecord, fromList] = await reopen(false);
    expect(fromRecord?.seeOther).toBe(`/people/${ELENA}?status=in_review&changed=${ELENA}`);
    expect(fromList?.seeOther).toContain('done=status');
    expect(changeStatus).toHaveBeenCalledTimes(2);
  });

  test('someone accepted loses a place in a team by it, which accepting again does not give back', async () => {
    const withdrawal = (accepted: boolean): Promise<Drawn> => {
      vi.mocked(askStatus).mockResolvedValue({
        people: [{ ...PEOPLE[ELENA], accepted } as AskedApplication],
        message: null,
      });
      return post(DetailStatus, RECORD, { application: ELENA }, record('withdrawn'));
    };
    expect(asked(await withdrawal(true)).text).toContain(t('applications.ask.team'));
    expect(asked(await withdrawal(false)).text).not.toContain(t('applications.ask.team'));
  });

  test('going back to the list keeps every ticked row and the box', async () => {
    const first = await post(
      SelectionStatus,
      LIST,
      {},
      selection('waitlisted', [ELENA, LUCIA], false),
    );
    const back = await post(SelectionStatus, LIST, {}, asked(first).answer('no'));
    expect(back.status).toBe(200);
    expect(changeStatus).not.toHaveBeenCalled();
    expect(tickedIn(back.body).sort()).toEqual([ELENA, LUCIA].sort());
    const box = /<input\b[^>]*\sid="ap-change-email"[^>]*>/.exec(back.body)?.[0] ?? '';
    expect(box).toMatch(/\sname="email"/);
    expect(box).not.toMatch(/\schecked\b/);
    // The statuses wait closed in their sheet: a press of theirs is the first press again.
    expect(back.body).not.toMatch(/<dialog\b[^>]*\sopen\b/);
  });

  test('Enter on a ticked row changes nothing: the list comes back with the statuses to choose from', async () => {
    const pressed = await post(
      SelectionStatus,
      LIST,
      {},
      new URLSearchParams([
        ['item', `${ELENA}:4`],
        ['email', 'on'],
      ]),
    );
    expect(pressed.status).toBe(200);
    expect(changeStatus).not.toHaveBeenCalled();
    expect(askStatus).not.toHaveBeenCalled();
    expect(tickedIn(pressed.body)).toEqual([ELENA]);
    expect(pressed.body).toMatch(/<dialog\b[^>]*\sid="ap-change"[^>]*\sopen\b/);
  });

  test('with nobody who may change nothing is asked: the table says why', async () => {
    const drawn = await post(SelectionStatus, LIST, {}, selection('declined', [LUCIA]));
    expect(drawn.status).toBe(409);
    expect(questionOf(drawn.body)).toBeUndefined();
    expect(plainText(drawn.body)).toContain(t('applications.item.stale'));
  });

  test('a person without a verified address is changed without an email', async () => {
    const first = await post(SelectionStatus, LIST, {}, selection('declined', [PAVEL]));
    const question = asked(first);
    expect(question.text).toContain(t('applications.ask.noAddress'));
    expect(question.answer('yes').has('email')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The state of a season
// ---------------------------------------------------------------------------------------------------------

describe('the state of a season', () => {
  const PATH = `/admin/seasons/${SEASON}/state`;
  const VERSION = 7;

  function seasonIn(state: Season['state']): Season {
    return {
      id: SEASON,
      slug: 'example-summer',
      name: { en: 'Example Summer', ro: 'Vară Exemplu' },
      timeZone: 'Europe/Madrid',
      state,
      autoAdvance: true,
      version: VERSION,
      registrationOpensOn: '2027-01-10',
      registrationClosesOn: '2027-05-31',
      startsOn: '2027-07-01',
      endsOn: '2027-07-14',
    } as unknown as Season;
  }

  /** The page of a season in `state`, with its step into `target` and the items before it. */
  function draftPage(
    state: Season['state'],
    target: Season['state'],
    items: ReadinessItem[] = [],
    over: Partial<Season> = {},
  ): void {
    const season = { ...seasonIn(state), ...over };
    const blocked = items.some((item) => item.weight === 'blocking');
    vi.mocked(getSeason).mockResolvedValue(season);
    vi.mocked(loadStatePage).mockResolvedValue({
      season,
      steps: [{ target, items, blocked }],
      warnings: [],
      history: [],
      names: { regions: new Map(), blocks: new Map(), resources: new Map() },
    });
  }

  const step = (target: string, version = VERSION): URLSearchParams =>
    new URLSearchParams({ target, expected: String(version) });
  const at = (day: string): void => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${day}T10:00:00Z`) });
  };
  const params = { season: SEASON };

  beforeEach(() => {
    vi.mocked(changeState).mockResolvedValue({ notWithdrawn: [] } as unknown as ChangeResult);
    vi.mocked(countSubscribers).mockResolvedValue(24);
    vi.mocked(requestNewsletterNotice).mockResolvedValue(undefined as never);
    vi.mocked(listSeasons).mockResolvedValue([]);
    at('2027-02-01');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test('closing registration is asked about, with the day it closes by itself, and made by the answer', async () => {
    draftPage('registration_open', 'preparation');
    const first = await post(StatePage, PATH, params, step('preparation'));
    expect(first.status).toBe(200);
    expect(changeState).not.toHaveBeenCalled();
    const question = asked(first);
    expect(question.title).toBe(t('season.ask.preparation', { name: 'Example Summer' }));
    expect(question.text).toContain(t('season.ask.after.preparation'));
    expect(question.text).toContain(
      t('season.ask.itselfAfter', { date: dayText('en', '2027-05-31') }),
    );
    expect(question.text).toContain(t('panel.question.final'));
    expect(question.buttons.map((button) => button.words)).toEqual([
      t('season.button.preparation'),
    ]);
    expect(question.back).toBe(PATH);

    const done = await post(StatePage, PATH, params, question.answer('yes'));
    expect(vi.mocked(changeState).mock.calls[0]?.[0]).toMatchObject({
      season: SEASON,
      target: 'preparation',
      expected: VERSION,
    });
    expect(done.seeOther).toBe(`${PATH}?done=state`);
    expect(requestNewsletterNotice).not.toHaveBeenCalled();
  });

  test('announcing says how many subscribers it tells, and an unticked box tells none', async () => {
    draftPage('draft', 'announced');
    const question = asked(await post(StatePage, PATH, params, step('announced')));
    expect(question.text).toContain(t('season.ask.subscribers.other', { count: '24' }));
    const told = await post(StatePage, PATH, params, question.answer('yes'));
    expect(told.seeOther).toBe(`${PATH}?done=state&notice=sent`);
    expect(requestNewsletterNotice).toHaveBeenCalledTimes(1);
    const quiet = await post(StatePage, PATH, params, question.answer('yes', { untick: 'notify' }));
    expect(quiet.seeOther).toBe(`${PATH}?done=state`);
    expect(requestNewsletterNotice).toHaveBeenCalledTimes(1);
  });

  test('with no subscriber there is no box, and the question says that nobody gets an email', async () => {
    vi.mocked(countSubscribers).mockResolvedValue(0);
    draftPage('draft', 'announced');
    const question = asked(await post(StatePage, PATH, params, step('announced')));
    expect(question.answer('yes').has('notify')).toBe(false);
    expect(question.text).toContain(t('panel.question.nobody'));
  });

  test('a step that tells nobody says so, and one that tells subscribers does not', async () => {
    draftPage('registration_open', 'preparation');
    const closing = asked(await post(StatePage, PATH, params, step('preparation')));
    expect(closing.text).toContain(t('panel.question.nobody'));
    draftPage('draft', 'announced');
    const announcing = asked(await post(StatePage, PATH, params, step('announced')));
    expect(announcing.text).not.toContain(t('panel.question.nobody'));
  });

  test('announcing says what the home page shows then, where that changes with it', async () => {
    const another = (state: Season['state']): Season => ({
      ...seasonIn(state),
      id: '5eed0118-0000-4000-8000-0000000000a2',
      name: { en: 'Example Winter' },
      featured: true,
    });
    const [alone, instead] = [
      t('season.ask.after.show'),
      t('season.ask.after.instead', { other: 'Example Winter' }),
    ];
    const says = async (shown: Season[]): Promise<string> => {
      vi.mocked(listSeasons).mockResolvedValue([seasonIn('draft'), ...shown]);
      draftPage('draft', 'announced');
      return asked(await post(StatePage, PATH, params, step('announced'))).text;
    };
    // The change moves the feature here when no season has it, or one that is being thanked.
    expect(await says([])).toContain(alone);
    expect(await says([{ ...another('thanks'), featured: false }])).toContain(alone);
    expect(await says([another('thanks')])).toContain(instead);
    const underWay = await says([another('registration_open')]);
    expect(underWay).not.toContain(alone);
    expect(underWay).not.toContain(instead);
  });

  test('archiving the season of the home page says that the page shows none then', async () => {
    draftPage('thanks', 'archived');
    const other = asked(await post(StatePage, PATH, params, step('archived')));
    expect(other.text).not.toContain(t('season.ask.after.hide'));
    draftPage('thanks', 'archived', [], { featured: true });
    const shown = asked(await post(StatePage, PATH, params, step('archived')));
    expect(shown.text).toContain(t('season.ask.after.hide'));
  });

  test('says it in three lines at most: what happens, what is missing, that it is final', async () => {
    draftPage('draft', 'announced', [
      { code: 'name_untranslated', weight: 'warning', field: 'name', locale: 'es' },
      { code: 'hero_missing', weight: 'warning', field: 'hero_asset_id' },
    ]);
    vi.mocked(countSubscribers).mockResolvedValue(0);
    const { body } = await post(StatePage, PATH, params, step('announced'));
    const lines = /id="question-lines"[^>]*>([\s\S]*?)<\/div>/.exec(body)?.[1] ?? '';
    const said = [...lines.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)].map((line) =>
      plainText(line[1] ?? ''),
    );
    expect(said).toHaveLength(3);
    expect(said[0]).toMatch(new RegExp(`^${t('season.ask.after.announced')}`));
    expect(said[1]).toContain(t('season.item.hero_missing'));
    expect(said[2]).toBe(`${t('panel.question.nobody')} ${t('panel.question.final')}`);
  });

  test('stands over the page it was asked from and says what is missing, two kinds and the number of the rest', async () => {
    draftPage('draft', 'announced', [
      { code: 'name_untranslated', weight: 'warning', field: 'name', locale: 'ro' },
      { code: 'name_untranslated', weight: 'warning', field: 'name', locale: 'es' },
      { code: 'cost_missing', weight: 'warning', region: 'example-coast' },
      { code: 'cost_missing', weight: 'warning', region: 'example-hills' },
      { code: 'hero_missing', weight: 'warning', field: 'hero_asset_id' },
      { code: 'words_missing', weight: 'warning' },
      { code: 'start_hour_default', weight: 'warning' },
    ]);
    const drawn = await post(StatePage, PATH, params, step('announced'));
    const question = asked(drawn);
    expect(question.text).toContain('The name is not translated (Romanian and Spanish).');
    expect(question.text).toContain(
      'A region has no contribution (example-coast and example-hills).',
    );
    expect(question.text).toContain(t('season.ask.more', { count: '3' }));
    expect(question.text).not.toContain(t('season.item.hero_missing'));
    // The step itself, its items and the history are behind the question.
    expect(drawn.body).toContain('id="step-announced"');
    expect(plainText(drawn.body)).toContain(t('season.item.start_hour_default'));
  });

  test('archiving asks for the name of the season, in any of its languages', async () => {
    draftPage('thanks', 'archived');
    const question = asked(await post(StatePage, PATH, params, step('archived')));
    expect(question.buttons[0]?.classes).toContain('pk-button--danger');
    expect(question.text).toContain(t('season.ask.after.archived'));
    const wrong = question.answer('yes');
    wrong.set('name', 'Example Winter');
    const refused = await post(StatePage, PATH, params, wrong);
    expect(refused.status).toBe(422);
    expect(changeState).not.toHaveBeenCalled();
    expect(refused.body).toContain('value="Example Winter"');
    expect(asked(refused).text).toContain(t('season.ask.nameFault', { name: 'Example Summer' }));
    const right = question.answer('yes');
    right.set('name', ' vara  exemplu ');
    const done = await post(StatePage, PATH, params, right);
    expect(changeState).toHaveBeenCalledTimes(1);
    expect(done.seeOther).toBe(`${PATH}?done=state`);
  });

  test('the name to archive by is read by its letters and figures, and no name is none', async () => {
    draftPage('thanks', 'archived');
    const season = {
      ...seasonIn('thanks'),
      name: { en: 'Children’s Week – 2027', ro: 'Săptămâna-exemplu' },
    };
    vi.mocked(getSeason).mockResolvedValue(season);
    const typed = async (name: string): Promise<Drawn> => {
      const form = step('archived');
      form.set('confirm', 'yes');
      form.set('name', name);
      return post(StatePage, PATH, params, form);
    };
    for (const wrong of ['', ' - ', "children's week"]) {
      expect((await typed(wrong)).status, wrong).toBe(422);
    }
    expect(changeState).not.toHaveBeenCalled();
    for (const right of ["children's week - 2027", 'saptamana exemplu']) {
      expect((await typed(right)).seeOther, right).toBe(`${PATH}?done=state`);
    }
  });

  test('a page drawn before a change, and a step that waits for something, ask nothing: 409', async () => {
    draftPage('registration_open', 'preparation');
    const stale = await post(StatePage, PATH, params, step('preparation', VERSION - 1));
    expect(stale.status).toBe(409);
    expect(questionOf(stale.body)).toBeUndefined();
    draftPage('draft', 'announced', [{ code: 'cost_missing', weight: 'blocking' }]);
    const waits = await post(StatePage, PATH, params, step('announced'));
    expect(waits.status).toBe(409);
    expect(questionOf(waits.body)).toBeUndefined();
    expect(changeState).not.toHaveBeenCalled();
  });

  test('the button of a step is the main one from a week before its day, and secondary until then', async () => {
    draftPage('registration_open', 'preparation');
    // "No" draws the steps again.
    const again = step('preparation');
    again.set('confirm', 'no');
    const primaries = async (): Promise<number> => {
      const drawn = await post(StatePage, PATH, params, again);
      expect(plainText(drawn.body)).toContain(t('season.button.preparation'));
      return (drawn.body.match(/\bclass="[^"]*\brw-btn--primary\b/g) ?? []).length;
    };
    at('2027-05-23');
    expect(await primaries()).toBe(0);
    at('2027-05-24');
    expect(await primaries()).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------
// An announcement
// ---------------------------------------------------------------------------------------------------------

describe('an announcement', () => {
  const PATH = `/admin/seasons/${SEASON}/announcements`;
  const NEWEST = '5eed0118-0000-4000-8000-0000000000b1';
  const STANDING: Announcement = {
    id: NEWEST,
    season: SEASON,
    seasonSlug: 'example-summer',
    seasonName: { en: 'Example Summer' },
    title: { en: 'An older one' },
    body: { en: 'Older words.' },
    emailed: true,
    createdAt: new Date('2027-02-01T10:00:00Z'),
  };
  const words = (): URLSearchParams =>
    new URLSearchParams({
      action: 'write',
      'title.en': 'Boots & "socks"',
      'title.ro': 'Cizme',
      'title.es': '',
      'body.en': 'First line.\r\n\r\nSecond line.',
      'body.ro': 'Primul rând.',
      'body.es': '',
      email: 'yes',
    });

  beforeEach(() => {
    vi.mocked(loadAnnouncements).mockResolvedValue({
      season: {
        id: SEASON,
        slug: 'example-summer',
        name: { en: 'Example Summer' },
        state: 'preparation',
        timeZone: 'Europe/Madrid',
      },
      announcements: [STANDING],
    });
    vi.mocked(listAnnouncements).mockResolvedValue([STANDING]);
    vi.mocked(announcementReach).mockResolvedValue({ email: 13, unreachable: 2, after: NEWEST });
    vi.mocked(writeAnnouncement).mockResolvedValue({ id: 'new', emailed: 13, unreachable: 2 });
    vi.mocked(removeAnnouncement).mockResolvedValue(undefined);
  });

  test('is asked about with how many it reaches and what is not translated, then goes out as it was typed', async () => {
    const first = await post(Announcements, PATH, { season: SEASON }, words());
    expect(first.status).toBe(200);
    expect(writeAnnouncement).not.toHaveBeenCalled();
    const question = asked(first);
    expect(question.title).toBe(t('announcement.ask.write', { title: 'Boots & "socks"' }));
    expect(question.text).toContain(
      t('announcement.ask.readers.other', { count: '15', season: 'Example Summer' }),
    );
    expect(question.text).toContain(t('announcement.ask.email.other', { count: '13' }));
    expect(question.text).toContain(t('panel.question.unreached', { who: '2' }));
    expect(question.text).toContain(
      t('announcement.ask.missing', { languages: t('season.language.es') }),
    );
    expect(question.text).toContain(t('panel.question.sent'));
    // The page it was asked from stands behind it, with what was typed.
    expect(first.body).toContain('id="write"');
    expect(first.body).toMatch(/<input[^>]*\sname="title\.ro"[^>]*\svalue="Cizme"/);

    const done = await post(Announcements, PATH, { season: SEASON }, question.answer('yes'));
    expect(done.seeOther).toBe(`${PATH}?done=write.emailed`);
    expect(vi.mocked(writeAnnouncement).mock.calls[0]?.[1]).toMatchObject({
      season: SEASON,
      title: { en: 'Boots & "socks"', ro: 'Cizme' },
      body: { en: 'First line.\n\nSecond line.', ro: 'Primul rând.' },
      email: true,
      after: NEWEST,
    });
  });

  test('going back draws the form with every word typed and the box as it was left', async () => {
    const first = await post(Announcements, PATH, { season: SEASON }, words());
    const back = await post(
      Announcements,
      PATH,
      { season: SEASON },
      asked(first).answer('no', { untick: 'email' }),
    );
    expect(back.status).toBe(200);
    expect(writeAnnouncement).not.toHaveBeenCalled();
    // No question stands over the page: the one of each removal is folded on its announcement.
    expect(back.body).not.toMatch(/<dialog[^>]*\bpk-question\b[^>]*\sopen\b/);
    expect(decoded(back.body)).toContain('Boots & "socks"');
    expect(back.body).toContain('value="Cizme"');
    expect(back.body).toMatch(/Second line\./);
    expect(/<input[^>]*\sid="email"[^>]*>/.exec(back.body)?.[0]).not.toMatch(/\schecked/);
  });

  test('a page someone wrote after is asked about again: 409, with the words kept', async () => {
    vi.mocked(writeAnnouncement).mockRejectedValue(new CampaignError('stale'));
    const first = await post(Announcements, PATH, { season: SEASON }, words());
    const stale = await post(Announcements, PATH, { season: SEASON }, asked(first).answer('yes'));
    expect(stale.status).toBe(409);
    expect(stale.body).toContain('value="Cizme"');
  });

  test('its removal is for good: the question unfolds on it, and nothing else removes it', async () => {
    const drawn = await post(Announcements, PATH, { season: SEASON }, words());
    const typed = await post(Announcements, PATH, { season: SEASON }, asked(drawn).answer('no'));
    // Folded on the announcement itself, beside the form with what was typed: opening it posts nothing.
    expect(typed.body).toContain('value="Cizme"');
    const fold = /<div class="pk-ask"[\s\S]*?<\/dialog>/.exec(typed.body)?.[0] ?? '';
    expect(plainText(fold)).toContain(t('announcement.ask.remove', { title: 'An older one' }));
    expect(plainText(fold)).toContain(t('announcement.ask.removeText'));
    const answer = questionOf(fold)?.answer('yes') ?? new URLSearchParams();

    const bare = new URLSearchParams(answer);
    bare.delete('confirm');
    expect((await post(Announcements, PATH, { season: SEASON }, bare)).status).toBe(400);
    expect(removeAnnouncement).not.toHaveBeenCalled();

    const done = await post(Announcements, PATH, { season: SEASON }, answer);
    expect(removeAnnouncement).toHaveBeenCalledWith(expect.anything(), {
      season: SEASON,
      id: NEWEST,
    });
    expect(done.seeOther).toBe(`${PATH}?done=announcement.remove`);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The teams
// ---------------------------------------------------------------------------------------------------------

describe('the opening of the teams', () => {
  const PATH = `/admin/seasons/${SEASON}/teams`;
  const RIVER = '5eed0118-0000-4000-8000-0000000000c1';

  function member(id: string, givenName: string, leads: boolean, told: boolean): Candidate {
    return {
      person: `person-${id}`,
      givenName,
      familyName: 'Example',
      age: 30,
      minor: false,
      languages: [],
      otherLanguage: null,
      region: null,
      level: null,
      serveWith: null,
      preferredLocation: null,
      returning: false,
      member: { id, team: RIVER, function: leads ? 'leader' : 'helper', told },
    };
  }

  /** A season's opening as the database gives it while nothing is planned, with what `set` changes. */
  function openingOf(set: Partial<TeamOpening> = {}): TeamOpening {
    return {
      participants: 'secret',
      leaders: 'with_all',
      way: null,
      opensAt: null,
      countdown: false,
      leadersAt: null,
      endedAt: null,
      evening: false,
      version: 4,
      now: new Date('2027-05-01T10:00:00Z'),
      undoUntil: null,
      closable: true,
      waiting: 0,
      people: 3,
      opened: 0,
      told: 0,
      teams: 1,
      teamsOut: 0,
      leaderless: [],
      unreachable: [],
      ...set,
    };
  }

  function drawn(opening: TeamOpening): void {
    const members = [
      member('m1', 'Ana', true, false),
      member('m2', 'Bogdan', false, false),
      member('m3', 'Clara', false, false),
    ];
    vi.mocked(loadTeamsPage).mockResolvedValue({
      opening,
      board: {
        season: {
          id: SEASON,
          slug: 'example-summer',
          name: { en: 'Example Summer' },
          state: 'preparation',
          startsOn: '2027-07-01',
        },
        teams: [
          {
            id: RIVER,
            name: 'Riverside',
            location: 'l1',
            locationName: 'Riverside',
            locationPlace: null,
            expectedChildren: null,
            ageGroups: null,
            albumUrl: null,
            version: 1,
            counts: { leader: 1, assistant: 0, helper: 2, observer: 0 },
            members,
            stats: statsOf(members),
          },
        ],
        unassigned: [],
        untold: members.length,
        regions: [],
      },
      locations: [],
      manage: true,
    } as unknown as Awaited<ReturnType<typeof loadTeamsPage>>);
    vi.mocked(readOpening).mockResolvedValue(opening);
  }

  test('is asked about with how many are placed and what is not ready, and is made by the answer', async () => {
    drawn(openingOf({ waiting: 2, leaderless: [RIVER], unreachable: ['m2'] }));
    vi.mocked(planOpening).mockResolvedValue(5);
    const form = new URLSearchParams({ action: 'open' });
    const first = await post(Teams, PATH, { season: SEASON }, form);
    expect(planOpening).not.toHaveBeenCalled();
    const question = asked(first);
    expect(question.title).toBe(t('teams.ask.open', { season: 'Example Summer' }));
    expect(question.text).toContain(t('teams.ask.placed.other', { count: '3' }));
    expect(question.text).toContain(t('teams.ask.waiting', { count: '2' }));
    expect(question.text).toContain(t('teams.ask.leaderless', { teams: 'Riverside' }));
    expect(question.text).toContain(t('panel.question.unreached', { who: 'Bogdan Example' }));
    expect(question.text).toContain(t('teams.opening.hint'));
    // One main button: the one of the question.
    expect(first.body.match(/\bclass="[^"]*\brw-btn--primary\b/g)).toHaveLength(1);

    const done = await post(Teams, PATH, { season: SEASON }, question.answer('yes'));
    expect(vi.mocked(planOpening).mock.calls[0]?.[1]).toEqual({
      season: SEASON,
      way: 'now',
      version: 4,
    });
    expect(done.seeOther).toBe(`${PATH}?done=open`);
  });

  test('says nothing of what is ready, and a plan changed since the question opens nothing', async () => {
    drawn(openingOf());
    vi.mocked(planOpening).mockRejectedValue(new TeamError('stale'));
    const form = new URLSearchParams({ action: 'open' });
    const question = asked(await post(Teams, PATH, { season: SEASON }, form));
    expect(question.text).not.toContain(t('teams.ask.waiting', { count: '0' }));
    expect(question.text).not.toContain('Riverside');
    expect(question.text).not.toContain('Example,');
    const stale = await post(Teams, PATH, { season: SEASON }, question.answer('yes'));
    expect(stale.status).toBe(409);
    expect(plainText(stale.body)).toContain(t('teams.refused.stale'));
  });

  test('is taken back by one press while nobody has opened theirs, and has no button after', async () => {
    const soon = { way: 'now', opensAt: new Date('2027-05-01T10:00:30Z') } as const;
    drawn(openingOf(soon));
    vi.mocked(closeOpening).mockResolvedValue([]);
    const form = new URLSearchParams({ action: 'close' });
    const done = await post(Teams, PATH, { season: SEASON }, form);
    expect(closeOpening).toHaveBeenCalledWith(expect.anything(), { season: SEASON });
    expect(done.seeOther).toBe(`${PATH}?done=close`);

    // Refused, the page is drawn again: that is where its buttons are looked at.
    vi.mocked(closeOpening).mockRejectedValue(new TeamError('known'));
    const pending = await post(Teams, PATH, { season: SEASON }, form);
    expect(pending.status).toBe(409);
    expect(plainText(pending.body)).toContain(t('teams.refused.known'));
    expect(pending.body).toContain('value="close"');
    expect(pending.body).not.toContain('value="open"');
    expect(plainText(pending.body)).toContain(t('teams.opening.secret'));

    drawn(
      openingOf({
        way: 'now',
        opensAt: new Date('2027-04-30T10:00:00Z'),
        opened: 1,
        teamsOut: 1,
        closable: false,
      }),
    );
    const open = await post(Teams, PATH, { season: SEASON }, form);
    expect(open.body).not.toContain('value="close"');
    expect(open.body).not.toContain('value="open"');
    expect(plainText(open.body)).toContain(t('teams.opening.count', { opened: '1', people: '3' }));
  });
});
