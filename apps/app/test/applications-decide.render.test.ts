// The change of one application's status as it is drawn (src/components/applications/StatusForm.astro): the answers in
// the strip at the foot of the record, what is no answer behind the three dots of its head, and every move in the list
// that the badge of a row opens; each with the version the page was drawn with, the box of the email, and a first
// button that sends nothing. And the bar of a selection (SelectionBar.astro): what it does with the ticked people, the
// sheet that asks for the status, and its way to clear the ticked rows. Every id is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { STATUSES, viewOf } from '@platform/apply/staff/view';
import { translator } from '@platform/i18n';

import { movesOf, type MoveFacts } from '../src/components/applications/moves.ts';
import SelectionBar from '../src/components/applications/SelectionBar.astro';
import StatusForm from '../src/components/applications/StatusForm.astro';

const t = translator('en');
const APPLICATION = '5eed0004-0000-4000-8000-0000000000d1';
const PAGE = new URL(`https://app.example.org/admin/applications/${APPLICATION}?status=submitted`);
const VIEW = viewOf(PAGE.searchParams);
const FREE: MoveFacts = {
  status: 'submitted',
  own: false,
  archived: false,
  consentMissing: false,
};

type Place = 'row' | 'moves' | 'strip' | 'rare';

async function formAt(
  place: Place,
  facts: MoveFacts,
  more: Record<string, unknown> = {},
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(StatusForm, {
    props: {
      application: APPLICATION,
      version: 7,
      facts,
      view: VIEW,
      url: PAGE,
      locale: 'en',
      place,
      ...(place === 'row' || place === 'moves'
        ? {}
        : { person: { givenName: 'Elena', language: 'ro' } }),
      ...more,
    },
  });
}

/** The buttons that post a status, in their order, each with whether it is the primary one. */
function movesIn(markup: string): { to: string; primary: boolean }[] {
  return [...markup.matchAll(/<button\b[^>]*>/g)]
    .map((found) => found[0])
    .filter((tag) => /\bname="to"/.test(tag))
    .map((tag) => ({
      to: /\bvalue="([^"]*)"/.exec(tag)?.[1] ?? '',
      primary: tag.includes('rw-btn--primary'),
    }));
}

const toOf = (markup: string): string[] => movesIn(markup).map((move) => move.to);

