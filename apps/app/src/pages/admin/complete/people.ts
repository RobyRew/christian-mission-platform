/**
 * The people of the season in the frame, for a field that completes (docs/slices/P1-23.md, section 9), behind
 * `applications.read` as the list of them is: the name and the line the search writes under it, and neither a number nor
 * an address. An answer carries the id of the person, or with `?of=application` that of their application, whichever
 * the page's own field posts.
 */
import type { APIRoute } from 'astro';
import { findApplicants } from '@platform/apply/staff/find';

import { answered, MOST_ANSWERS } from '../../../components/panel/complete-answers.ts';
import { placesOf } from '../../../components/search/find.ts';
import { lines } from '../../../components/search/hits.ts';
import { initialsOf } from '../../../portal/person.ts';
import { asStaff } from '../../../staff.ts';

export const prerender = false;

const ROUTE = '/admin/complete/people';

export const POST = (async (context) =>
  answered(context, ROUTE, async ({ pool, actor, locale, t, words, seasons, season }) => {
    if (season === undefined) return [];
    const found = await asStaff(pool, actor, 'applications.read', (client) =>
      findApplicants(client, words, { season: season.id, most: MOST_ANSWERS }),
    );
    const teams = await placesOf({ pool, actor, seasons }, found);
    const line = lines({ t, locale, season, context: { url: context.url, season: undefined } });
    const ofApplication = context.url.searchParams.get('of') === 'application';
    return found.map((each) => {
      const { name, detail } = line.applicant(each, teams);
      return {
        value: ofApplication ? each.application : each.person,
        name,
        detail,
        initials: initialsOf({ given: each.givenName, family: each.familyName }),
      };
    });
  })) satisfies APIRoute;
