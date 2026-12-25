/**
 * The last things a person opened in the panel (docs/slices/P1-22.md, 3.2, "Empty"): records by their pattern and
 * their id, and the pages of Settings and of the row "Also here"; the places and their tabs are in sight and are not
 * among them. The frame notes a page as it draws it (layouts/Panel.astro); the search reads them back through the
 * readers of what was opened, in the person's own reach at that moment (find.ts), so that a record they may no longer
 * open is not named.
 *
 * They are kept in the memory of the process, by the id of the person, and nothing of a record but its id: they empty
 * at a restart, and no table and no cookie holds them. The history of what was opened exists (`data_access_event`),
 * and only whoever reads the audit may read it.
 */
import { PANEL_HOME, PANEL_SETTINGS, panelPageOf, type Place } from '../../panel/nav.ts';

/** What was opened: a record of a kind by its id, or a page of the manifest. */
export type Opened = { kind: OpenedKind; id: string } | { kind: 'page'; pattern: string };

export type OpenedKind =
  'application' | 'person' | 'team' | 'teamMoney' | 'expense' | 'message' | 'campaign';

/** The record each page opens, and the parameter that names it. */
const RECORDS: Readonly<Record<string, readonly [OpenedKind, string]>> = {
  '/admin/applications/[application]': ['application', 'application'],
  '/admin/people/[person]': ['person', 'person'],
  '/admin/seasons/[season]/teams/[team]': ['team', 'team'],
  '/admin/money/reconciliation/[team]': ['teamMoney', 'team'],
  '/admin/money/expenses/[expense]': ['expense', 'expense'],
  '/admin/money/review/[expense]': ['expense', 'expense'],
  '/admin/inbox/[id]': ['message', 'id'],
  '/admin/campaigns/[campaign]': ['campaign', 'campaign'],
  '/admin/campaigns/[campaign]/preview': ['campaign', 'campaign'],
};

/** How many are drawn, and how many are kept, for the ones that cannot be opened any more. */
export const OPENED_DRAWN = 5;
export const OPENED_KEPT = 8;
/** How many people they are kept for; the one who opened something longest ago gives way. */
export const OPENED_PEOPLE = 1000;

const kept = new Map<string, Opened[]>();

function keyOf(opened: Opened): string {
  return opened.kind === 'page' ? opened.pattern : `${opened.kind} ${opened.id}`;
}

/** What a page opens, or nothing for a place, a tab of one and a page that is a step of another. */
export function openedAt(place: Place): Opened | undefined {
  const { pattern, params } = place;
  const record = Object.hasOwn(RECORDS, pattern) ? RECORDS[pattern] : undefined;
  if (record !== undefined) {
    const [kind, name] = record;
    const id = params[name];
    return id === undefined ? undefined : { kind, id: id.toLowerCase() };
  }
  const page = panelPageOf(pattern);
  if (page === undefined || pattern === PANEL_HOME || pattern === PANEL_SETTINGS) return undefined;
  const further =
    page.section !== undefined || (page.place !== undefined && page.tab === undefined);
  return further ? { kind: 'page', pattern } : undefined;
}

/** Notes what `person` opened, first of theirs, and once however often it is opened. */
export function noteOpened(person: string, opened: Opened | undefined): void {
  if (opened === undefined) return;
  const before = kept.get(person) ?? [];
  kept.delete(person);
  kept.set(
    person,
    [opened, ...before.filter((each) => keyOf(each) !== keyOf(opened))].slice(0, OPENED_KEPT),
  );
  while (kept.size > OPENED_PEOPLE) {
    const [oldest] = kept.keys();
    if (oldest === undefined) break;
    kept.delete(oldest);
  }
}

/** What `person` opened, the last first. */
export function lastOpened(person: string): readonly Opened[] {
  return kept.get(person) ?? [];
}
