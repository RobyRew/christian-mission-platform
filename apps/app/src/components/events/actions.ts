/**
 * The posts of the events' pages (docs/slices/P2-07.md), each a form with `action`, run inside the page's
 * transaction through `@platform/season/events/*`, which refuses with an `EventError`: in the panel under
 * `events.manage`, for the calendar links in the person's own context. Each gives the word of the line `?done=`
 * shows after it. A post that names no action of its page is `UnknownAction` (400).
 */
import { ROLES } from '@platform/core/access/catalogue';
import type { Queryable } from '@platform/db/context';
import {
  addEvent,
  eventChoices,
  moveEvent,
  readEvent as storedEvent,
  removeEvent,
  saveEvent,
  setCancelled,
  tellEventChange,
} from '@platform/season/events/events';
import { EventError } from '@platform/season/events/errors';
import {
  type CalendarMaker,
  isCalendarMaker,
  issueFeedLink,
  stopFeedLink,
} from '@platform/season/events/feed';
import { askEventNotice } from '@platform/season/events/newsletter';
import {
  type EventValues,
  readDay,
  readEvent,
  readEventId,
  readHour,
  readVersion,
  TEXT_LANGUAGES,
} from '@platform/season/events/input';
import {
  addTeamHour,
  leaveOutHour,
  saveTeamHour,
  takeBackHour,
  takeDay,
} from '@platform/season/events/programme';
import { findSecrets } from '@platform/season/teams/secret';

import { answerOf } from '../panel/question.ts';
import type { SecretReaders, SecretWords } from '../panel/secret-words.ts';
import { UnknownAction } from '../staff/form.ts';

/** An event's form read against the teams the reader may aim at, whose season a team's event takes. */
async function eventValues(client: Queryable, form: URLSearchParams): Promise<EventValues> {
  const { teams } = await eventChoices(client);
  return readEvent(
    // An event may be for several teams of its season, each a box of its own.
    (field) => (field === 'team' ? form.getAll(field) : form.get(field)),
    (team) => teams.find((choice) => choice.id === team)?.season,
  );
}

/** What an event says in its own words, in every language. */
type EventWords = Pick<EventValues, 'title' | 'description' | 'place'>;
/** For whom an event is. */
type EventReaders = Pick<
  EventValues,
  'visibility' | 'season' | 'region' | 'team' | 'teams' | 'role'
>;

/**
 * Who reads an event beyond the office, or none: one of a team is read by those it is open to (0089), and one of several
 * teams by the people of each, to whom the others may be a secret still.
 */
function readersOf(event: EventReaders): SecretReaders | undefined {
  switch (event.visibility) {
    case 'public':
    case 'season':
    case 'region':
      return event.visibility;
    case 'role':
      return event.role !== null && ROLES[event.role].automatic ? 'people' : undefined;
    case 'team':
      return event.teams.length > 1 ? 'people' : undefined;
  }
}

function textsOf(event: EventWords): (string | null | undefined)[] {
  return [
    ...TEXT_LANGUAGES.map((language) => event.title[language]),
    ...TEXT_LANGUAGES.map((language) => event.description?.[language]),
    event.place,
  ];
}

/**
 * The secret names an event would give away (docs/slices/P1-24.md, rule 6), or none. What it said already to the
 * same readers was asked about when it was written (`stored`), so an hour that moves asks nothing.
 */
async function secretWordsOf(
  client: Queryable,
  event: EventWords & EventReaders,
  stored?: EventWords & EventReaders,
): Promise<SecretWords | undefined> {
  const readers = readersOf(event);
  if (readers === undefined) return undefined;
  const season = readers === 'season' || event.visibility === 'team' ? event.season : null;
  const same =
    stored !== undefined &&
    (['visibility', 'season', 'region', 'team', 'role'] as const).every(
      (field) => stored[field] === event[field],
    ) &&
    stored.teams.join() === event.teams.join();
  const known = same ? await findSecrets(client, season, textsOf(stored)) : [];
  const names = (await findSecrets(client, season, textsOf(event))).filter(
    (found) => !known.some((said) => said.kind === found.kind && said.name === found.name),
  );
  return names.length === 0 ? undefined : { names, readers };
}

/**
 * What a change says it did: with "Tell them now" ticked, whoever sees the event is told of it in the same transaction,
 * and the word is `event.told`, or `event.untold` where there was nobody to tell (docs/slices/P1-24.md, section 6).
 */
async function toldOr(
  client: Queryable,
  id: string,
  form: URLSearchParams,
  done: string,
): Promise<string> {
  if (form.get('tell') !== 'yes') return done;
  return (await tellEventChange(client, id)) ? 'event.told' : 'event.untold';
}

/** What a post of the office's calendar did: the word of the line after it, and what that line and its address name. */
export interface EventDone {
  done: string;
  /** The day the event is on now. */
  day?: string;
  /** The event that was moved, and the day it was on. */
  moved?: { event: string; from: string };
  /** How many things of another day were taken. */
  count?: number;
}

