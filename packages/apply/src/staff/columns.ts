/**
 * The columns of the staff table and of an export (docs/slices/P1-13.md, decisions 6 and 21). Pure: the
 * page, the query of the list and the writer of the file read the same lists. No key names a C3 value, and
 * none says that one exists: what is sensitive is read one application at a time (decision 14).
 */

/** The columns of the table, in the order it draws them; `name` always comes first. */
export const COLUMNS = [
  { key: 'name', default: true, sorts: true },
  { key: 'status', default: true, sorts: true },
  { key: 'season', default: true, sorts: true },
  { key: 'region', default: true, sorts: true },
  { key: 'country', default: true, sorts: true },
  { key: 'city', default: false, sorts: true },
  { key: 'church', default: true, sorts: true },
  { key: 'age', default: true, sorts: true },
  { key: 'flags', default: true, sorts: false },
  { key: 'submitted', default: true, sorts: true },
  { key: 'changed', default: false, sorts: true },
  { key: 'languages', default: false, sorts: false },
  { key: 'tshirt', default: false, sorts: false },
  { key: 'email', default: false, sorts: false },
  { key: 'phone', default: false, sorts: false },
] as const;

export type ColumnKey = (typeof COLUMNS)[number]['key'];

/** A column the table is sorted by. */
export type SortColumn = Extract<(typeof COLUMNS)[number], { sorts: true }>['key'];

/** True when `value` is the key of a column. */
export function isColumnKey(value: unknown): value is ColumnKey {
  return COLUMNS.some((column) => column.key === value);
}

/** True when `value` is the key of a column that sorts. */
export function isSortColumn(value: unknown): value is SortColumn {
  return COLUMNS.some((column) => column.sorts && column.key === value);
}

/**
 * The columns shown when the address names none. With one season chosen every row is of that season, so its
 * column is left out.
 */
export function defaultColumns(oneSeason: boolean): ColumnKey[] {
  return COLUMNS.filter((column) => column.default && !(oneSeason && column.key === 'season')).map(
    (column) => column.key,
  );
}
