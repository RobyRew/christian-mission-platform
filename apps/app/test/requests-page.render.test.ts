// Personal data under Settings (docs/slices/P1-22.md, section 3.9 and repair 5; docs/slices/P1-23.md, section 4), drawn with
// the container API and a stand-in of its reader and of its posts: what was asked for stands by the day it is due, the
// late one first and in words, with its work as a button that posts to the address it always had; a request that is done
// or withdrawn stands folded; a season whose data is due to go has the way to its own page; each part is for whoever
// holds its permission. A post the rules refuse is drawn again with what is still to do, and one refused for an old
// sign-in with the question over it. The addresses it had lead on.
//
// Every name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { RequestUndone } from '@platform/apply/portal/errors';
import type { StaffRequest } from '@platform/apply/portal/requests';
import type { Actor } from '@platform/core/access/authorize';
import { translator } from '@platform/i18n';

import { actOnRequest, savePeriods } from '../src/components/lifecycle/actions.ts';
import { type DataPage as Shown, loadDataPage } from '../src/components/lifecycle/load.ts';
import { closeStaffRequest } from '../src/components/portal/actions.ts';
import LifecycleBefore from '../src/pages/admin/lifecycle.astro';
import RequestsBefore from '../src/pages/admin/requests.astro';
import OneBefore from '../src/pages/admin/requests/[request].astro';
import DataPage from '../src/pages/settings/data/index.astro';
import { STEP_UP_PATH } from '../src/step-up.ts';
import {
  dataPage,
  type Drawn,
  drawPage,
  id,
  NOW,
  ordinaryDay,
  request,
  rowOf,
  SEASON,
  words,
} from './support/data-world.ts';
import { actorNamed, DIRECTOR, personOf } from './support/shell-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(DIRECTOR)) };
});
vi.mock('../src/staff.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, asStaff: (...given: unknown[]) => (given[3] as () => unknown)() };
});
vi.mock('../src/components/lifecycle/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadDataPage: vi.fn() };
});
vi.mock('../src/components/lifecycle/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, actOnRequest: vi.fn(), savePeriods: vi.fn() };
});
vi.mock('../src/components/portal/actions.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, closeStaffRequest: vi.fn() };
});

const PATH = '/settings/data';
const t = translator('en');
const READER = actorNamed(DIRECTOR.persona);

const draw = (query = '', given: Parameters<typeof drawPage>[2] = {}): Promise<Drawn> =>
  drawPage(DataPage, `${PATH}${query}`, given);

/** The reader without one of their permissions. */
function without(permission: string): Actor {
  return {
    ...READER,
    secondFactor: true,
    assignments: READER.assignments.map((each) => ({
      ...each,
      grants: each.grants.filter((grant) => grant.permission !== permission),
    })),
  };
}

/** The buttons of a piece of markup: each its words and whether it is the page's main one. */
const buttons = (markup: string): [string, boolean][] =>
  [
    ...markup.matchAll(/<(?:a|button) class="se-button([^"]*)"[^>]*>([\s\S]*?)<\/(?:a|button)>/g),
  ].map(([, classes = '', inner = '']) => [words(inner), classes.includes('--primary')]);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.mocked(loadDataPage).mockReset().mockResolvedValue(ordinaryDay());
  vi.mocked(closeStaffRequest).mockReset();
  vi.mocked(actOnRequest).mockReset();
  vi.mocked(savePeriods).mockReset();
});

