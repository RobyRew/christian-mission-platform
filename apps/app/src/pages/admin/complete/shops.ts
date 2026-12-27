/**
 * The shops an expense was paid in before, for the field of a new one (docs/slices/P1-23.md, section 9), behind
 * `expenses.enter` as the form is: the database gives the expenses its reader reaches, of any season, since a shop of last
 * year is the shop of this one. The words are written as they were the last time; one that is not there is typed.
 */
import type { APIRoute } from 'astro';
import { categoryName } from '@platform/season/finance/categories';

import { shopsLike } from '../../../components/finance/expenses/shops.ts';
import { answered, MOST_ANSWERS } from '../../../components/panel/complete-answers.ts';
import { asStaff } from '../../../staff.ts';

export const prerender = false;

const ROUTE = '/admin/complete/shops';

export const POST = (async (context) =>
  answered(context, ROUTE, async ({ pool, actor, locale, words }) => {
    const found = await asStaff(pool, actor, 'expenses.enter', (client) =>
      shopsLike(client, words, MOST_ANSWERS),
    );
    return found.map(({ name, category }) => ({
      value: name,
      name,
      detail: category === null ? undefined : categoryName(category, locale),
    }));
  })) satisfies APIRoute;
