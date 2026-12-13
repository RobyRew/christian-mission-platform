/**
 * A change of an application's status by staff (docs/slices/P1-13.md, decisions 5, 9, 11 and 13): the moves,
 * and the one function the table, the detail and a selection change a status with.
 *
 * It runs on the connection `withContext` gives, in a context made for `applications.decide`. The database
 * holds the same rules for whoever writes (`application_guard`, the policy `application_decide`) and gives or
 * revokes the Missionary role in the same transaction; what is asked here first is what names the refusal.
 */
import { isId } from '@platform/core/access/scopes';
import { recordChange } from '@platform/db/records';
import type { TemplateSettings } from '@platform/email/templates/render';

import { type Client, readRow, sendToApplicant } from '../application.ts';
import { isApplyError } from '../errors.ts';
import { StaffError } from './errors.ts';
import { APPLICATIONS, Bindings, CONSENT_MISSING, reachOf } from './list.ts';
import { isStatus, type Status } from './view.ts';

/**
 * Where staff may move an application from each status (decision 11). The way back to `in_review` reopens
 * it; nothing goes back to `submitted`, and a draft is not staff's to move.
 */
export const STAFF_MOVES: Readonly<Record<Status, readonly Status[]>> = Object.freeze({
  submitted: ['in_review', 'accepted', 'waitlisted', 'declined', 'withdrawn'],
  in_review: ['accepted', 'waitlisted', 'declined', 'withdrawn'],
  waitlisted: ['accepted', 'declined', 'withdrawn', 'in_review'],
  accepted: ['withdrawn', 'in_review'],
  declined: ['in_review'],
  withdrawn: ['in_review'],
});

/** The refusal of a move by the trigger of the table, whoever asked for it. */
function isGuardRefusal(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return code === '23514' && constraint === 'application_guard';
}

/** What decides whether a move may be made, read once the row is locked. */
interface Facts {
  archived: boolean;
  consent_missing: boolean;
  slug: string;
}

/**
 * Moves the application to `to` in one transaction: the row locked and its version compared with
 * `expected`, the status written, the message of the new status queued to the applicant's verified address
 * in their language with the season's override, one event with who, from, to and what became of the email,
 * and one audit entry (`application.status`). With `email` false nothing is queued and the event says that
 * the sender held it back. The button of the message leads to the applicant's page of the season, at
 * `link(slug)` when given, else at `/apply/<slug>` of `settings.appOrigin`.
 *
 * Refused, in this order: `not_found` for an application the context does not reach; `own`; `stale`;
 * `archived`; `move` for a move outside `STAFF_MOVES`, and for what the database still refuses; `consent` for
 * the acceptance of a minor without a guardian's consent in force, by the age on the season's first day as
 * it is now; `address` when the email has no verified address to go to. What the outbox refuses is thrown as
 * it came. Every refusal leaves the caller's transaction to be rolled back, so nothing of the change stays.
 */
export async function changeStatus(
  client: Client,
  a: {
    application: string;
    to: Status;
    expected: number;
    email: boolean;
    settings: TemplateSettings;
    link?: (slug: string) => string;
  },
): Promise<void> {
  if (!isId(a.application)) throw new StaffError('not_found');
  const bound = new Bindings();
  const { rows: found } = await client.query(
    `select a.person_id::text as person, a.person_id = ctx_person() as own from application a
      where a.id = ${bound.bind(a.application)} and ${reachOf('applications.decide', bound)}`,
    bound.values,
  );
  const [seen] = found as { person: string; own: boolean }[];
  if (seen === undefined) throw new StaffError('not_found');
  // Their own row is asked about before it is locked: the policy of a decision locks no row of one's own.
  if (seen.own) throw new StaffError('own');

  const row = await readRow(client, seen.person, { application: a.application }, true);
  if (row === undefined) throw new StaffError('not_found');
  if (row.version !== a.expected) throw new StaffError('stale');

  const { rows: read } = await client.query(
    `select s.state = 'archived' as archived, ${CONSENT_MISSING} as consent_missing, s.slug
       from ${APPLICATIONS} where a.id = $1`,
    [row.id],
  );
  const [facts] = read as Facts[];
  if (facts === undefined) throw new StaffError('not_found');
  if (facts.archived) throw new StaffError('archived');
  const from = row.status;
  // The value comes from a form, whatever its type says.
  if (!isStatus(from) || !isStatus(a.to) || !STAFF_MOVES[from].includes(a.to)) {
    throw new StaffError('move');
  }
  if (a.to === 'accepted' && facts.consent_missing) throw new StaffError('consent');

  let written: number | null;
  try {
    ({ rowCount: written } = await client.query(
      `update application
          set status = $3::text, withdrawn_at = case when $3::text = 'withdrawn' then now() end,
              version = version + 1, updated_at = now()
        where id = $1 and version = $2`,
      [row.id, row.version, a.to],
    ));
  } catch (error) {
    if (isGuardRefusal(error)) throw new StaffError('move');
    throw error;
  }
  if (written !== 1) throw new StaffError('stale');

  const message = a.email ? await tell(client, row, a.to, facts.slug, a) : null;
  await client.query(
    `insert into application_event
       (application_id, kind, from_status, to_status, outbox_id, mail_held)
     values ($1, 'status', $2, $3, $4, $5)`,
    [row.id, from, a.to, message, message === null],
  );
  await recordChange(client, {
    action: 'application.status',
    entity: 'application',
    entityId: row.id,
    fields: ['status'],
  });
}

/** Queues the message of the new status and gives its id; `address` when there is nobody to send it to. */
async function tell(
  client: Client,
  row: Parameters<typeof sendToApplicant>[1],
  to: Status,
  slug: string,
  a: { settings: TemplateSettings; link?: (slug: string) => string },
): Promise<string> {
  // Nothing moves to `submitted` (`STAFF_MOVES`), whose message is the one a sending queues.
  if (to === 'submitted') throw new StaffError('move');
  const href = a.link?.(slug) ?? new URL(`/apply/${slug}`, a.settings.appOrigin).href;
  try {
    return await sendToApplicant(client, row, `application.${to}`, a.settings, href);
  } catch (error) {
    if (isApplyError(error, 'not-found')) throw new StaffError('address');
    throw error;
  }
}
