/**
 * What a row of All people says (docs/slices/P1-23.md, section 7; the picture 23-all-people-light), in the words of the
 * page's language: where somebody stands now, the marks of their years, and why somebody is left out of an invitation.
 */
import type { EveryoneEntry, PersonEntry } from '@platform/apply/people/everyone';
import { siteDateLocale } from '@platform/content/dates';
import { type Locale, plural, type Translate } from '@platform/i18n';

import type { FrameSeason } from '../../../panel/season.ts';
import { countText, statusName } from '../../applications/words.ts';
import { roleName } from '../../roles/words.ts';
import { fullName } from '../words.ts';
import type { EveryoneScreen } from './load.ts';

/** The language a person is asked for by, and the name a row goes by. */
export function nameOf(entry: EveryoneEntry): string {
  return entry.kind === 'person' ? fullName(entry) : entry.address;
}

export type Tone = 'neutral' | 'ok' | 'warn' | 'danger' | 'quiet';

export interface Standing {
  tone: Tone;
  text: string;
}

const WAITS: ReadonlySet<string> = new Set(['submitted', 'in_review', 'waitlisted']);

/**
 * Where somebody stands now, one word: what keeps them out first, then the season that stands, the role they hold, and
 * what they did before. Under the chip of the roles the role comes first, since it is what was asked for. Nothing for
 * somebody who is known and stands nowhere, as a record of the staff whose role ended: they never asked to come.
 */
export function standingOf(
  t: Translate,
  entry: EveryoneEntry,
  screen: Pick<EveryoneScreen, 'asked' | 'roles'>,
): Standing | undefined {
  const interested: Standing = { tone: 'neutral', text: t('everyone.now.interested') };
  if (entry.kind === 'address') return interested;
  const [role] = entry.roles;
  const held: Standing | undefined =
    role === undefined ? undefined : { tone: 'neutral', text: roleName(t, role, screen.roles) };
  if (screen.asked.view.state === 'merged') return { tone: 'warn', text: t('people.badge.merged') };
  if (entry.suspended) return { tone: 'danger', text: t('people.badge.suspended') };
  if (screen.asked.view.group === 'role' && held !== undefined) return held;
  const { status } = entry;
  if (status === 'accepted') return { tone: 'ok', text: t('everyone.now.coming') };
  if (status === 'submitted' || status === 'in_review') {
    return { tone: 'warn', text: t('applications.list.decide') };
  }
  if (status === 'waitlisted') return { tone: 'neutral', text: t('applications.list.waiting') };
  if (held !== undefined) return held;
  if (status !== null && status !== 'draft') return { tone: 'quiet', text: statusName(t, status) };
  if (entry.groups.includes('before')) return { tone: 'quiet', text: t('everyone.now.before') };
  return entry.groups.includes('interested') ? interested : undefined;
}

export type Mark = 'came' | 'waits' | 'none';

/** A year of the marks: the season, and what stands there for one person. */
export interface YearMark {
  season: FrameSeason;
  mark: Mark;
}

export const yearText = (season: FrameSeason): string => season.days.starts_on?.slice(0, 4) ?? '';

export function marksOf(
  entry: EveryoneEntry,
  years: readonly FrameSeason[],
  now: FrameSeason | undefined,
): YearMark[] {
  return years.map((season) => {
    if (entry.kind === 'address') return { season, mark: 'none' };
    if (entry.came.includes(season.id)) return { season, mark: 'came' };
    const waits = season.id === now?.id && entry.status !== null && WAITS.has(entry.status);
    return { season, mark: waits ? 'waits' : 'none' };
  });
}

/** The marks in words, for whoever does not see them: "Came in 2024 and 2025. Comes in 2027." */
export function marksText(
  t: Translate,
  locale: Locale,
  marks: readonly YearMark[],
  now: FrameSeason | undefined,
): string {
  const came = marks.filter(({ season, mark }) => mark === 'came' && season.id !== now?.id);
  const years = [...new Set(came.map(({ season }) => yearText(season)))];
  const said = marks.find(({ season, mark }) => mark !== 'none' && season.id === now?.id);
  const lines = [
    ...(years.length === 0
      ? []
      : [
          t('everyone.years.came', {
            years: new Intl.ListFormat(siteDateLocale(locale), { type: 'conjunction' }).format(
              years,
            ),
          }),
        ]),
    ...(said === undefined
      ? []
      : [
          t(said.mark === 'came' ? 'everyone.years.coming' : 'everyone.years.waits', {
            year: yearText(said.season),
          }),
        ]),
  ];
  return lines.length === 0 ? t('everyone.years.none') : `${lines.join('. ')}.`;
}

/** The last team as a row says it; `placed` for whoever is in one that is still a secret. */
export interface TeamSaid {
  name: string;
  order: number;
  year: string;
  /** It is one of the season that stands, whose colour the person's face takes. */
  now: boolean;
}

export function teamOf(
  entry: PersonEntry,
  screen: Pick<EveryoneScreen, 'teams' | 'seasons' | 'now'>,
): TeamSaid | 'placed' | undefined {
  const last = screen.teams?.get(entry.id);
  if (last === undefined) return undefined;
  if (last.in === undefined) return 'placed';
  const { season: of, name, order } = last.in;
  const season = screen.seasons.find(({ id }) => id === of);
  return {
    name,
    order,
    year: season === undefined ? '' : yearText(season),
    now: of === screen.now?.id,
  };
}

/** Why somebody gets no invitation, with their name. */
export interface NamedLeft {
  name: string;
  reason: string;
}

export function leftText(t: Translate, left: NamedLeft): string {
  if (left.name === '') return t('applications.item.not_found');
  return t('everyone.invite.left', {
    name: left.name,
    why: t(`everyone.invite.left.${left.reason}` as Parameters<Translate>[0]),
  });
}

/** How many invitations left. */
export function invitedText(t: Translate, locale: Locale, count: number): string {
  return t(plural(locale, 'everyone.invite.done', count), { count: countText(locale, count) });
}
