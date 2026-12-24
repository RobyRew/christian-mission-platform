// The change of one application's status as it is drawn (src/components/applications/StatusForm.astro): in the
// card beside the record and in the bar over a phone's tab bar, the same moves, the version the page was drawn
// with and the box of the email, the next step first and as the one primary button. And the bar of a selection
// (SelectionBar.astro): its fields, its export, and its way to clear the ticked rows. Every id is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { viewOf } from '@platform/apply/staff/view';

import { movesOf, type MoveFacts } from '../src/components/applications/moves.ts';
import SelectionBar from '../src/components/applications/SelectionBar.astro';
import StatusForm from '../src/components/applications/StatusForm.astro';

const APPLICATION = '5eed0004-0000-4000-8000-0000000000d1';
const PAGE = new URL(`https://app.example.org/admin/applications/${APPLICATION}?status=submitted`);
const VIEW = viewOf(PAGE.searchParams);
const FREE: MoveFacts = {
  status: 'submitted',
  own: false,
  archived: false,
  consentMissing: false,
};

async function formAt(place: 'detail' | 'bar', facts: MoveFacts): Promise<string> {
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
      id: `form-${place}`,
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

describe('the change of a status, in the card and in the bar', () => {
  test.each([
    ['sent', FREE, 'in_review'],
    ['in review', { ...FREE, status: 'in_review' }, 'accepted'],
    [
      'a minor’s without a consent, in review',
      { ...FREE, status: 'in_review', consentMissing: true },
      undefined,
    ],
    ['accepted', { ...FREE, status: 'accepted' }, undefined],
  ] as const)(
    'an application %s offers its moves in both, the next step as the primary',
    async (_, facts, next) => {
      for (const place of ['detail', 'bar'] as const) {
        const markup = await formAt(place, facts);
        const moves = movesIn(markup);
        expect(moves.map((move) => move.to).sort(), place).toEqual([...movesOf(facts)].sort());
        expect(
          moves.filter((move) => move.primary).map((move) => move.to),
          place,
        ).toEqual(next === undefined ? [] : [next]);
        expect(markup, place).toMatch(/<input type="hidden" name="expected" value="7"/);
        expect(markup, place).toMatch(/<input type="checkbox" name="email"[^>]*\bchecked/);
        expect(markup, place).toContain(
          `action="/admin/applications/${APPLICATION}/status?status=submitted"`,
        );
      }
    },
  );

  test.each([
    ['one’s own', { ...FREE, own: true }],
    ['one of an archived season', { ...FREE, archived: true }],
  ])('%s has no form in either', async (_, facts) => {
    for (const place of ['detail', 'bar'] as const) {
      expect(await formAt(place, facts), place).not.toContain('<form');
    }
  });
});

describe('the bar of a selection', () => {
  async function barWith(rights: { decide: boolean; export: boolean }, ticked = false) {
    const container = await AstroContainer.create();
    return container.renderToString(SelectionBar, {
      props: {
        view: VIEW,
        rights: { ...rights, reasons: false },
        url: new URL('https://app.example.org/admin/applications?status=submitted'),
        locale: 'en',
        ticked,
      },
    });
  }

  test('posts a target status with the box of the emails, and the export of the ticked rows', async () => {
    const markup = await barWith({ decide: true, export: true });
    expect(markup).toMatch(/<form id="ap-selection"[^>]*method="post"/);
    expect(markup).toContain('action="/admin/applications/status?status=submitted"');
    expect(markup).toMatch(/<select name="to" required/);
    expect(markup).toMatch(/<input type="checkbox" name="email" checked/);
    expect(markup).toContain('formaction="/admin/applications/export?status=submitted"');
    expect(markup).not.toContain('<option value="submitted"');
  });

  test('offers each status of the menu as a button of the phone’s sheet, before the menu', async () => {
    const markup = await barWith({ decide: true, export: true });
    const menu = markup.indexOf('<select name="to"');
    const inMenu = [
      ...markup.slice(menu, markup.indexOf('</select>', menu)).matchAll(/<option value="([^"]+)"/g),
    ].map((found) => found[1]);
    const buttons = movesIn(markup).map((move) => move.to);
    expect(inMenu.length).toBeGreaterThan(0);
    expect(buttons).toEqual(inMenu);
    // The first `to` of a post is the one read, so the button's has to come before the menu's empty one.
    expect(markup.lastIndexOf('name="to"')).toBe(markup.indexOf('name="to"', menu));
  });

  test('Enter on a ticked row presses a button that names no status, and the menu then asks for one', async () => {
    const markup = await barWith({ decide: true, export: true });
    const first = /<button type="submit"[^>]*>/.exec(markup)?.[0] ?? '';
    expect(first).toContain('hidden');
    expect(first).not.toMatch(/name=|value=|formaction=|formnovalidate/);
  });

  test('draws only what the person may do', async () => {
    const reads = await barWith({ decide: false, export: true });
    expect(reads).not.toContain('name="to"');
    expect(reads).toContain('value="choose"');
    const decides = await barWith({ decide: true, export: false });
    expect(decides).toContain('name="to"');
    expect(decides).not.toContain('value="choose"');
  });

  test('clears the boxes ticked by hand with a reset, and a page drawn ticked with a link', async () => {
    expect(await barWith({ decide: true, export: true })).toContain('type="reset"');
    const ticked = await barWith({ decide: true, export: true }, true);
    expect(ticked).not.toContain('type="reset"');
    expect(ticked).toMatch(
      /<a class="ap-bar-clear" href="\/admin\/applications\?status=submitted"/,
    );
  });
});
