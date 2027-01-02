/**
 * The lines of the history (docs/slices/P1-22.md, section 3.9 and repair 11): what the records of one day say, one line
 * for each act. Records of the same act by the same person that follow each other are one line with their count: with one
 * person behind them all the sentence names them, with several they stand under it. What a page opened with the one
 * thing it is of (`WITH`) is told on that thing's line and adds nothing to the count. A line keeps all its records, which
 * its fold draws as they were written.
 *
 * A search leaves a record for each kind it looked among, and one more set of them whenever the person paused at the
 * field (docs/slices/P1-22.md, 3.2). Those that follow each other are one line that says no number: the records do not
 * say how often anything was looked for.
 */
import type { Named } from '@platform/apply/staff/history';

import type { Locale } from '@platform/i18n';

import { textIn } from '../staff/words.ts';
import { type Did, type Part, type What, WITH } from './acts.ts';
import type { Entry, Found } from './load.ts';

/** A reason as a line gives it: with whom it was for, where the record itself does not say it. */
export interface LineReason {
  text: string;
  whom: string | undefined;
}

export interface Line {
  /** The newest record's moment. */
  at: Date;
  /** The line's records, the newest first. */
  entries: Entry[];
  /** How many times it was done: its records without the ones of its parts. Of a search it is no number of searches. */
  count: number;
  /** What was opened with it, without repetition. */
  parts: Part[];
  did: Did;
  what: What;
  /** What is the actor's own. */
  own: boolean;
  /** The people behind the records the reader may see, without repetition. */
  people: Named[];
  /** How many more things there are behind the records whose person the reader may not see. */
  unnamed: number;
  /** A role, by its key and the name it was added with, and a season, by its name. */
  role: { key: string; name: string | undefined } | undefined;
  season: string | undefined;
  reasons: LineReason[];
}

/** A day of the history, by its date in the organisation's zone. */
export interface Day {
  day: string;
  lines: Line[];
}

/** Who acted, as one text: two records are of one act only by the same. */
function actorKey(entry: Entry): string {
  return entry.system === null ? `person ${entry.person ?? ''}` : `system ${entry.system}`;
}

/** What one record says, with who is behind it. */
interface Said {
  entry: Entry;
  own: boolean;
  people: Named[];
  unnamed: string[];
  role: Line['role'];
  season: string | undefined;
  reasons: LineReason[];
}

/** The reasons alive when a private answer was opened by who gave them, and the ones a record is of. */
function reasonsOf(entry: Entry, found: Found, people: readonly Named[]): LineReason[] {
  if (entry.told.behind === 'reason') {
    return found.reasons
      .filter((each) => entry.told.ids.includes(each.id))
      .map((each) => ({ text: each.reason, whom: undefined }));
  }
  if (!entry.private) return [];
  const at = entry.at.getTime();
  const alive = found.reasons.filter(
    (each) => each.person === entry.person && each.at.getTime() <= at && each.until.getTime() >= at,
  );
  const application = applicationOf(entry, found, people);
  if (application !== undefined) {
    return alive
      .filter((each) => each.application === application)
      .map((each) => ({ text: each.reason, whom: undefined }));
  }
  // The record does not say whose answers they were to this reader: the reason is given with whom it was for.
  return alive.map((each) => ({
    text: each.reason,
    whom: each.own === true ? undefined : found.people.get(each.application)?.name,
  }));
}

/** The application a record is about, when it is of one and the reader may know it. */
function applicationOf(entry: Entry, found: Found, people: readonly Named[]): string | undefined {
  const [id, ...more] = entry.told.ids;
  if (id === undefined || more.length > 0 || entry.closed?.includes(id) === true) return undefined;
  if (entry.told.behind === 'application') return id;
  return found.applications.get(id) ?? people[0]?.application;
}

function saidBy(entry: Entry, found: Found, locale: Locale): Said {
  const { told } = entry;
  const people: Named[] = [];
  const unnamed: string[] = [];
  let season: string | undefined;
  let role: Line['role'];
  let own = told.own === true && entry.person !== null;
  if (told.behind === 'season') {
    const names = told.ids.flatMap((id) => found.seasons.get(id) ?? []);
    season = names[0] === undefined ? undefined : textIn(names[0], locale);
  } else if (told.what !== 'history') {
    for (const id of told.ids) {
      if (id === entry.person) own = true;
      const named = entry.closed?.includes(id) === true ? undefined : found.people.get(id);
      if (named === undefined) unnamed.push(id);
      else if (!people.some((each) => each.person === named.person)) people.push(named);
      const given = found.roles.get(id);
      if (given !== undefined) role = { key: given.role, name: given.roleName };
    }
    if (people.length === 1 && unnamed.length === 0 && people[0]?.person === entry.person) {
      own = true;
    }
  }
  const reasons = reasonsOf(entry, found, people);
  const given =
    told.did === 'gave' || told.did === 'delegated'
      ? found.roles.get(told.ids[0] ?? '')?.reason
      : undefined;
  if (given !== undefined) reasons.push({ text: given, whom: undefined });
  return { entry, own, people, unnamed, role, season, reasons };
}

