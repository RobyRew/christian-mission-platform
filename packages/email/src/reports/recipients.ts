/**
 * Who is sent the two reports (docs/slices/P2-13.md, choice 8): the persons with an assignment that holds now
 * whose actor, read with a second factor as for a job, takes the report by the rules of
 * `@platform/db/reports/prefs`, who have a verified address and whose cadence is not `off`. Runs inside the
 * job's transaction under the system context `digest`, whose policies give what it reads; under any other
 * context it returns no one, without reading a table. Every value is bound.
 */
import type { Actor } from '@platform/core/access/authorize';
import { readActor } from '@platform/db/actor';
import type { Queryable } from '@platform/db/context';
import {
  type Cadence,
  DEFAULT_CADENCE,
  type Report,
  REPORT_CADENCES,
  takesReport,
} from '@platform/db/reports/prefs';
import { BASE_LOCALE, isLocale } from '@platform/i18n';

import type { Recipient } from '../notices/recipients.ts';

/** A person a report goes to, with their actor (what they reach) and their cadence. */
export interface ReportRecipient extends Recipient {
  actor: Actor;
  cadence: Exclude<Cadence, 'off'>;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function cadenceOf(report: Report, value: string | null): Cadence {
  const known = REPORT_CADENCES[report].find((cadence) => cadence === value);
  return known ?? DEFAULT_CADENCE[report];
}

/** The recipients of `report`, by person id. */
export async function reportRecipients(
  client: Queryable,
  report: Report,
): Promise<ReportRecipient[]> {
  const [context] = rowsOf<{ system: string | null }>(
    await client.query('select public.ctx_system() as system'),
  );
  if (context?.system !== 'digest') return [];

  const candidates = rowsOf<{ person: string }>(
    await client.query(
      `select distinct a.person_id::text as person from role_assignment a
        where a.active and a.revoked_at is null and a.starts_at <= now()
          and (a.ends_at is null or a.ends_at > now())
        order by person`,
    ),
  );
  const actors = new Map<string, Actor>();
  for (const { person } of candidates) {
    // A staff role is stored inactive until a factor exists, so a second factor is assumed (P-136, P-173).
    const actor = await readActor(client, person, { secondFactor: true });
    if (actor !== undefined && takesReport(actor, report)) actors.set(person, actor);
  }
  if (actors.size === 0) return [];

  const rows = rowsOf<{
    person: string;
    address: string;
    locale: string;
    given_name: string;
    cadence: string | null;
  }>(
    await client.query(
      `select p.id::text as person, c.email as address, p.locale, p.given_name, r.cadence
         from person p
         join person_contact c on c.person_id = p.id and c.verified_at is not null
         left join report_pref r on r.person_id = p.id and r.report = $2
        where p.id = any($1::uuid[])
        order by p.id`,
      [[...actors.keys()], report],
    ),
  );
  const recipients: ReportRecipient[] = [];
  for (const row of rows) {
    const actor = actors.get(row.person);
    const cadence = cadenceOf(report, row.cadence);
    if (actor === undefined || cadence === 'off') continue;
    recipients.push({
      person: row.person,
      address: row.address,
      locale: isLocale(row.locale) ? row.locale : BASE_LOCALE,
      givenName: row.given_name,
      actor,
      cadence,
    });
  }
  return recipients;
}
