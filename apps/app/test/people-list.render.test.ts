// The list of people as it is drawn (docs/slices/P1-22.md, 3.4; docs/slices/P1-23.md, sections 4 and 8;
// src/components/applications/TableScreen.astro and its parts): the groups with their numbers, what a row says and to
// whom it does not say it, the teams beside the ticked rows, the sheet that narrows with the saved lists by name, the
// export, and what stands in place of the rows when there are none. The page comes from support/people-world.ts and
// the teams from support/MoveTo.astro. Every name is invented.
import { readFileSync } from 'node:fs';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { FoundPerson } from '@platform/apply/staff/find';
import { viewOf } from '@platform/apply/staff/view';
import { PLACES } from '@platform/core/access/harness';
import { translator } from '@platform/i18n';

import type { TableRights } from '../src/components/applications/load.ts';
import type { PeoplePage } from '../src/components/applications/people.ts';
import TableScreen from '../src/components/applications/TableScreen.astro';
import type * as PersonOf from '../src/portal/person.ts';
import { applicationOf, peoplePage, personIdOf } from './support/people-world.ts';
import { DIRECTOR, LAST_YEAR, personOf, shellLocals, THIS_YEAR } from './support/shell-world.ts';

/** The origin the settings of the tests name. */
const ORIGIN = 'https://app.example.org';

const stand = vi.hoisted(() => ({ teams: true }));

vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(personOf(DIRECTOR)),
}));
vi.mock('../src/components/applications/move-to.ts', async () => {
  const { default: MoveTo } = await import('./support/MoveTo.astro');
  return {
    get MoveTo() {
      return stand.teams ? MoveTo : undefined;
    },
  };
});

const t = translator('en');
const EVERYTHING: TableRights = { decide: true, export: true, remind: true, move: true };
const NOTHING: TableRights = { decide: false, export: false, remind: false, move: false };
const SEASON = { ...THIS_YEAR, days: THIS_YEAR };
const BEFORE = { ...LAST_YEAR, days: LAST_YEAR };
const [CARMEN, ILINCA, , VICTOR, LINA, RADU, , TOMAS, , NADIA, TUDOR] = Array.from(
  { length: 11 },
  (_, index) => applicationOf(index + 1),
) as [string, ...string[]];

async function draw(
  props: Record<string, unknown> = {},
  {
    search = '',
    rights = EVERYTHING,
    at = ORIGIN,
  }: { search?: string; rights?: TableRights; at?: string } = {},
): Promise<string> {
  const url = new URL(`/people?season=${PLACES.seasonA}${search}`, at);
  const container = await AstroContainer.create();
  return container.renderToString(TableScreen, {
    request: new Request(url),
    routePattern: '/people',
    locals: shellLocals(DIRECTOR, {}),
    partial: false,
    props: {
      page: peoplePage(),
      rights,
      season: SEASON,
      seasons: [SEASON, BEFORE],
      url,
      locale: 'en',
      ...props,
    },
  } as never);
}

const decoded = (text: string): string =>
  text
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;|&#38;/g, '&');

const words = (markup: string): string =>
  decoded(markup.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/** The row of an application, without what stands after it. */
function rowOf(markup: string, application: string | undefined): string {
  const row = [...markup.matchAll(/<li\b[^>]*\sdata-pick-row[\s\S]*?<\/li>/g)]
    .map((found) => found[0])
    .find((each) => each.includes(`id="ap-row-${application ?? ''}"`));
  if (row === undefined) throw new Error('The person has no row');
  return row;
}

/** The part of a row of one class, in words. */
function partOf(row: string, name: string): string {
  const start = row.search(new RegExp(`<(\\w+)\\b[^>]*\\bclass="[^"]*\\b${name}\\b`));
  if (start < 0) return '';
  const tag = /^<(\w+)/.exec(row.slice(start))?.[1] ?? 'div';
  return words(row.slice(start, row.indexOf(`</${tag}>`, start)));
}

/** The sheet of an id, up to its end. */
function sheetOf(markup: string, id: string): string {
  const start = markup.search(new RegExp(`<dialog\\b[^>]*\\sid="${id}"`));
  return start < 0 ? '' : markup.slice(start, markup.indexOf('</dialog>', start));
}

const chipsOf = (markup: string): { words: string; href: string; current: boolean }[] =>
  [...markup.matchAll(/<a\b[^>]*\bclass="ap-chip"[^>]*>[\s\S]*?<\/a>/g)].map(([tag]) => ({
    words: words(tag),
    href: decoded(/\shref="([^"]*)"/.exec(tag)?.[1] ?? ''),
    current: /\saria-current="true"/.test(tag),
  }));

