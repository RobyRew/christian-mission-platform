/**
 * The reason a System Admin gives before the sensitive groups of one application open to them
 * (docs/slices/P1-13.md, decisions 15 and 16; A-20): who, which application, why, for thirty minutes. The
 * database sets the person and the two moments, refuses a reason of someone who holds no group under the
 * condition `reason`, and never lets one be changed. Its id goes into the context of a reading and into no
 * address and no form.
 *
 * Every function runs on the connection `withContext` gives and says which context that is.
 */
import { isId } from '@platform/core/access/scopes';
import { recordAccess, recordChange } from '@platform/db/records';
import { sendTemplate, type TemplateSettings } from '@platform/email/templates/render';
import { isLocale } from '@platform/i18n';

import type { Client } from '../application.ts';
import { StaffError, typedText } from './errors.ts';
import { LAST_PAGE, PAGE_SIZE } from './view.ts';

/** The shortest and the longest reason, in code points. */
export const REASON_LEAST = 10;
export const REASON_LONGEST = 500;

/** The page that lists the reasons, where the email's button leads. */
export const REASONS_PATH = '/settings/history?show=reasons';

/** A reason as the Director reads it. */
export interface ReasonRow {
  id: string;
  /** Who gave it; the names are null when the person is gone. */
  person: { id: string; givenName: string | null; familyName: string | null };
  application: string;
  reason: string;
  at: Date;
  until: Date;
}

/** PostgreSQL's code for a row a policy refuses. */
function isPolicyRefusal(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '42501';
}

/**
 * The person's live reason for the application, the one that lasts longest, or null. In a context of the
 * person's own, or any other of theirs: a reason is read by whoever gave it.
 */
export async function liveReason(
  client: Client,
  id: string,
): Promise<{ id: string; until: Date } | null> {
  if (!isId(id)) return null;
  const { rows } = await client.query(
    `select id::text as id, expires_at as until from c3_access_reason
      where person_id = ctx_person() and application_id = $1 and expires_at > now()
      order by expires_at desc, id
      limit 1`,
    [id],
  );
  return (rows as { id: string; until: Date }[])[0] ?? null;
}

/**
 * Stores the person's reason for the application and tells whom decision 16 names: every Director with a
 * verified address but its giver, else the other System Admins, each in their language. In a context made for
 * `applications.read`, in one transaction: a message the outbox refuses takes the reason back with it. The
 * email names the giver and no applicant, season or reason; neither does the audit entry, which names the
 * row (`c3_access_reason.create`).
 *
 * Gives how many were told. With none the reason stands all the same, and the caller says so on the page and
 * in a line of the log. Refused: `invalid` for a text out of form or of another length than 10 to 500 code
 * points, `not_found`, `own`, and `reason` for a person who holds no group under the condition `reason`.
 */
export async function giveReason(
  client: Client,
  a: { application: string; reason: string; settings: TemplateSettings },
): Promise<{ told: number }> {
  const reason = typedText('reason', a.reason, {
    least: REASON_LEAST,
    most: REASON_LONGEST,
    multiline: true,
  });
  if (!isId(a.application)) throw new StaffError('not_found');
  const { rows: found } = await client.query(
    `select a.person_id = ctx_person() as own from application a
      where a.id = $1 and application_opens(a.id, 'applications.read')`,
    [a.application],
  );
  const [application] = found as { own: boolean }[];
  if (application === undefined) throw new StaffError('not_found');
  if (application.own) throw new StaffError('own');

  let id: string | undefined;
  try {
    const { rows } = await client.query(
      `insert into c3_access_reason (application_id, reason) values ($1, $2)
       returning id::text as id`,
      [a.application, reason],
    );
    id = (rows as { id: string }[])[0]?.id;
  } catch (error) {
    if (isPolicyRefusal(error)) throw new StaffError('reason');
    throw error;
  }
  await recordChange(client, {
    action: 'c3_access_reason.create',
    entity: 'c3_access_reason',
    entityId: id,
  });

  const { rows: givers } = await client.query(
    `select given_name || ' ' || family_name as name from person where id = ctx_person()`,
  );
  // A hole of a template takes 200 code points, and the two names with their space may come to 201.
  const name = Array.from((givers as { name: string }[])[0]?.name ?? '')
    .slice(0, 200)
    .join('');
  const { rows: recipients } = await client.query(
    `select given_name, email, locale from c3_reason_recipients()`,
  );
  for (const to of recipients as { given_name: string; email: string; locale: string }[]) {
    await sendTemplate(
      client,
      {
        key: 'notice.c3_reason',
        recipient: to.email,
        locale: isLocale(to.locale) ? to.locale : 'en',
        values: {
          givenName: to.given_name,
          personName: name,
          organisation: a.settings.orgName,
        },
        action: { href: new URL(REASONS_PATH, a.settings.appOrigin).href },
      },
      a.settings,
    );
  }
  return { told: recipients.length };
}

/**
 * The reasons given, the newest first, 50 a page, and how many there are, in a context made for `audit.read`
 * held for the organisation: any other gets none, its own person's reasons among them. A page that is no
 * number from 1 to 9,999 is read as the first. The reading is one record.
 */
export async function listReasons(
  client: Client,
  page: number,
): Promise<{ rows: ReasonRow[]; total: number }> {
  const at = Number.isInteger(page) && page >= 1 && page <= LAST_PAGE ? page : 1;
  const { rows: raw } = await client.query(
    `select r.id::text as id, r.person_id::text as person, p.given_name, p.family_name,
            r.application_id::text as application, r.reason, r.created_at, r.expires_at
       from c3_access_reason r
       left join c3_reason_people() p on p.person = r.person_id
      where ctx_has('audit.read')
      order by r.created_at desc, r.id
      limit $1 offset $2`,
    [PAGE_SIZE, (at - 1) * PAGE_SIZE],
  );
  const { rows: counted } = await client.query(
    `select count(*)::integer as n from c3_access_reason where ctx_has('audit.read')`,
  );
  const rows = (
    raw as {
      id: string;
      person: string;
      given_name: string | null;
      family_name: string | null;
      application: string;
      reason: string;
      created_at: Date;
      expires_at: Date;
    }[]
  ).map((row) => ({
    id: row.id,
    person: { id: row.person, givenName: row.given_name, familyName: row.family_name },
    application: row.application,
    reason: row.reason,
    at: row.created_at,
    until: row.expires_at,
  }));
  await recordAccess(client, {
    kind: 'read',
    subject: 'c3_access_reason',
    filter: { page: at },
    rowCount: rows.length,
  });
  return { rows, total: (counted as { n: number }[])[0]?.n ?? 0 };
}
