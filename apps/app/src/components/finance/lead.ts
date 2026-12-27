/**
 * Where the addresses of before lead (docs/slices/P1-23.md, section 4): each to Money or to a team's money in one step,
 * after its own guard, with the season it names and the language it was opened in.
 */
import { withQuery } from '../staff/paths.ts';
import { MONEY_PATH } from './paths.ts';

/** The part of Money that holds the teams, which the advances and the closing of a team were pages of. */
export const TEAMS_ANCHOR = 'teams';

/** The address of Money for whoever comes from `url`, with `more` said in it. */
export function moneyFrom(url: URL, more: Readonly<Record<string, string>> = {}): string {
  const season = url.searchParams.get('season');
  return withQuery(MONEY_PATH, url, {
    ...(season === null || season === '' ? {} : { season }),
    ...more,
  });
}
