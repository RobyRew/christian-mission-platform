/**
 * What the parts of Access and of "Who runs it" are drawn from, gathered once for a page (AccessScreen.astro), and the
 * few texts more than one of them writes.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { AssignmentView } from '@platform/db/roles';
import type { InvitationView } from '@platform/db/invitations';
import { type Locale, type Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import type { Values } from '../staff/form.ts';
import { textIn } from '../staff/words.ts';

import { dayText, endDayOf, UTC } from './dates.ts';
import { type ScreenData, zoneOf } from './load.ts';
import { OPEN_PARAMETER, type Screen, screenAddress } from './paths.ts';
import type { Posted, Refusal } from './refusal.ts';

export interface Drawn {
  screen: Screen;
  data: ScreenData;
  actor: Actor;
  url: URL;
  locale: Locale;
  now: Date;
  refusal: Refusal | undefined;
  /** The form that was refused, or that came back from the second step, and what was typed in it. */
  posted: Posted | undefined;
  values: Values;
}

/** The name of a season or of a region in the page's language. */
export function nameOfPlace(
  { data, locale }: Pick<Drawn, 'data' | 'locale'>,
  { scope }: Pick<AssignmentView, 'scope'>,
): string | undefined {
  if (scope.type !== 'season' && scope.type !== 'region') return undefined;
  const names = scope.type === 'season' ? data.places.seasons : data.places.regions;
  const name = names.get(scope.id);
  return name === undefined ? undefined : textIn(name, locale);
}

/** The last day of a role, by the clock of its place. */
export function lastDayText(
  { data, locale }: Pick<Drawn, 'data' | 'locale'>,
  view: Pick<AssignmentView | InvitationView, 'endsAt' | 'scope'>,
): string | undefined {
  const day =
    view.endsAt === null ? undefined : endDayOf(view.endsAt, zoneOf(view.scope, data.zones));
  return day === undefined ? undefined : dayText(locale, day);
}

/** The day a moment falls on, by the clock of a place. */
export function dayAt(locale: Locale, at: Date, timeZone: string = UTC): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), { dateStyle: 'medium', timeZone }).format(
    at,
  );
}

/** The year a role began in, or the day of one that has yet to begin. */
export function sinceText(
  t: Translate,
  { data, locale, now }: Pick<Drawn, 'data' | 'locale' | 'now'>,
  view: Pick<AssignmentView, 'startsAt' | 'scope'>,
): string {
  const timeZone = zoneOf(view.scope, data.zones);
  if (view.startsAt.getTime() > now.getTime()) {
    return t('access.from', { day: dayAt(locale, view.startsAt, timeZone) });
  }
  const year = new Intl.DateTimeFormat(siteDateLocale(locale), {
    year: 'numeric',
    timeZone,
  }).format(view.startsAt);
  return t('access.since', { year });
}

/** The page with the sheet of one role or of one invitation over it. */
export function sheetAddress({ screen, url }: Pick<Drawn, 'screen' | 'url'>, id: string): string {
  return screenAddress(screen, url, { [OPEN_PARAMETER]: id });
}

/** The first day a role may end on: today, by the clock of its place. */
export function todayIn(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone }).format(now);
  return parts.slice(0, 10);
}