const without = (page: PeoplePage, what: 'teams' | 'contributions'): PeoplePage => ({
  ...page,
  [what]: null,
  lines: new Map(
    [...page.lines].map(([id, line]) => [
      id,
      what === 'teams'
        ? line
        : { ...line, missing: line.missing.filter((thing) => thing !== 'contribution') },
    ]),
  ),
});

beforeEach(() => {
  stand.teams = true;
});

describe('the groups', () => {
  test('are six chips with their numbers, each the same list with one group', async () => {
    const chips = chipsOf(await draw());
    expect(chips.map((chip) => chip.words)).toEqual([
      'Everyone 58',
      'To decide 6',
      'No team yet 5',
      'Something missing 11',
      'Ready 32',
      'Waiting list 4',
    ]);
    expect(
      chips.map((chip) => new URL(chip.href, 'https://x.test').searchParams.get('show')),
    ).toEqual([null, 'decide', 'teamless', 'missing', 'ready', 'waiting']);
    expect(chips.filter((chip) => chip.current).map((chip) => chip.words)).toEqual(['Everyone 58']);
  });

  test('mark the one that is drawn', async () => {
    const chips = chipsOf(await draw({ page: peoplePage({}, { show: 'missing' }) }));
    expect(chips.filter((chip) => chip.current).map((chip) => chip.words)).toEqual([
      'Something missing 11',
    ]);
  });

  test('have no team in them for whoever may not read the teams, and none of a season over every season', async () => {
    const teamless = chipsOf(await draw({ page: without(peoplePage(), 'teams') }));
    expect(teamless.map((chip) => chip.words)).not.toContain('No team yet 5');
    expect(teamless).toHaveLength(5);
    const page = peoplePage();
    const every = { ...page, view: { ...page.view, season: undefined } };
    const all = chipsOf(await draw({ page: every, season: undefined }));
    expect(all.map((chip) => chip.words)).toEqual(['Everyone 58', 'To decide 6', 'Waiting list 4']);
  });
});

