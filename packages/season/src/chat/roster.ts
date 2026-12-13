/**
 * A season's roster as the chat service takes it (docs/slices/P2-14.md, "The wire" and choices 4 to 7): its
 * people with the gate and the supervision of each, and its conversations with each member's part. Built from
 * the rows `chat_roster` gives (0047_chat.sql), without the database: each rule here is the one place of it.
 */
import { createHash } from 'node:crypto';

import type { TeamFunction } from '../teams/input.ts';

/** The staff roles that put a person in a season's chat (CHT-02). */
export type ChatStaffRole = 'director' | 'coordinator' | 'system_admin';

/** One row of `chat_roster`. */
export interface RosterRow {
  person: string;
  givenName: string;
  familyName: string;
  locale: 'en' | 'ro' | 'es';
  /** Under 18 by `chat_minor`. */
  minor: boolean;
  /** The last answer of a guardian to the chat consent of the person's application is yes. */
  guardianChat: boolean;
  team: string | null;
  teamName: string | null;
  function: TeamFunction | null;
  staff: ChatStaffRole | null;
}

/** Whether a person may enter the chat, or waits for a guardian's consent (CHT-11, A-24). */
export type ChatGate = 'open' | 'guardian_consent';

export type ChatPart = 'leader' | 'member';

export interface RosterPerson {
  person: string;
  name: string;
  locale: 'en' | 'ro' | 'es';
  /** Under 18: a direct conversation with them is supervised (CHT-05). */
  supervised: boolean;
  /** A Coordinator, Director or System Admin of the season (CHT-02). */
  staff: boolean;
  gate: ChatGate;
}

export interface RosterConversation {
  key: string;
  kind: 'team' | 'leaders';
  team: string | null;
  /** The team's name; the leaders' conversation is named by the service in each language. */
  name: string | null;
  /** Three members of whom two adults (06 §3.7). */
  open: boolean;
  members: { person: string; part: ChatPart }[];
}

/** A season's name in the languages of the platform, English always there. */
export interface SeasonName {
  en: string;
  ro?: string;
  es?: string;
}

export interface SeasonOfChat {
  season: string;
  slug: string;
  name: SeasonName;
  /** The day the season's chat turns read-only (CHT-09), or null for a season without an end. */
  writableUntil: string | null;
}

export interface Roster extends SeasonOfChat {
  people: RosterPerson[];
  conversations: RosterConversation[];
}

/** What the panel shows of a roster (choice 4). */
export interface RosterCounts {
  people: number;
  conversations: number;
  closed: number;
  gated: number;
  supervised: number;
}

/** A minor enters the chat once the guardian's chat consent stands; anyone else at once. */
export function gateOf(minor: boolean, guardianChat: boolean): ChatGate {
  return minor && !guardianChat ? 'guardian_consent' : 'open';
}

/** The fewest members of an open group, and the fewest adults among them (06 §3.7, P-10). */
export const GROUP_MEMBERS = 3;
export const GROUP_ADULTS = 2;

/** Whether a group conversation opens: three members at least, two of them adults. */
export function opensGroup(members: readonly { adult: boolean }[]): boolean {
  return (
    members.length >= GROUP_MEMBERS &&
    members.filter((member) => member.adult).length >= GROUP_ADULTS
  );
}

/** The part a team function gives in the team's conversation: its leader and assistant leader lead it. */
export function teamPartOf(fn: TeamFunction): ChatPart {
  return fn === 'leader' || fn === 'assistant_leader' ? 'leader' : 'member';
}

/**
 * The part a person has in the leaders' conversation, or nothing: Directors and Coordinators lead it, team
 * leaders are its members, and an assistant leader is not in it (03 §5, note 3). A System Admin is in the
 * season's chat (CHT-02) but not in this conversation (06 §3.7).
 */
export function leadersPartOf(row: Pick<RosterRow, 'staff' | 'function'>): ChatPart | undefined {
  if (row.staff === 'director' || row.staff === 'coordinator') return 'leader';
  if (row.function === 'leader') return 'member';
  return undefined;
}

function byPerson(a: { person: string }, b: { person: string }): number {
  return a.person < b.person ? -1 : a.person > b.person ? 1 : 0;
}

/**
 * The roster of a season from its rows. A person who waits for a guardian's consent is in its people with
 * the gate, and a member of no conversation (choice 7). A team with no member who may enter has no
 * conversation; the order of people and members is by id, so that one state gives one digest.
 */
export function buildRoster(season: SeasonOfChat, rows: readonly RosterRow[]): Roster {
  const people: RosterPerson[] = rows
    .map((row) => ({
      person: row.person,
      name: `${row.givenName} ${row.familyName}`,
      locale: row.locale,
      supervised: row.minor,
      staff: row.staff !== null,
      gate: gateOf(row.minor, row.guardianChat),
    }))
    .sort(byPerson);
  const entering = rows.filter((row) => gateOf(row.minor, row.guardianChat) === 'open');
  const adult = new Map(rows.map((row) => [row.person, !row.minor]));
  const open = (members: { person: string }[]): boolean =>
    opensGroup(members.map((member) => ({ adult: adult.get(member.person) === true })));

  const teams = new Map<string, { name: string; members: RosterConversation['members'] }>();
  for (const row of entering) {
    if (row.team === null || row.function === null) continue;
    const team = teams.get(row.team) ?? { name: row.teamName ?? '', members: [] };
    team.members.push({ person: row.person, part: teamPartOf(row.function) });
    teams.set(row.team, team);
  }
  const conversations: RosterConversation[] = [...teams.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([team, { name, members }]) => {
      const sorted = members.sort(byPerson);
      return {
        key: `team:${team}`,
        kind: 'team',
        team,
        name,
        open: open(sorted),
        members: sorted,
      };
    });

  const leaders = entering
    .flatMap((row) => {
      const part = leadersPartOf(row);
      return part === undefined ? [] : [{ person: row.person, part }];
    })
    .sort(byPerson);
  if (leaders.length > 0) {
    conversations.push({
      key: 'leaders',
      kind: 'leaders',
      team: null,
      name: null,
      open: open(leaders),
      members: leaders,
    });
  }
  return { ...season, people, conversations };
}

/** The SHA-256 of the roster as it is sent, in hex: one state, one digest (choice 4). */
export function rosterDigest(roster: Roster): string {
  return createHash('sha256').update(JSON.stringify(roster), 'utf8').digest('hex');
}

export function rosterCounts(roster: Roster): RosterCounts {
  return {
    people: roster.people.length,
    conversations: roster.conversations.length,
    closed: roster.conversations.filter((conversation) => !conversation.open).length,
    gated: roster.people.filter((person) => person.gate !== 'open').length,
    supervised: roster.people.filter((person) => person.supervised).length,
  };
}
