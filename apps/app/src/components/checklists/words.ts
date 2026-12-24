/**
 * The words of the checklists' pages (docs/slices/P2-06.md): each refusal with its sentence and its status,
 * and the word of each tone of a card, which is the public page's (`blocks.ruleCards.<tone>`): one word for
 * one thing.
 */
import type { RuleTone } from '@platform/content/blocks';
import type { ChecklistErrorCode } from '@platform/season/checklists/errors';
import type { MessageKey, Translate } from '@platform/i18n';

/** The sentence of each refusal. */
export const REFUSAL_WORDS: Readonly<Record<ChecklistErrorCode, MessageKey>> = {
  not_found: 'checklists.error.not_found',
  invalid: 'checklists.error.invalid',
  no_rules: 'checklists.error.no_rules',
  stale: 'checklists.error.stale',
  not_on_list: 'checklists.error.not_on_list',
  archived: 'checklists.error.archived',
};

/** The status a refused post is answered with: what is not there 404, what does not pass 422, a conflict 409. */
export const REFUSAL_STATUS: Readonly<Record<ChecklistErrorCode, 404 | 409 | 422>> = {
  not_found: 404,
  invalid: 422,
  no_rules: 409,
  stale: 409,
  not_on_list: 409,
  archived: 409,
};

/** The word of a card's tone, said to a screen reader before its title. */
export const TONE_WORDS: Readonly<Record<RuleTone, MessageKey>> = {
  do: 'blocks.ruleCards.do',
  dont: 'blocks.ruleCards.dont',
  bring: 'blocks.ruleCards.bring',
  note: 'blocks.ruleCards.note',
};

/** How much of a season's checklists is ready: "4 of 6 ready", and "All ready" at the end. */
export function checklistsProgress(t: Translate, done: number, all: number): string {
  return done >= all
    ? t('checklists.allReady')
    : t('checklists.progress', { done: String(done), all: String(all) });
}
