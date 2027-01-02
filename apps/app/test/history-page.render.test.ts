// The history (docs/slices/P1-22.md, section 3.9 and repair 11; docs/slices/P1-23.md, section 4), drawn with the container
// API and a stand-in of its reader: a record is a sentence with its names, and its identifiers stand in a fold that opens
// without a script; records of one act are one row with their count; the reason stands under the sentence; the chips say
// what is shown, and what the list is narrowed to stands under them, each with the way to take it off; the file is offered
// to whoever may take it. The three addresses the history had lead on with what their filter named.
//
// Every name is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { ReportError } from '@platform/db/reports/errors';
import { type Locale, translator } from '@platform/i18n';

import { loadHistory } from '../src/components/audit/load.ts';
import ReasonsBefore from '../src/pages/admin/applications/reasons.astro';
import AccessBefore from '../src/pages/admin/audit/access.astro';
import ChangesBefore from '../src/pages/admin/audit/index.astro';
import HistoryPage from '../src/pages/settings/history/index.astro';
import {
  ANA,
  changed,
  DAN,
  type Drawn,
  drawPage,
  historyDay,
  historyView,
  MEDICAL,
  MIHAI,
  NADIA,
  NOW,
  opened,
  words,
} from './support/data-world.ts';
import { actorNamed, DIRECTOR, personOf } from './support/shell-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(DIRECTOR)) };
});
vi.mock('../src/components/audit/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadHistory: vi.fn() };
});

const PATH = '/settings/history';
const t = translator('en');

const draw = (query = '', given: Parameters<typeof drawPage>[2] = {}): Promise<Drawn> =>
  drawPage(HistoryPage, `${PATH}${query}`, given);

/** The rows of the history, each what stands on it and what its fold holds. */
function rows(body: string): { shown: string; fold: string }[] {
  return body
    .split('<li class="au-line"')
    .slice(1)
    .map((piece) => {
      const [shown = '', fold = ''] = piece.split('</summary>');
      return {
        shown: words(shown.slice(shown.indexOf('<summary')))
          .replace(/ '/g, "'")
          .replace(/ \./g, '.'),
        fold: fold.split('</details>')[0] ?? '',
      };
    });
}

/** The address a link of the page leads to, by its words or its label. */
function linkOf(body: string, text: string): URL | undefined {
  const found = [...body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].find(
    ([, attributes = '', inner = '']) =>
      words(inner) === text || attributes.includes(`aria-label="${text}"`),
  );
  const href = /href="([^"]*)"/.exec(found?.[1] ?? '')?.[1];
  return href === undefined
    ? undefined
    : new URL(href.replaceAll(/&(?:#38|amp);/g, '&'), 'https://app.example.org');
}

const asked = (link: URL | undefined): object => Object.fromEntries(link?.searchParams ?? []);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.mocked(loadHistory).mockReset();
});

describe('the lines of the history', () => {
  test('are sentences, each with its hour, its count and the reason given, in the three languages', async () => {
    vi.mocked(loadHistory).mockResolvedValue(historyView(historyDay()));
    const shown = async (locale: Locale): Promise<string[]> =>
      rows((await draw('', { locale })).body).map((row) => row.shown);
    expect((await shown('en')).slice(0, 5)).toEqual([
      "10:12 Ana Example opened Nadia Example's health answers. Reason: the leader of her team asked",
      "10:04 Dan Example changed the state of Mihai Example's application.",
      "19:31 Dan Example opened Mihai Example's application. 2 times",
      '18:02 Ana Example searched the applications.',
      '12:40 Dan Example exported the list of applications.',
    ]);
    expect((await shown('ro')).slice(0, 4)).toEqual([
      '10:12 Ana Example a deschis răspunsurile despre sănătate ale persoanei Nadia Example. Motiv: the leader of her team asked',
      '10:04 Dan Example a modificat starea înscrierii persoanei Mihai Example.',
      '19:31 Dan Example a deschis înscrierea persoanei Mihai Example. de 2 ori',
      '18:02 Ana Example a căutat în înscrieri.',
    ]);
    expect((await shown('es')).slice(0, 4)).toEqual([
      '10:12 Ana Example abrió las respuestas de salud de Nadia Example. Motivo: the leader of her team asked',
      '10:04 Dan Example modificó el estado de la solicitud de Mihai Example.',
      '19:31 Dan Example abrió la solicitud de Mihai Example. 2 veces',
      '18:02 Ana Example buscó en las solicitudes.',
    ]);
  });

  test('stand under their days', async () => {
    vi.mocked(loadHistory).mockResolvedValue(historyView(historyDay()));
    const { body } = await draw();
    const days = [...body.matchAll(/<h2 class="au-day-name"[^>]*>([\s\S]*?)<\/h2>/g)].map(
      ([, text = '']) => words(text),
    );
    expect(days).toEqual(['Today', 'Yesterday, 17 May', 'Sunday 16 May']);
  });

  test('have their keys and identifiers in the fold and nowhere else', async () => {
    vi.mocked(loadHistory).mockResolvedValue(historyView(historyDay()));
    const { status, body } = await draw();
    expect(status).toBe(200);
    expect(body).not.toContain('<table');
    const twice = rows(body)[2];
    expect(twice?.shown).not.toMatch(/5eed|read\./);
    expect(twice?.fold.match(/<code>read\.application<\/code>/g)).toHaveLength(2);
    expect(twice?.fold).toContain(MIHAI.application);
    expect(twice?.fold).toContain(DAN.person);
    // The ways on from a row: the same list for that person, and the application it was about.
    expect(asked(linkOf(twice?.fold ?? '', 'Only Dan Example'))).toEqual({ who: DAN.person });
    expect(twice?.fold).toMatch(new RegExp(`href="/people/${MIHAI.application}"`));
    // The rows open without a script: each is a `details` element.
    expect(body.match(/<li class="au-line"[^>]*>\s*<details/g)).toHaveLength(6);
  });

  test('name nobody whose data was erased since, and nobody the reader may not see', async () => {
    const erased = { ...DAN, givenName: 'Erased', familyName: 'person' };
    const stranger = '5eed0309-0000-4000-8000-000000000099';
    vi.mocked(loadHistory).mockResolvedValue(
      historyView([
        opened('2027-05-18T07:12:00Z', 'application', { id: stranger }),
        opened('2027-05-18T07:10:00Z', 'application', { id: MIHAI.application }, erased),
      ]),
    );
    const [first, second] = rows((await draw()).body);
    expect(first?.shown).toBe('10:12 Ana Example opened an application.');
    expect(second?.shown).toBe(
      "10:10 Somebody whose data was erased opened Mihai Example's application.",
    );
  });
});

