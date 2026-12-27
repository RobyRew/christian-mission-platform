/**
 * The contributions of a season for the tests of their view and of Today (docs/slices/P1-22.md, 3.6): five people who
 * still have to pay in two currencies, one of them the treasurer who reads, three who have paid, one with a scholarship,
 * one waived, and two of whom no sum is asked. Every name, sum and region is invented.
 */
import type { LastReminder } from '@platform/apply/staff/remind';
import type { ContributionRow, Money } from '@platform/apply/trip/contributions';

import type { Region } from '../../src/components/finance/contributions/load.ts';
import { actorNamed, type Someone } from './shell-world.ts';

export const TREASURER: Someone = {
  persona: 'treasurer of season A',
  given: 'Teo',
  family: 'Exemplu',
};

export const idOf = (number: number): string =>
  `c0000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const EAST = 'c0000000-0000-4000-8000-00000000ea57';
export const WEST = 'c0000000-0000-4000-8000-00000000e557';
export const REGIONS: readonly Region[] = [
  { id: EAST, name: { en: 'Example East', ro: 'Estul exemplu', es: 'Este ejemplo' } },
  { id: WEST, name: { en: 'Example West', ro: 'Vestul exemplu', es: 'Oeste ejemplo' } },
];

const ron = (amount: number): Money => ({ amountMinor: amount * 100, currency: 'RON' });
const eur = (amount: number): Money => ({ amountMinor: amount * 100, currency: 'EUR' });

const by = (day: string): NonNullable<ContributionRow['setBy']> => ({
  givenName: 'Teo',
  familyName: 'Exemplu',
  at: new Date(`${day}T09:00:00Z`),
});

function row(
  number: number,
  name: readonly [string, string],
  more: Partial<ContributionRow>,
): ContributionRow {
  const cost = more.cost ?? null;
  return {
    application: idOf(number),
    person: `c0000001-0000-4000-8000-${String(number).padStart(12, '0')}`,
    givenName: name[0],
    familyName: name[1],
    region: EAST,
    country: null,
    state: 'pending',
    cost,
    set: null,
    expected: more.set ?? cost,
    setBy: null,
    version: null,
    ...more,
  };
}

export const DARIA = row(1, ['Daria', 'Amsel'], { cost: ron(500) });
export const TOMAS = row(2, ['Tomás', 'Baltar'], { cost: eur(120), region: WEST, version: 2 });
export const ILINCA = row(3, ['Ilinca', 'Crai'], { cost: ron(500), set: ron(250), version: 1 });
export const OWN = row(4, ['Teo', 'Exemplu'], {
  cost: ron(500),
  person: actorNamed(TREASURER.persona).person,
});
export const PAVEL = row(5, ['Pavel', 'Zorin'], { cost: ron(500) });
export const RADU = row(6, ['Radu', 'Dobrin'], {
  state: 'paid',
  cost: ron(500),
  version: 2,
  setBy: by('2027-05-02'),
});
export const SARA = row(7, ['Sara', 'Meadowe'], {
  state: 'paid',
  cost: ron(700),
  // Paid before the price of the region went up.
  expected: ron(500),
  version: 4,
  setBy: by('2027-05-05'),
});
export const RUTH = row(8, ['Ruth', 'Ashdene'], {
  state: 'paid',
  cost: eur(120),
  region: WEST,
  version: 2,
  setBy: by('2027-04-28'),
});
export const NOEMI = row(9, ['Noemí', 'Riscal'], {
  state: 'scholarship',
  cost: ron(500),
  version: 2,
  setBy: by('2027-05-01'),
});
export const MIHAI = row(10, ['Mihai', 'Tâmpa'], {
  state: 'waived',
  cost: ron(500),
  version: 2,
  setBy: by('2027-05-03'),
});
export const LINA = row(11, ['Lina', 'Harrowe'], { region: null });
export const JOEL = row(12, ['Joel', 'Winterley'], { region: null });

export const ROWS: readonly ContributionRow[] = [
  DARIA,
  TOMAS,
  ILINCA,
  RADU,
  OWN,
  LINA,
  SARA,
  RUTH,
  NOEMI,
  MIHAI,
  JOEL,
  PAVEL,
];

/** Ilinca was reminded on 1 May, Tomás a week before her. */
export const REMINDED: readonly LastReminder[] = [
  { application: ILINCA.application, at: new Date('2027-05-01T08:00:00Z') },
  { application: TOMAS.application, at: new Date('2027-04-24T08:00:00Z') },
].map((each) => ({ ...each, recipient: 'person', things: ['contribution'] }));