/** The post of a new event: adds it and gives its day, or asks first about a secret name in its words. */
export async function performNewEvent(
  client: Queryable,
  form: URLSearchParams,
): Promise<(EventDone & { id: string }) | { asks: SecretWords }> {
  if (form.get('action') !== 'event.add') throw new UnknownAction();
  const values = await eventValues(client, form);
  const asks = answerOf(form) === 'yes' ? undefined : await secretWordsOf(client, values);
  if (asks !== undefined) return { asks };
  const id = await addEvent(client, values);
  return { done: await toldOr(client, id, form, 'event.add'), id, day: values.startsOn };
}

/**
 * A post of an event's sheet: save, cancel, restore or remove what the reader read at a version; or tell the
 * newsletter's subscribers of a public event (docs/slices/P4-07.md, choice 9), which answers
 * `event.newsletterBefore` when they were told already. A save whose words name a secret asks first.
 */
export async function performEventAction(
  client: Queryable,
  id: string,
  form: URLSearchParams,
): Promise<EventDone | { asks: SecretWords }> {
  const action = form.get('action');
  switch (action) {
    case 'event.save': {
      const values = await eventValues(client, form);
      if (answerOf(form) !== 'yes') {
        const asks = await secretWordsOf(client, values, await storedEvent(client, id));
        if (asks !== undefined) return { asks };
      }
      await saveEvent(client, { id, expected: readVersion(form.get('expected')), values });
      return { done: await toldOr(client, id, form, action), day: values.startsOn };
    }
    case 'event.cancel':
    case 'event.restore':
      await setCancelled(client, {
        id,
        expected: readVersion(form.get('expected')),
        cancelled: action === 'event.cancel',
      });
      return { done: await toldOr(client, id, form, action) };
    case 'event.remove':
      await removeEvent(client, { id, expected: readVersion(form.get('expected')) });
      return { done: action };
    case 'event.newsletter':
      return { done: (await askEventNotice(client, id)) ? action : 'event.newsletterBefore' };
    default:
      throw new UnknownAction();
  }
}

/** A day a form names in `field`; `invalid` on that field for anything else. */
function dayOf(form: URLSearchParams, field: string): string {
  const day = readDay(form.get(field));
  if (day === undefined) throw new EventError('invalid', [field]);
  return day;
}

/** What is in hand on the calendar, `<event>:<version>`, as an entry that is dragged is posted. */
export const inHand = (event: { id: string; version: number }): string =>
  `${event.id}:${String(event.version)}`;

/**
 * A post of the calendar itself, for the season in hand: an event let go on another day, or the programme of a day taken
 * for another. The words of either were asked about when they were written, and go to the same readers.
 */
export async function performCalendarAction(
  client: Queryable,
  season: string | null,
  form: URLSearchParams,
): Promise<EventDone> {
  switch (form.get('action')) {
    case 'event.move': {
      const [id, version] = (form.get('event') ?? '').split(':');
      const event = readEventId(id);
      const day = dayOf(form, 'day');
      const { from } = await moveEvent(client, { id: event, expected: readVersion(version), day });
      return { done: 'event.move', day, moved: { event, from } };
    }
    case 'day.take': {
      if (season === null) throw new EventError('not_found');
      const day = dayOf(form, 'day');
      const count = await takeDay(client, { season, from: dayOf(form, 'from'), to: day });
      return { done: 'day.take', day, count };
    }
    default:
      throw new UnknownAction();
  }
}

/**
 * A post of a Team Leader on the programme of a day of their own team (docs/slices/P1-22.md, question 7), in a context
 * made for `programme.manage`. No name is asked about here: only their team reads it, to whom it is open, and a
 * question would tell the leader which other names are a secret.
 */
export async function performTeamDay(
  client: Queryable,
  { team, day }: { team: string; day: string },
  form: URLSearchParams,
): Promise<string> {
  const action = form.get('action');
  if (action === 'hour.add') {
    await addTeamHour(client, { team, day, values: readHour((field) => form.get(field)) });
    return action;
  }
  const hour = (): { team: string; id: string; expected: number } => ({
    team,
    id: readEventId(form.get('hour')),
    expected: readVersion(form.get('expected')),
  });
  switch (action) {
    case 'hour.save':
      await saveTeamHour(client, { ...hour(), values: readHour((field) => form.get(field)) });
      return action;
    case 'hour.out':
      await leaveOutHour(client, hour());
      return action;
    case 'hour.back':
      await takeBackHour(client, hour());
      return action;
    default:
      throw new UnknownAction();
  }
}

/**
 * A post of "Add to my calendar" (docs/slices/P1-24.md, section 6): make a link for a kind of calendar, given back once,
 * beside those the person has; or stop one of them.
 */
export async function actOnFeed(
  client: Queryable,
  form: URLSearchParams,
): Promise<{ done: 'issued'; token: string; madeFor: CalendarMaker } | { done: 'stopped' }> {
  switch (form.get('action')) {
    case 'feed.issue': {
      const madeFor = form.get('for');
      if (!isCalendarMaker(madeFor)) throw new UnknownAction();
      return { done: 'issued', token: await issueFeedLink(client, madeFor), madeFor };
    }
    case 'feed.stop':
      await stopFeedLink(client, form.get('link') ?? '');
      return { done: 'stopped' };
    default:
      throw new UnknownAction();
  }
}
