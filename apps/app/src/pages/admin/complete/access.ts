/**
 * The people somebody can be given access from, for the field of "Give access" that completes (docs/slices/P1-23.md,
 * section 5), behind `roles.assign` as the sheet is. Whoever reads everybody finds everybody, with the years they came;
 * whoever gives the roles of one season finds the people of that season, and without the permission to read them nobody.
 *
 * The reader is not among the answers, since nobody gives a role to themselves, and neither is who is suspended. A name
 * says nothing of a team (docs/slices/P1-24.md, 2.3).
 */
import type { APIRoute } from 'astro';
import { DEFAULT_EVERYONE_VIEW, readEveryone } from '@platform/apply/people/everyone';
import { findApplicants } from '@platform/apply/staff/find';
import type { Queryable } from '@platform/db/context';
import { siteDateLocale } from '@platform/i18n/dates';

import { mayUse } from '../../../components/applications/load.ts';
import { answered, MOST_ANSWERS } from '../../../components/panel/complete-answers.ts';
import { readsEveryone } from '../../../components/people/directory/load.ts';
import { fullName } from '../../../components/people/words.ts';
import { lines } from '../../../components/search/hits.ts';
import { initialsOf } from '../../../portal/person.ts';
import { asStaff } from '../../../staff.ts';

export const prerender = false;

const ROUTE = '/admin/complete/access';

/** Those of `people` who are not suspended: nobody gives a role to one who is. */
async function notSuspended(client: Queryable, people: readonly string[]): Promise<Set<string>> {
  if (people.length === 0) return new Set();
  const { rows } = (await client.query(
    `select p.id::text as id from person p where p.id = any ($1::uuid[]) and p.suspended_at is null`,
    [people],
  )) as { rows: { id: string }[] };
  return new Set(rows.map(({ id }) => id));
}

export const POST = (async (context) =>
  answered(context, ROUTE, async ({ pool, actor, locale, t, words, seasons, season }) => {
    const initials = (row: { givenName: string; familyName: string }): string =>
      initialsOf({ given: row.givenName, family: row.familyName });
    if (readsEveryone(actor)) {
      const { rows } = await asStaff(pool, actor, 'applications.read', (client) =>
        readEveryone(client, {
          season: season?.id ?? null,
          view: DEFAULT_EVERYONE_VIEW,
          search: words.join(' '),
        }),
      );
      const yearOf = new Map(
        seasons.map(({ id, days }) => [id, days.starts_on?.slice(0, 4)] as const),
      );
      return rows
        .flatMap((row) => (row.kind === 'person' ? [row] : []))
        .filter((row) => row.id !== actor.person && !row.suspended)
        .slice(0, MOST_ANSWERS)
        .map((row) => {
          const years = [...new Set(row.came.flatMap((id) => yearOf.get(id) ?? []))].sort();
          return {
            value: row.id,
            name: fullName(row),
            detail:
              years.length === 0
                ? undefined
                : t('access.came', {
                    years: new Intl.ListFormat(siteDateLocale(locale), {
                      type: 'conjunction',
                    }).format(years),
                  }),
            initials: initials(row),
          };
        });
    }
    if (season === undefined || !mayUse(actor, 'applications.read', { season: season.id }))
      return [];
    const found = await asStaff(pool, actor, 'applications.read', async (client) => {
      const named = await findApplicants(client, words, { season: season.id, most: MOST_ANSWERS });
      const open = await notSuspended(
        client,
        named.map(({ person }) => person),
      );
      return named.filter(({ person }) => open.has(person));
    });
    const line = lines({ t, locale, season, context: { url: context.url, season: undefined } });
    return found
      .filter((each) => each.person !== actor.person)
      .map((each) => ({
        value: each.person,
        name: fullName(each),
        detail: line.applicant(each, []).detail,
        initials: initials(each),
      }));
  })) satisfies APIRoute;
