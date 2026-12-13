/**
 * The posts of the thank-you tab (docs/slices/P4-01.md), each in the transaction of the page's context
 * (`seasons.manage` for the season): `save` the thank-you, new or at the version the form names, or `remove`
 * it. Each gives the `?done=` value and the address the browser goes back to.
 */
import type { Queryable } from '@platform/db/context';
import { LOCALES, type Locale } from '@platform/i18n';
import { ThanksError } from '@platform/season/thanks/errors';
import { readThanksInput, removeThanks, saveThanks } from '@platform/season/thanks/thanks';

import { UnknownAction, versionOf } from '../staff/form.ts';
import { thanksPath } from './paths.ts';

export interface Done {
  done: 'save' | 'remove';
  path: string;
}

/** The values of a field in each language (`title.en`, `title.ro`…), as the form posted them. */
function perLanguage(form: URLSearchParams, field: string): Partial<Record<Locale, string | null>> {
  return Object.fromEntries(LOCALES.map((locale) => [locale, form.get(`${field}.${locale}`)]));
}

export async function performThanksAction(
  client: Queryable,
  options: { season: string; form: URLSearchParams },
): Promise<Done> {
  const { season, form } = options;
  switch (form.get('action')) {
    case 'save': {
      const words = readThanksInput({
        title: perLanguage(form, 'title'),
        body: perLanguage(form, 'body'),
      });
      // A form without a version writes a new thank-you; one written meanwhile makes it stale.
      await saveThanks(client, { season, expected: versionOf(form), ...words });
      return { done: 'save', path: thanksPath(season) };
    }
    case 'remove': {
      const expected = versionOf(form);
      if (expected === null) throw new ThanksError('stale');
      await removeThanks(client, { season, expected });
      return { done: 'remove', path: thanksPath(season) };
    }
    default:
      throw new UnknownAction();
  }
}
