/**
 * What the list of people reads (docs/slices/P1-22.md, 3.4; docs/slices/P1-23.md, "People"): the season its address
 * names, the applications of the view with their groups and what is said beside each, and what other permissions add to
 * a season's people: who is in which team, and who still owes a contribution.
 *
 * One permission is one context and one transaction (../../staff.ts): the teams are read under `teams.read` and the
 * contributions under the permission of their own page, each only where the person holds it for the season, and the list
 * after them under `applications.read` with what they said (`Known`). What is not read is not drawn and not counted:
 * neither the column, nor the group, nor the word. A reading of the two that fails is logged and is as one that was not
 * allowed; the list stands.
 */
import { EXPORT_IDS } from '@platform/apply/staff/export';
import { findApplicants, type FoundPerson } from '@platform/apply/staff/find';
import {
  countGroups,
  type GroupCounts,
  idsOfView,
  type Known,
  type PersonLine,
  personLines,
} from '@platform/apply/staff/groups';
import { lastReminders } from '@platform/apply/staff/remind';
import { EVERY_SEASON, type Group, MISSING, type View, viewOf } from '@platform/apply/staff/view';
import { listViews, type SavedView } from '@platform/apply/staff/views';
import { type ContributionRow, readSeasonContributions } from '@platform/apply/trip/contributions';
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import type { Locale } from '@platform/i18n';
import { type Placed, placedIn } from '@platform/season/teams/placed';
import type pg from 'pg';

import { type FrameSeason, panelFrame, seasonNamed } from '../../panel/season.ts';
import { asStaff } from '../../staff.ts';
import { failure } from '../staff/refusal.ts';
import { contributionPermission, loadTable, mayUse, type TablePage } from './load.ts';
import { PEOPLE_PATH } from './paths.ts';

/** Where a reading that failed is logged. */
export interface Where {
  requestId: string;
  page: string;
}

/** The contribution of an accepted person, as a row says it. */
export type Owed = Pick<ContributionRow, 'state' | 'expected'>;

/** What other permissions say of a season's people; null for what the person may not read. */
export interface Beside {
  teams: ReadonlyMap<string, Placed> | null;
  contributions: ReadonlyMap<string, Owed> | null;
}

const NOTHING_BESIDE: Beside = { teams: null, contributions: null };

export interface PeoplePage extends TablePage {
  /** How many are in each group under the view's other filters; null for a search's answer. */
  groups: GroupCounts | null;
  /**
   * Those of the list who miss something, as many as one post reminds, first whoever was never reminded and then
   * whoever was longest ago (`toRemind`); none for a list of every season.
   */
  remind: readonly string[];
  /** The saved lists the person may open, their own and the shared ones. */
  views: readonly SavedView[];
  /** What is said beside each application drawn. */
  lines: ReadonlyMap<string, PersonLine>;
  /** By person. */
  teams: Beside['teams'];
  /** By application. */
  contributions: Beside['contributions'];
}

/** Whether an accepted person still owes something: a pending contribution of a known amount above nothing. */
export function owes({ state, expected }: Owed): boolean {
  return state === 'pending' && expected !== null && expected.amountMinor > 0;
}

/** What is known of the season's people beside their applications, in the form the list's statements take it. */
export function knownOf(beside: Beside): Known {
  return {
    placed: beside.teams === null ? undefined : [...beside.teams.keys()],
    owing:
      beside.contributions === null
        ? undefined
        : [...beside.contributions].flatMap(([application, owed]) =>
            owes(owed) ? [application] : [],
          ),
  };
}

/** The teams and the contributions of a season's people, each where the person may read it. */
export async function readBeside(
  pool: pg.Pool,
  actor: Actor,
  season: string | undefined,
  where: Where,
): Promise<Beside> {
  if (season === undefined) return NOTHING_BESIDE;
  const orNull = async <T>(part: string, read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch (error) {
      failure(error, `people: ${part} not read`, where);
      return null;
    }
  };
  const teams = mayUse(actor, 'teams.read', { season })
    ? await orNull('teams', () =>
        asStaff(pool, actor, 'teams.read', async (client) => {
          const placed = await placedIn(client, season);
          return new Map(placed.map((each) => [each.person, each]));
        }),
      )
    : null;
  const permission = contributionPermission(actor, { season });
  const contributions =
    permission === undefined
      ? null
      : await orNull('contributions', () =>
          asStaff(pool, actor, permission, async (client) => {
            const rows = await readSeasonContributions(client, season);
            return new Map(
              rows.map(({ application, state, expected }) => [application, { state, expected }]),
            );
          }),
        );
  return { teams, contributions };
}

export interface PeopleAsked {
  view: View;
  locale: Locale;
  search?: string | undefined;
}

/** The groups that take a season to be told. */
export const GROUPS_OF_SEASON: ReadonlySet<Group> = new Set<Group>([
  'teamless',
  'missing',
  'ready',
]);

/**
 * `view` without what cannot be told of it: a group or a missing thing of a season in a list of every season, and what
 * the reader may not know, which a shared list or an address may still name.
 */
