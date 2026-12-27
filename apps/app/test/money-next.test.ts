/**
 * Who does what next with a team's money (docs/slices/P1-22.md, 3.6; docs/slices/P1-23.md, picture 32;
 * src/components/finance/next.ts): one line for each team, what waits for the reader before what waits for somebody else,
 * no team closed before the season is over, and nobody led to review or to close what they confirmed themselves.
 */
import { translator } from '@platform/i18n';
import { describe, expect, test } from 'vitest';

import { closingAt, nextOf, type NextReader } from '../src/components/finance/next.ts';
import { nextLine } from '../src/components/finance/next-words.ts';
import type { SeasonMoney, TeamPart } from '../src/components/finance/season.ts';

import {
  ANA,
  heldOf,
  ledgerOf,
  NAMES,
  ORCHARD,
  partOf,
  RADU,
  waitingOf,
} from './support/money-world.ts';

const READER: NextReader = { person: ANA, review: true, close: true, cash: true };
const spent = (
  state: SeasonMoney['pot']['figures']['spending'][number]['state'],
  count: number,
): TeamPart['figures']['spending'] => [
  {
    state,
    count,
    unrated: 0,
    money: { amountMinor: 100, currency: 'USD' },
    base: { amountMinor: 100, currency: 'USD' },
  },
];
const team = (figures: Partial<TeamPart['figures']> = {}, more: Partial<TeamPart> = {}): TeamPart =>
  partOf(1, ORCHARD, 'Livada Veche', figures, more);
const held = (state: Parameters<typeof heldOf>[0], more = {}): Partial<TeamPart> => ({
  ledger: ledgerOf(ORCHARD, { reconciliation: heldOf(state, more) }),
});

describe('nextOf', () => {
  test('what the reader has to review comes before all that waits for somebody else', () => {
    const part = team(
      { spending: spent('submitted', 2), unconfirmed: 1 },
      {
        queue: [waitingOf(1), waitingOf(2)],
        authors: [{ team: ORCHARD, author: RADU, state: 'queried', count: 1 }],
      },
    );
    expect(nextOf(part, READER, false)).toEqual({ step: 'review', mine: true, count: 2 });
  });

  test('expenses that wait for another reviewer are said, and are not the reader’s', () => {
    const part = team({ spending: spent('submitted', 2) });
    expect(nextOf(part, READER, false)).toEqual({ step: 'review', mine: false, count: 2 });
  });

  test('then a question, the cash that is not confirmed, and what was begun and not sent', () => {
    const asked = { team: ORCHARD, author: RADU, state: 'queried' as const, count: 1 };
    const begun = { team: ORCHARD, author: ANA, state: 'draft' as const, count: 3 };
    expect(nextOf(team({ unconfirmed: 1 }, { authors: [begun, asked] }), READER, false)).toEqual({
      step: 'answer',
      mine: false,
      person: RADU,
    });
    expect(nextOf(team({ unconfirmed: 1 }, { authors: [begun] }), READER, false)).toEqual({
      step: 'cash',
      person: RADU,
    });
    expect(nextOf(team({}, { authors: [begun] }), READER, false)).toEqual({
      step: 'send',
      mine: true,
      person: ANA,
      count: 3,
    });
  });

  test('the sum of a team is asked of its leader only after the season’s last day', () => {
    expect(nextOf(team(), READER, false)).toEqual({ step: 'has', person: RADU });
    expect(nextOf(team(), READER, true)).toEqual({ step: 'sum', person: RADU, again: false });
    // A team with no money has no sum to confirm.
    const empty = team({}, { ledger: ledgerOf(ORCHARD, { live: [] }) });
    expect(nextOf(empty, READER, true)).toEqual({ step: 'none' });
  });

  test('a team is reviewed, closed, or confirmed again after it was sent back', () => {
    expect(nextOf(team({}, held('confirmed')), READER, true)).toEqual({ step: 'read', mine: true });
    expect(nextOf(team({}, held('reviewed')), READER, true)).toEqual({ step: 'close', mine: true });
    expect(nextOf(team({}, held('returned')), READER, true)).toEqual({
      step: 'sum',
      person: RADU,
      again: true,
    });
    expect(nextOf(team({}, held('closed')), READER, true)).toMatchObject({ step: 'closed' });
  });

  test('nobody is led to review or to close what they confirmed themselves', () => {
    for (const [state, step] of [
      ['confirmed', 'read'],
      ['reviewed', 'close'],
    ] as const) {
      const own = team({}, held(state, { confirmedBy: ANA }));
      expect(nextOf(own, READER, true)).toEqual({ step, mine: false });
    }
  });

  test('without the permission the step is somebody else’s', () => {
    const reads = { ...READER, review: false, close: false, cash: false };
    expect(nextOf(team({}, held('confirmed')), reads, true)).toEqual({ step: 'read', mine: false });
    expect(nextOf(team({}, held('reviewed')), reads, true)).toEqual({ step: 'close', mine: false });
    expect(nextOf(team({ advances: [] }), reads, false)).toMatchObject({
      step: 'hand',
      mine: false,
    });
  });

  test('a team without a leader, or not opened to its own yet, has no cash to be handed', () => {
    const alone = team({ advances: [] }, { leaders: [], leaderless: true });
    expect(nextOf(alone, READER, false)).toEqual({ step: 'leader' });
    const hidden = team({ advances: [] }, { secret: true });
    expect(nextOf(hidden, READER, false)).toEqual({ step: 'opening' });
    expect(nextOf(team({ advances: [] }), READER, false)).toEqual({
      step: 'hand',
      mine: true,
      person: RADU,
    });
  });
});

describe('closingAt', () => {
  test('counts the steps behind a team, none while something waits', () => {
    const at = (more: Partial<TeamPart>) => closingAt(team({}, more));
    expect(at({ ledger: ledgerOf(ORCHARD, { pending: 2 }) })).toBe(0);
    expect(at({})).toBe(1);
    expect(at(held('confirmed'))).toBe(2);
    expect(at(held('reviewed'))).toBe(3);
    expect(at(held('closed'))).toBe(4);
    // Sent back, the leader confirms it again.
    expect(at(held('returned'))).toBe(1);
  });
});

describe('nextLine', () => {
  test('names whoever does it, and says to the reader what is theirs', () => {
    const t = translator('en');
    const line = (part: TeamPart, over = true) =>
      nextLine(t, 'en', NAMES, nextOf(part, READER, over));
    expect(line(team({}, held('confirmed')))).toMatchObject({
      text: 'You review the sum',
      face: { kind: 'reader' },
      mine: true,
    });
    const own = line(team({}, held('confirmed', { confirmedBy: ANA })));
    expect(own).toMatchObject({ text: 'The sum waits for its review', mine: false });
    expect(line(team(), false)).toMatchObject({ text: 'Radu has the cash', mine: false });
  });
});
