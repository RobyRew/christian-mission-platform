/**
 * What the record of a person holds around their application (docs/slices/P1-22.md, 3.4, "Record"): the course of the
 * season as far as it is theirs, what they still miss and when they were last reminded, the team of the season they
 * came before, and, each only once its own button is pressed, the emergency contact and who opened the record.
 *
 * Each is read in a transaction of its own under the permission it belongs to; one that fails is logged by its name and
 * leaves its place empty, and the rest of the record stands.
 */
import {
  type EmergencyContact,
  type PersonCourse,
  readEmergency,
  readPersonCourse,
} from '@platform/apply/staff/course';
import type { Detail } from '@platform/apply/staff/detail';
import { type PersonLine, personLines } from '@platform/apply/staff/groups';
import {
  PRIVATE_SUBJECTS,
  privateRows,
  ROW_KINDS,
  type RowKind,
} from '@platform/apply/staff/history';
import { lastReminders, type LastReminder } from '@platform/apply/staff/remind';
import { SENSITIVE_GROUPS } from '@platform/apply/staff/sensitive';
import type { Actor } from '@platform/core/access/authorize';
import { ORGANISATION, type Target } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { type OpenedSubject, type Opening, readOpenings } from '@platform/db/reports/openings';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { asStaff, asStaffSensitive } from '../../staff.ts';
import { colouredTeam, isSecret, mayUse, type TripParts } from './load.ts';

const log = createLogger({ service: 'app' });

/** The names `?open=` has beside those of the sealed groups. */
export const EMERGENCY = 'emergency';
export const HISTORY = 'history';

/** How many openings the history of a record names. */
export const OPENINGS_SHOWN = 20;

/** A part that stands closed until it is asked for. */
export type AskedPart<T> = { state: 'closed' } | { state: 'failed' } | { state: 'open'; value: T };

export interface Around {
  course: PersonCourse | undefined;
  /** What they miss and how often they came, on the terms of the table of people. */
  line: PersonLine | undefined;
  /** The last email that reminded them, or their parent. */
  reminded: LastReminder | undefined;
  /** The team of the last season they came, once it is out, for whoever reads the teams of that season. */
  former: { name: string; order: number | undefined } | undefined;
  emergency: AskedPart<EmergencyContact | null>;
  /** Who opened the record and its private parts; undefined for whoever does not read the history of the platform. */
  openings: AskedPart<Opening[]> | undefined;
}

interface Where {
  requestId: string;
  page: string;
}

/** Whether somebody accepted owes a contribution, as the reminder reads it; undefined for whoever may not know. */
function owes(trip: TripParts): boolean | undefined {
  if (trip.contribution.state !== 'open') return undefined;
  const { value } = trip.contribution;
  return value !== null && value.state === 'pending' && (value.expected?.amountMinor ?? 0) > 0;
}

export async function readAround(
  pool: pg.Pool,
  actor: Actor,
  a: { detail: Detail; trip: TripParts; opened: ReadonlySet<string>; where: Where },
): Promise<Around> {
  const { detail } = a;
  const failed = (part: string, error: unknown): void => {
    log.error('applications around failed', { part, ...failureFields(error), ...a.where });
  };

  const owing = owes(a.trip);
  let found: Pick<Around, 'course' | 'line' | 'reminded'> | undefined;
  try {
    found = await asStaff(pool, actor, 'applications.read', async (client) => {
      const course = await readPersonCourse(client, detail.id);
      const lines = await personLines(client, [detail.id], {
        ...(owing === undefined ? {} : { owing: owing ? [detail.id] : [] }),
      });
      const [reminded] = await lastReminders(client, [detail.id]);
      return { course: course ?? undefined, line: lines.get(detail.id), reminded };
    });
  } catch (error) {
    failed('course', error);
  }

  const last = found?.course?.others.find((each) => each.before && each.status === 'accepted');
  let former: Around['former'];
  if (
    found?.course !== undefined &&
    last !== undefined &&
    mayUse(actor, 'teams.read', { season: last.season })
  ) {
    const { person } = found.course;
    try {
      const team = await asStaff(pool, actor, 'teams.read', (client) =>
        colouredTeam(client, last.season, person),
      );
      former = team === null || isSecret(team) ? undefined : { name: team.name, order: team.order };
    } catch (error) {
      failed('former', error);
    }
  }

  let emergency: Around['emergency'] = { state: 'closed' };
  if (a.opened.has(EMERGENCY)) {
    try {
      emergency = {
        state: 'open',
        value: await asStaff(pool, actor, 'applications.read', (client) =>
          readEmergency(client, detail.id),
        ),
      };
    } catch (error) {
      failed('emergency', error);
      emergency = { state: 'failed' };
    }
  }

  let openings: Around['openings'];
  if (mayUse(actor, 'audit.read', ORGANISATION)) {
    openings = { state: 'closed' };
    if (a.opened.has(HISTORY)) {
      try {
        openings = {
          state: 'open',
          value: await openingsOf(pool, actor, detail, found?.course?.person),
        };
      } catch (error) {
        failed('openings', error);
        openings = { state: 'failed' };
      }
    }
  }

  return {
    course: found?.course,
    line: found?.line,
    reminded: found?.reminded,
    former,
    emergency,
    openings,
  };
}

const ROW_GROUPS: Readonly<Record<RowKind, keyof typeof SENSITIVE_GROUPS>> = {
  medical: 'health',
  guardian: 'guardian',
  pastor: 'pastor',
};

/**
 * Who opened the record and its private parts, the newest first. The notes and the private answers are asked for only
 * under the permission that opens them, and so are the three kinds recorded by their own rows, of which it is asked first
 * which rows are this application's, as the history of the platform does (../audit/load.ts): somebody who opens a part
 * only with a reason is not told here that it was opened. On one's own application the record says nothing of the
 * private parts, and neither does this. The visits of the person themselves to their own application are not among them.
 */
async function openingsOf(
  pool: pg.Pool,
  actor: Actor,
  detail: Detail,
  person: string | undefined,
): Promise<Opening[]> {
  const subjects: OpenedSubject[] = [{ subject: 'application' }, { subject: 'emergency_contact' }];
  if (!detail.own) {
    const target: Target = { season: detail.season.id, region: detail.region?.id };
    if (mayUse(actor, 'applications.notes', target)) {
      subjects.push({ subject: PRIVATE_SUBJECTS.note });
    }
    if (mayUse(actor, SENSITIVE_GROUPS.sensitive.permission, target)) {
      subjects.push({ subject: PRIVATE_SUBJECTS.sensitive_answer });
    }
    for (const kind of ROW_KINDS) {
      const { permission, held } = SENSITIVE_GROUPS[ROW_GROUPS[kind]];
      if (!mayUse(actor, permission, target, held)) continue;
      const rows = await asStaffSensitive(
        pool,
        actor,
        permission,
        { holds: held, reason: undefined },
        (client) => privateRows(client, kind, detail.id),
      );
      if (rows.length > 0) subjects.push({ subject: PRIVATE_SUBJECTS[kind], rows });
    }
  }
  const found = await asStaff(pool, actor, 'audit.read', (client) =>
    readOpenings(client, {
      application: detail.id,
      person,
      subjects,
      since: detail.submittedAt,
      most: OPENINGS_SHOWN,
    }),
  );
  return found.slice(0, OPENINGS_SHOWN);
}
