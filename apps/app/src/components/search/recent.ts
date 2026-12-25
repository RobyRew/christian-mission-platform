/**
 * The things a person opened last, drawn while nothing is typed (docs/slices/P1-22.md, 3.2, "Empty"). What was noted is
 * an id and no more (opened.ts); its name is read now, by the reader of its kind, in the context and the reach of its
 * own page, so what the person may no longer open is left out, as is what is gone.
 */
import { directoryById } from '@platform/apply/people/find';
import { applicantsById } from '@platform/apply/staff/find';
import { messagesById } from '@platform/contact/find';
import { campaignsById } from '@platform/email/campaigns/find';
import { expensesById, moneyTeamsById } from '@platform/season/finance/find';
import { teamsById } from '@platform/season/teams/find';

import { sees } from '../../panel/nav.ts';
import { asStaff } from '../../staff.ts';
import { asInbox } from '../inbox/load.ts';
import { failure } from '../staff/refusal.ts';
import { type Asking, coloursOf, placesOf, seasonsOfTeams } from './find.ts';
import { type Hit, lines } from './hits.ts';
import { lastOpened, type Opened, OPENED_DRAWN, type OpenedKind } from './opened.ts';
import { pageAt } from './pages.ts';

/** The reader of each kind: the ids it is given, as lines under their ids. */
function readersOf(
  asking: Asking,
): Readonly<Record<OpenedKind, (ids: readonly string[]) => Promise<Map<string, Hit>>>> {
  const { pool, actor, seasons } = asking;
  const line = lines(asking);
  const none = Promise.resolve(new Map<string, Hit>());
  const under = <T>(
    rows: readonly T[],
    id: (row: T) => string,
    hit: (row: T) => Hit,
  ): Map<string, Hit> => new Map(rows.map((row) => [id(row), hit(row)]));
  const opens = (pattern: string): boolean => sees(actor, pattern, {});
  return {
    application: async (ids) => {
      if (!opens('/admin/applications/[application]')) return none;
      const people = await asStaff(pool, actor, 'applications.read', (client) =>
        applicantsById(client, ids),
      );
      const teams = await placesOf(asking, people);
      return under(
        people,
        (each) => each.application,
        (each) => line.applicant(each, teams),
      );
    },
    person: async (ids) =>
      opens('/admin/people/[person]')
        ? under(
            await asStaff(pool, actor, 'applications.read', (client) => directoryById(client, ids)),
            (each) => each.person,
            (each) => ({ ...line.person(each), detail: undefined }),
          )
        : none,
    team: async (ids) => {
      const open = seasonsOfTeams(actor, seasons);
      if (open.length === 0) return none;
      const { teams, colours } = await asStaff(pool, actor, 'teams.read', async (client) => ({
        teams: (await teamsById(client, ids)).filter((each) => open.includes(each.season)),
        colours: await coloursOf(client, open),
      }));
      return under(
        teams,
        (each) => each.id,
        (each) => line.team(each, colours.get(each.id)),
      );
    },
    teamMoney: async (ids) =>
      opens('/admin/money/reconciliation/[team]')
        ? under(
            await asStaff(pool, actor, 'money.view', (client) =>
              moneyTeamsById(
                client,
                ids,
                seasons.map((each) => each.id),
              ),
            ),
            (each) => each.id,
            (each) => line.teamMoney(each),
          )
        : none,
    expense: async (ids) =>
      opens('/admin/money/expenses/[expense]')
        ? under(
            await asStaff(pool, actor, 'money.view', (client) => expensesById(client, ids)),
            (each) => each.id,
            (each) => line.expense(each),
          )
        : none,
    message: async (ids) =>
      opens('/admin/inbox/[id]')
        ? under(
            await asInbox(pool, actor, (client) => messagesById(client, ids)),
            (each) => each.id,
            (each) => line.message(each),
          )
        : none,
    campaign: async (ids) =>
      opens('/admin/campaigns/[campaign]')
        ? under(
            await asStaff(pool, actor, 'campaigns.send', (client) => campaignsById(client, ids)),
            (each) => each.id,
            (each) => line.campaign(each),
          )
        : none,
  };
}

/** The last things `asking.actor` opened, the last first, at most `OPENED_DRAWN`. */
export async function recent(
  asking: Asking,
  opened: readonly Opened[] = lastOpened(asking.actor.person),
): Promise<Hit[]> {
  const readers = readersOf(asking);
  const line = lines(asking);
  const read = new Map<string, Hit>();
  const kinds = new Set(opened.flatMap((each) => (each.kind === 'page' ? [] : [each.kind])));
  for (const kind of kinds) {
    const ids = opened.flatMap((each) => (each.kind === kind ? [each.id] : []));
    try {
      for (const [id, hit] of await readers[kind](ids)) read.set(`${kind} ${id}`, hit);
    } catch (error) {
      failure(error, 'opened last not read', {
        requestId: asking.requestId,
        page: '/admin/search',
      });
    }
  }
  return opened
    .flatMap((each): Hit[] => {
      if (each.kind !== 'page') return [read.get(`${each.kind} ${each.id}`) ?? []].flat();
      const page = pageAt(asking.context, each.pattern);
      return page === undefined ? [] : [line.page(page)];
    })
    .slice(0, OPENED_DRAWN);
}
