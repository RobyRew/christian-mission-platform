/**
 * The email a grant sends when its role waits for a second factor (docs/slices/P1-02.md, decision 8 and
 * part 2, ruling 17): `role.waiting` of P1-14's catalogue, to the address the granter typed, in the
 * person's language, with a button to `/account/second-factor`. It is queued through the outbox on the
 * client of a transaction under the granter's context, and the row goes or stays with that transaction.
 */
import type { Scope } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { sendTemplate, type TemplateSettings } from '@platform/email/templates/render';
import { isLocale, type Locale, translator } from '@platform/i18n';
import { getSeason, listRegions } from '@platform/season/store';

import type { AppSettings } from '../../settings.ts';
import { textIn } from '../season-editor/words.ts';

import { roleName } from './words.ts';

/** The page the button of `role.waiting` leads to. */
export const SECOND_FACTOR_PATH = '/account/second-factor';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The settings of the templates, from the settings of `app`. */
export function templateSettings(settings: AppSettings): TemplateSettings {
  return {
    orgName: settings.organisation,
    allowedOrigins: [settings.origin, settings.webOrigin],
    appOrigin: settings.origin,
  };
}

/** The name of a place in `locale`, as the email names it: the organisation's name, a season's, a region's. */
async function placeIn(
  client: Queryable,
  scope: Scope,
  locale: Locale,
  organisation: string,
): Promise<string> {
  if (scope.type === 'season') {
    const season = await getSeason(client, scope.id);
    return season === null ? organisation : textIn(season.name, locale);
  }
  if (scope.type === 'region') {
    const region = (await listRegions(client)).find((entry) => entry.id === scope.id);
    return region === undefined ? organisation : textIn(region.name, locale);
  }
  return organisation;
}

/**
 * Queues `role.waiting` to `recipient` for the person `person`, granted `role` in `scope`, on `client`,
 * and returns the outbox's id. The person's given name and language are read on `client`; a person the
 * context cannot read is a fault, thrown as one.
 */
export async function queueWaiting(
  client: Queryable,
  input: { person: string; recipient: string; role: string; scope: Scope; settings: AppSettings },
): Promise<string> {
  const [row] = rowsOf<{ given_name: string; locale: string }>(
    await client.query('select given_name, locale from person where id = $1::uuid', [input.person]),
  );
  if (row === undefined) throw new TypeError('The person of a grant could not be read');
  const locale: Locale = isLocale(row.locale) ? row.locale : 'en';
  const t = translator(locale);
  const role = roleName(t, input.role);
  const scope = await placeIn(client, input.scope, locale, input.settings.organisation);
  return sendTemplate(
    client,
    {
      key: 'role.waiting',
      recipient: input.recipient,
      locale,
      values: { givenName: row.given_name, role, scope },
      action: { href: new URL(SECOND_FACTOR_PATH, input.settings.origin).href },
    },
    templateSettings(input.settings),
  );
}
