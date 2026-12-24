/**
 * The addresses and the words of the second-factor page and of the page a sign-in that did not complete
 * lands on (docs/slices/P1-02.md, decision 20; part 2, rulings 13, 16 and 26), under the messages
 * `account.secondFactor.*`. A role is named by `roles.role.<key>`, the one set of role names of every
 * screen and message (`roleName` of ../roles/words.ts).
 */
import { type Locale, type Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import type { OwnRole, RoleScope } from '../../activation.ts';
import { isOwnPath } from '../../staff.ts';
import { STEP_UP_PATH } from '../../step-up.ts';
import { UTC } from '../roles/dates.ts';
import { roleName } from '../roles/words.ts';
import { withQuery } from '../staff/paths.ts';

/** The page that says why a second factor is asked, and activates the roles that wait for one. */
export const SECOND_FACTOR_PATH = '/account/second-factor';

/** The account's page, which the second-factor page links back to. */
export const ACCOUNT_PATH = '/account';

/** The parameter of the second-factor page that names the page to go back to once the step is there. */
export const RETURN_PARAMETER = 'returnTo';

/** The page `?returnTo=` names, when it is a path of this service (`isOwnPath`), as the step-up reads it. */
export function returnOf(url: URL): string | undefined {
  const values = url.searchParams.getAll(RETURN_PARAMETER);
  const [value] = values;
  return values.length === 1 && value !== undefined && isOwnPath(value) ? value : undefined;
}

/**
 * The step-up (ruling 13) with the second-factor page as the address to come back to. The page's language and
 * the page to go back to, when its address named them, go with it.
 */
export function stepUpAddress(url: URL): string {
  const onward = returnOf(url);
  const back = withQuery(
    SECOND_FACTOR_PATH,
    url,
    onward === undefined ? {} : { [RETURN_PARAMETER]: onward },
  );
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

/**
 * One role and where it is held, as a line of the page's lists; for a role that has not begun, with the day
 * it begins, in UTC as the panel writes the days of a role of the organisation.
 */
export function roleLine(t: Translate, role: OwnRole, locale: Locale): string {
  const parts = { role: roleName(t, role.role), scope: scopeText(t, role.scope, locale) };
  if (role.begins === undefined) return t('account.secondFactor.item', parts);
  const date = new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeZone: UTC,
  }).format(role.begins);
  return t('account.secondFactor.itemFrom', { ...parts, date });
}
