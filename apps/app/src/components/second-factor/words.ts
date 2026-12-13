/**
 * The addresses and the words of the second-factor page and of the page a sign-in that did not complete
 * lands on (docs/slices/P1-02.md, decision 20; part 2, rulings 13, 16 and 26), under the messages
 * `account.secondFactor.*`. A role is named by `roles.role.<key>`, the one set of role names of every
 * screen and message (`roleName` of ../roles/words.ts).
 */
import { type Locale, type Translate } from '@platform/i18n';

import type { OwnRole, RoleScope } from '../../activation.ts';
import { STEP_UP_PATH } from '../../step-up.ts';
import { roleName } from '../roles/words.ts';
import { withQuery } from '../staff/paths.ts';

/** The page that says why a second factor is asked, and activates the roles that wait for one. */
export const SECOND_FACTOR_PATH = '/account/second-factor';

/** The account's page, which the second-factor page links back to. */
export const ACCOUNT_PATH = '/account';

/**
 * The step-up (ruling 13) with the second-factor page as the address to come back to. The page's language,
 * when its address named one, goes with it.
 */
export function stepUpAddress(url: URL): string {
  const back = withQuery(SECOND_FACTOR_PATH, url);
  return `${STEP_UP_PATH}?returnTo=${encodeURIComponent(back)}`;
}

/** Where a role is held, in words: the organisation, or the season, region or team by its name. */
export function scopeText(t: Translate, scope: RoleScope, locale: Locale): string {
  if (scope.type === 'org') return t('account.secondFactor.scope.org');
  const name = scope.name[locale] ?? scope.name.en;
  if (scope.type === 'team') return t('account.secondFactor.scope.team', { name });
  return scope.type === 'season'
    ? t('account.secondFactor.scope.season', { name })
    : t('account.secondFactor.scope.region', { name });
}

/** One role and where it is held, as a line of the page's lists. */
export function roleLine(t: Translate, role: OwnRole, locale: Locale): string {
  return t('account.secondFactor.item', {
    role: roleName(t, role.role),
    scope: scopeText(t, role.scope, locale),
  });
}
