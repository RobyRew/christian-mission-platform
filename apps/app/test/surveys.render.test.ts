// Surveys, a view of Messages (docs/slices/P1-22.md, 3.7; docs/slices/P1-23.md, sections 4 and 10), drawn with the
// container API and stand-ins of what the pages read: the list beside one survey, whose page follows its state; the
// sheets it is changed in; the addresses it had before, which lead on at a GET and take the posts; and the page of
// whoever answers. Each page is drawn as the server sends it, so what a test reads needs no script. Every name is
// invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';
import { SurveyError } from '@platform/season/surveys/errors';

import * as actions from '../src/components/surveys/actions.ts';
import type * as ActionsModule from '../src/components/surveys/actions.ts';
import { loadOwnSurvey, loadSurvey, loadSurveys } from '../src/components/surveys/load.ts';
import OldList from '../src/pages/admin/surveys/index.astro';
import OldSurvey from '../src/pages/admin/surveys/[survey]/index.astro';
import OldQuestions from '../src/pages/admin/surveys/[survey]/questions.astro';
import OldAnswer from '../src/pages/admin/surveys/[survey]/responses/[assignment].astro';
import OldAnswers from '../src/pages/admin/surveys/[survey]/responses/index.astro';
import OldResults from '../src/pages/admin/surveys/[survey]/results.astro';
import List from '../src/pages/messages/surveys/index.astro';
import Survey from '../src/pages/messages/surveys/[survey].astro';
import Own from '../src/pages/surveys/[survey].astro';
import type * as WaitingModule from '../src/panel/waiting.ts';
import type * as PersonModule from '../src/portal/person.ts';
import { ownScripts } from './support/scripts.ts';
import {
  DIRECTOR,
  GOER,
  LAST_YEAR,
  personOf,
  shellLocals,
  THIS_YEAR,
} from './support/shell-world.ts';
import {
  ANSWERED,
  CLOSED,
  DEFINITION,
  DRAFT,
  draftPage,
  EARLIER,
  HARBOUR,
  LANTERN,
  LAST_SUMMER,
  NOW,
  OPEN,
  OTHERS,
  ownPage,
  RESPONDENTS,
  RESPONSES,
  resultsOf,
  sentPage,
  SURVEY,
} from './support/surveys-world.ts';

vi.mock('../src/panel/waiting.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WaitingModule>();
  return { ...original, readWaits: () => Promise.resolve(undefined) };
});
vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PersonModule>();
  return {
    ...original,
    portalPerson: ({ access }: App.Locals) =>
      Promise.resolve(personOf(access.actor?.person === GOER_ID ? GOER : DIRECTOR)),
  };
});
vi.mock('../src/components/surveys/load.ts', async (importOriginal) => {
  const original: object = await importOriginal();
  return { ...original, loadOwnSurvey: vi.fn(), loadSurvey: vi.fn(), loadSurveys: vi.fn() };
});
vi.mock('../src/components/surveys/actions.ts', async (importOriginal) => {
  const original: object = await importOriginal();
  return {
    ...original,
    performOwnSurveyAction: vi.fn(),
    performSurveyAction: vi.fn(),
    performSurveysAction: vi.fn(),
  };
});
const GOER_ID = shellLocals(GOER).access.person;
const t = translator('en');
const HERE = `/messages/surveys/${SURVEY}`;
const POSTS = `/admin/surveys/${SURVEY}`;

type Page = Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToResponse']>[0];
interface Drawn {
  status: number;
  body: string;
  seeOther: string | undefined;
}

