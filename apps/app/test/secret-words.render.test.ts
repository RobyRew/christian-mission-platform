// docs/slices/P1-24.md, rule 6 and section 4, "Words typed by hand": the forms of events, materials, announcements,
// surveys and messages ask before they save or send words that name a village still a secret. The first press draws
// the question and writes nothing, "Save anyway" writes what was typed, "Change it" draws the form as it was typed;
// nothing is refused. The stores are stand-ins, and so is `secret_names` of the database; every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { withContext } from '@platform/db/context';
import { announcementReach, writeAnnouncement } from '@platform/email/campaigns/announcements';
import { translator } from '@platform/i18n';
import { createResource, getResource, updateResource } from '@platform/resources/store';
import {
  addEvent,
  type EventChoices,
  eventChoices,
  type EventRecord,
  readEvent,
  saveEvent,
} from '@platform/season/events/events';
import {
  getSurvey,
  listSurveys,
  openSurvey,
  readAudienceMembers,
  readPeople,
  readTeams,
  refuseSecretTeams,
  type Survey,
} from '@platform/season/surveys/surveys';
import { SurveyError } from '@platform/season/surveys/errors';

import { loadCompose } from '../src/components/campaigns/load.ts';
import { loadQuestions } from '../src/components/form-builder/load.ts';
import TaskRow from '../src/components/tasks/TaskRow.astro';
import TaskView from '../src/components/tasks/TaskView.astro';
import type { AppServices } from '../src/middleware.ts';
import EventPage from '../src/pages/admin/events/[event].astro';
import NewEvent from '../src/pages/admin/events/new.astro';
import NewResource from '../src/pages/admin/resources/new.astro';
import ResourcePage from '../src/pages/admin/resources/[resource]/index.astro';
import Announcements from '../src/pages/admin/seasons/[season]/announcements.astro';
import SurveyPage from '../src/pages/admin/surveys/[survey]/index.astro';
import type * as WaitingModule from '../src/panel/waiting.ts';
import { loadSettings } from '../src/settings.ts';
import { NEW_PAGE } from './support/messages-sent-world.ts';

vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WaitingModule>();
  return { ...original, readWaits: () => Promise.resolve(undefined) };
});
vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/season/events/events', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    addEvent: vi.fn(),
    eventChoices: vi.fn(),
    readEvent: vi.fn(),
    saveEvent: vi.fn(),
  };
});
vi.mock('@platform/resources/store', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    createResource: vi.fn(),
    getResource: vi.fn(),
    hasLyrics: () => Promise.resolve(false),
    taggableSeasons: () => Promise.resolve([]),
    updateResource: vi.fn(),
  };
});
vi.mock('@platform/email/campaigns/announcements', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, announcementReach: vi.fn(), writeAnnouncement: vi.fn() };
});
vi.mock('../src/components/campaigns/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadCompose: vi.fn() };
});
vi.mock('../src/components/form-builder/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadQuestions: vi.fn() };
});
vi.mock('@platform/season/surveys/surveys', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    getSurvey: vi.fn(),
    readAudienceMembers: vi.fn(),
    readPeople: vi.fn(),
    readTeams: vi.fn(),
    refuseSecretTeams: vi.fn(),
    listSurveys: vi.fn(),
    openSurvey: vi.fn(),
  };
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
const SEASON = '5eed0124-0000-4000-8000-0000000000a1';
const ID = '5eed0124-0000-4000-8000-0000000000e1';
const t = translator('en');

/** What `secret_names` answers, and the season each asked it for. */
let names: { kind: string; name: string; written: string[] }[];
let askedFor: unknown[];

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