describe('a row', () => {
  test('says the age, the languages, how often they came and whom they wish to be with', async () => {
    const markup = await draw();
    expect(words(rowOf(markup, CARMEN))).toContain('Carmen Exemplu , 42 Spanish, English');
    expect(words(rowOf(markup, CARMEN))).toContain('wants to be with Vera');
    expect(words(rowOf(markup, ILINCA))).toContain('Came in 2026');
    expect(words(rowOf(markup, LINA))).toContain('Came twice');
    expect(words(rowOf(markup, TOMAS))).toContain('Leader');
  });

  test('has the team with its colour, "No team" for who has none, and the status of who is not accepted', async () => {
    const markup = await draw();
    const team = /<span class="pk-team" data-team="(\w+)">\s*([^<]*?)\s*<\/span>/;
    const [, hill, name] = team.exec(rowOf(markup, LINA)) ?? [];
    expect(name).toBe('Example Hill');
    expect(team.exec(rowOf(markup, RADU))?.[1]).toBe(hill);
    expect(team.exec(rowOf(markup, TOMAS))?.[1]).not.toBe(hill);
    expect(partOf(rowOf(markup, CARMEN), 'ap-person-team')).toBe('No team');
    expect(partOf(rowOf(markup, TUDOR), 'ap-person-team')).toContain('Waiting list');
    expect(partOf(rowOf(markup, NADIA), 'ap-person-team')).not.toContain('No team');
  });

  // docs/slices/P1-24.md, 2.3, rule 5.
  test('says of who has a team that is a secret that they are placed, and neither the team nor that they lead it', async () => {
    const page = peoplePage();
    const teams = new Map(
      [...(page.teams ?? [])].map(([person, placed]) => [person, { ...placed, in: undefined }]),
    );
    const markup = await draw({ page: { ...page, teams } });
    for (const who of [LINA, RADU, TOMAS]) {
      const row = rowOf(markup, who);
      expect(partOf(row, 'ap-person-team')).toBe('Placed');
      expect(words(row)).not.toContain('Leader');
      expect(row).not.toMatch(/Example Hill|data-team/);
    }
    expect(partOf(rowOf(markup, CARMEN), 'ap-person-team')).toBe('No team');
  });

  test('says what somebody accepted still misses, the contribution by its amount', async () => {
    const markup = await draw();
    expect(partOf(rowOf(markup, VICTOR), 'ap-person-ring')).toMatch(
      /^Missing: (?:RON )?500(?: RON)?$/,
    );
    expect(partOf(rowOf(markup, TOMAS), 'ap-person-ring')).toBe('Missing: Travel, Rules');
    expect(rowOf(markup, CARMEN)).not.toContain('ap-person-ring');
    expect(words(rowOf(markup, CARMEN))).toContain('Paid');
  });

  test('has no word of a contribution for whoever may not read them', async () => {
    const markup = await draw({ page: without(peoplePage(), 'contributions') });
    expect(rowOf(markup, VICTOR)).not.toContain('ap-person-ring');
    expect(words(rowOf(markup, VICTOR))).not.toMatch(/500|RON|Paid/);
    expect(partOf(rowOf(markup, TOMAS), 'ap-person-ring')).toBe('Missing: Travel, Rules');
    expect(words(sheetOf(markup, 'ap-narrow'))).not.toContain('Contribution');
    // The control: whoever reads them has the word in the same sheet.
    expect(words(sheetOf(await draw(), 'ap-narrow'))).toContain('Contribution');
  });

  test('names no team for whoever may not read the teams', async () => {
    const markup = await draw(
      { page: without(peoplePage(), 'teams') },
      { rights: { ...EVERYTHING, move: false } },
    );
    expect(markup).not.toContain('Example Hill');
    expect(partOf(rowOf(markup, CARMEN), 'ap-person-team')).toBe('');
  });

  test('holds one box, its own: the box of the email stands outside the rows', async () => {
    const markup = await draw();
    for (const [row] of markup.matchAll(/<li\b[^>]*\sdata-pick-row[\s\S]*?<\/li>/g)) {
      const boxes = row.match(/<input\b[^>]*type="checkbox"[^>]*>/g) ?? [];
      expect(boxes).toHaveLength(1);
      expect(boxes[0]).toMatch(/\sname="item"/);
      expect(boxes[0]).toMatch(/\sform="ap-selection"/);
    }
    expect(markup).toMatch(new RegExp(`<form[^>]*\\sid="ap-move-${NADIA ?? ''}"`));
  });

  test('opens its status only for whoever decides, and a square of 44 px wide and high holds the press', async () => {
    expect(rowOf(await draw(), NADIA)).toContain('ap-status-open');
    const reads = await draw({}, { rights: { ...EVERYTHING, decide: false } });
    expect(rowOf(reads, NADIA)).not.toContain('<button');
    const css = readFileSync(
      new URL('../src/components/applications/people.css', import.meta.url),
      'utf8',
    );
    const rule = /\n\.ap-status-open \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('min-height: var(--mp-target)');
    expect(rule).toContain('min-width: var(--mp-target)');
  });
});

