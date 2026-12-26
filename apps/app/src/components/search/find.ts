/**
 * What the search of the panel finds (docs/slices/P1-22.md, 3.2). Each kind is looked among only for whoever may open
 * its page, asked of the guard of that page (`sees`), in the context its own list is read in, so that a search shows
 * nothing a person could not have scrolled to:
 *
 * - people by their applications (`applications.read`), with a number to call and an address to write to; over every
 *   season also those of the directory who never applied;
 * - contributions (`applications.read_contribution`) for whoever reads those and not the applications: the name and
 *   what is paid, and no number;
 * - teams (`teams.read`), and for whoever sees the money and not the teams (`money.view`) the money of a team;
 * - messages (`inbox.manage`, a coordinator's own under their condition) and emails to many (`campaigns.send`);
 * - expenses by their shop (`money.view`);
 * - the places teams stay in, beside the teams (`teams.manage`);
 * - the pages of the panel and of the website, with their old names, and the things to do (commands.ts).
 *
 * A kind that is closed is not asked for and not named: neither a line, nor a number, nor the time an answer takes says
 * whether it holds what was typed. What is drawn is at most `MOST` lines, one of each kind before the second of any,
 * and nothing says how many more there are. Within a kind the order is the name's, never how often others open it.
 *
 * The words are in no address, no log and no record: a failure is logged by its cause (`failure`), and each reader
 * records that people were searched.
 */
import { findInDirectory } from '@platform/apply/people/find';
import { findApplicants, type FoundPerson } from '@platform/apply/staff/find';
import { findContributions } from '@platform/apply/trip/find';
import { findMessages } from '@platform/contact/find';
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { searchWords } from '@platform/db/search';
import { findCampaigns } from '@platform/email/campaigns/find';
import type { Locale, Translate } from '@platform/i18n';
import { findExpenses, findMoneyTeams } from '@platform/season/finance/find';
import { findLocations, findTeams, teamsOfPeople } from '@platform/season/teams/find';
import { teamsInOrder } from '@platform/season/teams/order';
import type pg from 'pg';

import { type NavContext, PLACE_LABELS, sees } from '../../panel/nav.ts';
import type { FrameSeason } from '../../panel/season.ts';
import { asStaff } from '../../staff.ts';
import { asInbox } from '../inbox/load.ts';
import { type TeamColour, teamColour } from '../panel/faces.ts';
import { failure } from '../staff/refusal.ts';
import { findCommands } from './commands.ts';
import { type Hit, lines, type PlacedPerson } from './hits.ts';
import { findPages } from './pages.ts';

/** The most lines a search draws, and the most names offered when it found nothing. */
export const MOST = 8;
export const MOST_NEAR = 3;
/** The most seasons a search over all of them names to a reader; the latest first, as the frame has them. */
const MOST_SEASONS = 40;

/** The lines of one kind under its name. */
export interface HitGroup {
  label: string;
  hits: Hit[];
}

export interface Found {
  /** The words as they were typed, without the spaces round them. */
  typed: string;
  /** Folded, for the marks. */
  words: readonly string[];
  /** It looked in every season. */
  every: boolean;
  groups: HitGroup[];
  /** The people whose name is near, when nothing was found. */
  near: Hit[];
  /** Something could not be read. */
  broken: boolean;
}

/** What a search is made by and in. */
export interface Asking {
  pool: pg.Pool;
  actor: Actor;
  context: NavContext;
  locale: Locale;
  t: Translate;
  /** The seasons within the person's reach, and the one in the frame. */
  seasons: readonly FrameSeason[];
  season: FrameSeason | undefined;
  requestId: string;
}

/** The pages whose guards decide what is looked among. */
const OPENS = {
  applications: '/people/[application]',
  directory: '/everyone/[person]',
  contributions: '/admin/contributions',
  teams: '/admin/seasons/[season]/teams',
  teamMoney: '/admin/money/reconciliation/[team]',
  expenses: '/admin/money/expenses/[expense]',
  inbox: '/admin/inbox/[id]',
  campaigns: '/admin/campaigns/[campaign]',
  locations: '/admin/locations',
} as const;

/** The seasons whose teams the person reads. */
export function seasonsOfTeams(actor: Actor, seasons: readonly FrameSeason[]): string[] {
  return seasons
    .filter((season) => sees(actor, OPENS.teams, { season: season.id }))
    .map((season) => season.id);
}