async function post(
  page: Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToResponse']>[0],
  path: string,
  params: Record<string, string>,
  fields: Record<string, string> | URLSearchParams,
): Promise<Drawn> {
  const text = new URLSearchParams(fields).toString();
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
    services: () => ({ pool: {} }) as unknown as AppServices,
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
const attribute = (tag: string, name: string): string | undefined => {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return value === undefined ? undefined : decoded(value);
};
const plain = (markup: string): string =>
  decoded(markup.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/** The question a page drew: its words, its buttons and what an answer posts. */
function asked(drawn: Drawn) {
  const start = drawn.body.search(/<dialog[^>]*\bpk-question\b[^>]*\sopen\b/);
  if (start < 0) throw new Error('The page drew no question');
  const sheet = drawn.body.slice(start, drawn.body.indexOf('</dialog>', start));
  return {
    text: plain(sheet),
    buttons: [...sheet.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)]
      .map((found) => plain(found[0]))
      .filter((words) => words !== ''),
    answer(confirm: 'yes' | 'no'): URLSearchParams {
      const form = new URLSearchParams();
      for (const [tag] of sheet.matchAll(/<input\b[^>]*type="hidden"[^>]*>/g)) {
        form.append(attribute(tag, 'name') ?? '', attribute(tag, 'value') ?? '');
      }
      form.append('confirm', confirm);
      return form;
    },
  };
}
/** A question has an answer to post; the sheet of an event is the same sheet without one. */
const asks = (drawn: Drawn): boolean =>
  /<dialog[^>]*\bpk-question\b[^>]*\sopen\b/.test(drawn.body) &&
  /<button\b[^>]*name="confirm"/.test(drawn.body);

beforeEach(() => {
  vi.resetAllMocks();
  names = [
    { kind: 'place', name: 'Livada Veche', written: ['Livada Veche'] },
    { kind: 'leader', name: 'Radu Exemplu', written: ['Radu Exemplu', 'Exemplu Radu'] },
  ];
  askedFor = [];
  const client = {
    query: (text: string, values?: unknown[]) => {
      if (!text.includes('secret_names')) return Promise.resolve({ rows: [], rowCount: 0 });
      askedFor.push(values?.[0]);
      return Promise.resolve({ rows: names, rowCount: names.length });
    },
  };
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => unknown,
  ) => Promise.resolve(work(client))) as never);
});

// ---------------------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------------------

