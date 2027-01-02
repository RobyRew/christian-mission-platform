/**
 * The file of the history as its page shows it (docs/slices/P1-22.md, 3.9): one row for each record, the newest first,
 * with the sentence, whom it was about, the reason, and the record's own key. It gives what the page gives this reader and
 * no more: the same readings under the same permissions (load.ts).
 */
import type { Actor } from '@platform/core/access/authorize';
import type { Locale, Translate } from '@platform/i18n';
import type { Cell, Sheet } from '@platform/sheet/sheet';
import { writeXlsx } from '@platform/sheet/xlsx';
import type pg from 'pg';

import type { ExportFile } from '../applications/actions.ts';
import { numberText } from '../reports/words.ts';
import { linesOf } from './lines.ts';
import { loadHistoryFile } from './load.ts';
import { dayOf, hourText, lineText, whoText } from './words.ts';

/** The most records of one file; a longer list is taken by its days. */
export const HISTORY_ROWS = 5000;

const cell = (value: string): Cell => (value === '' ? null : { type: 'text', value });

export async function makeHistoryFile(
  pool: pg.Pool,
  actor: Actor,
  a: { url: URL; locale: Locale; t: Translate; now: Date; most?: number },
): Promise<ExportFile> {
  const { locale, t } = a;
  const most = a.most ?? HISTORY_ROWS;
  const { pieces, more, partly } = await loadHistoryFile(pool, actor, a.url, most);
  const rows: Cell[][] = pieces.flatMap(({ entries, found }) =>
    entries.flatMap((entry) =>
      linesOf([entry], found, locale, dayOf).flatMap(({ day, lines }) =>
        lines.map((line): Cell[] => {
          const { sentence, under } = lineText(t, locale, line);
          const reasons = line.reasons.map(({ text, whom }) =>
            whom === undefined ? text : `${whom}: ${text}`,
          );
          return [
            { type: 'date', value: day },
            cell(hourText(locale, line.at)),
            cell(whoText(t, entry)),
            cell(sentence.map(({ text }) => text).join('')),
            cell(under.join(', ')),
            cell(reasons.join('\n')),
            cell(entry.key),
          ];
        }),
      ),
    ),
  );
  const given = rows.length;
  // A file that ends before the list does says so at its end, and so does one that leaves openings out.
  const says = [
    ...(partly ? [t('history.partly')] : []),
    ...(more ? [t('history.file.cut', { count: numberText(locale, most) })] : []),
  ];
  for (const text of says) rows.push([null, null, null, cell(text), null, null, null]);
  const columns = [
    { header: t('history.file.day'), width: 12 },
    { header: t('history.file.hour'), width: 8 },
    { header: t('audit.filter.person'), width: 24 },
    { header: t('audit.filter.what'), width: 60 },
    { header: t('history.file.more'), width: 36 },
    { header: t('applications.reason.label'), width: 40 },
    { header: t('history.record'), width: 30 },
  ];
  const sheet: Sheet = { name: t('panel.section.history'), columns, rows };
  return {
    bytes: writeXlsx(sheet),
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    name: `history-${dayOf(a.now)}.xlsx`,
    rows: given,
    columns: columns.length,
  };
}
