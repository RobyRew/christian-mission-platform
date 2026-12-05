/**
 * The words of the two public forms that the review of docs/slices/P1-09.md ruled on ("After the review:
 * part 1", rulings 19, 21 and 22): the sentence for a body the site could not read, the sentence under the
 * forms about how what is sent is used, and the key of a choice the form no longer draws.
 */
import { describe, expect, test } from 'vitest';

import { LOCALES, MESSAGES } from '@platform/i18n';

/** The words each language uses to say that what was typed is still in the form. */
const STILL_HERE = { en: 'still here', ro: 'a rămas aici', es: 'sigue aquí' } as const;

describe('the words of the contact forms', () => {
  test.each([...LOCALES])(
    'in %s, a body the site could not read has a sentence that does not say the input was kept',
    (locale) => {
      const words: Readonly<Record<string, string>> = MESSAGES[locale];
      const unreadable = words['contact.unreadable'];
      expect(unreadable).toBeDefined();
      expect(unreadable).not.toBe(words['contact.resend']);
      expect(unreadable?.toLowerCase()).not.toContain(STILL_HERE[locale]);
      // The sentence for a refused token keeps saying it, since there the input is drawn back.
      expect(words['contact.resend']?.toLowerCase()).toContain(STILL_HERE[locale]);
    },
  );

  test('the sentence about how a message is used covers a proposal’s phone and place', () => {
    const privacy = MESSAGES.en['contact.privacy'];
    expect(privacy).toContain('name');
    expect(privacy).toContain('email address');
    expect(privacy).toContain('phone number');
    expect(privacy).toContain('place');
  });

  test.each([...LOCALES])('in %s, no key asks to choose a kind of site from a list', (locale) => {
    // The site is drawn as radios (ruling 22).
    expect(Object.keys(MESSAGES[locale])).not.toContain('proposal.choose.site');
  });
});