describe('the change of a status on the record', () => {
  test.each([
    ['sent', FREE, ['declined', 'waitlisted', 'accepted'], ['in_review', 'withdrawn']],
    [
      'being read',
      { ...FREE, status: 'in_review' },
      ['declined', 'waitlisted', 'accepted'],
      ['withdrawn'],
    ],
    [
      'on the waiting list',
      { ...FREE, status: 'waitlisted' },
      ['declined', 'accepted'],
      ['in_review', 'withdrawn'],
    ],
    [
      'a minor’s without a consent, being read',
      { ...FREE, status: 'in_review', consentMissing: true },
      ['declined', 'waitlisted'],
      ['withdrawn'],
    ],
    ['accepted', { ...FREE, status: 'accepted' }, [], ['in_review', 'withdrawn']],
    ['declined', { ...FREE, status: 'declined' }, [], ['in_review']],
    ['one’s own', { ...FREE, own: true }, [], []],
    ['one of an archived season', { ...FREE, archived: true }, [], []],
  ] as const)(
    'an application %s has its answers in the strip and the rest behind the dots',
    async (_, facts, answers, rare) => {
      const strip = await formAt('strip', facts);
      const dots = await formAt('rare', facts);
      expect(toOf(strip)).toEqual(answers);
      expect(toOf(dots)).toEqual(rare);
      // Nothing is offered twice, and nothing of the moves is left out.
      expect([...toOf(strip), ...toOf(dots)].sort()).toEqual([...movesOf(facts)].sort());
      // The one orange button is the acceptance.
      const primary = [...movesIn(strip), ...movesIn(dots)].filter((move) => move.primary);
      expect(primary.map((move) => move.to)).toEqual(
        (answers as readonly string[]).includes('accepted') ? ['accepted'] : [],
      );
      for (const [markup, moves] of [
        [strip, answers],
        [dots, rare],
      ] as const) {
        if (moves.length === 0) {
          expect(markup).not.toContain('<form');
          continue;
        }
        expect(markup).toMatch(/<input type="hidden" name="expected" value="7"/);
        expect(markup).toContain(
          `action="/admin/applications/${APPLICATION}/status?status=submitted"`,
        );
      }
    },
  );

  test('the box says whom the email goes to and in which language, and is ticked', async () => {
    for (const place of ['strip', 'rare'] as const) {
      const markup = await formAt(place, FREE);
      const box = /<input[^>]*type="checkbox"[^>]*>/.exec(markup)?.[0] ?? '';
      expect(box, place).toMatch(/\sname="email"/);
      expect(box, place).toMatch(/\schecked\b/);
      expect(markup, place).toContain('Email Elena in Romanian');
      const left = await formAt(place, FREE, { email: false });
      expect(/<input[^>]*type="checkbox"[^>]*>/.exec(left)?.[0], place).not.toMatch(/\schecked\b/);
    }
  });

  test('without an address there is no box: the strip says that no email goes out', async () => {
    const strip = await formAt('strip', FREE, { person: null });
    expect(strip).not.toContain('type="checkbox"');
    expect(strip).toContain(t('applications.ask.noAddress'));
    expect(await formAt('rare', FREE, { person: null })).not.toContain('type="checkbox"');
  });

  test('the strip says by which day the season promised an answer, when it did', async () => {
    expect(await formAt('strip', FREE, { day: '9 June' })).toContain('by 9 June');
    expect(await formAt('strip', FREE)).not.toMatch(/\bby\b/);
  });

  test('the button a person went back from takes the focus, the dots for what is behind them', async () => {
    const focused = (markup: string): string[] =>
      [...markup.matchAll(/<button\b[^>]*\sautofocus[^>]*>/g)].map((found) => found[0]);
    expect(focused(await formAt('strip', FREE))).toEqual([]);
    const declined = focused(await formAt('strip', FREE, { from: 'declined' }));
    expect(declined).toHaveLength(1);
    expect(declined[0]).toContain('value="declined"');
    expect(focused(await formAt('rare', FREE, { from: 'declined' }))).toEqual([]);
    const withdrawn = focused(await formAt('rare', FREE, { from: 'withdrawn' }));
    expect(withdrawn).toHaveLength(1);
    expect(withdrawn[0]).toContain('popovertarget="ap-rare"');
  });
});

describe('the change of a status in a row of the list', () => {
  test('has a button for each move, and posts as one ticked row', async () => {
    const markup = await formAt('moves', FREE);
    expect(toOf(markup)).toEqual([...movesOf(FREE)]);
    expect(markup).toContain(`<input type="hidden" name="item" value="${APPLICATION}:7"`);
    expect(markup).toMatch(/<input type="checkbox" name="email"[^>]*\bchecked/);
    expect(markup).toContain('action="/admin/applications/status?status=submitted"');
  });

  test('opens them with the badge itself, which names the list of its own row', async () => {
    const row = await formAt('row', FREE);
    const opens = /<button\b[^>]*\sclass="ap-status-open"[^>]*>/.exec(row)?.[0] ?? '';
    const list = /\spopovertarget="([^"]+)"/.exec(opens)?.[1] ?? 'none';
    expect(opens).toContain('type="button"');
    expect(row).toContain(t('applications.status.submitted'));
    const moves = await formAt('moves', FREE);
    expect(moves).toMatch(new RegExp(`<form[^>]*\\sid="${list}"[^>]*\\spopover="auto"`));
  });

  test('keeps the box of the email out of the row, where a box ticks the person', async () => {
    expect(await formAt('row', FREE)).not.toContain('type="checkbox"');
    expect(await formAt('row', FREE)).not.toContain('<form');
  });

  test.each([
    ['one’s own', { ...FREE, own: true }],
    ['one of an archived season', { ...FREE, archived: true }],
  ])('%s has its badge and nothing to open', async (_, facts) => {
    const row = await formAt('row', facts);
    expect(row).toContain(t('applications.status.submitted'));
    expect(row).not.toContain('<button');
    expect(await formAt('moves', facts)).not.toContain('<form');
  });
});

