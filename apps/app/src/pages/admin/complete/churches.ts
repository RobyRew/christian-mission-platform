/**
 * The churches of the list, for the field that names the one another is merged into (docs/slices/P1-23.md, sections 5 and
 * 9), behind `seasons.manage` for the organisation as the list is. An answer found by another spelling says which.
 */
import type { APIRoute } from 'astro';
import { listChurches } from '@platform/apply/people/churches';
import { foldText } from '@platform/db/search';

import { answered, MOST_ANSWERS } from '../../../components/panel/complete-answers.ts';
import { asStaff } from '../../../staff.ts';

export const prerender = false;

export const POST = (async (context) =>
  answered(context, '/admin/complete/churches', async ({ pool, actor, words }) => {
    const holds = (text: string): boolean => words.every((word) => foldText(text).includes(word));
    const found = await asStaff(pool, actor, 'seasons.manage', (client) =>
      listChurches(client, words.join(' ')),
    );
    return found.slice(0, MOST_ANSWERS).map(({ id, name, aliases }) => ({
      value: id,
      name,
      detail: holds(name) ? undefined : aliases.find((alias) => holds(alias.name))?.name,
    }));
  })) satisfies APIRoute;