describe('what was asked for', () => {
  test('stands with who asks, what they ask, when it is due, and the work as its button', async () => {
    const { status, body } = await draw();
    expect(status).toBe(200);
    const late = rowOf(body, 'Radu Example');
    expect(words(late)).toContain('Asked on 15 April for a copy of their data. 3 days late');
    expect(late).toContain('lc-due--late');
    expect(late).toContain(`action="/admin/requests/${id(101)}"`);
    expect(late).toContain('name="action" value="export"');
    const erase = rowOf(body, 'Nadia Example');
    expect(words(erase)).toContain('Due on 26 May, in 8 days');
    expect(erase).not.toContain('lc-due--late');
    expect(erase).toContain(`href="/admin/people/${id(202)}/erase?request=${id(102)}"`);
    // Neither is marked done by hand: the export and the erasure close their requests.
    expect(late + erase).not.toContain('value="close"');
    // The one orange button is the work that is due first.
    expect(buttons(late)).toEqual([[t('data.export'), true]]);
    expect(buttons(erase)).toEqual([[t('data.erase'), false]]);
  });

  test('a correction leads to the record, and is marked done by whoever made it', async () => {
    const row = rowOf((await draw()).body, 'Ioana Example');
    expect(words(row)).toContain(
      'Asked on 12 May for their data to be corrected. My birth date is a day early. It is 12 April 1998.',
    );
    expect(row).toContain(`href="/everyone/${id(203)}"`);
    expect(row).toContain('name="action" value="close"');
    expect(buttons(row)).toEqual([
      [t('data.record'), false],
      [t('requests.close'), false],
    ]);
    // Whoever may not open the person's page has no way to it.
    const limited = rowOf(
      (await draw('', { actor: without('applications.read') })).body,
      'Ioana Example',
    );
    expect(limited).not.toContain('/everyone/');
  });

  test('says "due today" and counts the days in each language', async () => {
    const due = (dueAt: string) => dataPage([request(1, { work: 'copy', dueAt })]);
    const line = async (dueAt: string, locale: 'en' | 'ro' | 'es'): Promise<string> => {
      vi.mocked(loadDataPage).mockResolvedValue(due(dueAt));
      const { body } = await draw('', { locale });
      return words(/<span class="lc-due[^"]*">([\s\S]*?)<\/span>/.exec(body)?.[0] ?? '');
    };
    expect(await line('2027-05-18T20:00:00.000Z', 'en')).toBe('Due today');
    expect(await line('2027-05-17T10:00:00.000Z', 'en')).toBe('1 day late');
    expect(await line('2027-04-18T10:00:00.000Z', 'ro')).toBe('Întârziată cu 30 de zile');
    expect(await line('2027-05-16T10:00:00.000Z', 'ro')).toBe('Întârziată cu 2 zile');
    expect(await line('2027-05-19T10:00:00.000Z', 'es')).toBe('Plazo: 19 de mayo, en 1 día');
  });

  test('the reader’s own request has nothing to press, and says why', async () => {
    vi.mocked(loadDataPage).mockResolvedValue(
      dataPage([request(1, { person: READER.person, work: 'copy' })]),
    );
    const row = rowOf((await draw()).body, 'Person 1');
    expect(row).toContain(t('portal.data.error.own'));
    expect(buttons(row)).toEqual([]);
  });

  test('the reader’s own request opens to nothing, and one of somebody else to what is held', async () => {
    const mine = request(1, { person: READER.person, work: 'copy' });
    const other = request(2, { work: 'copy' });
    const shown = (of: StaffRequest, own: boolean): NonNullable<Shown['asked']>['shown'] => ({
      request: of,
      own,
      subject: undefined,
      holdings: own ? [] : [{ group: 'applications', rows: 3, kept: false }],
      exports: [],
      waits: false,
      work: null,
      mayErase: true,
    });
    // What is held of oneself is read in one's own pages, and the reader gives none (`loadRequestPage`).
    vi.mocked(loadDataPage).mockResolvedValue(dataPage([mine], { shown: shown(mine, true) }));
    const own = rowOf((await draw(`?request=${id(101)}`)).body, 'Person 1');
    expect(own).not.toContain(t('lifecycle.holdings.title'));
    expect(own).not.toContain('aria-expanded');
    vi.mocked(loadDataPage).mockResolvedValue(dataPage([other], { shown: shown(other, false) }));
    const held = rowOf((await draw(`?request=${id(102)}`)).body, 'Person 2');
    expect(held).toContain(t('lifecycle.holdings.title'));
    expect(held).toContain('aria-expanded="true"');
  });

  test('an erasure that was decided waits, and whoever may not decide one is told who does', async () => {
    vi.mocked(loadDataPage).mockResolvedValue(
      dataPage([
        request(1, { kind: 'erasure', work: 'erasing' }),
        request(2, { kind: 'erasure', work: 'erase' }),
      ]),
    );
    const erasing = rowOf((await draw()).body, 'Person 1');
    expect(erasing).toContain(t('requests.work.erasing'));
    expect(buttons(erasing)).toEqual([]);
    const { body } = await draw('', { actor: without('seasons.delete_data') });
    expect(rowOf(body, 'Person 2')).toContain(t('lifecycle.erase.notYours'));
    expect(body).not.toContain('/erase');
  });

  test('a copy that would leave out a team still secret says so beside its button', async () => {
    const page = ordinaryDay();
    if (page.asked !== undefined) page.asked.waits = new Set([id(101)]);
    vi.mocked(loadDataPage).mockResolvedValue(page);
    const { body } = await draw();
    expect(rowOf(body, 'Radu Example')).toContain(t('lifecycle.export.waits'));
    expect(rowOf(body, 'Nadia Example')).not.toContain(t('lifecycle.export.waits'));
  });

  test('closed ones stand folded, with who closed them, the file while it is kept, and no name of one erased', async () => {
    const { body } = await draw();
    const fold = body.slice(body.indexOf(t('data.closed')));
    expect(body.indexOf('Mihai Example')).toBeGreaterThan(body.indexOf(t('data.closed')));
    const done = rowOf(fold, 'Mihai Example');
    expect(words(done)).toContain('Closed by Dan Example on 14 May 2027.');
    expect(words(done)).toContain('The export is kept until 21 May 2027.');
    expect(done).toContain(`href="/admin/requests/${id(104)}/export"`);
    expect(body).not.toContain('Erased person');
    expect(words(rowOf(fold, t('history.erased')))).toContain('for their data to be erased.');
    expect(body).not.toMatch(/<details class="lc-fold"[^>]*\sopen/);
  });

  test('without any says so', async () => {
    vi.mocked(loadDataPage).mockResolvedValue(dataPage([]));
    const { body } = await draw();
    expect(body).toContain(t('data.none'));
    expect(body).not.toContain(t('data.closed'));
  });
});