async function draw(
  page: Page,
  path: string,
  {
    who = DIRECTOR,
    params = { survey: SURVEY },
    form,
  }: {
    who?: typeof DIRECTOR;
    params?: Record<string, string>;
    form?: Record<string, string>;
  } = {},
): Promise<Drawn> {
  const locals = shellLocals(who);
  const url = new URL(path, 'https://app.example.org');
  const text = new URLSearchParams(form).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    request:
      form === undefined
        ? new Request(url, { headers: { 'accept-language': 'en' } })
        : new Request(url, {
            method: 'POST',
            headers: {
              'accept-language': 'en',
              'content-type': 'application/x-www-form-urlencoded',
              'content-length': String(Buffer.byteLength(text)),
              origin: url.origin,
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
const words = (markup: string): string =>
  decoded(markup.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
const hrefs = (markup: string): string[] =>
  [...markup.matchAll(/\shref="([^"]*)"/g)].map(([, href]) => decoded(href ?? ''));
/** The part of a page between two marks, or a failure that names the first. */
function between(body: string, start: string | RegExp, end: string): string {
  const from = typeof start === 'string' ? body.indexOf(start) : body.search(start);
  if (from < 0) throw new Error(`The page has no ${String(start)}`);
  const to = body.indexOf(end, from);
  return body.slice(from, to < 0 ? undefined : to);
}
/** The open sheet of a page: a dialog the server drew open. */
const sheet = (body: string): string => between(body, /<dialog\b[^>]*\sopen\b/, '</dialog>');
const hasSheet = (body: string): boolean => /<dialog\b[^>]*\sopen\b/.test(body);
const strip = (body: string): string => between(body, /<form\b[^>]*class="pk-strip/, '</form>');
/** What a browser would send of a drawn form: its hidden fields, and the radio or the box that is ticked. */
const sentBy = (form: string): Record<string, string> =>
  Object.fromEntries(
    [...form.matchAll(/<input\b[^>]*>/g)].flatMap(([input]) => {
      const name = /\sname="([^"]*)"/.exec(input)?.[1];
      const sent = input.includes('type="hidden"') || /\schecked\b/.test(input);
      return name === undefined || !sent
        ? []
        : [[name, decoded(/\svalue="([^"]*)"/.exec(input)?.[1] ?? '')]];
    }),
  );
const rows = (body: string): string => between(body, 'class="sv-rows"', '</ul>');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.clearAllMocks();
  vi.mocked(loadSurveys).mockResolvedValue({
    surveys: [OPEN, ...OTHERS],
    seasons: [{ id: PLACES.seasonA, name: THIS_YEAR.name }],
  });
  vi.mocked(loadSurvey).mockResolvedValue(sentPage(OPEN));
  vi.mocked(loadOwnSurvey).mockResolvedValue(ownPage());
});
afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------------------------------------

describe('the surveys, a view of Messages', () => {
  test("holds the season's own, and every season's with the season beside each", async () => {
    const own = await draw(List, '/messages/surveys', { params: {} });
    expect(own.status).toBe(200);
    expect(words(rows(own.body))).toMatch(
      /Before the camp until 20 June 2 of 5 answered The spring meeting Closed 2 of 5 answered$/,
    );
    const every = rows((await draw(List, '/messages/surveys?seasons=every', { params: {} })).body);
    expect(words(every)).toContain('Leader evaluation Closed 2 of 5 answered Example Camps 2026');
    // The link of a row keeps every season's list beside the survey it opens.
    expect(hrefs(every)).toContain(`/messages/surveys/${LAST_SUMMER}?seasons=every`);
  });

  test('is of the season the address names, and its links and its form keep it', async () => {
    const path = `/messages/surveys?season=${LAST_YEAR.id}`;
    const { body } = await draw(List, `${path}&add=survey`, { params: {} });
    expect(words(rows(body))).toMatch(/Leader evaluation Closed 2 of 5 answered$/);
    expect(rows(body)).not.toContain('Before the camp');
    expect(sheet(body)).toContain(`action="/admin/surveys?season=${LAST_YEAR.id}"`);
    expect(hrefs(sheet(body))).toContain(path);
  });

  test('offers the seasons only where another season holds a survey', async () => {
    expect((await draw(List, '/messages/surveys', { params: {} })).body).toContain('in-chips');
    vi.mocked(loadSurveys).mockResolvedValue({ surveys: [OPEN], seasons: [] });
    expect((await draw(List, '/messages/surveys', { params: {} })).body).not.toContain('in-chips');
  });

  test('reads nobody and nothing said: the survey that takes answers is one press away', async () => {
    const { body } = await draw(List, '/messages/surveys', { params: {} });
    expect(loadSurvey).not.toHaveBeenCalled();
    const none = between(body, 'class="in-none"', '</main>');
    expect(words(none)).toContain('Before the camp');
    expect(hrefs(none)).toContain(HERE);
    expect(body).not.toContain('Clara');
  });

  test('makes a new one in a sheet over it, for whoever may make one', async () => {
    const link = '/messages/surveys?add=survey#survey-new';
    expect(hrefs((await draw(List, '/messages/surveys', { params: {} })).body)).toContain(link);
    const { body } = await draw(List, '/messages/surveys?add=survey', { params: {} });
    expect(sheet(body)).toContain('name="title"');
    expect(sheet(body)).toMatch(/<form method="post" action="\/admin\/surveys"/);
    expect(rows(body)).toContain('Before the camp');
    vi.mocked(loadSurveys).mockResolvedValue({ surveys: [OPEN], seasons: [] });
    const reader = await draw(List, '/messages/surveys?add=survey', { params: {} });
    expect(hasSheet(reader.body)).toBe(false);
    expect(hrefs(reader.body)).not.toContain(link);
  });

  test('what its form sends is a post the list takes', async () => {
    const { body } = await draw(List, '/messages/surveys?add=survey', { params: {} });
    const form = between(sheet(body), '<form', '</form>');
    const { performSurveysAction } = await vi.importActual<typeof ActionsModule>(
      '../src/components/surveys/actions.ts',
    );
    // The database is the next to answer: a form that names no action is refused before it is asked.
    const client = { query: vi.fn().mockRejectedValue(new Error('the database was asked')) };
    const sent = new URLSearchParams({ ...sentBy(form), title: 'A new one' });
    await expect(performSurveysAction(client, sent, GOER_ID ?? '')).rejects.toThrow(
      'the database was asked',
    );
    expect(sent.get('season')).toBe(PLACES.seasonA);
    expect(sent.get('starter')).toBe('leader');
  });

  test('a new one that is refused comes back in its sheet over the list, with what was typed', async () => {
    vi.mocked(actions.performSurveysAction).mockRejectedValue(
      new SurveyError('invalid', ['title.en']),
    );
    const form = { action: 'survey.create', title: 'A "title"', starter: 'blank' };
    const { status, body } = await draw(OldList, '/admin/surveys', { params: {}, form });
    expect(status).toBe(422);
    expect(decoded(sheet(body))).toContain('value="A "title""');
    expect(sheet(body)).toMatch(/value="blank"[^>]*checked/);
    expect(rows(body)).toContain('Before the camp');
  });
});

// ---------------------------------------------------------------------------------------------------------
// The addresses of before
// ---------------------------------------------------------------------------------------------------------

describe('an address the surveys had before', () => {
  test.each([
    ['the list', OldList, '/admin/surveys', {}, '/messages/surveys'],
    [
      'the form of a new one',
      OldList,
      '/admin/surveys?add=survey',
      {},
      '/messages/surveys?add=survey#survey-new',
    ],
    ['a survey', OldSurvey, `${POSTS}?lang=ro`, {}, `${HERE}?lang=ro`],
    [
      'its questions, with the one that was open',
      OldQuestions,
      `${POSTS}/questions?question=qready00001`,
      {},
      `${HERE}?question=qready00001#questions`,
    ],
    ['its results', OldResults, `${POSTS}/results`, {}, `${HERE}?said=yes#answers`],
    [
      'the results of a team',
      OldResults,
      `${POSTS}/results?team=${LANTERN}`,
      {},
      `${HERE}?said=yes&team=${LANTERN}#answers`,
    ],
    [
      'the people it was sent to',
      OldAnswers,
      `${POSTS}/responses`,
      {},
      `${HERE}?asked=all#answers`,
    ],
    [
      'the answers of one of them',
      OldAnswer,
      `${POSTS}/responses/${ANSWERED.ANA.assignment}`,
      { assignment: ANSWERED.ANA.assignment },
      `${HERE}?answer=${ANSWERED.ANA.assignment}`,
    ],
  ])('leads on in one step: %s', async (_name, page, path, params, to) => {
    const drawn = await draw(page, path, { params: { survey: SURVEY, ...params } });
    expect(drawn.seeOther).toBe(to);
    // The page there is the one that reads: a survey is not read twice, and not recorded twice.
    expect(loadSurvey).not.toHaveBeenCalled();
  });

  test.each([
    ['a survey', OldSurvey, ''],
    ['its questions', OldQuestions, '/questions'],
    ['its results', OldResults, '/results'],
    ['the people it was sent to', OldAnswers, '/responses'],
  ])('is a 404 where it names no id, and leads nowhere: %s', async (_name, page, rest) => {
    const params = { survey: '//elsewhere.example.org' };
    const drawn = await draw(page, `/admin/surveys/not-an-id${rest}`, { params });
    expect(drawn.seeOther).toBeUndefined();
    expect(drawn.status).toBe(404);
  });

  test('a survey that is not there, and one the reader does not reach, are the same 404', async () => {
    vi.mocked(loadSurvey).mockRejectedValue(new SurveyError('not_found'));
    const missing = await draw(Survey, HERE);
    expect(missing.status).toBe(404);
    expect(words(missing.body)).toContain(t('survey.page.missing'));
    const wrong = await draw(Survey, '/messages/surveys/nothing', {
      params: { survey: 'nothing' },
    });
    expect(wrong.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------
// One survey, one page for each state
// ---------------------------------------------------------------------------------------------------------

describe('a draft', () => {
  beforeEach(() => {
    vi.mocked(loadSurveys).mockResolvedValue({ surveys: [DRAFT, ...OTHERS], seasons: [] });
    vi.mocked(loadSurvey).mockResolvedValue(draftPage());
  });

  test('says what it is, whom it asks and what it asks, each with its way to change it', async () => {
    const { body } = await draw(Survey, HERE);
    const text = words(body);
    expect(text).toContain(t('survey.about.draft'));
    expect(text).toContain('Everyone accepted, 5 people');
    expect(text).toContain('How ready do you feel? From 1 to 5');
    for (const part of ['words', 'who', 'day']) {
      expect(hrefs(body)).toContain(`${HERE}?change=${part}`);
    }
    expect(hrefs(body)).toContain(`${HERE}?question=qneed000001`);
    // Nobody was asked yet, so nothing is counted and there is no file.
    expect(hrefs(body).join()).not.toContain('/export');
  });

  test('is sent by the one orange button, which says to how many, and says what is missing', async () => {
    const { body } = await draw(Survey, HERE);
    expect(strip(body)).toContain(`action="${POSTS}"`);
    expect(strip(body)).toMatch(/name="action" value="survey.open"/);
    expect(words(strip(body))).toContain('Send to 5 people');
    expect(words(strip(body))).toContain('question 2 is not in Spanish');
    vi.mocked(loadSurvey).mockResolvedValue(draftPage({ closesOn: null }));
    expect(words(strip((await draw(Survey, HERE)).body))).toContain(t('survey.strip.noDay'));
  });

  test.each([
    ['words', ['title.en', 'intro.ro']],
    ['who', ['statuses', 'roles']],
    ['day', ['closesOn']],
  ])('is changed one part at a time, in a sheet over the page: %s', async (part, fields) => {
    const { body } = await draw(Survey, `${HERE}?change=${part}`);
    const over = sheet(body);
    expect(over).toContain('name="action" value="survey.save"');
    expect(over).toContain(`name="part" value="${part}"`);
    expect(over).toContain('name="expected" value="3"');
    for (const field of fields) expect(over).toContain(`name="${field}"`);
    // The page stays under the sheet, and the way back of the sheet is its address.
    expect(body).toContain('id="questions"');
    expect(hrefs(over)).toContain(HERE);
  });

  test('takes a note for each day at one press', async () => {
    const { body } = await draw(Survey, HERE);
    const form = between(
      body,
      /<form\b(?:(?!<\/form>)[\s\S])*?name="part" value="notes"/,
      '</form>',
    );
    expect(form).toContain('name="dailyNotes" value="yes"');
    vi.mocked(loadSurvey).mockResolvedValue(draftPage({ dailyNotes: true }));
    expect((await draw(Survey, HERE)).body).toContain('name="dailyNotes" value="no"');
  });

  test('is seen as those who answer it see it, and nothing there can be sent', async () => {
    const over = sheet((await draw(Survey, `${HERE}?see=en`)).body);
    expect(words(over)).toContain('Three short questions.');
    expect(words(over)).toContain('How ready do you feel?');
    expect(over).not.toMatch(/<form\b[^>]*method="post"/);
    expect(over).not.toContain('value="response.send"');
  });

  test('a question is changed in its sheet, which posts to the questions of the survey', async () => {
    const over = sheet((await draw(Survey, `${HERE}?question=qneed000001`)).body);
    expect(over).toContain(`action="${POSTS}/questions"`);
    const forms = [...over.matchAll(/<form\b[\s\S]*?<\/form>/g)].map(([form]) => sentBy(form));
    expect(forms.map((form) => form['action'])).toEqual(['update', 'move', 'move', 'remove']);
    for (const form of forms) expect(form).toMatchObject({ key: 'qneed000001' });
    // A question that is not there opens nothing.
    expect(hasSheet((await draw(Survey, `${HERE}?question=constructor`)).body)).toBe(false);
  });

  test('a new question begins with its type, and no survey asks for a file', async () => {
    const types = sheet((await draw(Survey, `${HERE}?add=any`)).body);
    expect(hrefs(types)).toContain(`${HERE}?add=yes_no`);
    expect(hrefs(types)).not.toContain(`${HERE}?add=file`);
    expect(types).not.toContain('<form');
    const form = between(
      sheet((await draw(Survey, `${HERE}?add=yes_no`)).body),
      '<form',
      '</form>',
    );
    expect(form).toContain(`action="${POSTS}/questions?add=any"`);
    expect(sentBy(form)).toMatchObject({ action: 'add', type: 'yes_no' });
    // An address that names a file is asked for its type.
    const file = sheet((await draw(Survey, `${HERE}?add=file`)).body);
    expect(file).not.toContain('<form');
    expect(hrefs(file)).toContain(`${HERE}?add=yes_no`);
  });

  test('of an archived season is read and offers no change', async () => {
    vi.mocked(loadSurvey).mockResolvedValue(draftPage({ seasonState: 'archived' }));
    expect(hasSheet((await draw(Survey, `${HERE}?change=words`)).body)).toBe(false);
    const { body } = await draw(Survey, HERE);
    expect(body).not.toContain('pk-strip');
    expect(hrefs(body).join()).not.toContain('change=');
    expect(body).not.toContain('value="survey.save"');
    expect(body).not.toContain('value="survey.remove"');
  });

  test('asks before it is sent, and the answer carries the questions that were seen', async () => {
    vi.mocked(actions.performSurveyAction).mockResolvedValue({ confirm: 'open' });
    const form = { action: 'survey.open', expected: '3' };
    const { status, body, seeOther } = await draw(OldSurvey, POSTS, { form });
    expect(status).toBe(200);
    expect(seeOther).toBeUndefined();
    const over = sheet(body);
    expect(words(over)).toContain(t('survey.confirm.open'));
    expect(words(over)).toContain(t('survey.confirm.openText', { people: '5', emailed: '4' }));
    expect(over).toContain('name="action" value="survey.open"');
    expect(over).toContain('name="questions" value="draft-of-an-example:1"');
  });

  test.each([
    ['no_audience', [], 'name="statuses"'],
    ['secret_team', ['teams'], 'name="statuses"'],
    ['invalid', ['closesOn'], 'name="closesOn"'],
  ] as const)(
    'that cannot be sent opens the sheet that sets what it lacks: %s',
    async (code, fields, field) => {
      vi.mocked(actions.performSurveyAction).mockRejectedValue(new SurveyError(code, [...fields]));
      const form = { action: 'survey.open', expected: '3' };
      const { status, body } = await draw(OldSurvey, POSTS, { form });
      expect(status).toBeGreaterThanOrEqual(400);
      expect(sheet(body)).toContain(field);
      expect(sheet(body)).toContain('name="action" value="survey.save"');
    },
  );

  test('a part that is refused keeps its sheet and what was typed', async () => {
    vi.mocked(actions.performSurveyAction).mockRejectedValue(
      new SurveyError('invalid', ['title.en']),
    );
    const form = {
      action: 'survey.save',
      part: 'words',
      expected: '3',
      'title.en': '',
      'intro.en': 'Typed & kept',
    };
    const { status, body } = await draw(OldSurvey, POSTS, { form });
    expect(status).toBe(422);
    expect(sheet(body)).toContain('Typed &amp; kept');
    expect(hrefs(sheet(body))).toContain('#title-en');
  });

  test('after a post leads back to its own page, with the list it was opened from', async () => {
    vi.mocked(actions.performSurveyAction).mockResolvedValue({
      path: HERE,
      done: 'open',
      counts: { people: 5, emailed: 4 },
    });
    const form = { action: 'survey.open', expected: '3', confirm: 'yes' };
    const { seeOther } = await draw(OldSurvey, `${POSTS}?seasons=every`, { form });
    expect(seeOther).toBe(`${HERE}?seasons=every&done=open&people=5&emailed=4`);
  });

  test('says what was done only where it can have been: an address tells no draft that it was sent', async () => {
    const said = async (query: string): Promise<string> => {
      const { body } = await draw(Survey, `${HERE}?${query}`);
      return body.includes('pk-done') ? words(between(body, 'class="pk-done', '</p>')) : '';
    };
    vi.mocked(loadSurvey).mockResolvedValue(draftPage());
    expect(await said('done=save')).toContain(t('survey.done.save'));
    expect(await said('done=move')).toContain(t('questions.done.move'));
    for (const other of ['open&people=41&emailed=41', 'close', 'remind', 'response.send']) {
      expect(await said(`done=${other}`), other).toBe('');
    }
    vi.mocked(loadSurvey).mockResolvedValue(sentPage(OPEN));
    expect(await said('done=open&people=5&emailed=4')).toContain(
      t('survey.done.sentCounts', { people: '5', emailed: '4' }),
    );
    // Only what writes to people counts them.
    expect(await said('done=extend&people=5&emailed=4')).not.toContain('5');
    for (const other of ['save', 'close', 'remove', 'response.send']) {
      expect(await said(`done=${other}`), other).toBe('');
    }
  });
});

describe('a survey that takes answers', () => {
  test('counts them, names who is missing with how far each is, and reads nothing said', async () => {
    const { body } = await draw(Survey, HERE);
    expect(vi.mocked(loadSurvey).mock.calls[0]?.[3]).toMatchObject({ said: false });
    const answers = words(between(body, 'id="answers"', 'pk-strip'));
    expect(answers).toContain('2 of 5 have answered');
    expect(answers).toContain('3 have not See all 5');
    expect(answers).toContain(
      `Clara Example ${t('survey.person.beganReminded', { day: '7 June' })}`,
    );
    expect(answers).toContain(`Dan Example ${t('survey.person.asked', { day: '1 June' })}`);
    expect(answers).toContain(`Eva Example ${t('survey.person.unasked')}`);
    expect(answers).not.toContain('Ana Example');
    expect(body).not.toContain('Where do we sleep?');
    expect(hrefs(body)).toContain(`${HERE}?said=yes#said`);
  });

  test('shows what was said so far when it is asked for, and offers to hide it', async () => {
    vi.mocked(loadSurvey).mockResolvedValue(sentPage(OPEN, { results: resultsOf(OPEN) }));
    const { body } = await draw(Survey, `${HERE}?said=yes`);
    expect(vi.mocked(loadSurvey).mock.calls[0]?.[3]).toMatchObject({ said: true });
    const said = between(body, 'id="said"', 'pk-strip');
    expect(words(said)).toContain('Where do we sleep? Ana Example');
    expect(hrefs(said)).toContain(HERE);
    expect(hrefs(said)).toContain(`${HERE}?said=yes&answer=${ANSWERED.ANA.assignment}`);
  });

  test('reminds those who were written to and have not answered, and no other', async () => {
    const { body } = await draw(Survey, HERE);
    // Three have not answered; no email reaches one of them.
    expect(words(strip(body))).toContain('Remind 2 people');
    expect(strip(body)).toMatch(/name="action" value="survey.remind"/);
    expect(words(strip(body))).toContain('last reminded on 7 June');
  });

  test('stands still for twenty hours after a reminder, and says until when', async () => {
    const reminded = { ...OPEN, remindedAt: new Date('2027-06-08T14:30:00Z') };
    vi.mocked(loadSurvey).mockResolvedValue(sentPage(reminded));
    const waits = strip((await draw(Survey, HERE)).body);
    expect(waits).not.toContain('value="survey.remind"');
    expect(waits).toMatch(/<button\b[^>]*disabled[^>]*>\s*<span>Remind 2 people/);
    vi.setSystemTime(new Date('2027-06-09T10:31:00Z'));
    expect(strip((await draw(Survey, HERE)).body)).toContain('value="survey.remind"');
  });

  test('is closed once nobody is left to remind, or its last day has passed', async () => {
    const all = RESPONDENTS.map((each) => ({ ...each, state: 'sent' as const, sentAt: NOW }));
    vi.mocked(loadSurvey).mockResolvedValue(sentPage({ ...OPEN, sent: 5 }, { respondents: all }));
    expect(strip((await draw(Survey, HERE)).body)).toContain('value="survey.close"');
    const ended = { ...OPEN, ended: true };
    vi.mocked(loadSurvey).mockResolvedValue(sentPage(ended, { results: resultsOf(ended) }));
    const { body } = await draw(Survey, HERE);
    expect(strip(body)).toContain('value="survey.close"');
    expect(hrefs(strip(body))).toContain(`${HERE}?change=day`);
  });

  test('leads to everybody it was sent to when nobody is missing too', async () => {
    const all = RESPONDENTS.map((each) => ({ ...each, state: 'sent' as const, sentAt: NOW }));
    vi.mocked(loadSurvey).mockResolvedValue(sentPage({ ...OPEN, sent: 5 }, { respondents: all }));
    const answers = between((await draw(Survey, HERE)).body, 'id="answers"', 'pk-strip');
    expect(words(answers)).toContain('5 of 5 have answered See all 5');
    expect(hrefs(answers)).toContain(`${HERE}?asked=all`);
  });

  test('its last day is moved in a sheet, which posts `survey.extend`', async () => {
    const over = sheet((await draw(Survey, `${HERE}?change=day`)).body);
    expect(over).toContain('name="action" value="survey.extend"');
    expect(over).toContain('value="2027-06-20"');
    // Its words and its people are what they were when it was sent.
    expect(hasSheet((await draw(Survey, `${HERE}?change=words`)).body)).toBe(false);
  });

  test('everybody it was sent to stands in one sheet, and only a row with answers leads on', async () => {
    const over = sheet((await draw(Survey, `${HERE}?asked=all`)).body);
    expect(words(over)).toContain('Not yet, 3');
    expect(words(over)).toContain('Answered, 2');
    const answers = hrefs(over).filter((href) => href.includes('answer='));
    expect(answers).toEqual([
      `${HERE}?answer=${ANSWERED.ANA.assignment}`,
      `${HERE}?answer=${ANSWERED.BOGDAN.assignment}`,
    ]);
  });

  test('a team that is a secret is said of nobody by its name', async () => {
    const placed = RESPONDENTS.map((each) => ({
      ...each,
      team: null,
      teamName: null,
      placed: true,
    }));
    vi.mocked(loadSurvey).mockResolvedValue(sentPage(OPEN, { respondents: placed }));
    const over = words(sheet((await draw(Survey, `${HERE}?asked=all`)).body));
    expect(over).toContain(t('survey.page.placed'));
    expect(over).not.toContain('Team Lantern');
    expect(over).not.toContain(t('survey.page.noTeam'));
  });
});

describe('a closed survey', () => {
  beforeEach(() => {
    vi.mocked(loadSurveys).mockResolvedValue({ surveys: [CLOSED, ...OTHERS], seasons: [] });
    vi.mocked(loadSurvey).mockResolvedValue(sentPage(CLOSED, { results: resultsOf(CLOSED) }));
  });

  test('is its results: each question in the order asked, with its figures', async () => {
    const { body } = await draw(Survey, HERE);
    const said = words(between(body, 'id="answers"', '</main>'));
    expect(said).toContain('2 of 5 answered');
    const places = DEFINITION.questions.map((question, index) =>
      said.indexOf(`${String(index + 1)}. ${question.label.en}`),
    );
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((one, other) => one - other));
    expect(said).toContain('On average 2.5 of 5');
    // It takes no reminder, no day and no change.
    expect(body).not.toContain('pk-strip');
    expect(hasSheet((await draw(Survey, `${HERE}?change=day`)).body)).toBe(false);
  });

  test('sets the teams side by side, and narrows to one of them', async () => {
    const { body } = await draw(Survey, HERE);
    expect(words(between(body, 'aria-labelledby="by-team"', '</section>'))).toContain(
      'Team Lantern 1 of 3 4.0 Team Harbour 1 of 2 1.0',
    );
    expect(hrefs(body)).toContain(`${HERE}?team=${HARBOUR}`);
    vi.mocked(loadSurvey).mockResolvedValue(
      sentPage(CLOSED, { results: resultsOf(CLOSED, HARBOUR) }),
    );
    const one = await draw(Survey, `${HERE}?team=${HARBOUR}`);
    expect(vi.mocked(loadSurvey).mock.lastCall?.[3]).toMatchObject({ team: HARBOUR });
    expect(words(between(one.body, 'id="answers"', '</main>'))).toContain('1 of 2 answered');
  });

  test('while every team is a secret has no choice of a team and no table of them', async () => {
    vi.mocked(loadSurvey).mockResolvedValue(
      sentPage(CLOSED, { results: { ...resultsOf(CLOSED), teams: [] } }),
    );
    const { body } = await draw(Survey, HERE);
    expect(body).not.toContain('survey-team');
    expect(body).not.toContain('by-team');
    expect(words(body)).toContain('On average 2.5 of 5');
  });

  test('what one person said opens over it, with their notes, and leads back to it', async () => {
    const [response] = RESPONSES;
    if (response === undefined) throw new Error('Ana answered');
    vi.mocked(loadSurvey).mockResolvedValue(
      sentPage(CLOSED, {
        results: resultsOf(CLOSED),
        answer: {
          survey: CLOSED,
          definition: DEFINITION,
          respondent: ANSWERED.ANA,
          response,
          own: false,
        },
      }),
    );
    const over = sheet((await draw(Survey, `${HERE}?answer=${ANSWERED.ANA.assignment}`)).body);
    expect(words(over)).toContain('Ana Example');
    expect(words(over)).toContain('How ready do you feel? 4 of 5');
    expect(words(over)).toContain('2 August We arrived at noon.');
    expect(hrefs(over)).toContain(HERE);
  });
});

test('the survey stands in its place in the list, with the one before and after it', async () => {
  const { body } = await draw(Survey, HERE);
  expect(words(body)).toContain('1 of 2');
  expect(hrefs(body)).toContain(`/messages/surveys/${EARLIER}`);
});

test('the list and a survey add no script of their own', async () => {
  expect(ownScripts((await draw(List, '/messages/surveys', { params: {} })).body)).toEqual([]);
  expect(ownScripts((await draw(Survey, HERE)).body)).toEqual([]);
});

// ---------------------------------------------------------------------------------------------------------
// The page where people answer
// ---------------------------------------------------------------------------------------------------------

describe('the page of whoever answers', () => {
  const PATH = `/surveys/${SURVEY}`;
  const open = (path = PATH, form?: Record<string, string>) =>
    draw(Own, path, { who: GOER, ...(form === undefined ? {} : { form }) });
  const DAYS = ['2027-08-02', '2027-08-03', '2027-08-04'];

  test('is one form with every question and two buttons, one of them orange', async () => {
    const { status, body } = await open();
    expect(status).toBe(200);
    const form = between(body, /<form\b[^>]*class="sv-own-form"/, '</form>');
    expect(form).toContain(`action="${PATH}"`);
    expect(form).toContain('name="q.qready00001"');
    expect(form).toContain('name="q.qask0000001"');
    expect(form).toMatch(/name="action" value="response.save"/);
    expect(form).toMatch(/name="action" value="response.send"/);
    expect(form.match(/rw-btn--primary/g)).toHaveLength(1);
    expect(words(body)).toContain('Three short questions.');
    expect(ownScripts(body)).toEqual([]);
  });

  test('names no team, no village and no leader', async () => {
    vi.mocked(loadOwnSurvey).mockResolvedValue(ownPage({ days: DAYS }));
    const own = words(between((await open()).body, 'class="sv-own"', '</main>'));
    expect(own).toContain('How ready do you feel?');
    for (const name of ['Example Village', 'Team Lantern', 'Team Harbour']) {
      expect(own).not.toContain(name);
    }
  });

  test('has a note for each day under the questions, and before them while the camp runs', async () => {
    vi.mocked(loadOwnSurvey).mockResolvedValue(
      ownPage({ days: DAYS, notes: { [DAYS[0] ?? '']: 'Rain.' } }),
    );
    const before = (await open()).body;
    expect(before.indexOf('name="q.qready00001"')).toBeLessThan(
      before.indexOf('name="day.2027-08-02"'),
    );
    expect(before).not.toMatch(/<details\b[^>]*sv-day[^>]*\sopen/);
    vi.setSystemTime(new Date('2027-08-03T15:00:00Z'));
    const during = (await open()).body;
    expect(during.indexOf('name="day.2027-08-02"')).toBeLessThan(
      during.indexOf('name="q.qready00001"'),
    );
    // The day that is today is the one that is open.
    const today = between(during, /<details\b[^>]*sv-day[^>]*\sopen/, '</details>');
    expect(today).toContain('name="day.2027-08-03"');
    expect(during.match(/<details\b[^>]*sv-day[^>]*\sopen/g)).toHaveLength(1);
  });

  test('a refused send says what is wrong at its head, each fault a link to its question, and keeps what was typed', async () => {
    vi.mocked(actions.performOwnSurveyAction).mockRejectedValue(
      new SurveyError('answers', [], [{ key: 'qready00001', code: 'required' }]),
    );
    const { status, body } = await open(PATH, {
      action: 'response.send',
      expected: '',
      'q.qask0000001': 'Typed & kept',
    });
    expect(status).toBe(422);
    const head = between(body, 'class="sv-refused"', '<form');
    expect(words(head)).toContain('How ready do you feel?');
    const [to = ''] = hrefs(head);
    expect(to).toMatch(/^#/);
    expect(body).toContain(`id="${to.slice(1)}"`);
    expect(body).toContain('Typed &amp; kept');
  });

  test('a post leads back to the survey, which says what was done', async () => {
    vi.mocked(actions.performOwnSurveyAction).mockResolvedValue({
      path: PATH,
      done: 'response.save',
    });
    const { seeOther } = await open(PATH, { action: 'response.save', expected: '' });
    expect(seeOther).toBe(`${PATH}?done=response.save`);
    vi.mocked(loadOwnSurvey).mockResolvedValue(ownPage({ state: 'draft', version: 1 }));
    expect(words((await open(`${PATH}?done=response.save`)).body)).toContain(
      t('survey.done.responseSave'),
    );
  });

  test('says that answers were sent, or saved, only when they are', async () => {
    const said = async (done: string): Promise<boolean> =>
      (await open(`${PATH}?done=${done}`)).body.includes('pk-done');
    // Nothing is saved yet.
    vi.mocked(loadOwnSurvey).mockResolvedValue(ownPage({ state: 'none', version: null }));
    expect(await said('response.save')).toBe(false);
    expect(await said('response.send')).toBe(false);
    vi.mocked(loadOwnSurvey).mockResolvedValue(ownPage({ state: 'draft', version: 2 }));
    expect(await said('response.save')).toBe(true);
    expect(await said('response.send')).toBe(false);
    vi.mocked(loadOwnSurvey).mockResolvedValue(ownPage({ state: 'sent', version: 3, sentAt: NOW }));
    expect(await said('response.send')).toBe(true);
    // What the office does is no line of this page.
    expect(await said('remove')).toBe(false);
  });

  test('what was typed when the survey had closed meanwhile is drawn, as not sent', async () => {
    vi.mocked(actions.performOwnSurveyAction).mockRejectedValue(new SurveyError('closed'));
    vi.mocked(loadOwnSurvey).mockResolvedValue(
      ownPage({ state: 'draft', open: false, answers: { qask0000001: 'Saved' }, days: DAYS }),
    );
    const { status, body } = await open(PATH, {
      action: 'response.send',
      expected: '1',
      'q.qready00001': '4',
      'q.qask0000001': 'Typed <at> midnight',
      'day.2027-08-02': 'Rain & mud',
    });
    expect(status).toBe(409);
    const own = between(body, 'class="sv-own"', '</main>');
    expect(words(own)).toContain(t('survey.own.unsent'));
    expect(words(own)).toContain('Typed <at> midnight');
    expect(words(own)).toContain('2 August Rain & mud');
    expect(own).not.toContain('Typed <at>');
    // Why is said once.
    expect(words(own).split(t('survey.own.closed'))).toHaveLength(2);
    expect(own).not.toContain('sv-own-form');
  });

  test.each([
    ['one that was sent', { state: 'sent', sentAt: NOW }, 'survey.own.sent'],
    [
      'one of a survey that takes no answers any more',
      { state: 'draft', open: false },
      'survey.own.closed',
    ],
  ] as const)('%s is read, and has no field and no button', async (_name, more, notice) => {
    vi.mocked(loadOwnSurvey).mockResolvedValue(
      ownPage({ ...more, answers: { qready00001: 4 }, notes: { '2027-08-02': 'We arrived.' } }),
    );
    const { status, body } = await open();
    expect(status).toBe(200);
    expect(words(body)).toContain(t(notice, { time: '9 June' }));
    expect(words(body)).toContain('How ready do you feel? 4 of 5');
    expect(words(body)).toContain('2 August We arrived.');
    expect(body).not.toContain('sv-own-form');
    expect(body).not.toContain('response.send');
  });

  test('a survey that was not sent to them is a 404 with a way home', async () => {
    vi.mocked(loadOwnSurvey).mockRejectedValue(new SurveyError('not_found'));
    const { status, body } = await open();
    expect(status).toBe(404);
    expect(words(body)).toContain(t('survey.own.missing'));
    expect(body).not.toContain('sv-own-form');
  });
});
