/**
 * The columns of an export as its page offers them (docs/slices/P1-13.md, decision 21): the three files ready to
 * download, and all the columns under the headings of the form the answers come from. Pure.
 */
import {
  EXPORT_COLUMNS_MOST,
  type EXPORT_COLUMNS,
  type ExportColumn,
  type ExportKey,
} from '@platform/apply/staff/export';
import { STEP_KEYS, type StepKey } from '@platform/apply/steps';

type FixedKey = (typeof EXPORT_COLUMNS)[number]['key'];

/** What a person needs to write to the applicants or to call them. */
const CONTACTS: readonly ExportKey[] = ['name', 'email', 'phone', 'country'];

/** The heading a column stands under: a step of the form, or `record` for what is no answer. */
export type ColumnGroup = 'record' | StepKey;

const GROUP_OF: Readonly<Record<FixedKey, ColumnGroup>> = {
  name: 'record',
  status: 'record',
  season: 'record',
  region: 'record',
  age: 'record',
  flags: 'record',
  submitted: 'record',
  changed: 'record',
  given_name: 'about',
  family_name: 'about',
  birth_date: 'about',
  languages: 'about',
  tshirt: 'about',
  email: 'contact',
  phone: 'contact',
  country: 'contact',
  city: 'contact',
  postal_address: 'contact',
  church: 'church',
  service: 'church',
  experience: 'help',
  earlier_trips: 'help',
  help_during: 'help',
  help_before: 'help',
  serve_with: 'help',
  preferred_location: 'help',
  emergency_name: 'health',
  emergency_relationship: 'health',
  emergency_phone: 'health',
  dependents: 'dependents',
  dependents_list: 'dependents',
  photo_consent: 'consents',
  newsletter_consent: 'consents',
  guardian_consent: 'consents',
};

/** The headings, in the order of the form. */
const GROUPS: readonly ColumnGroup[] = ['record', ...STEP_KEYS];

/** The heading of a column; one that is no column of every export is a question of the season. */
function groupOf(key: ExportKey): ColumnGroup {
  return Object.hasOwn(GROUP_OF, key) ? GROUP_OF[key as FixedKey] : 'season';
}

/** The columns under their headings, each group in the order of the columns; an empty group is left out. */
export function columnGroups(
  columns: readonly ExportColumn[],
): { group: ColumnGroup; columns: ExportColumn[] }[] {
  return GROUPS.map((group) => ({
    group,
    columns: columns.filter((column) => groupOf(column.key) === group),
  })).filter((each) => each.columns.length > 0);
}

/**
 * The files ready to download: the columns `shown` in the list, the contacts, and every column, left out when
 * they are more than one file takes.
 */
export function exportSets(
  columns: readonly ExportColumn[],
  shown: readonly string[],
): { set: 'list' | 'contacts' | 'everything'; columns: ExportColumn[] }[] {
  const picked = (keys: readonly string[]): ExportColumn[] =>
    columns.filter((column) => keys.includes(column.key));
  return [
    { set: 'list' as const, columns: picked(shown) },
    { set: 'contacts' as const, columns: picked(CONTACTS) },
    ...(columns.length > EXPORT_COLUMNS_MOST
      ? []
      : [{ set: 'everything' as const, columns: [...columns] }]),
  ];
}