describe('an event', () => {
  const CHOICES: EventChoices = {
    seasons: [{ id: SEASON, name: { en: 'Example Summer' }, timeZone: 'UTC' }],
    regions: [{ id: '5eed0124-0000-4000-8000-0000000000b1', name: { en: 'North' } }],
    teams: [{ id: '5eed0124-0000-4000-8000-0000000000c1', season: SEASON, name: 'Livada Veche' }],
  };
  const typed = (over: Record<string, string> = {}): Record<string, string> => ({
    action: 'event.add',
    kind: 'meeting',
    visibility: 'season',
    season: SEASON,
    region: '',
    team: '',
    role: '',
    'title.en': 'Evening in livada veche',
    'title.ro': '',
    'title.es': '',
    'description.en': 'Bring a torch.',
    'description.ro': '',
    'description.es': '',
    place: 'Online',
    startsOn: '2027-07-01',
    startTime: '19:00',
    endsOn: '2027-07-01',
    endTime: '20:00',
    timeZone: 'UTC',
    ...over,
  });
  const PATH = '/admin/events/new';
  const STORED = {
    id: ID,
    kind: 'meeting',
    visibility: 'season',
    title: { en: 'Evening in Livada Veche' },
    description: null,
    place: null,
    season: SEASON,
    region: null,
    team: null,
    teams: [],
    replaces: null,
    role: null,
    allDay: false,
    startsOn: '2027-07-01',
    endsOn: '2027-07-01',
    startTime: '19:00',
    endTime: '20:00',
    startsAt: new Date('2027-07-01T19:00:00Z'),
    endsAt: new Date('2027-07-01T20:00:00Z'),
    timeZone: 'UTC',
    cancelled: false,
    version: 4,
    seasonName: { en: 'Example Summer' },
    regionName: null,
    teamName: null,
  } as unknown as EventRecord;

  beforeEach(() => {
    vi.mocked(eventChoices).mockResolvedValue(CHOICES);
    vi.mocked(addEvent).mockResolvedValue(ID);
    vi.mocked(readEvent).mockResolvedValue(STORED);
  });

  test('whose title names a secret village asks who would read it, and is added at one press', async () => {
    const first = await post(NewEvent, PATH, {}, typed());
    expect(first.status).toBe(200);
    expect(addEvent).not.toHaveBeenCalled();
    expect(askedFor).toEqual([SEASON]);
    const question = asked(first);
    expect(question.text).toContain(t('secretWords.title.place', { names: 'Livada Veche' }));
    expect(question.text).toContain(t('secretWords.readers.season'));
    expect(question.buttons).toEqual([t('secretWords.save'), t('secretWords.change')]);

    const done = await post(NewEvent, PATH, {}, question.answer('yes'));
    expect(done.seeOther).toBe('/calendar?month=2027-07&done=event.add');
    expect(vi.mocked(addEvent).mock.calls[0]?.[1]).toMatchObject({
      title: { en: 'Evening in livada veche' },
      place: 'Online',
      startTime: '19:00',
    });
  });

  test('that names a village and its leader says each as what it is', async () => {
    const both = typed({ 'title.en': 'Radu Exemplu in Livada Veche' });
    const { text } = asked(await post(NewEvent, PATH, {}, both));
    expect(text).toContain(
      `${t('secretWords.title.place', { names: 'Livada Veche' })} ` +
        `${t('secretWords.title.leader', { names: 'Radu Exemplu' })}. ` +
        t('secretWords.readers.season'),
    );
  });

  test('"Change it" writes nothing and draws every word again', async () => {
    const question = asked(await post(NewEvent, PATH, {}, typed()));
    const back = await post(NewEvent, PATH, {}, question.answer('no'));
    expect(addEvent).not.toHaveBeenCalled();
    expect(asks(back)).toBe(false);
    expect(decoded(back.body)).toContain('Evening in livada veche');
    expect(decoded(back.body)).toContain('Bring a torch.');
  });

  test.each([
    ['its description', { 'title.en': 'Evening', 'description.en': 'We go to Livada Veche' }],
    ['its place', { 'title.en': 'Evening', place: 'Livada Veche, the hall' }],
    ['another language', { 'title.en': 'Evening', 'title.ro': 'Seara la LIVADA VECHE' }],
    ['a leader', { 'title.en': 'Evening with Radu Exemplu' }],
  ])('asks also for %s', async (_where, over) => {
    expect(asks(await post(NewEvent, PATH, {}, typed(over)))).toBe(true);
    expect(addEvent).not.toHaveBeenCalled();
  });

  test.each([
    [
      'for one team, whose people alone read it',
      { visibility: 'team', team: CHOICES.teams[0]?.id ?? '' },
    ],
    ['for a role of the office', { visibility: 'role', role: 'treasurer' }],
    ['that names nothing', { 'title.en': 'Evening of songs' }],
  ])('asks nothing %s', async (_what, over) => {
    const done = await post(NewEvent, PATH, {}, typed(over));
    expect(done.seeOther).toBe('/calendar?month=2027-07&done=event.add');
    expect(addEvent).toHaveBeenCalledTimes(1);
  });

  test('for the public or a region is compared with every season in reach, and says who reads it', async () => {
    const open = asked(await post(NewEvent, PATH, {}, typed({ visibility: 'public' })));
    expect(open.text).toContain(t('secretWords.readers.public'));
    const region = CHOICES.regions[0]?.id ?? '';
    const near = asked(await post(NewEvent, PATH, {}, typed({ visibility: 'region', region })));
    expect(near.text).toContain(t('secretWords.readers.region'));
    expect(askedFor).toEqual([null, null]);
  });

  test('that said it already moves its hour without a question, and asks again for other readers', async () => {
    const path = `/admin/events/${ID}`;
    const save = typed({ action: 'event.save', expected: '4', startTime: '18:00' });
    const moved = await post(EventPage, path, { event: ID }, save);
    expect(moved.seeOther).toBe('/calendar?month=2027-07&done=event.save');
    expect(saveEvent).toHaveBeenCalledTimes(1);
    const wider = await post(EventPage, path, { event: ID }, { ...save, visibility: 'public' });
    expect(asks(wider)).toBe(true);
    expect(saveEvent).toHaveBeenCalledTimes(1);
  });

  test('"Change it" on a stored one keeps the version the words were written on', async () => {
    const path = `/admin/events/${ID}`;
    const save = typed({ action: 'event.save', expected: '3', visibility: 'public' });
    const question = asked(await post(EventPage, path, { event: ID }, save));
    const back = await post(EventPage, path, { event: ID }, question.answer('no'));
    expect(saveEvent).not.toHaveBeenCalled();
    const form = back.body.slice(back.body.indexOf('<form method="post"'));
    expect(attribute(/<input[^>]*name="expected"[^>]*>/.exec(form)?.[0] ?? '', 'value')).toBe('3');
    expect(back.body).toContain('Evening in livada veche');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------------------------------------

describe('a material', () => {
  const typed = (over: Record<string, string> = {}): Record<string, string> => ({
    kind: 'planning',
    'title.en': 'How to reach Livada Veche',
    'title.ro': '',
    'title.es': '',
    'description.en': '',
    'description.ro': '',
    'description.es': '',
    ...over,
  });

  test('that names a secret village asks first, and is created at one press', async () => {
    vi.mocked(createResource).mockResolvedValue({ id: ID } as never);
    const first = await post(NewResource, '/admin/resources/new', {}, typed());
    expect(createResource).not.toHaveBeenCalled();
    const question = asked(first);
    expect(question.text).toContain(t('secretWords.title.place', { names: 'Livada Veche' }));
    expect(question.text).toContain(t('secretWords.readers.people'));
    const back = await post(NewResource, '/admin/resources/new', {}, question.answer('no'));
    expect(createResource).not.toHaveBeenCalled();
    expect(back.body).toContain('value="How to reach Livada Veche"');
    const done = await post(NewResource, '/admin/resources/new', {}, question.answer('yes'));
    expect(done.seeOther).toBe(`/materials/${ID}?done=create`);
  });

  test('is asked about when its words are changed, and not for what they said before', async () => {
    const stored = {
      id: ID,
      kind: 'planning',
      title: { en: 'Packing list' },
      description: null,
      position: 1,
      access: 'public',
      offline: false,
      version: 2,
      publishedAt: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      seasons: [],
      items: [],
    };
    vi.mocked(getResource).mockResolvedValue(stored as never);
    const path = `/admin/resources/${ID}`;
    const save = { ...typed(), action: 'save', expected: '2' };
    const first = await post(ResourcePage, path, { resource: ID }, save);
    expect(updateResource).not.toHaveBeenCalled();
    const question = asked(first);
    expect(question.text).toContain(t('secretWords.readers.public'));
    const back = await post(ResourcePage, path, { resource: ID }, question.answer('no'));
    expect(asks(back)).toBe(false);
    expect(back.body).toContain('value="How to reach Livada Veche"');
    expect(updateResource).not.toHaveBeenCalled();
    const done = await post(ResourcePage, path, { resource: ID }, question.answer('yes'));
    expect(done.seeOther).toBe(`/materials/${ID}?done=save`);

    vi.mocked(getResource).mockResolvedValue({
      ...stored,
      title: { en: 'The road to Livada Veche' },
    } as never);
    const again = await post(ResourcePage, path, { resource: ID }, save);
    expect(again.seeOther).toBe(`/materials/${ID}?done=save`);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Announcements and surveys, which ask before they reach anybody
// ---------------------------------------------------------------------------------------------------------

describe('an announcement', () => {
  const PATH = `/admin/seasons/${SEASON}/announcements`;

  beforeEach(() => {
    vi.mocked(loadCompose).mockImplementation((_pool, _actor, { posted }) =>
      Promise.resolve({ ...NEW_PAGE, ...(posted === undefined ? {} : { written: posted }) }),
    );
    vi.mocked(announcementReach).mockResolvedValue({ email: 3, unreachable: 0, after: '' });
    vi.mocked(writeAnnouncement).mockResolvedValue({ id: 'new', emailed: 0, unreachable: 0 });
  });
  const words = (body: string): Record<string, string> => ({
    action: 'write',
    whom: 'season',
    how: 'app',
    language: 'en',
    'subject.en': 'Bring boots',
    'subject.ro': '',
    'subject.es': '',
    'body.en': body,
    'body.ro': '',
    'body.es': '',
  });

  test('says in its question what it names, and its way back is to change it', async () => {
    const question = asked(
      await post(
        Announcements,
        PATH,
        { season: SEASON },
        words('The road to Livada Veche is wet.'),
      ),
    );
    expect(question.text).toContain(`${t('secretWords.title.place', { names: 'Livada Veche' })}.`);
    expect(question.buttons).toEqual([
      t('message.sendTo.few', { count: '3' }),
      t('secretWords.change'),
    ]);
    expect(askedFor).toEqual([SEASON]);
    await post(Announcements, PATH, { season: SEASON }, question.answer('yes'));
    expect(writeAnnouncement).toHaveBeenCalledTimes(1);
  });

  test('that names nothing asks what it asked before', async () => {
    const question = asked(
      await post(Announcements, PATH, { season: SEASON }, words('Wet roads.')),
    );
    expect(question.text).not.toContain('secret');
    expect(question.buttons).toEqual([
      t('message.sendTo.few', { count: '3' }),
      t('campaign.send.no'),
    ]);
  });
});

describe('a survey', () => {
  const PATH = `/admin/surveys/${ID}`;
  const TEAM = '5eed0124-0000-4000-8000-0000000000c1';
  const survey = {
    id: ID,
    season: SEASON,
    seasonSlug: 'example-summer',
    seasonName: { en: 'Example Summer' },
    seasonState: 'preparation',
    timeZone: 'UTC',
    startsOn: null,
    endsOn: null,
    title: { en: 'Example check' },
    intro: {},
    audience: { statuses: [], teams: [], regions: [], roles: [], people: [] },
    dailyNotes: false,
    closesOn: '2027-08-01',
    state: 'draft',
    remindedAt: null,
    version: 2,
    ended: false,
    people: 0,
    sent: 0,
  } as unknown as Survey;
  const SEND = { action: 'survey.open', expected: '2' };

  beforeEach(() => {
    vi.mocked(getSurvey).mockResolvedValue(survey);
    vi.mocked(readTeams).mockResolvedValue([
      { id: TEAM, name: 'Example Village', out: false },
      { id: ID, name: 'Example Hill', out: true },
    ]);
    vi.mocked(readPeople).mockResolvedValue([]);
    vi.mocked(readAudienceMembers).mockResolvedValue([
      {
        person: ID,
        givenName: 'Ana',
        familyName: 'Example',
        team: null,
        teamName: null,
        placed: false,
        reachable: true,
      },
    ]);
    vi.mocked(listSurveys).mockResolvedValue([survey]);
    // The questions a draft would ask are the season's (components/surveys/asking.ts).
    vi.mocked(loadQuestions).mockResolvedValue({
      draft: null,
      changed: false,
      current: {
        id: ID,
        version: 1,
        definition: {
          questions: [
            { key: 'road', type: 'short_text', label: { en: 'How was the road to Livada Veche?' } },
          ],
        },
      },
    } as never);
  });

  test('says before it is sent that one of its questions names a secret village', async () => {
    const question = asked(await post(SurveyPage, PATH, { survey: ID }, SEND));
    expect(question.text).toContain(t('secretWords.title.place', { names: 'Livada Veche' }));
    // Its way back is to change it, a link to the page of the survey.
    expect(question.text).toContain(t('secretWords.change'));
    expect(askedFor).toEqual([SEASON]);
  });

  test('asks nothing about names once the teams are out', async () => {
    names = [];
    const question = asked(await post(SurveyPage, PATH, { survey: ID }, SEND));
    expect(question.text).toContain(t('survey.confirm.open'));
    expect(question.text).toContain(t('panel.question.no'));
    expect(question.text).not.toContain('secret');
  });

  test('for a secret team is refused with its reason before it asks, and the sheet of its people marks that team', async () => {
    vi.mocked(refuseSecretTeams).mockRejectedValue(new SurveyError('secret_team', ['teams']));
    const drawn = await post(SurveyPage, PATH, { survey: ID }, SEND);
    expect(drawn.status).toBe(409);
    expect(openSurvey).not.toHaveBeenCalled();
    expect(plain(drawn.body)).toContain(t('survey.refused.secret_team'));
    expect(plain(drawn.body)).not.toContain(t('survey.confirm.open'));
    expect(plain(drawn.body)).toContain(t('secretWords.marked', { name: 'Example Village' }));
    expect(plain(drawn.body)).not.toContain(t('secretWords.marked', { name: 'Example Hill' }));
  });
});

// ---------------------------------------------------------------------------------------------------------
// The tasks of a secret team, for whoever may not read who is in it
// ---------------------------------------------------------------------------------------------------------

describe('a task of a team whose people are a secret to the reader', () => {
  const task = {
    id: ID,
    team: ID,
    teamName: 'Example Village',
    title: 'Pack the tents',
    description: null,
    state: 'todo',
    dueOn: null,
    overdue: false,
    dueToday: false,
    version: 1,
    checks: { done: 0, all: 0 },
    items: [],
    assignees: [],
    attachmentFile: null,
    mine: false,
    namesPeople: false,
    seasonState: 'preparation',
  };
  const draw = async (component: unknown, over: object = {}): Promise<string> => {
    const container = await AstroContainer.create();
    return plain(
      await container.renderToString(component as never, {
        props: { task: { ...task, ...over }, locale: 'en', id: 'row', fileHref: '/file' },
      }),
    );
  };

  test('says so on its page, and its row says nothing of who has it', async () => {
    const page = await draw(TaskView);
    expect(page).toContain(t('tasks.people.secret'));
    expect(page).not.toContain(t('tasks.nobody'));
    const row = await draw(TaskRow);
    expect(row).not.toContain(t('tasks.board.nobody'));
    expect(row).not.toContain(t('tasks.nobody'));
  });

  test('says that nobody has it once the reader may know', async () => {
    expect(await draw(TaskView, { namesPeople: true })).toContain(t('tasks.nobody'));
    expect(await draw(TaskRow, { namesPeople: true })).toContain(t('tasks.board.nobody'));
  });
});
