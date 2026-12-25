/**
 * The data of the one-page form with invented values (docs/slices/P1-19.md): an `OnePage` as `loadOnePage`
 * makes it, for the tests that draw the page without a database. The lists are the form's own.
 */
import { LIMITS } from '../../../../packages/apply/src/core.ts';
import type { Definition } from '../../../../packages/forms/src/definition.ts';
import { type Locale, translator } from '../../../../packages/i18n/src/index.ts';
import type { OnePage } from '../../src/components/apply/one.ts';
import { listsOf } from '../../src/components/apply/words.ts';

/** One question of each kind that is drawn, one of them sensitive. */
export const QUESTIONS_OF_EVERY_KIND: Definition = {
  questions: [
    {
      key: 'play',
      type: 'multiple_choice',
      class: 'C1',
      required: true,
      label: { en: 'What do you play?' },
      options: [
        { key: 'guitar', label: { en: 'Guitar' } },
        { key: 'piano', label: { en: 'Piano <b>' } },
      ],
    },
    { key: 'swim', type: 'yes_no', class: 'C1', required: true, label: { en: 'Can you swim?' } },
    { key: 'cook', type: 'rating', scale: 5, class: 'C1', required: false, label: { en: 'Cook?' } },
    {
      key: 'sleep',
      type: 'short_text',
      maxLength: 100,
      class: 'C3',
      required: false,
      label: { en: 'Do you sleep well?' },
    },
    {
      key: 'letter',
      type: 'file',
      kinds: ['pdf'],
      class: 'C1',
      required: false,
      label: { en: 'A letter' },
    },
  ],
} as unknown as Definition;

export function onePage(locale: Locale, more: Partial<OnePage> = {}): OnePage {
  return {
    locale,
    season: {
      slug: 'example-2027',
      name: 'Example Camp 2027',
      startsOn: '2027-07-10',
      endsOn: '2027-07-17',
      trainingDay: '2027-06-12',
      evaluationDay: null,
      answersOn: null,
      contributionDueOn: null,
      travelDueOn: null,
      statedAge: null,
      closesOn: '2027-05-30',
      place: 'Example Hall',
      costs: [{ region: 'Example Region', amount: '€120', note: null }],
      photo: null,
    },
    lists: { ...listsOf(locale, translator(locale)), churches: ['Example Church'] },
    limits: LIMITS,
    who: 'new',
    email: { value: '', fixed: false },
    asksCode: true,
    editing: undefined,
    values: new Map(),
    given: { pastor: false, guardian: false },
    minor: false,
    questions: undefined,
    consents: {
      privacy: 'https://example.org/privacy',
      rules: 'https://example.org/rules',
      texts: 'a b c d',
      refs: { privacy: 'a', conduct: 'b', photo: 'c', newsletter: 'd' },
      renewed: [],
    },
    token: 'example-token',
    botCheck: undefined,
    code: undefined,
    errors: [],
    notice: undefined,
    ...more,
  };
}
