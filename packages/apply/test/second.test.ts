// The short second part of an application (docs/slices/P1-23.md, step B, parcel B7): the cards of somebody accepted,
// which of them take an answer, how many are missing, and which are changed only with a new code. Every name, date and
// answer is invented.
import { describe, expect, test } from 'vitest';

import type { OwnView } from '../src/application.ts';
import {
  missingOf,
  needsFreshCode,
  SECOND_CARDS,
  type SecondCard,
  secondPart,
} from '../src/second.ts';

const SENT = '2027-03-01T09:00:00.000Z';
const HEALTH = '2027-03-01T08:40:00.000Z';
const NO_TRAVEL = { savedAt: null, open: true };

function own(more: Partial<OwnView> = {}): OwnView {
  return {
    status: 'accepted',
    submittedAt: SENT,
    core: {
      tshirtSize: 'M',
      tshirtFit: 'unisex',
      emergency: { name: 'Ruth Example', phone: '+40700000002', relationship: 'parent' },
    },
    dependents: [],
    parts: { medical: { complete: true, at: HEALTH }, pastor: null, guardian: null },
    ...more,
  } as unknown as OwnView;
}

const byName = (cards: ReturnType<typeof secondPart>) =>
  new Map(cards.map((card) => [card.card, card]));

describe('the cards of the second part', () => {
  test('somebody accepted has the four, and nobody else has any', () => {
    expect(secondPart(own(), NO_TRAVEL).map(({ card }) => card)).toEqual([...SECOND_CARDS]);
    for (const status of ['draft', 'submitted', 'in_review', 'waitlisted', 'declined', 'withdrawn'])
      expect(secondPart(own({ status } as Partial<OwnView>), NO_TRAVEL), status).toEqual([]);
  });

  test('each says when it was given, and a card without its answer that it was not', () => {
    const saved = new Date('2027-05-02T10:00:00Z');
    const whole = byName(secondPart(own(), { savedAt: saved, open: true }));
    expect(whole.get('tshirt')?.givenAt).toBe(SENT);
    expect(whole.get('emergency')?.givenAt).toBe(SENT);
    expect(whole.get('health')?.givenAt).toBe(HEALTH);
    expect(whole.get('travel')?.givenAt).toBe(saved.toISOString());

    const empty = byName(
      secondPart(
        own({
          core: {},
          parts: { medical: { complete: false, at: HEALTH }, pastor: null, guardian: null },
        }),
        NO_TRAVEL,
      ),
    );
    for (const card of SECOND_CARDS) expect(empty.get(card)?.givenAt, card).toBeNull();
  });

  test('the T-shirt waits for each child that has a size to choose, and not for one too young for any', () => {
    const child = (age: number, tshirtSize?: string) =>
      ({ givenName: 'Tudor', age, ...(tshirtSize === undefined ? {} : { tshirtSize }) }) as const;
    const shirt = (dependents: readonly object[]) =>
      byName(secondPart(own({ dependents } as unknown as Partial<OwnView>), NO_TRAVEL)).get(
        'tshirt',
      )?.givenAt;
    expect(shirt([child(8)])).toBeNull();
    expect(shirt([child(8, '134')])).toBe(SENT);
    expect(shirt([child(0)])).toBe(SENT);
  });

  test('only the travel takes an answer once somebody is accepted, and none once the season has begun', () => {
    const takes = (open: boolean) =>
      secondPart(own(), { savedAt: null, open })
        .filter((card) => card.takes)
        .map(({ card }) => card);
    expect(takes(true)).toEqual(['travel']);
    expect(takes(false)).toEqual([]);
  });

  test('what is missing is what can still be given: a card that takes no answer is not asked for', () => {
    expect(missingOf(secondPart(own(), NO_TRAVEL))).toBe(1);
    expect(missingOf(secondPart(own({ core: {} }), NO_TRAVEL))).toBe(1);
    expect(missingOf(secondPart(own(), { savedAt: new Date(SENT), open: true }))).toBe(0);
    expect(missingOf(secondPart(own(), { savedAt: null, open: false }))).toBe(0);
    const all: ReadonlySet<SecondCard> = new Set(SECOND_CARDS);
    expect(missingOf(secondPart(own({ core: {} }), NO_TRAVEL, all))).toBe(3);
  });
});

describe('a new code before a change (the security review of the parcel)', () => {
  test('is asked for the health and for whom to call, once they were given', () => {
    expect(needsFreshCode('health', HEALTH)).toBe(true);
    expect(needsFreshCode('emergency', SENT)).toBe(true);
  });

  test('is not asked for the first answer, which overwrites nothing', () => {
    for (const card of SECOND_CARDS) expect(needsFreshCode(card, null), card).toBe(false);
  });

  test('is told with each card, so that the page of a change asks for it', () => {
    const asks = (more?: Partial<OwnView>) =>
      secondPart(own(more), { savedAt: new Date(SENT), open: true })
        .filter(({ freshCode }) => freshCode)
        .map(({ card }) => card);
    expect(asks()).toEqual(['emergency', 'health']);
    expect(asks({ core: {}, parts: { medical: null } } as unknown as Partial<OwnView>)).toEqual([]);
  });

  test('is not asked for the T-shirt and the travel, which the person reads on the page', () => {
    expect(needsFreshCode('tshirt', SENT)).toBe(false);
    expect(needsFreshCode('travel', SENT)).toBe(false);
  });
});
