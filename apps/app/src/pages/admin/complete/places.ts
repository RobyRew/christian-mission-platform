/**
 * The places a team can be made for, for a field that completes (docs/slices/P1-23.md, section 9), behind `teams.manage`
 * as the catalogue of them is. A place that has a team this season is an answer that opens the team: a season has one
 * team in a place.
 */
import type { APIRoute } from 'astro';
import { placesForTeam } from '@platform/season/teams/complete';

import { answered, MOST_ANSWERS } from '../../../components/panel/complete-answers.ts';
import { detailOf } from '../../../components/search/hits.ts';
import { withQuery } from '../../../components/staff/paths.ts';
import { teamAt } from '../../../components/teams/paths.ts';
import { sees } from '../../../panel/nav.ts';
import { asStaff } from '../../../staff.ts';

export const prerender = false;

const ROUTE = '/admin/complete/places';
const TEAM = '/admin/seasons/[season]/teams/[team]';

export const POST = (async (context) =>
  answered(context, ROUTE, async ({ pool, actor, locale, t, words, season }) => {
    const found = await asStaff(pool, actor, 'teams.manage', (client) =>
      placesForTeam(client, words, { season: season?.id, most: MOST_ANSWERS }),
    );
    return found.map((each) => {
      const open =
        season === undefined || each.team === null || !sees(actor, TEAM, { season: season.id })
          ? undefined
          : withQuery(teamAt(each.team), context.url, { season: season.id });
      return {
        value: each.id,
        name: each.name,
        detail: detailOf(locale, [
          each.place ?? undefined,
          each.team !== null
            ? t('complete.place.team')
            : each.lastYear === null
              ? undefined
              : t('complete.place.before', { year: String(each.lastYear) }),
        ]),
        href: open,
      };
    });
  })) satisfies APIRoute;