/** The longest a page takes from its first reading to its last, in milliseconds. */
const ONE_PAGE = 30_000;

/** What a record of one thing is known by: its own identifier, and those of the person and the application behind it. */
function knownBy(entry: Entry, found: Found): string[] {
  const [id, ...more] = entry.told.ids;
  if (id === undefined || more.length > 0) return [];
  const named = found.people.get(id);
  return [id, named?.person, named?.application].filter((each) => each !== undefined);
}

/** The part a record is of the thing `head` opened, when the two are of one page. */
function partOf(entry: Entry, head: Entry, found: Found): Part | undefined {
  if (entry.told.did !== 'opened' || head.told.did !== 'opened') return undefined;
  const part = WITH[head.told.what]?.find((each) => each === entry.told.what);
  if (part === undefined || actorKey(entry) !== actorKey(head)) return undefined;
  if (entry.at.getTime() - head.at.getTime() > ONE_PAGE) return undefined;
  const known = knownBy(head, found);
  return knownBy(entry, found).some((each) => known.includes(each)) ? part : undefined;
}

/** A part, with the record it is of. */
interface Joined {
  head: Entry;
  part: Part;
}

/**
 * The records that are a part of another of the page, each with the nearest one before it. A record whose person the
 * reader may not see is joined by its own identifier or not at all: it is then a line of its own.
 */
function partsOf(entries: readonly Entry[], found: Found): ReadonlyMap<Entry, Joined> {
  const joined = new Map<Entry, Joined>();
  entries.forEach((entry, at) => {
    for (const head of entries.slice(at + 1)) {
      const part = partOf(entry, head, found);
      if (part === undefined) continue;
      joined.set(entry, { head, part });
      break;
    }
  });
  return joined;
}

/** What two records must share to be one line. */
function actKey(said: Said): string {
  const { entry, own, role, season, reasons } = said;
  return JSON.stringify([
    actorKey(entry),
    entry.told.did,
    entry.told.did === 'searched' ? null : entry.told.what,
    own,
    role ?? null,
    season ?? null,
    reasons,
  ]);
}

/** The lines of a page by day, in the order of its records. `dayOf` gives the day of a moment. */
export function linesOf(
  entries: readonly Entry[],
  found: Found,
  locale: Locale,
  dayOf: (at: Date) => string,
): Day[] {
  const days: Day[] = [];
  const joined = partsOf(entries, found);
  let last: { line: Line; key: string; unnamed: Set<string> } | undefined;
  for (const entry of entries) {
    if (joined.has(entry)) continue;
    const said = saidBy(entry, found, locale);
    const key = actKey(said);
    const day = dayOf(entry.at);
    let open = days.at(-1);
    if (open?.day !== day) {
      open = { day, lines: [] };
      days.push(open);
      last = undefined;
    }
    if (last?.key !== key) {
      const line: Line = {
        at: entry.at,
        entries: [],
        count: 0,
        parts: [],
        did: entry.told.did,
        what: entry.told.what,
        own: said.own,
        people: [],
        unnamed: 0,
        role: said.role,
        season: said.season,
        reasons: said.reasons,
      };
      open.lines.push(line);
      last = { line, key, unnamed: new Set() };
    }
    const { line, unnamed } = last;
    const parts = [...joined].filter(([, { head }]) => head === entry);
    line.entries.push(...parts.map(([part]) => part), entry);
    line.count += 1;
    if (line.what !== entry.told.what) line.what = 'soughtBoth';
    for (const [, { part }] of parts) if (!line.parts.includes(part)) line.parts.push(part);
    for (const named of said.people) {
      if (!line.people.some((each) => each.person === named.person)) line.people.push(named);
    }
    for (const id of said.unnamed) unnamed.add(id);
    line.unnamed = unnamed.size;
  }
  return days;
}
