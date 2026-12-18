// The words of the lifecycle panel's rules of retention (docs/slices/P4-02.md; hardening review H1): every
// rule a retention run records has a name and a sentence in RULE_WORDS, each written in the three languages.
// `/admin/lifecycle` reads RULE_WORDS[run.rule] for each run it lists, so a rule without its words drew
// nothing there. The removal of invitations that ended without becoming a role (0063) records its own run
// (`role_invitation`) since the hardening review, and is named here beside the rules of RUN_RULES.
import { describe, expect, test } from 'vitest';

import { RUN_RULES } from '@platform/db/lifecycle/periods';
import { LOCALES, MESSAGES } from '@platform/i18n';

import { RULE_WORDS } from '../src/components/lifecycle/words.ts';

const WORDS: Readonly<Record<string, { name: string; text: string } | undefined>> = RULE_WORDS;

describe('the words of the rules of retention', () => {
  const rules = [...new Set<string>([...RUN_RULES, 'role_invitation'])];

  test.each(rules)('%s has a name and a sentence in every language', (rule) => {
    const words = WORDS[rule];
    expect(words, `${rule} has no words`).toBeDefined();
    if (words === undefined) return;
    for (const locale of LOCALES) {
      const messages = MESSAGES[locale] as Readonly<Record<string, string | undefined>>;
      for (const key of [words.name, words.text]) {
        expect([locale, key, (messages[key] ?? '').trim() !== '']).toEqual([locale, key, true]);
      }
    }
  });

  test('the removal of ended role invitations is named, apart from every other rule', () => {
    const names = Object.values(WORDS).map((words) => words?.name);
    expect(WORDS['role_invitation']?.name).toBe('lifecycle.rule.role_invitation');
    expect(new Set(names).size).toBe(names.length);
  });
});
