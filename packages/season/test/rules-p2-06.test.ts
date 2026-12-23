// docs/hardening.md, "P2-06 — checklists and the acknowledgement of the rules": the rules of
// packages/season/src/checklists that need no database, each written from its sentence. Names are invented.
import { describe, expect, test } from 'vitest';

import type { Block, RuleCard, RuleTone } from '@platform/content/blocks';

import { checklistRefusalOf } from '../src/checklists/errors.ts';
import { cardsOf, checklistKeys } from '../src/checklists/rules.ts';

/** A card of `tone` whose items are given by key and English text. */
function card(tone: RuleTone, title: string, items: [string, string][]): RuleCard {
  return {
    tone,
    title: { en: title },
    items: items.map(([key, text]) => ({ key, text: { en: text } })),
  };
}

function ruleCards(key: string, cards: RuleCard[]): Block {
  return { key, type: 'rule_cards', cards };
}

// A text with a variable no value is given for does not resolve.
const UNRESOLVED = 'Arrive on {nothere}';

const BLOCKS: Block[] = [
  { key: 'bexample001', type: 'rich_text', body: { en: 'Some words about the rules.' } },
  ruleCards('bexample002', [
    card('do', 'Do', [['iexampledo1', 'Be kind']]),
    card('dont', 'Do not', [['iexampledn1', 'Shout']]),
    card('note', 'Prepare', [
      ['iexamplent1', 'Read the guide'],
      ['iexamplent2', UNRESOLVED],
    ]),
    card('bring', 'Pack', [['iexamplebr1', 'A water bottle']]),
    // A card whose title does not resolve is not drawn, so none of its items is counted.
    card('bring', UNRESOLVED, [['iexamplebr2', 'A hat']]),
    // A card with no item left to draw is not drawn.
    card('note', 'Empty after resolving', [['iexamplent3', UNRESOLVED]]),
  ]),
  ruleCards('bexample003', [card('bring', 'More to pack', [['iexamplebr3', 'A towel']])]),
];

describe('only note and bring cards are checklists', () => {
  test('conduct cards are left out of the checklists and kept in the conduct', () => {
    const keys = checklistKeys(BLOCKS, undefined);
    expect(keys).toContain('iexamplent1');
    expect(keys).toContain('iexamplebr1');
    expect(keys).not.toContain('iexampledo1');
    expect(keys).not.toContain('iexampledn1');
    const conduct = cardsOf(BLOCKS, ['do', 'dont'], 'en', undefined);
    expect(conduct.map((each) => each.tone)).toEqual(['do', 'dont']);
  });

  test('an item or a card that does not resolve is neither drawn nor counted', () => {
    const cards = cardsOf(BLOCKS, ['note', 'bring'], 'en', undefined);
    expect(cards.map((each) => each.title)).toEqual(['Prepare', 'Pack', 'More to pack']);
    expect(cards[0]?.items.map((item) => item.key)).toEqual(['iexamplent1']);
    expect(checklistKeys(BLOCKS, undefined)).toEqual(['iexamplent1', 'iexamplebr1', 'iexamplebr3']);
  });

  test('an item resolves once its variable has a value', () => {
    const values = new Map([['nothere', 'Monday']]);
    expect(checklistKeys(BLOCKS, values)).toEqual([
      'iexamplent1',
      'iexamplent2',
      'iexamplebr1',
      'iexamplebr2',
      'iexamplent3',
      'iexamplebr3',
    ]);
  });
});

describe('a refusal of the database maps to a named code', () => {
  test('a check names its guard, and any other check is invalid', () => {
    const refusal = (constraint: string) => checklistRefusalOf({ code: '23514', constraint })?.code;
    expect(refusal('checklist_state_archived')).toBe('archived');
    expect(refusal('checklist_state_item')).toBe('not_on_list');
    expect(refusal('rules_ack_current')).toBe('stale');
    expect(refusal('checklist_state_guard')).toBe('invalid');
    expect(refusal('some_other_check')).toBe('invalid');
  });

  test('a foreign key or row security is not_found, a value out of form is invalid', () => {
    expect(checklistRefusalOf({ code: '23503' })?.code).toBe('not_found');
    expect(checklistRefusalOf({ code: '42501' })?.code).toBe('not_found');
    expect(checklistRefusalOf({ code: '22P02' })?.code).toBe('invalid');
    expect(checklistRefusalOf({ code: '22003' })?.code).toBe('invalid');
  });

  test('an error this module does not name is left to the caller', () => {
    expect(checklistRefusalOf({ code: '23505', constraint: 'rules_ack_once' })).toBeUndefined();
    expect(checklistRefusalOf(new Error('boom'))).toBeUndefined();
    expect(checklistRefusalOf(null)).toBeUndefined();
    expect(checklistRefusalOf('42501')).toBeUndefined();
  });
});
