// The parts of the kit that make moving and completing quick (docs/slices/P1-23.md, sections 8 and 9), as far as they
// need no browser: which answers hold what is typed, which rows lie between two, what letting go over a team does, how
// fast a list scrolls at its edge, what the numbers are called, and the colour of a team. What the scripts do on a page
// is in tests/e2e/specs/complete.spec.ts, what the routes answer in complete.integration.test.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, test, vi } from 'vitest';

import { searchWords } from '@platform/db/search';

import { holds, narrowed } from '../src/components/panel/complete.ts';
import { type DragWords, foreseen, namesIn, pull } from '../src/components/panel/drag.ts';
import { TEAM_COLOURS, teamColour } from '../src/components/panel/faces.ts';
import { isPageKey } from '../src/components/panel/keys.ts';
import { between, tooMany } from '../src/components/panel/pick-bar.ts';
import { counted, filled } from '../src/components/panel/said.ts';

describe('the answers that are there while a new one is asked for', () => {
  const ANSWERS = [
    { value: '1', name: 'Poiana Lungă', detail: 'Dealul Mare' },
    { value: '2', name: 'Dealul Nucilor' },
    { value: '3', name: 'Valea Mică' },
  ];

  test('hold every word, in the name or in the line under it, without case and accents', () => {
    expect(holds({ name: 'Poiana Lungă', detail: 'Dealul Mare' }, searchWords('LUNGA deal'))).toBe(
      true,
    );
    expect(holds({ name: 'Poiana Lungă' }, searchWords('lunga deal'))).toBe(false);
  });

  test('come with those first whose name begins with what is typed', () => {
    expect(narrowed(ANSWERS, searchWords('deal')).map((each) => each.value)).toEqual(['2', '1']);
    expect(narrowed(ANSWERS, searchWords('nuc')).map((each) => each.value)).toEqual(['2']);
    expect(narrowed(ANSWERS, searchWords('xyz'))).toEqual([]);
  });
});

test('a range has both its ends, whichever was ticked first', () => {
  expect(between(2, 5)).toEqual([2, 3, 4, 5]);
  expect(between(5, 2)).toEqual([2, 3, 4, 5]);
  expect(between(3, 3)).toEqual([3]);
});

describe('what letting go over a team does', () => {
  const SAYS: DragWords = {
    here: 'Place {name} here',
    hereMany: 'Place {count} here',
    then: '{count} of {of} then',
    drop: '',
    taken: '',
    back: '',
    already: 'Already here',
  };
  const said = (hand: { short: string; from?: string }[], target: object) =>
    foreseen(SAYS, hand, { id: 'north', ...target }, 'en');
  const [ana, ion, eva] = [{ short: 'Ana' }, { short: 'Ion' }, { short: 'Eva', from: 'north' }];

  test('is said before: who comes, and how many there are then', () => {
    expect(said([ana], { has: 7, of: 8 })).toEqual({
      text: 'Place Ana here, 8 of 8 then',
      takes: true,
    });
    expect(said([ana, ion], { has: 5, of: 8 }).text).toBe('Place 2 here, 7 of 8 then');
    expect(said([ana, ion], {}).text).toBe('Place 2 here');
  });

  test('counts nobody twice who is there', () => {
    expect(said([ana, eva], { has: 5, of: 8 }).text).toBe('Place Ana here, 6 of 8 then');
    expect(said([eva], { has: 5, of: 8 })).toEqual({ text: 'Already here', takes: false });
  });

  test('is nothing where the team takes nobody, and the reason is said', () => {
    expect(said([ana], { has: 1, of: 8, refuses: 'Closed' })).toEqual({
      text: 'Closed',
      takes: false,
    });
  });

  test('a full team takes one more', () => {
    expect(said([ana], { has: 8, of: 8 })).toEqual({
      text: 'Place Ana here, 9 of 8 then',
      takes: true,
    });
  });
});

test('more in hand than one press takes are refused in the words of the bar of their list', () => {
  const SAID = 'No more than 100 at once';
  /** A list with this bar; what is asked of it is all a page gives. */
  const list = (most: string | undefined): Element => {
    const bar = {
      dataset: most === undefined ? {} : { most },
      querySelector: () => (most === undefined ? null : { textContent: `\n  ${SAID} ` }),
    };
    return { closest: () => null, querySelector: () => bar } as unknown as Element;
  };
  const inside = (round: Element) => ({ closest: () => round }) as unknown as Element;
  expect(tooMany(list('100'), 101)).toBe(SAID);
  expect(tooMany(list('100'), 100)).toBeUndefined();
  expect(tooMany(list(undefined), 4000)).toBeUndefined();
  // The rows are dragged in a part of the list, or the list lies in what they are dragged in.
  expect(tooMany(inside(list('100')), 101)).toBe(SAID);
  const none = { closest: () => null, querySelector: () => null } as unknown as Element;
  expect(tooMany(none, 4000)).toBeUndefined();
});

