/**
 * The people the history may be narrowed to, for the field that completes (docs/slices/P1-23.md, section 9), behind
 * `applications.read` for the organisation, as All people is: the name, and where they live, which tells two of one name
 * apart. An answer carries the person's id. The words come in the body of the post, in no address and no log.
 */
import type { APIRoute } from 'astro';
import { findPeople } from '@platform/apply/staff/history';

import { HISTORY_PEOPLE_PATH } from '../../../components/audit/paths.ts';
import { answered, MOST_ANSWERS } from '../../../components/panel/complete-answers.ts';
import { initialsOf } from '../../../portal/person.ts';
import { asStaff } from '../../../staff.ts';

export const prerender = false;

export const POST = (async (context) =>
  answered(context, HISTORY_PEOPLE_PATH, async ({ pool, actor, words }) => {
    const found = await asStaff(pool, actor, 'applications.read', (client) =>
      findPeople(client, words, MOST_ANSWERS),
    );
    return found.map((each) => ({
      value: each.person,
      name: `${each.givenName} ${each.familyName}`,
      detail: each.city ?? undefined,
      initials: initialsOf({ given: each.givenName, family: each.familyName }),
    }));
  })) satisfies APIRoute;