describe('a list narrowed', () => {
  const ENTRIES = [opened('2027-05-18T07:12:00Z', 'application_medical', { id: MEDICAL })];

  test('has a chip for each thing shown, the chosen one said, and each keeps the rest of the filter', async () => {
    vi.mocked(loadHistory).mockResolvedValue(
      historyView(ENTRIES, { show: 'opened', what: 'health' }),
    );
    const { body } = await draw('?show=opened&what=health');
    const chips = [...body.matchAll(/<a class="ap-chip"([^>]*)>([\s\S]*?)<\/a>/g)].map(
      ([, attributes = '', text = '']) => [words(text), attributes.includes('aria-current="true"')],
    );
    expect(chips).toEqual([
      ['Everything', false],
      ['Changes', false],
      ['Opened', true],
      ['Exported', false],
      ['With a reason', false],
    ]);
    expect(asked(linkOf(body, 'With a reason'))).toEqual({ show: 'reasons', what: 'health' });
    expect(asked(linkOf(body, 'Everything'))).toEqual({ what: 'health' });
  });

  test('to somebody says who opened their record, and each part of the filter comes off alone', async () => {
    const filter = { show: 'opened', about: NADIA.person, from: '2027-05-01', to: '2027-05-18' };
    vi.mocked(loadHistory).mockResolvedValue(historyView(ENTRIES, filter as never));
    const { body } = await draw(`?${new URLSearchParams(filter).toString()}`);
    expect(words(/<h2 class="au-about">[\s\S]*?<\/h2>/.exec(body)?.[0] ?? '')).toBe(
      'Who opened the record of Nadia Example',
    );
    const off = (what: string): object => asked(linkOf(body, t('history.narrow.remove', { what })));
    expect(off('About Nadia Example')).toEqual({
      show: 'opened',
      from: '2027-05-01',
      to: '2027-05-18',
    });
    expect(off('1 May to 18 May')).toEqual({ show: 'opened', about: NADIA.person });
    expect(asked(linkOf(body, 'Earlier'))).toEqual({ ...filter, before: 'c41' });
  });

  test('to somebody erased since says so in the language of the page, in its heading and in its sheet', async () => {
    const view = historyView([], { show: 'opened', about: NADIA.person });
    vi.mocked(loadHistory).mockResolvedValue({ ...view, about: 'Erased person' });
    const { body } = await draw(`?show=opened&about=${NADIA.person}`, { locale: 'ro' });
    expect(body).not.toContain('Erased person');
    expect(body.split(translator('ro')('history.erased')).length).toBeGreaterThan(3);
  });

  test('says when it leaves out who opened private answers, under rows and under none', async () => {
    const query = `?show=opened&about=${NADIA.person}`;
    for (const entries of [historyDay().slice(0, 1), []]) {
      for (const partly of [true, false]) {
        const view = historyView(entries, { show: 'opened', about: NADIA.person });
        vi.mocked(loadHistory).mockResolvedValue({ ...view, partly });
        const { body } = await draw(query);
        expect(body.includes(translator('en')('history.partly'))).toBe(partly);
      }
    }
  });

  test('gives no name for a person the reader may not see', async () => {
    const about = MIHAI.person;
    vi.mocked(loadHistory).mockResolvedValue({
      ...historyView([], { show: 'opened', about }),
      next: undefined,
    });
    const { body } = await draw(`?show=opened&about=${about}`);
    expect(body).not.toContain('au-about');
    expect(body).toContain(t('history.narrow.of', { name: t('audit.filter.other') }));
  });

  test('offers identifiers alone in its form, sent by address, and keeps the language of the address', async () => {
    vi.mocked(loadHistory).mockResolvedValue(historyView(ENTRIES, { who: ANA.person }));
    const { body } = await draw(`?who=${ANA.person}&lang=ro`, { locale: 'ro' });
    const form = /<form class="ap-narrow"[\s\S]*?<\/form>/.exec(body)?.[0] ?? '';
    expect(form).toMatch(/method="get"/);
    expect(form).toMatch(/name="lang" value="ro"/);
    expect(form).toMatch(new RegExp(`<option value="${ANA.person}" selected`));
    // The people of the page are there without a script; the field that completes asks the route of its own.
    expect(form).toMatch(new RegExp(`<option value="${NADIA.person}"`));
    expect(form).toContain('/settings/history/people');
    // Whoever may not read everybody has the people of the page alone.
    const limited = await draw('', {
      actor: {
        ...actorNamed('director'),
        secondFactor: true,
        assignments: actorNamed('director').assignments.map((each) => ({
          ...each,
          grants: each.grants.filter(({ permission }) => permission !== 'applications.read'),
        })),
      },
    });
    expect(limited.body).not.toContain('/settings/history/people');
  });

  test('without a record says so, with the way back only when something was narrowed', async () => {
    vi.mocked(loadHistory).mockResolvedValue({ ...historyView([]), next: undefined });
    const none = await draw();
    expect(none.body).toContain(t('audit.empty'));
    expect(none.body).not.toContain(t('history.empty'));
    vi.mocked(loadHistory).mockResolvedValue({
      ...historyView([], { what: 'health' }),
      next: undefined,
    });
    const some = await draw('?what=health');
    expect(some.body).toContain(t('history.empty'));
    expect(asked(linkOf(some.body, t('history.all')))).toEqual({});
  });

  test('that cannot be read is refused, with the way to everything', async () => {
    vi.mocked(loadHistory).mockRejectedValue(new ReportError('invalid', ['from']));
    const refused = await draw('?from=yesterday');
    expect(refused.status).toBe(422);
    expect(linkOf(refused.body, t('history.all'))?.pathname).toBe(PATH);
  });
});

