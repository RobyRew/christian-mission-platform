/**
 * The file of the ticked people (docs/slices/P1-23.md, section 7): who they are, how they are reached, the years they
 * came, their last team and where they stand now, in Excel or CSV. The people are read under `exports.people` for the
 * organisation, which records the export before it gives a row; the last teams under `teams.read`, for whoever holds it.
 * Whoever only left an email is not in it: they asked for news and gave nothing else.
 */
import { DEFAULT_EVERYONE_VIEW, exportEveryone } from '@platform/apply/people/everyone';
import { EXPORT_IDS } from '@platform/apply/staff/export';
import type { Actor } from '@platform/core/access/authorize';
import { organisationDay } from '@platform/core/season/time';
import { countryNames, type Locale, type Translate } from '@platform/i18n';
import { lastTeams } from '@platform/season/teams/last';
import { writeCsv } from '@platform/sheet/csv';
import type { Cell, Sheet } from '@platform/sheet/sheet';
import { writeXlsx } from '@platform/sheet/xlsx';
import type pg from 'pg';

import type { FrameSeason } from '../../../panel/season.ts';
import { asStaff } from '../../../staff.ts';
import type { ExportFile } from '../../applications/actions.ts';
import { languagesText } from '../../applications/words.ts';
import { readAdded } from '../../roles/load.ts';
import { FieldFaults } from '../../staff/form.ts';
import { everyoneRights, seasonNow } from './load.ts';
import { standingOf, teamOf, yearText } from './words.ts';
import { entryOf, ITEM } from './paths.ts';

export interface ExportPost {
  people: string[];
  format: 'xlsx' | 'csv';
  separator: ',' | ';';
}

/** What the sheet of the export posted; a value out of form is `FieldFaults`. */
export function readExportPost(form: URLSearchParams): ExportPost {
  const given = form.getAll(ITEM);
  const people = given.flatMap((item) => {
    const entry = entryOf(item);
    return entry?.kind === 'person' ? [entry.id] : [];
  });
  const format = form.get('format');
  if (given.length > EXPORT_IDS || people.length === 0) {
    throw new FieldFaults(new Map([['items', 'required']]));
  }
  if (format !== 'xlsx' && format !== 'csv') {
    throw new FieldFaults(new Map([['format', 'required']]));
  }
  return { people, format, separator: form.get('separator') === ';' ? ';' : ',' };
}

const cell = (value: string | null): Cell =>
  value === null || value === '' ? null : { type: 'text', value };

export async function makeFile(
  pool: pg.Pool,
  actor: Actor,
  a: {
    post: ExportPost;
    seasons: readonly FrameSeason[];
    locale: Locale;
    t: Translate;
    now: Date;
  },
): Promise<ExportFile> {
  const { post, seasons, locale, t } = a;
  const now = seasonNow(seasons);
  const { people, added } = await asStaff(pool, actor, 'exports.people', async (client) => ({
    people: await exportEveryone(client, {
      season: now?.id ?? null,
      people: post.people,
      format: post.format,
    }),
    added: await readAdded(client),
  }));
  const last = everyoneRights(actor).teams
    ? await asStaff(pool, actor, 'teams.read', (client) =>
        lastTeams(
          client,
          people.map(({ id }) => id),
        ),
      )
    : null;
  const teams = last && new Map(last.map((team) => [team.person, team]));
  const roles = new Map([...added].map(([key, { name }]) => [key, name]));
  const countries = new Map(countryNames(locale).map(({ code, name }) => [code, name]));
  const years = new Map(seasons.map((season) => [season.id, yearText(season)]));
  const columns = [
    { header: t('everyone.export.givenName'), width: 18 },
    { header: t('everyone.export.familyName'), width: 18 },
    { header: t('applications.column.email'), width: 32 },
    { header: t('applications.column.phone'), width: 18 },
    { header: t('applications.column.city'), width: 20 },
    { header: t('applications.column.country'), width: 18 },
    { header: t('applications.column.languages'), width: 24 },
    { header: t('everyone.column.years'), width: 20 },
    ...(teams === null ? [] : [{ header: t('everyone.column.team'), width: 24 }]),
    { header: t('everyone.column.now'), width: 18 },
  ];
  const rows = people.map((person): Cell[] => {
    const team = teamOf(person, { teams, seasons, now });
    const came = person.came.flatMap((season) => years.get(season) ?? []);
    return [
      cell(person.givenName),
      cell(person.familyName),
      cell(person.email),
      cell(person.phone),
      cell(person.place),
      cell(person.country === null ? null : (countries.get(person.country) ?? person.country)),
      cell(languagesText(t, person.languages)),
      cell([...new Set(came)].sort().join(', ')),
      ...(teams === null
        ? []
        : [
            cell(
              team === undefined
                ? null
                : team === 'placed'
                  ? t('applications.list.placed')
                  : `${team.name} ${team.year}`.trim(),
            ),
          ]),
      cell(
        standingOf(t, person, { asked: { view: DEFAULT_EVERYONE_VIEW, find: undefined }, roles })
          ?.text ?? null,
      ),
    ];
  });
  const sheet: Sheet = { name: t('panel.page.people'), columns, rows };
  const base = `people-${organisationDay(a.now)}`;
  const counted = { rows: rows.length, columns: columns.length };
  return post.format === 'xlsx'
    ? {
        bytes: writeXlsx(sheet),
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        name: `${base}.xlsx`,
        ...counted,
      }
    : {
        bytes: writeCsv(sheet, { separator: post.separator }),
        contentType: 'text/csv; charset=utf-8',
        name: `${base}.csv`,
        ...counted,
      };
}