describe('the ticked people', () => {
  const THREE = `&tick=${[CARMEN, ILINCA, VICTOR].join('&tick=')}`;
  const panelOf = (markup: string): string => {
    const start = markup.search(/<\w+\b[^>]*\sid="ap-move"/);
    return start < 0 ? '' : markup.slice(start, markup.indexOf('</section>', start));
  };

  test('are counted in the bar and over the teams, which get them with the season', async () => {
    const markup = await draw({}, { search: THREE });
    expect(words(/data-pick-count[^>]*>([^<]*)/.exec(markup)?.[1] ?? '')).toBe('3 people');
    const panel = panelOf(markup);
    expect(words(panel)).toMatch(/^Move 3 people to\b/);
    expect(panel).toContain(`data-stand="${PLACES.seasonA} 3"`);
    // Each team posts the form of the ticked rows.
    const buttons = panel.match(/<button\b[^>]*\sname="team"[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expect(button).toContain('form="ap-selection"');
  });

  test('Enter on a box presses the first button of the form: it names no team, and sends nothing for whoever decides nothing', async () => {
    const first = (markup: string): string =>
      (markup.match(/<button\b[^>]*>/g) ?? []).find(
        (tag) => tag.includes('form="ap-selection"') && tag.includes('type="submit"'),
      ) ?? '';
    const decides = first(await draw({}, { search: THREE }));
    expect(decides).toMatch(/\shidden\b/);
    expect(decides).not.toMatch(/\s(?:name|formaction|formmethod)=/);
    const moves = first(await draw({}, { rights: { ...EVERYTHING, decide: false } }));
    expect(moves).toMatch(/\shidden\b/);
    expect(moves).toContain('formmethod="dialog"');
  });

  test('are taken by the handle one at a time, only those accepted, and its press opens the same list', async () => {
    const markup = await draw();
    const grip = /<button\b[^>]*\bpk-grip\b[^>]*>/;
    expect(grip.exec(rowOf(markup, CARMEN))?.[0]).toMatch(/\sform="ap-take"/);
    expect(grip.exec(rowOf(markup, CARMEN))?.[0]).toContain(`value="${CARMEN}"`);
    expect(rowOf(markup, NADIA)).not.toMatch(grip);
    const take = markup.slice(markup.indexOf('id="ap-take"'));
    expect(take.slice(0, take.indexOf('</form>'))).toContain(`value="${PLACES.seasonA}"`);
  });

  test.each([
    ['who may not place people', {}, { ...EVERYTHING, move: false }, true],
    ['a list with columns of its own', { flat: true }, EVERYTHING, true],
    ['an app without the teams’ part', {}, EVERYTHING, false],
  ] as const)(
    'have no teams beside them for %s',
    async (_, { flat }: { flat?: boolean }, rights, teams) => {
      stand.teams = teams;
      const page = flat === true ? peoplePage({}, { columns: ['status', 'age'] }) : peoplePage();
      const markup = await draw({ page }, { search: THREE, rights });
      expect(panelOf(markup)).toBe('');
      expect(markup).not.toContain('data-ap-move-open');
      expect(markup).not.toContain('pk-grip');
    },
  );

  test('stay ticked with the reason in their row when some were refused', async () => {
    const markup = await draw({
      kept: { rows: [{ id: VICTOR }] },
      partial: { changed: 2, refused: [{ id: VICTOR, name: 'Victor Carpin', reason: 'stale' }] },
    });
    expect(/<input\b[^>]*name="item"[^>]*>/.exec(rowOf(markup, VICTOR))?.[0]).toMatch(
      /\schecked\b/,
    );
    expect(/<input\b[^>]*name="item"[^>]*>/.exec(rowOf(markup, CARMEN))?.[0]).not.toMatch(
      /\schecked\b/,
    );
    expect(words(rowOf(markup, VICTOR))).toContain(t('applications.item.stale'));
  });

  test('cannot be ticked by whoever may do nothing with them', async () => {
    const markup = await draw({}, { rights: NOTHING });
    expect(markup).not.toContain('name="item"');
    expect(markup).not.toContain('data-pick-bar');
  });

  test('of an archived season are offered nothing that changes them', async () => {
    const markup = await draw({ season: { ...SEASON, state: 'archived' } }, { search: THREE });
    expect(markup).not.toContain('id="ap-change"');
    expect(markup).not.toMatch(/formaction="[^"]*\/remind/);
    expect(markup).not.toContain('form="ap-remind"');
    expect(markup).not.toContain('id="ap-move"');
    // The controls: the same rows of an open season have all three, and the export stays in both.
    const open = await draw({}, { search: THREE });
    expect(open).toContain('id="ap-change"');
    expect(open).toMatch(/formaction="[^"]*\/remind/);
    expect(open).toContain('id="ap-move"');
    expect(markup).toContain('value="choose"');
  });

  test('are not needed to remind: the one main button names how many miss something and posts them', async () => {
    const markup = await draw();
    expect(markup).toMatch(/<button\b[^>]*form="ap-remind"[^>]*>\s*<span>\s*Remind 3\s*</);
    const form = markup.slice(markup.indexOf('id="ap-remind"'));
    const ids = [
      ...form.slice(0, form.indexOf('</form>')).matchAll(/name="item" value="([^"]*)"/g),
    ];
    expect(ids.map((found) => found[1])).toEqual(peoplePage().remind);
    expect(await draw({ page: peoplePage({ remind: [] }) })).not.toContain('Remind 0');
  });
});

describe('a list with columns, or of every season', () => {
  test('is drawn flat, with the columns that were chosen', async () => {
    const view = viewOf(new URLSearchParams(`season=${PLACES.seasonA}&cols=status&cols=church`));
    const markup = await draw({ page: peoplePage({ view }) });
    expect(markup).not.toContain('class="ap-person"');
    expect(markup).toMatch(/<th\b[^>]*ap-col-church/);
    expect(markup).not.toMatch(/<th\b[^>]*ap-col-submitted/);
    // The boxes of the emails are none of the rows' here either.
    for (const [row] of markup.matchAll(/<tr\b[^>]*\sdata-pick-row[\s\S]*?<\/tr>/g)) {
      expect(row).not.toContain('name="email"');
    }
  });
});