test.each(['moves', 'strip', 'rare'] as const)(
  'Enter on the box of the %s presses a button that sends nothing',
  async (place) => {
    const markup = await formAt(place, FREE);
    const form = markup.slice(markup.indexOf('<form'));
    const first = /<button\b[^>]*>/.exec(form)?.[0] ?? '';
    expect(first).toMatch(/formmethod="dialog"/);
    expect(first).toMatch(/tabindex="-1"/);
    // A button that is switched off is passed over by a browser, which presses the next one: a change of status.
    expect(first).not.toMatch(/\s(?:disabled|name|value)\b/);
  },
);

describe('the bar of a selection', () => {
  const NOTHING = { decide: false, export: false, remind: false, move: false };

  async function barWith(rights: Partial<typeof NOTHING>, more: Record<string, unknown> = {}) {
    const container = await AstroContainer.create();
    return container.renderToString(SelectionBar, {
      props: {
        view: VIEW,
        rights: { ...NOTHING, ...rights },
        url: new URL('https://app.example.org/people?status=submitted'),
        locale: 'en',
        ticked: 3,
        ...more,
      },
    });
  }
  const sheetOf = (markup: string): string => markup.slice(markup.indexOf('id="ap-change"'));

  test('posts a status with the box of the emails from its sheet, and the ticked rows to the export', async () => {
    const markup = await barWith({ decide: true, export: true });
    expect(markup).toMatch(/<form id="ap-selection"[^>]*method="post"/);
    expect(markup).toContain('action="/admin/applications/status?status=submitted"');
    expect(markup).toContain('formaction="/admin/applications/export?status=submitted"');
    const sheet = sheetOf(markup);
    // Nobody is moved back to the status an application is sent in.
    expect(toOf(sheet)).toEqual(STATUSES.filter((status) => status !== 'submitted'));
    for (const tag of sheet.match(/<button\b[^>]*\sname="to"[^>]*>/g) ?? []) {
      expect(tag).toContain('form="ap-selection"');
    }
    const box = /<input\b[^>]*\sname="email"[^>]*>/.exec(sheet)?.[0] ?? '';
    expect(box).toContain('form="ap-selection"');
    expect(box).toMatch(/\schecked\b/);
  });

  test('opens its sheet by a button, and is drawn open when a post named no status', async () => {
    const closed = await barWith({ decide: true });
    expect(closed).toContain('popovertarget="ap-change"');
    expect(closed).not.toMatch(/<dialog\b[^>]*\sopen\b/);
    const open = await barWith({ decide: true }, { asks: true, email: false });
    expect(open).toMatch(/<dialog\b[^>]*\sid="ap-change"[^>]*\sopen\b/);
    expect(/<input\b[^>]*\sname="email"[^>]*>/.exec(sheetOf(open))?.[0]).not.toMatch(/\schecked\b/);
  });

  test('Enter on a ticked row presses a button that names no status, and the page then asks for one', async () => {
    const markup = await barWith({ decide: true, export: true, remind: true, move: true });
    const first = /<button type="submit"[^>]*>/.exec(markup)?.[0] ?? '';
    expect(first).toContain('hidden');
    expect(first).not.toMatch(/name=|value=|formaction=|formnovalidate/);
  });

  test('draws only what the person may do', async () => {
    const reads = await barWith({ export: true });
    expect(reads).not.toContain('name="to"');
    expect(reads).toContain('value="choose"');
    const decides = await barWith({ decide: true });
    expect(decides).toContain('name="to"');
    expect(decides).not.toContain('value="choose"');
    expect(decides).not.toContain('data-ap-move-open');
    const moves = await barWith({ move: true });
    expect(moves).toContain('popovertarget="ap-move"');
    expect(moves).not.toContain('id="ap-acts"');
    const reminds = await barWith({ remind: true });
    expect(reminds).toContain('formaction="/admin/applications/remind?status=submitted"');
  });

  test('says how many are ticked, and leads back to the list with nobody ticked', async () => {
    const markup = await barWith({ decide: true });
    expect(markup).toMatch(/data-pick-count[^>]*>\s*3 people\s*</);
    expect(markup).toMatch(/<a\b[^>]*href="\/people\?season=all&amp;status=submitted"/);
  });
});
