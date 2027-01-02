/**
 * The sensitive groups of an application but its notes (docs/slices/P1-13.md, decisions 5, 14 and 15):
 * health, the answers to questions an author marked sensitive, the guardian, the pastor. Each is read in a
 * context made for its own permission, `applications.read_medical`, `.read_sensitive`, `.read_guardian` and
 * `.read_pastor`, carrying the id of a live reason for a person who holds it only under one. Each opening is
 * recorded by the kind's helper before a value is given; what is not there opens nothing and records nothing.
 *
 * A group that is closed to the context and one that was never given both read as null or as nothing.
 * `sensitiveOpens` tells them apart, so that a page never says "nothing was given" of a group it may not
 * read. It is asked first by each reader too: an applicant's own policy opens their health and their
 * sensitive answers in every context, and staff do not read as staff what was written about them.
 */
import { isId } from '@platform/core/access/scopes';
import type { JsonValue, KeyRing } from '@platform/db/c3/core';
import {
  type GuardianDetails,
  readGuardianDetails,
  readGuardianEvidence,
} from '@platform/db/c3/guardian';
import { readMedical } from '@platform/db/c3/medical';
import { type PastorDetails, readPastor } from '@platform/db/c3/pastor';
import { readSensitiveAnswers } from '@platform/db/c3/sensitive-answer';

import type { Client } from '../application.ts';

/** The groups, each with the permission its context is made for and the conditions its reader holds. */
export const SENSITIVE_GROUPS = {
  // The database's policy finds both conditions true of the application before it shows a row.
  health: {
    permission: 'applications.read_medical',
    held: ['application_submitted', 'season_not_archived'],
  },
  sensitive: { permission: 'applications.read_sensitive', held: [] },
  guardian: { permission: 'applications.read_guardian', held: [] },
  pastor: { permission: 'applications.read_pastor', held: [] },
} as const;

export type SensitiveGroup = keyof typeof SENSITIVE_GROUPS;

/** The medical answers as they were sealed: `hasNeeds`, `needs`, `allergies`, `diet`. */
export type HealthAnswers = Readonly<Record<string, JsonValue>>;

/** The evidence of one consent of a guardian. */
export interface Evidence {
  id: string;
  /** By the guardian's link, or as staff recorded it. */
  method: 'link' | 'phone' | 'paper' | null;
  /** For a record of staff: who was spoken to and when, or where the signed form is kept. */
  note: string | null;
  /** For an answer by the link: whether the guardian consented or declined. */
  outcome: 'given' | 'declined' | null;
  at: Date;
}

/**
 * Whether the context opens the group for the application, with nothing opened and nothing recorded: it was
 * made for the group's permission and reaches the application, which is not the person's own, and it carries
 * a live reason or the person holds the permission without one. Health also closes with its season: the
 * table's policy holds that, and `Detail.season.state` says it, since this context reads no application.
 */
export async function sensitiveOpens(
  client: Client,
  id: string,
  group: SensitiveGroup,
): Promise<boolean> {
  if (!isId(id)) return false;
  const { permission, held } = SENSITIVE_GROUPS[group];
  const { rows } = await client.query(
    `select application_opens_sensitive($1, $2, $3::text[]) as opens`,
    [id, permission, [...held]],
  );
  return (rows as { opens: boolean }[])[0]?.opens === true;
}

function isRecord(value: JsonValue): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The medical answers; null when none were given or the context, made for `applications.read_medical`, opens none. */
export async function readHealth(
  client: Client,
  ring: KeyRing,
  id: string,
): Promise<HealthAnswers | null> {
  if (!(await sensitiveOpens(client, id, 'health'))) return null;
  const medical = await readMedical(client, ring, id);
  return medical !== null && isRecord(medical.value) ? medical.value : null;
}

/** What one person of a team said of their health. */
export interface TeamHealth {
  person: string;
  /** The answers; null when none were given yet. */
  answers: HealthAnswers | null;
}

/**
 * The health answers of the people of a team, for its own leader (docs/plan/03-data-and-permissions.md, note 1): in a
 * context made for `applications.read_medical` that holds it for the team while the season is in preparation or in
 * mission. `team_health_people` (0100_leader_day.sql) says whose the context opens, and the policy of the table asks it
 * again; nobody for any other context, and nothing is recorded then. The helper of the kind records one opening for each
 * person before the answers are given; whoever gave none opens nothing.
 */
export async function readTeamHealth(
  client: Client,
  ring: KeyRing,
  team: string,
): Promise<TeamHealth[]> {
  if (!isId(team)) return [];
  const { rows } = (await client.query(
    `select application::text as application, person::text as person from team_health_people($1)`,
    [team],
  )) as { rows: { application: string; person: string }[] };
  const found: TeamHealth[] = [];
  for (const { application, person } of rows) {
    const medical = await readMedical(client, ring, application);
    found.push({
      person,
      answers: medical !== null && isRecord(medical.value) ? medical.value : null,
    });
  }
  return found;
}

/**
 * The answers to the questions marked sensitive, under their questions' keys (`Detail.sensitiveQuestions`
 * holds the questions); none when none were given or the context, made for `applications.read_sensitive`,
 * opens none.
 */
export async function readSensitive(
  client: Client,
  ring: KeyRing,
  id: string,
): Promise<Record<string, JsonValue>> {
  if (!(await sensitiveOpens(client, id, 'sensitive'))) return {};
  return readSensitiveAnswers(client, ring, id);
}

/** The pastor's contact; null when none was given or the context, made for `applications.read_pastor`, opens none. */
export async function readPastorOf(
  client: Client,
  ring: KeyRing,
  id: string,
): Promise<PastorDetails | null> {
  if (!(await sensitiveOpens(client, id, 'pastor'))) return null;
  return readPastor(client, ring, id);
}

function oneOf<T extends string>(list: readonly T[], value: JsonValue | undefined): T | null {
  return list.find((item) => item === value) ?? null;
}

/**
 * The guardian's details and every evidence of their consent, the newest first, in a context made for
 * `applications.read_guardian`: null and none when nothing was given or the context opens nothing. The
 * details are one record and the evidence another, each only when there is something to open.
 */
export async function readGuardianOf(
  client: Client,
  ring: KeyRing,
  id: string,
): Promise<{ details: GuardianDetails | null; evidence: Evidence[] }> {
  if (!(await sensitiveOpens(client, id, 'guardian'))) return { details: null, evidence: [] };
  const details = await readGuardianDetails(client, ring, id);
  const evidence = await readGuardianEvidence(client, ring, id);
  return {
    details,
    evidence: evidence.map(({ id: row, value, createdAt }) => {
      const note = value['note'];
      return {
        id: row,
        method: oneOf(['link', 'phone', 'paper'], value['method']),
        note: typeof note === 'string' ? note : null,
        outcome: oneOf(['given', 'declined'], value['outcome']),
        at: createdAt,
      };
    }),
  };
}