describe('the sheet that narrows', () => {
  test('has every filter, the word, the order and the columns in one form with one main button', async () => {
    const sheet = sheetOf(await draw(), 'ap-narrow');
    const form = sheet.slice(sheet.indexOf('<form class="ap-narrow"'));
    const fields = new Set(
      [...form.matchAll(/<(?:input|select)\b[^>]*\sname="([^"]*)"/g)].map((found) => found[1]),
    );
    for (const name of [
      'text',
      'season',
      'church',
      'missing',
      'status',
      'age',
      'flag',
      'region',
      'country',
      'sort',
      'cols',
    ]) {
      expect(fields, name).toContain(name);
    }
    expect(form.slice(0, form.indexOf('</form>')).match(/\brw-btn--primary\b/g)).toHaveLength(1);
  });

  test('names no draft season that is none of the person’s, though an address holds its id', async () => {
    const [known] = peoplePage().choices.seasons;
    const others = (['draft', 'archived'] as const).map((state, index) => ({
      ...known,
      id: personIdOf(70 + index),
      slug: `example-${state}`,
      name: { en: `Example ${state}` },
      state,
    }));
    const page = peoplePage({ choices: { ...peoplePage().choices, seasons: others } });
    const sheet = sheetOf(await draw({ page }), 'ap-narrow');
    expect(sheet).toContain('Example archived');
    expect(sheet).not.toContain('Example draft');
  });

  test('keeps the group that is drawn, and names the saved lists, which open by their own address', async () => {
    const saved = {
      id: personIdOf(90),
      name: 'Without a team',
      query: `season=${PLACES.seasonA}&show=teamless`,
      view: viewOf(new URLSearchParams(`season=${PLACES.seasonA}&show=teamless`)),
      shared: false,
      own: true,
      updatedAt: new Date(Date.UTC(2027, 1, 1)),
    };
    const markup = await draw({
      page: peoplePage({ views: [saved] }, { show: 'missing' }),
    });
    const sheet = sheetOf(markup, 'ap-narrow');
    expect(sheet).toMatch(/<input type="hidden" name="show" value="missing"/);
    const link = [...sheet.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)]
      .map((found) => found[0])
      .find((each) => words(each).includes('Without a team'));
    expect(decoded(link ?? '')).toContain(`/people?season=${PLACES.seasonA}&show=teamless`);
  });

  test('is closed until it is asked for, and says on its button how many filters hold', async () => {
    const closed = await draw({
      page: peoplePage({}, { status: ['submitted'], age: ['under_18'] }),
    });
    expect(/<dialog\b[^>]*\sid="ap-narrow"[^>]*>/.exec(closed)?.[0]).not.toMatch(/\sopen\b/);
    expect(/<b class="ap-narrowed">\s*(\d+)/.exec(closed)?.[1]).toBe('2');
    const open = await draw({}, { search: '&narrow=1' });
    expect(/<dialog\b[^>]*\sid="ap-narrow"[^>]*>/.exec(open)?.[0]).toMatch(/\sopen\b/);
  });
});

