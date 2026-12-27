// The money of one invented team as the readers of the database give it to its leader (components/finance/leader.ts): the
// cash Sam handed over, five expenses at five different steps, and the same team after the season's last day. Every name
// and sum is invented.
import { PLACES } from '@platform/core/access/harness';
import type { Advance } from '@platform/season/finance/advances';
import type { ExpenseDetail, ExpenseRow, ExpenseState } from '@platform/season/finance/expenses';
import type { MoneyPerson, MoneySeason, MoneyTeam } from '@platform/season/finance/money';
import type { TeamLedger } from '@platform/season/finance/reconciliation';
import type { Figures } from '@platform/season/finance/summary';

import { expenseId, rowOf } from './expenses-world.ts';
import { cashOf, KINDS, ledgerOf, line, NAMES, RADU, SAM, SEASON, TEO } from './money-world.ts';
import { actorNamed, LEADER } from './shell-world.ts';

export { SAM, TEO };

export const TEAM: MoneyTeam = { id: PLACES.teamA, name: 'Livada Veche' };
export const OTHER_TEAM: MoneyTeam = { id: PLACES.teamB, name: 'Podul Vechi' };
/** The leader of the frame's tests, who leads the team. */
export const RUT = actorNamed(LEADER.persona).person;
/** Leads the team with them. */
export const HELPER = RADU;

export interface LeaderWorld {
  /** What is in reach of the reader, and none of the rest. */
  teams: { team: MoneyTeam; season: MoneySeason }[];
  advances: Advance[];
  expenses: ExpenseRow[];
  figures: Partial<Figures>;
  currency: 'USD' | null;
  ledger: TeamLedger;
  names: Map<string, MoneyPerson>;
  endsOn: string | null;
}

export const NAMES_HERE = new Map<string, MoneyPerson>([
  ...NAMES,
  [RUT, { id: RUT, givenName: 'Rut', familyName: 'Exemplu', leads: TEAM.id }],
  [HELPER, { id: HELPER, givenName: 'Radu', familyName: 'Câmpie', leads: TEAM.id }],
]);

export const handed = (number: number, more: Partial<Advance> = {}): Advance =>
  cashOf(number, TEAM.id, RUT, { amountMinor: 800_000, handedOn: '2027-07-28', ...more });

const at = (day: string): Date => new Date(`${day}T14:22:00Z`);

export function spentOn(
  number: number,
  day: string,
  state: ExpenseState,
  amountMinor: number,
  { author = RUT, ...more }: Partial<ExpenseRow['current']> & { author?: string } = {},
): ExpenseRow {
  const row = rowOf(1);
  return {
    ...row,
    id: expenseId(number),
    team: TEAM.id,
    author,
    state,
    createdAt: at(day),
    updatedAt: at(day),
    current: {
      ...row.current,
      money: { amountMinor, currency: 'MDL' },
      spentOn: day,
      merchant: 'Piața Centrală',
      note: null,
      writtenBy: author,
      ...more,
    },
  };
}

const kind = (index: number): { category: string } => ({ category: KINDS[index]?.id ?? '' });

/** The question Teo asked about the expense that waits with one. */
export function askedOf(id: string): Pick<ExpenseDetail, 'events'> {
  return {
    events: [
      { id: 'a', kind: 'submitted', note: null, person: RUT, at: at('2027-08-03') },
      {
        id: `b${id}`,
        kind: 'queried',
        note: 'What was the glue for?',
        person: TEO,
        at: at('2027-08-04'),
      },
    ] as unknown as ExpenseDetail['events'],
  };
}

/** During the camp: 8,000 lei in hand, four expenses paid from it, one asked about and one not sent. */
export function duringTheCamp(more: Partial<LeaderWorld> = {}): LeaderWorld {
  return {
    teams: [{ team: TEAM, season: SEASON }],
    advances: [handed(1)],
    expenses: [
      spentOn(1, '2027-08-04', 'draft', 15_000, { merchant: 'Papetăria Mică' }),
      spentOn(2, '2027-08-03', 'queried', 31_200, { merchant: 'Magazin la Livadă' }),
      spentOn(3, '2027-08-03', 'submitted', 43_850, kind(1)),
      spentOn(4, '2027-08-02', 'accepted', 35_000, { merchant: 'Autogara Nord', ...kind(2) }),
      spentOn(5, '2027-08-02', 'rejected', 7600, { merchant: 'Cofetăria Trandafir', ...kind(1) }),
    ],
    figures: {
      allocationMinor: 350_000,
      spending: [
        {
          state: 'accepted',
          money: { amountMinor: 35_000, currency: 'MDL' },
          count: 1,
          base: { amountMinor: 13_782, currency: 'USD' },
          unrated: 0,
        },
      ],
    },
    currency: 'USD',
    ledger: ledgerOf(TEAM.id, {
      live: [line({ handed: 800_000, advance: 125_050, balance: 674_950 })],
      pending: 3,
      waiting: [{ currency: 'MDL', cash: 0, expenses: 90_050 }],
    }),
    names: NAMES_HERE,
    endsOn: '2027-08-15',
    ...more,
  };
}

/** After the last day: 12,000 lei handed over twice, thirteen expenses paid from it, one paid with the leader's own. */
export function afterTheCamp(more: Partial<LeaderWorld> = {}): LeaderWorld {
  const days = ['2027-08-13', '2027-08-12', '2027-08-11', '2027-08-10'];
  return duringTheCamp({
    advances: [handed(1), handed(2, { amountMinor: 400_000, handedOn: '2027-08-05' })],
    expenses: [
      spentOn(1, '2027-08-13', 'accepted', 61_200, kind(1)),
      spentOn(2, '2027-08-13', 'accepted', 15_000, {
        merchant: 'Benzinăria Nord',
        paidFrom: 'own',
        ...kind(2),
      }),
      ...Array.from({ length: 12 }, (_, index) =>
        // Thirteen that come to what the ledger says: 10,064.50 lei.
        spentOn(
          3 + index,
          days[Math.floor(index / 4) + 1] ?? '',
          'accepted',
          index === 11 ? 79_000 : 78_750,
          {
            merchant: index % 2 === 0 ? 'Brutăria Spic' : 'Magazin la Livadă',
            ...kind(index % 3),
          },
        ),
      ),
    ],
    ledger: ledgerOf(TEAM.id, {
      live: [line({ handed: 1_200_000, advance: 1_006_450, own: 15_000, balance: 178_550 })],
      pending: 0,
      waiting: [],
    }),
    endsOn: '2027-08-15',
    ...more,
  });
}
