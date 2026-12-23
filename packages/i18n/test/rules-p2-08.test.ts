/**
 * Rule of P2-08 (docs/hardening.md, "The rules their builders named", "P2-08 — campaigns, announcements, the
 * newsletter notice"): the Romanian and Spanish starter texts of a campaign have the same variables, the
 * `{...}` names of a campaign's text, as the English ones, and no text equals the English one. The variables
 * are read with the grammar of a campaign's variables, whose names hold dots, which `holesOf` does not see.
 */
import { describe, expect, test } from 'vitest';

import { MESSAGES, type MessageKey } from '../src/index.ts';

const VARIABLE = /\{([a-z][a-z0-9_]*(?:\.[a-z0-9_-]+){0,2})\}/g;

const STARTER_KEYS = [
  'campaign.starter.welcome.subject',
  'campaign.starter.welcome.body',
  'campaign.starter.logistics.subject',
  'campaign.starter.logistics.body',
] as const satisfies readonly MessageKey[];

function variablesOf(text: string | undefined): string[] {
  return [...new Set([...(text ?? '').matchAll(VARIABLE)].map((match) => match[1] ?? ''))].sort();
}

describe('P2-08: the starter texts of a campaign', () => {
  test.each(STARTER_KEYS)('%s names variables in English', (key) => {
    expect(variablesOf(MESSAGES.en[key]).length).toBeGreaterThan(0);
  });

  test.each(['ro', 'es'] as const)('%s texts have the variables of the English ones', (locale) => {
    for (const key of STARTER_KEYS) {
      expect(variablesOf(MESSAGES[locale][key]), `${locale} ${key}`).toEqual(
        variablesOf(MESSAGES.en[key]),
      );
    }
  });

  test.each(['ro', 'es'] as const)('no %s text equals the English one', (locale) => {
    for (const key of STARTER_KEYS) {
      const text = MESSAGES[locale][key];
      expect(text, `${locale} ${key}`).toBeTypeOf('string');
      expect(text, `${locale} ${key}`).not.toBe(MESSAGES.en[key]);
    }
  });
});