test('the hand names three and leaves the others to its number', () => {
  const hand = ['Ana', 'Ion', 'Eva', 'Dan'].map((short) => ({ short }));
  expect(namesIn(hand.slice(0, 3))).toBe('Ana, Ion, Eva');
  expect(namesIn(hand)).toBe('Ana, Ion, Eva\u2026');
});

test('a list scrolls near its edges, faster the nearer, and not in the middle', () => {
  expect(pull(300, 0, 600)).toBe(0);
  expect(pull(40, 0, 600)).toBeLessThan(0);
  expect(pull(5, 0, 600)).toBeLessThan(pull(40, 0, 600));
  expect(pull(595, 0, 600)).toBe(-pull(5, 0, 600));
  // Past the edge it is no faster than at it.
  expect(pull(-500, 0, 600)).toBe(pull(0, 0, 600));
  // A low list keeps a middle.
  expect(pull(40, 0, 80)).toBe(0);
});

test('a number is said in the form its language gives it', () => {
  const forms = { one: '{count} om', few: '{count} oameni', other: '{count} de oameni' };
  expect([1, 3, 20, 1200].map((count) => counted(forms, count, 'ro'))).toEqual([
    '1 om',
    '3 oameni',
    '20 de oameni',
    '1.200 de oameni',
  ]);
  expect(filled('{a} and {b}', { a: '1' })).toBe('1 and {b}');
});

test('the first twelve teams of a season have a colour each, and the next twelve the same with a second mark', () => {
  expect(TEAM_COLOURS).toHaveLength(12);
  expect(TEAM_COLOURS.map((_, order) => teamColour(order))).toEqual([...TEAM_COLOURS]);
  expect(teamColour(7)).not.toBe(teamColour(0));
  expect(teamColour(12)).toBe(`${TEAM_COLOURS[0]}-2`);
  const looks = Array.from({ length: 24 }, (_, order) => teamColour(order));
  expect(new Set(looks).size).toBe(24);
  expect(teamColour(24)).toBe(teamColour(0));
});

test('each colour of a team is drawn: its token, and a mark of its own where it comes a second time', () => {
  const css = readFileSync(
    fileURLToPath(new URL('../src/components/panel/face.css', import.meta.url)),
    'utf8',
  );
  const tokens = readFileSync(
    fileURLToPath(new URL('../../../packages/ui/src/tokens.css', import.meta.url)),
    'utf8',
  );
  for (const colour of TEAM_COLOURS) {
    // `|=` takes the colour and the same with its second mark.
    expect(css).toContain(`[data-team|='${colour}'] {\n  --pk-team: var(--mp-team-${colour});`);
    // Once for a light page, and for a dark one by the person's choice and by the device's.
    expect(tokens.split(`--mp-team-${colour}:`)).toHaveLength(4);
  }
  const second = /\[data-team\$='-2'\] \{([^}]*)\}/.exec(css)?.[1];
  expect(second).toContain('--pk-team-mark: radial-gradient(');
  expect(second).toContain('--pk-team-ring: inset');
  expect(css).toMatch(/\.pk-team::before \{[^}]*background: var\(--pk-team-mark,/);
  expect(css).toMatch(/\.pk-face \{[^}]*box-shadow: var\(--pk-team-ring, none\)/);
});

describe('a letter is a key of the page', () => {
  class Element {
    isContentEditable = false;
    field: string | undefined;
    closest = (): unknown =>
      this.field === undefined
        ? null
        : { matches: () => ['checkbox', 'radio'].includes(this.field ?? '') };
  }
  const pressed = (
    event: Partial<KeyboardEvent>,
    on: { field?: string; sheet?: boolean; off?: boolean } = {},
  ) => {
    vi.stubGlobal('HTMLElement', Element);
    vi.stubGlobal('document', {
      documentElement: { dataset: on.off === true ? { keys: 'off' } : {} },
      querySelector: () => (on.sheet === true ? {} : null),
    });
    const target = new Element();
    target.field = on.field;
    const answer = isPageKey({ key: 'x', target, ...event } as unknown as KeyboardEvent);
    vi.unstubAllGlobals();
    return answer;
  };

  test('on a row and on a box, which takes no letters', () => {
    expect(pressed({})).toBe(true);
    expect(pressed({}, { field: 'checkbox' })).toBe(true);
  });

  test('and not in a field, with a key held, over a sheet, or once something took it', () => {
    expect(pressed({}, { field: 'text' })).toBe(false);
    expect(pressed({ metaKey: true })).toBe(false);
    expect(pressed({ ctrlKey: true })).toBe(false);
    expect(pressed({ altKey: true })).toBe(false);
    expect(pressed({ isComposing: true })).toBe(false);
    expect(pressed({ defaultPrevented: true })).toBe(false);
    expect(pressed({}, { sheet: true })).toBe(false);
  });

  test('and not once the person turned them off, which leaves Escape as it is', () => {
    expect(pressed({}, { off: true })).toBe(false);
    expect(pressed({ key: 'Escape' }, { off: true })).toBe(true);
  });
});