describe('the file of the list', () => {
  const FILE = '/settings/history/file';

  test('is offered with the filter to whoever may export, and to nobody else', async () => {
    vi.mocked(loadHistory).mockResolvedValue(historyView(historyDay(), { show: 'changes' }));
    const { body } = await draw('?show=changes&before=c90');
    const link = linkOf(body, t('applications.list.export'));
    // The file begins at the newest, whatever piece the page is at.
    expect([link?.pathname, asked(link)]).toEqual([FILE, { show: 'changes' }]);
    const actor = actorNamed('director');
    const limited = await draw('', {
      actor: {
        ...actor,
        secondFactor: true,
        assignments: actor.assignments.map((each) => ({
          ...each,
          grants: each.grants.filter(({ permission }) => permission !== 'exports.people'),
        })),
      },
    });
    expect(limited.body).not.toContain(FILE);
  });
});

describe('the addresses the history had', () => {
  const on = async (page: unknown, path: string): Promise<unknown> => {
    const { seeOther, body } = await drawPage(page as never, path);
    expect(body).not.toContain('au-line');
    const to = new URL(seeOther ?? '', 'https://app.example.org');
    return [to.pathname, asked(to)];
  };

  test('lead on with the person, the thing and the days they were narrowed to', async () => {
    expect(await on(ChangesBefore, '/admin/audit')).toEqual([PATH, { show: 'changes' }]);
    expect(
      await on(ChangesBefore, `/admin/audit?person=${ANA.person}&action=church.merge&days=7`),
    ).toEqual([PATH, { show: 'changes', who: ANA.person, what: 'churches', from: '2027-05-11' }]);
    expect(await on(AccessBefore, '/admin/audit/access')).toEqual([PATH, { show: 'opened' }]);
    expect(
      await on(AccessBefore, '/admin/audit/access?kind=export&subject=application_medical&lang=ro'),
    ).toEqual([PATH, { show: 'exported', what: 'health', lang: 'ro' }]);
    expect(await on(ReasonsBefore, '/admin/applications/reasons')).toEqual([
      PATH,
      { show: 'reasons' },
    ]);
  });

  test('lead on without days or a thing that were none; the person is read, or refused, by the list', async () => {
    expect(await on(ChangesBefore, '/admin/audit?person=nobody&action=nothing&days=soon')).toEqual([
      PATH,
      { show: 'changes', who: 'nobody' },
    ]);
  });
});

test('a change says what was changed by the names of its fields', async () => {
  vi.mocked(loadHistory).mockResolvedValue(
    historyView([
      changed('2027-05-18T07:12:00Z', 'application.status', MIHAI.application, ['status', 'note']),
    ]),
  );
  expect(rows((await draw()).body)[0]?.fold).toContain('status, note');
});