export function toldOf(view: View, beside: Beside): View {
  const { show, missing, ...rest } = view;
  const ofSeason = view.season !== undefined;
  const shows =
    show !== undefined &&
    (ofSeason || !GROUPS_OF_SEASON.has(show)) &&
    (show !== 'teamless' || beside.teams !== null);
  const things = ofSeason
    ? (missing ?? []).filter((thing) => thing !== 'contribution' || beside.contributions !== null)
    : [];
  return {
    ...rest,
    ...(shows ? { show } : {}),
    ...(things.length === 0 ? {} : { missing: things }),
  };
}

/**
 * Whom the main button reminds: of the people of `view` who miss something, as many as one post takes. Of more than
 * that the same ones stood in it at every press, and nobody after them was ever reminded, so whoever was never reminded
 * stands first and whoever was last reminded stands last.
 */
async function toRemind(client: pg.PoolClient, view: View, known: Known): Promise<string[]> {
  const ids = await idsOfView(client, { ...view, missing: view.missing ?? MISSING }, known);
  if (ids.length <= EXPORT_IDS) return ids;
  const last = new Map<string, number>();
  for (const { application, at } of await lastReminders(client, ids)) {
    last.set(application, Math.max(last.get(application) ?? 0, at.getTime()));
  }
  return ids
    .sort((one, other) => (last.get(one) ?? 0) - (last.get(other) ?? 0))
    .slice(0, EXPORT_IDS);
}

/** The list of `view`, or the answer of a search in it, with what is known beside it. */
export async function readPeople(
  pool: pg.Pool,
  actor: Actor,
  given: PeopleAsked,
  where: Where,
): Promise<PeoplePage> {
  const beside = await readBeside(pool, actor, given.view.season, where);
  const known = knownOf(beside);
  const asked = { ...given, view: toldOf(given.view, beside) };
  return asStaff(pool, actor, 'applications.read', async (client) => {
    const table = await loadTable(client, asked, known);
    return {
      ...table,
      ...beside,
      groups: asked.search === undefined ? await countGroups(client, asked.view, known) : null,
      remind:
        asked.search === undefined && asked.view.season !== undefined
          ? await toRemind(client, asked.view, known)
          : [],
      views: await listViews(client),
      lines: await personLines(
        client,
        table.rows.map((row) => row.id),
        known,
      ),
    };
  });
}

/**
 * The applications an export of `view` holds, when the view names a group or what is missing: the export's own
 * permission does not see who misses what (`ExportOf.held`). Nothing for any other view. None at all when the view names
 * what the person may not know, or a season's group with no season: an export that leaves a filter out would hold more
 * than was asked for.
 */
export async function heldBy(
  pool: pg.Pool,
  actor: Actor,
  view: View,
  where: Where,
): Promise<string[] | undefined> {
  if (view.show === undefined && view.missing === undefined) return undefined;
  if (!mayUse(actor, 'applications.read')) return [];
  const beside = await readBeside(pool, actor, view.season, where);
  const told = toldOf(view, beside);
  if (told.show !== view.show || told.missing?.length !== view.missing?.length) return [];
  const known = knownOf(beside);
  return asStaff(pool, actor, 'applications.read', (client) => idsOfView(client, view, known));
}

// ---------------------------------------------------------------------------------------------------------
// The season of the address
// ---------------------------------------------------------------------------------------------------------

export interface PeopleView {
  view: View;
  /** The season the list is of; nothing for every season, or for one that is none of the person's. */
  season: FrameSeason | undefined;
  /** The seasons the person may choose. */
  seasons: readonly FrameSeason[];
}

/**
 * The view an address of the list names (`query`, else its own), with its season: the one it names by its id or its
 * slug, every season for `season=all`, and the one in the frame when it says nothing. An id of no season within reach
 * stays, and its list is empty; a word that is none leaves the season in the frame, as the frame does.
 */
export async function peopleView(
  locals: App.Locals,
  actor: Actor,
  url: URL,
  query: URLSearchParams = url.searchParams,
): Promise<PeopleView> {
  const [asked = '', ...more] = query.getAll('season');
  // The frame is read once a request: a season chosen in the posted sheet is the one its card shows too.
  const at = new URL(url);
  if (query !== url.searchParams && asked !== '') at.searchParams.set('season', asked);
  const frame = await panelFrame(locals, actor, { pattern: PEOPLE_PATH, params: {} }, at);
  const { seasons } = frame;
  if (asked === EVERY_SEASON) return { view: viewOf(query), season: undefined, seasons };
  const named = more.length === 0 ? seasonNamed(seasons, asked) : undefined;
  const season = named ?? (normalId(asked) === undefined ? frame.season : undefined);
  if (season === undefined) return { view: viewOf(query), season: undefined, seasons };
  const read = new URLSearchParams(query);
  read.set('season', season.id);
  return { view: viewOf(read), season, seasons };
}

// ---------------------------------------------------------------------------------------------------------
// Nobody of that name this season
// ---------------------------------------------------------------------------------------------------------

/** The most people of other seasons a search that found nobody names. */
const MOST_BEFORE = 5;

/** Whom the words of a search find in the other seasons, each person once with the last of theirs. */
export async function foundBefore(
  pool: pg.Pool,
  actor: Actor,
  words: readonly string[],
): Promise<FoundPerson[]> {
  if (words.length === 0) return [];
  return asStaff(pool, actor, 'applications.read', (client) =>
    findApplicants(client, words, { most: MOST_BEFORE }),
  );
}