describe('the export', () => {
  const exported = {
    view: peoplePage().view,
    ids: undefined,
    count: 58,
    choices: peoplePage().choices,
  };
  const columns = [{ key: 'name', header: 'Name' }];

  test('is one sheet over the list, with how many people the file will hold', async () => {
    const markup = await draw({ exporting: { recent: true, page: { ...exported, columns } } });
    const sheet = sheetOf(markup, 'ap-export-sheet');
    expect(/<dialog\b[^>]*>/.exec(sheet)?.[0]).toMatch(/\sopen\b/);
    expect(words(sheet)).toContain('58 people');
    expect(sheet).toContain('action="/admin/applications/export/file?');
  });

  test('asks for the second factor before anything is chosen, without a recent sign-in', async () => {
    const markup = await draw({ exporting: { recent: false, page: { ...exported, columns } } });
    const sheet = sheetOf(markup, 'ap-export-sheet');
    expect(sheet).not.toContain('name="format"');
    expect(words(sheet)).toContain(t('applications.export.stepUp'));
  });

  test('of ticked people stays theirs through a fresh sign-in and when it is closed', async () => {
    const ids = [CARMEN, VICTOR];
    const markup = await draw({
      exporting: { recent: false, page: { ...exported, columns, ids, count: 2 } },
    });
    const sheet = sheetOf(markup, 'ap-export-sheet');
    const kept = ids.map((id) => `tick=${id ?? ''}`).join('&');
    const back = [...sheet.matchAll(/href="([^"]*)"/g)].map((found) =>
      decodeURIComponent(decoded(found[1] ?? '')),
    );
    expect(back.filter((href) => href.includes(kept))).toHaveLength(2);
    expect(back.find((href) => href.includes('step-up'))).toContain(`export=1&${kept}`);
  });

  test('is offered to whoever may export', async () => {
    expect(await draw()).toMatch(/<a\b[^>]*href="[^"]*export=1/);
    const markup = await draw({}, { rights: { ...EVERYTHING, export: false } });
    expect(markup).not.toMatch(/export=1/);
    expect(markup).not.toContain('value="choose"');
  });
});

describe('with nobody to show', () => {
  const nobody = (over: Partial<PeoplePage> = {}, view = {}): PeoplePage =>
    peoplePage({ rows: [], total: 0, remind: [], ...over }, view);
  const inYear = (given: string, over: Partial<FoundPerson> = {}): FoundPerson =>
    ({
      application: applicationOf(40),
      person: personIdOf(40),
      givenName: given,
      familyName: 'Exemplu',
      season: LAST_YEAR.id,
      seasonName: LAST_YEAR.name,
      status: 'accepted',
      email: 'maria@example.org',
      ...over,
    }) as FoundPerson;

  test('an archived season says that nobody applied for it, not that nothing matches', async () => {
    const markup = await draw({ page: nobody(), season: { ...SEASON, state: 'archived' } });
    expect(markup).toContain('No one applied for Example Camps 2027');
    expect(markup).not.toContain(t('applications.list.none'));
  });

  test('a narrowed list says so, and leads to everyone of the season', async () => {
    const markup = await draw({ page: nobody({}, { status: ['declined'] }) });
    expect(markup).toContain(t('applications.list.none'));
    expect(markup).toMatch(
      new RegExp(
        `<a\\b[^>]*href="/people\\?season=${PLACES.seasonA}"[^>]*>\\s*<span>\\s*Show everyone`,
      ),
    );
  });

  test('whoever reads a part of the season is not told that somebody is not in it', async () => {
    const search = { text: 'Maria', total: 0 };
    const markup = await draw({ page: nobody({ search, groups: null }), whole: false });
    expect(markup).not.toContain('Maria is not in');
    expect(markup).toContain(t('applications.list.none'));
  });

  test('a search answered without the filters says so', async () => {
    const page = peoplePage({ search: { text: 'Mara', total: 1 }, groups: null });
    const said = t('applications.list.widened', { count: '1' });
    expect(words(await draw({ page, widened: true }))).toContain(said);
    expect(words(await draw({ page }))).not.toContain(said);
  });

  test('a search goes on over the years: who they were, and Invite while the season is open', async () => {
    const search = { text: 'Maria', total: 0 };
    const before = [
      inYear('Maria'),
      inYear('Marian', { application: applicationOf(41), status: 'declined', email: null }),
    ];
    const markup = await draw(
      { page: nobody({ search, groups: null }), before, whole: true },
      { at: 'http://proxied.invalid' },
    );
    expect(markup).toContain('Maria is not in Example Camps 2027');
    expect(words(markup)).toContain('Maria Exemplu Came in 2026');
    expect(words(markup)).toMatch(/Marian Exemplu Applied in 2026, declined/);
    const invites = [...markup.matchAll(/href="(mailto:[^"]*)"/g)].map((found) =>
      decodeURIComponent(decoded(found[1] ?? '')),
    );
    expect(invites).toHaveLength(1);
    expect(invites[0]).toContain('maria@example.org');
    expect(invites[0]).toContain('example-2027');
    // The link is of the app's own address, and not of the one the server was asked at behind its proxy.
    expect(invites[0]).toContain(`${ORIGIN}/`);
    expect(invites[0]).not.toContain('proxied.invalid');
    const closed = await draw({
      page: nobody({ search, groups: null }),
      before,
      season: { ...SEASON, state: 'archived' },
    });
    expect(closed).not.toContain('mailto:');
  });
});