/** The seasons whose contributions the person reads and whose applications they do not. */
function seasonsOfContributions(actor: Actor, seasons: readonly FrameSeason[]): string[] {
  if (!sees(actor, OPENS.contributions, {})) return [];
  return seasons
    .filter((season) => !isPlain(authorize(actor, 'applications.read', { season: season.id })))
    .map((season) => season.id);
}

/** The colour of every team of these seasons, by its id and by its season and name; read in a context of `teams.read`. */
export async function coloursOf(
  client: pg.PoolClient,
  seasons: readonly string[],
): Promise<Map<string, TeamColour>> {
  const colours = new Map<string, TeamColour>();
  for (const { id, season, name, order } of await teamsInOrder(client, seasons)) {
    colours.set(id, teamColour(order));
    if (!colours.has(`${season} ${name}`)) colours.set(`${season} ${name}`, teamColour(order));
  }
  return colours;
}

/**
 * The team of each person found with its colour, for whoever reads the teams of that season; while it is a secret only
 * that they are placed (docs/slices/P1-24.md, 2.3, rule 5).
 */
export async function placesOf(
  asking: Pick<Asking, 'pool' | 'actor' | 'seasons'>,
  people: readonly FoundPerson[],
): Promise<PlacedPerson[]> {
  const accepted = people.filter((each) => each.status === 'accepted');
  const open = seasonsOfTeams(asking.actor, asking.seasons).filter((season) =>
    accepted.some((each) => each.season === season),
  );
  if (open.length === 0) return [];
  return asStaff(asking.pool, asking.actor, 'teams.read', async (client) => {
    const teams = await teamsOfPeople(
      client,
      accepted.map((each) => each.person),
      open,
    );
    if (teams.length === 0) return [];
    const colours = await coloursOf(client, open);
    return teams.map((each) => ({
      ...each,
      colour: each.in === undefined ? undefined : colours.get(`${each.season} ${each.in.team}`),
    }));
  });
}

/** One of each group in turn until `most` are taken, each group in its own order. */
export function shareOut<T>(groups: readonly (readonly T[])[], most: number): T[][] {
  const taken = groups.map((): T[] => []);
  let left = most;
  for (let turn = 0; left > 0 && groups.some((group) => group.length > turn); turn += 1) {
    for (const [index, group] of groups.entries()) {
      const next = group[turn];
      if (left === 0 || next === undefined) continue;
      taken[index]?.push(next);
      left -= 1;
    }
  }
  return taken;
}

/** The people, or the contributions of whoever sees no more of them, by name or by a name near it. */
async function peopleOf(
  asking: Asking,
  words: readonly string[],
  every: boolean,
  near: boolean,
): Promise<{ people: Hit[]; contributions: Hit[] }> {
  const { pool, actor, season } = asking;
  const most = near ? MOST_NEAR : MOST;
  const line = lines(asking);
  const looked = every ? asking.seasons : season === undefined ? [] : [season];
  const applicants = sees(actor, OPENS.applications, {})
    ? await asStaff(pool, actor, 'applications.read', (client) =>
        findApplicants(client, words, { season: every ? undefined : season?.id, most, near }),
      )
    : [];
  const directory =
    every && sees(actor, OPENS.directory, {})
      ? await asStaff(pool, actor, 'applications.read', (client) =>
          findInDirectory(client, words, { most, near }),
        )
      : [];
  const ofContributions = seasonsOfContributions(actor, looked).slice(0, MOST_SEASONS);
  const contributions =
    ofContributions.length === 0
      ? []
      : await asStaff(pool, actor, 'applications.read_contribution', (client) =>
          findContributions(client, words, { seasons: ofContributions, most, near }),
        );
  const teams = await placesOf(asking, applicants);
  return {
    people: [
      ...applicants.map((each) => line.applicant(each, teams)),
      ...directory.map((each) => line.person(each)),
    ].slice(0, most),
    contributions: contributions
      .filter((each) => !applicants.some((other) => other.application === each.application))
      .map((each) => line.contribution(each)),
  };
}

