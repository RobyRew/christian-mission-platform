/**
 * The invented figures of the seed for the statistics and the system panels (docs/slices/P2-13.md): presses of
 * the donate action and daily visits of the last 30 days from four countries; probes of the application and the
 * public site every two hours of the last day, one of them unanswered, their certificates and two nightly
 * backups; and three choices of the two report emails (Mara takes the health email weekly, Dan and Sam the
 * weekly statistics). No visitor and no address: counts only.
 *
 * The figures stand on the days before the day the seed is loaded, so that the panels, which look back from
 * today, always show them; a second run on the same day writes nothing more. The ids of Mara, Dan and Sam are
 * the ones data.ts gives them; this module repeats them as text so that it does not import it.
 */
import type { reportPref, statCounter, systemProbe, visitDay } from '../schema.ts';

export type SeedDonate = typeof statCounter.$inferInsert;
export type SeedVisit = typeof visitDay.$inferInsert;
export type SeedProbe = typeof systemProbe.$inferInsert & { id: string };
export type SeedReportPref = typeof reportPref.$inferInsert;

/** What the reports of the seed add, in the order `seed.ts` writes it. */
export interface SeedReports {
  donate: readonly SeedDonate[];
  visits: readonly SeedVisit[];
  probes: readonly SeedProbe[];
  prefs: readonly SeedReportPref[];
}

const MARA = '5eed0001-0000-4000-8000-000000000002';
const DAN = '5eed0001-0000-4000-8000-000000000003';
const SAM = '5eed0001-0000-4000-8000-000000000004';

/** The days counted back from the day the seed is loaded. */
const DAYS = 30;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** An id of this module: `5eed0213` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0213-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

/** The day `back` days before `today`, `YYYY-MM-DD` in UTC. */
function dayBefore(today: number, back: number): string {
  return new Date(today - back * DAY_MS).toISOString().slice(0, 10);
}

/** Four countries of visitors, with a weight each. */
const VISIT_COUNTRIES: readonly { country: string; weight: number }[] = [
  { country: 'RO', weight: 5 },
  { country: 'ES', weight: 3 },
  { country: 'MD', weight: 2 },
  { country: 'ZZ', weight: 1 },
];

/** The presses of the donate action: a host and a country for each day that had one. */
const DONATE_SOURCES: readonly { country: string; referrer: string }[] = [
  { country: 'RO', referrer: '' },
  { country: 'ES', referrer: 'news.example.org' },
  { country: 'RO', referrer: 'www.example.org' },
  { country: 'MD', referrer: '' },
  { country: 'ZZ', referrer: 'other' },
];

/** The rows of the seed's reports, for the day of `now`. */
export function seedReportRows(now: number): SeedReports {
  const today = Date.UTC(
    new Date(now).getUTCFullYear(),
    new Date(now).getUTCMonth(),
    new Date(now).getUTCDate(),
  );
  const visits: SeedVisit[] = [];
  const donate: SeedDonate[] = [];
  for (let back = DAYS - 1; back >= 0; back -= 1) {
    const day = dayBefore(today, back);
    // A week's rhythm: more visitors at the start of the week, fewer at its end.
    const rhythm = 6 + ((DAYS - back) % 7) * 2;
    for (const { country, weight } of VISIT_COUNTRIES) {
      const visitors = rhythm * weight + (back % 3);
      visits.push({ day, country, visitors, views: visitors * 3 + weight });
    }
    if (back % 3 !== 1) {
      const source = DONATE_SOURCES[back % DONATE_SOURCES.length] ?? {
        country: 'ZZ',
        referrer: '',
      };
      donate.push({ day, kind: 'donate', ...source, count: 1 + (back % 4) });
    }
  }

  const probes: SeedProbe[] = [];
  let number = 0;
  for (const target of ['app.example.org', 'www.example.org']) {
    for (let hour = 2; hour <= 24; hour += 2) {
      number += 1;
      // One probe of the public site, ten hours ago, was not answered.
      const answered = !(target === 'www.example.org' && hour === 10);
      probes.push({
        id: id('0001', number),
        kind: 'uptime',
        target,
        ok: answered,
        value: answered ? 40 + ((hour * 7) % 90) : null,
        observedAt: new Date(now - hour * HOUR_MS + 60_000),
      });
    }
    number += 1;
    probes.push({
      id: id('0001', number),
      kind: 'certificate',
      target,
      ok: true,
      value: target === 'app.example.org' ? 61 : 47,
      observedAt: new Date(now - HOUR_MS),
    });
  }
  for (const back of [2, 1]) {
    number += 1;
    // Begun four minutes before it ended, which is the moment recorded.
    const begun = new Date(today - back * DAY_MS + 3 * HOUR_MS - 240_000);
    probes.push({
      id: id('0001', number),
      kind: 'backup',
      target: 'nightly',
      ok: true,
      value: 1_240_000_000 + back * 3_500_000,
      observedAt: new Date(today - back * DAY_MS + 3 * HOUR_MS),
      copy: `${begun.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`,
    });
  }

  return {
    donate,
    visits,
    probes,
    prefs: [
      { personId: MARA, report: 'health', cadence: 'weekly' },
      { personId: DAN, report: 'statistics', cadence: 'weekly' },
      { personId: SAM, report: 'statistics', cadence: 'weekly' },
    ],
  };
}

/** The reports of the seed as the moment the module is loaded gives them. */
export const SEED_REPORT_ROWS: SeedReports = seedReportRows(Date.now());

/** No reports, for data that leaves them out. */
export const NO_REPORTS: SeedReports = { donate: [], visits: [], probes: [], prefs: [] };