describe('what is kept and what is due to go', () => {
  test('a season past its day has the way to what goes; the others stand folded with their day', async () => {
    const { body } = await draw();
    const due = rowOf(body, 'Example Camps 2024');
    expect(due).toContain(`href="${PATH}/seasons/${SEASON}"`);
    expect(buttons(due)).toEqual([[t('data.season.open'), false]]);
    expect(words(rowOf(body, 'Example Camps 2025'))).toContain('From 14 August 2027');
  });

  test('each period opens to its field, which posts to the address it had', async () => {
    const { body } = await draw();
    expect(body.match(/<details class="lc-period"/g)).toHaveLength(3);
    const row = rowOf(body, 'An export file');
    expect(words(row)).toContain('7 days');
    expect(row).toContain('action="/admin/lifecycle"');
    expect(row).toMatch(/name="days-export_file"[^>]*min="1"[^>]*max="7"/);
  });

  test('is not there for whoever may not delete, who has the requests alone', async () => {
    vi.mocked(loadDataPage).mockResolvedValue(dataPage([], { kept: false }));
    const { body } = await draw();
    expect(body).toContain(t('data.asked'));
    expect(body).not.toContain(t('data.going'));
    expect(body).not.toContain(t('data.kept'));
  });
});

describe('the addresses it had', () => {
  const ONE = `/admin/requests/${id(101)}`;
  const one = { params: { request: id(101) } };

  test('lead on in one step, the request open in the list', async () => {
    expect((await drawPage(RequestsBefore, '/admin/requests?lang=ro')).seeOther).toBe(
      `${PATH}?lang=ro`,
    );
    expect((await drawPage(OneBefore, ONE, one)).seeOther).toBe(
      `${PATH}?request=${id(101)}#request-${id(101)}`,
    );
    expect((await drawPage(LifecycleBefore, '/admin/lifecycle')).seeOther).toBe(PATH);
    expect(loadDataPage).not.toHaveBeenCalled();
  });

  test('the lifecycle shows its own parts to whoever may not open the place', async () => {
    vi.mocked(loadDataPage).mockResolvedValue(dataPage([], { asked: false }));
    const drawn = await drawPage(LifecycleBefore, '/admin/lifecycle', {
      actor: without('exports.people'),
    });
    expect(drawn.seeOther).toBeUndefined();
    expect(drawn.body).not.toContain(t('data.asked'));
    // The page is the section for them: its name stands once, over its rows, and not among views beside the title.
    expect(drawn.body.split(t('data.kept'))).toHaveLength(2);
  });

  test('who was erased is listed for whoever decides the erasures, with the requests or without', async () => {
    const alone = { ...ordinaryDay(), asked: undefined };
    for (const page of [ordinaryDay(), alone]) {
      vi.mocked(loadDataPage).mockResolvedValue(page);
      const { body } = await draw();
      const fold = body.slice(body.indexOf(t('data.erased')));
      expect(words(rowOf(fold, t('history.erased')))).toContain('Dan Example');
      expect(body.split(t('data.erased'))).toHaveLength(2);
    }
  });

  test('take the posts, and come back to the place with what was done', async () => {
    vi.mocked(actOnRequest).mockResolvedValue('exported');
    const made = await drawPage(OneBefore, ONE, { ...one, post: { action: 'export' } });
    expect(made.seeOther).toBe(`${PATH}?request=${id(101)}&done=exported#request-${id(101)}`);
    vi.mocked(closeStaffRequest).mockResolvedValue(request(1, { state: 'done' }));
    const closed = await drawPage(RequestsBefore, '/admin/requests', {
      post: { action: 'close', id: id(101) },
    });
    expect(closed.seeOther).toBe(`${PATH}?done=closed`);
    const saved = await drawPage(LifecycleBefore, '/admin/lifecycle', {
      post: { 'days-export_file': '5' },
    });
    expect(saved.seeOther).toBe(`${PATH}?done=saved#data-kept`);
    expect((await draw('?done=exported')).body).toContain(t('data.done.exported'));
  });

  test('draw a post the rules refuse again, with 409 and what is still to do, in each language', async () => {
    vi.mocked(actOnRequest).mockRejectedValue(new RequestUndone('copy'));
    for (const locale of ['en', 'ro', 'es'] as const) {
      const say = translator(locale);
      const drawn = await drawPage(OneBefore, ONE, { ...one, locale, post: { action: 'close' } });
      expect([drawn.status, drawn.seeOther]).toEqual([409, undefined]);
      expect(drawn.body).toContain(`${say('requests.undone')} ${say('requests.work.copy')}</p>`);
      expect(drawn.body).toContain('Radu Example');
    }
  });

  test('draw a post refused for an old sign-in as the list with the question over it, and do not lead on', async () => {
    // The middleware draws the page as a read, with what was pressed (src/held-form.ts).
    const held = { fields: new URLSearchParams('action=export'), asks: true, kept: false };
    for (const drawn of [
      await drawPage(OneBefore, ONE, { ...one, held }),
      await drawPage(RequestsBefore, '/admin/requests', { held }),
    ]) {
      expect(drawn.seeOther).toBeUndefined();
      expect(drawn.body).toContain(t('secondStep.title'));
      expect(drawn.body).toContain(`${STEP_UP_PATH}?returnTo=${encodeURIComponent(PATH)}`);
    }
    expect(actOnRequest).not.toHaveBeenCalled();
  });
});