/** What `typed` finds in the season of the frame, or in every one. */
export async function search(asking: Asking, typed: string, every: boolean): Promise<Found> {
  const { pool, actor, context, t, season } = asking;
  const words = searchWords(typed);
  const nothing: Found = {
    typed: typed.trim(),
    words,
    every,
    groups: [],
    near: [],
    broken: false,
  };
  if (words.length === 0) return nothing;
  const looked = (every ? asking.seasons : season === undefined ? [] : [season]).slice(
    0,
    MOST_SEASONS,
  );
  const line = lines(asking);
  const groups: HitGroup[] = [];
  let broken = false;
  /** Runs one kind; one that fails leaves the others and says that something is missing, not what. */
  const kind = async (read: () => Promise<void> | void): Promise<void> => {
    try {
      await read();
    } catch (error) {
      failure(error, 'search not read', { requestId: asking.requestId, page: '/admin/search' });
      broken = true;
    }
  };

  await kind(async () => {
    const { people, contributions } = await peopleOf(asking, words, every, false);
    groups.push(
      { label: t('panel.place.people'), hits: people },
      { label: t('panel.page.contributions'), hits: contributions },
    );
  });
  const ofTeams = seasonsOfTeams(actor, looked);
  await kind(async () => {
    const teams =
      ofTeams.length === 0
        ? []
        : await asStaff(pool, actor, 'teams.read', async (client) => {
            const found = await findTeams(client, words, { seasons: ofTeams, most: MOST });
            if (found.length === 0) return [];
            const colours = await coloursOf(client, ofTeams);
            return found.map((each) => line.team(each, colours.get(each.id)));
          });
    const others = looked.map((each) => each.id).filter((each) => !ofTeams.includes(each));
    const money =
      others.length === 0 || !sees(actor, OPENS.teamMoney, {})
        ? []
        : await asStaff(pool, actor, 'money.view', (client) =>
            findMoneyTeams(client, words, { seasons: others, most: MOST }),
          );
    const places = sees(actor, OPENS.locations, {})
      ? await asStaff(pool, actor, 'teams.manage', (client) => findLocations(client, words, MOST))
      : [];
    groups.push({
      label: t('search.teams'),
      hits: shareOut(
        [
          [...teams, ...money.map((each) => line.teamMoney(each))],
          places.map((each) => line.location(each)),
        ],
        MOST,
      ).flat(),
    });
  });
  await kind(async () => {
    const messages = sees(actor, OPENS.inbox, {})
      ? await asInbox(pool, actor, (client) => findMessages(client, words, MOST))
      : [];
    const campaigns = sees(actor, OPENS.campaigns, {})
      ? await asStaff(pool, actor, 'campaigns.send', (client) => findCampaigns(client, words, MOST))
      : [];
    groups.push({
      label: t('panel.place.messages'),
      hits: shareOut(
        [messages.map((each) => line.message(each)), campaigns.map((each) => line.campaign(each))],
        MOST,
      ).flat(),
    });
  });
  await kind(async () => {
    const expenses =
      looked.length === 0 || !sees(actor, OPENS.expenses, {})
        ? []
        : await asStaff(pool, actor, 'money.view', (client) =>
            findExpenses(client, words, { seasons: looked.map((each) => each.id), most: MOST }),
          );
    groups.push({
      label: t('panel.page.expenses'),
      hits: expenses.map((each) => line.expense(each)),
    });
  });
  await kind(() => {
    const todo = findCommands(context, words, season?.state === 'archived');
    // The form that makes something is a page too: it is one thing to do, and not a line twice.
    const pages = findPages(context, words).filter(
      (page) => !todo.some((each) => each.href === page.href),
    );
    for (const group of new Set(pages.map((each) => each.group))) {
      groups.push({
        label: group === t(PLACE_LABELS.teams) ? t('search.teams') : group,
        hits: pages.filter((each) => each.group === group).map((each) => line.page(each)),
      });
    }
    groups.push({ label: t('search.do'), hits: todo.map((each) => line.command(each)) });
  });

  const shared = shareOut(
    groups.map((group) => group.hits),
    MOST,
  );
  const drawn = groups
    .map((group, index) => ({ label: group.label, hits: shared[index] ?? [] }))
    .filter((group) => group.hits.length > 0);
  let near: Hit[] = [];
  if (drawn.length === 0) {
    await kind(async () => {
      const { people, contributions } = await peopleOf(asking, words, every, true);
      near = [...people, ...contributions].slice(0, MOST_NEAR);
    });
  }
  return { ...nothing, groups: merged(drawn), near, broken };
}

/** Two groups of one name as one: a page of the place Teams under the teams. */
function merged(groups: readonly HitGroup[]): HitGroup[] {
  const one: HitGroup[] = [];
  for (const group of groups) {
    const same = one.find((each) => each.label === group.label);
    if (same === undefined) one.push({ label: group.label, hits: [...group.hits] });
    else same.hits.push(...group.hits);
  }
  return one;
}
