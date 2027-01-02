/**
 * How Access is put together from what stands (docs/slices/P1-23.md, section 5; picture 22): whoever is always in the
 * office, a row a person with every role of theirs, the roles of each season alone, whoever stands in for somebody, and
 * what is over. It reads nothing; load.ts does.
 */
import { ROLE_KEYS } from '@platform/core/access/catalogue';
import type { InvitationView } from '@platform/db/invitations';
import type { AssignmentView } from '@platform/db/roles';

/** A person with what they hold, the highest first. */
export interface PersonRow {
  person: string;
  givenName: string;
  familyName: string;
  self: boolean;
  /** A role of theirs waits until they have a second step. */
  missing: boolean;
  roles: AssignmentView[];
}

/** What a season has of its own: the people, and whoever was invited to one of its roles. */
export interface SeasonBlock {
  season: string;
  people: PersonRow[];
  invitations: InvitationView[];
}

/** Whoever stands in for somebody, and for whom by their id. */
export interface StandsIn {
  view: AssignmentView;
  for: string | null;
}

/** Access as it is drawn. */
export interface AccessRows {
  office: PersonRow[];
  invited: InvitationView[];
  seasons: SeasonBlock[];
  standIns: StandsIn[];
  over: AssignmentView[];
  /** One person alone is a System Admin now: nobody could help them back in, one who waits for a second step neither. */
  lone: boolean;
  /** Another was asked already: they hold the role without a second step yet, or their invitation is open. */
  secondAsked: boolean;
}

/** The place of a role among the roles; one that was added stands after the platform's. */
const rankOf = (role: string): number => {
  const rank = (ROLE_KEYS as readonly string[]).indexOf(role);
  return rank < 0 ? ROLE_KEYS.length : rank;
};

const lineOf = (row: { givenName: string; familyName: string }): string =>
  `${row.givenName} ${row.familyName}`;

/** Whether a role is over: it was taken back, or its last day is. */
export function isOver(view: Pick<AssignmentView, 'revokedAt' | 'endsAt'>, now: Date): boolean {
  return (
    view.revokedAt !== null || (view.endsAt !== null && view.endsAt.getTime() <= now.getTime())
  );
}

/** A row a person: the reader first, then by the highest role each holds, then by name. */
function peopleOf(views: readonly AssignmentView[], self: string): PersonRow[] {
  const rows = new Map<string, PersonRow>();
  for (const view of views) {
    const row = rows.get(view.person) ?? {
      person: view.person,
      givenName: view.givenName,
      familyName: view.familyName,
      self: view.person === self,
      missing: false,
      roles: [],
    };
    row.roles.push(view);
    row.missing ||= view.waiting;
    rows.set(view.person, row);
  }
  for (const row of rows.values()) {
    row.roles.sort((one, other) => rankOf(one.role) - rankOf(other.role));
  }
  const highest = (row: PersonRow): number => rankOf(row.roles[0]?.role ?? '');
  return [...rows.values()].sort(
    (one, other) =>
      Number(other.self) - Number(one.self) ||
      highest(one) - highest(other) ||
      lineOf(one).localeCompare(lineOf(other)),
  );
}

/**
 * The parts of Access. `first` is the season in hand, which has its part whether somebody holds a role of it or not;
 * the others have one while somebody does, in the order of `order`, the seasons as the store lists them: the
 * assignments come by the ids of their seasons, which say nothing of the years. A role that was lent is with whoever
 * stands in and with nobody else.
 */
export function accessRows(
  views: readonly AssignmentView[],
  invitations: readonly InvitationView[],
  {
    self,
    now,
    first,
    order,
  }: { self: string; now: Date; first: string | undefined; order: readonly string[] },
): AccessRows {
  const standing = views.filter((view) => !isOver(view, now));
  const held = standing.filter((view) => view.delegatedFrom === null);
  const always = held.filter((view) => view.scope.type === 'org' || view.scope.type === 'region');
  const ofSeason = (season: string) => (each: Pick<AssignmentView, 'scope'>) =>
    each.scope.type === 'season' && each.scope.id === season;
  const seasons = new Set([
    ...(first === undefined ? [] : [first]),
    ...[...held, ...invitations].flatMap(({ scope }) =>
      scope.type === 'season' ? [scope.id] : [],
    ),
  ]);
  const place = (season: string): number => {
    const at = order.indexOf(season);
    return season === first ? -1 : at < 0 ? order.length : at;
  };
  const admins = always.filter((view) => view.role === 'system_admin');
  return {
    office: peopleOf(always, self),
    invited: invitations.filter(({ scope }) => scope.type !== 'season'),
    seasons: [...seasons]
      .sort((one, other) => place(one) - place(other))
      .map((season) => ({
        season,
        people: peopleOf(held.filter(ofSeason(season)), self),
        invitations: invitations.filter(ofSeason(season)),
      })),
    standIns: standing
      .filter((view) => view.delegatedFrom !== null)
      .map((view) => ({ view, for: view.grantedBy })),
    over: views
      .filter((view) => isOver(view, now))
      .sort((one, other) => overAt(other) - overAt(one)),
    lone: new Set(admins.filter((view) => !view.waiting).map((view) => view.person)).size === 1,
    secondAsked:
      admins.some((view) => view.waiting) ||
      invitations.some((invitation) => invitation.role === 'system_admin'),
  };
}

/** When a role ended, by its last day or by whoever took it back first. */
function overAt(view: Pick<AssignmentView, 'revokedAt' | 'endsAt'>): number {
  const revoked = view.revokedAt?.getTime() ?? Number.POSITIVE_INFINITY;
  const ended = view.endsAt?.getTime() ?? Number.POSITIVE_INFINITY;
  return Math.min(revoked, ended);
}
