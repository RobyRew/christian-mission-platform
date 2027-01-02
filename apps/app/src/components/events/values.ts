/**
 * The values an event's form is drawn with (docs/slices/P2-07.md; docs/slices/P1-22.md, 3.3): a stored event's, a new
 * event's first ones, or what a refused post held. Pure.
 */
import type { EventRecord } from '@platform/season/events/events';

import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { postedValues, type Values } from '../staff/form.ts';

import type { FormChoices } from './load.ts';

/** What a form of an event is drawn with: its fields, and the teams chosen, each a box of its own. */
export interface EventFields {
  values: Values;
  teams: readonly string[];
}

/** A stored event's fields as its form writes them. An event of one day has no last day to read or to move along. */
export function recordFields(event: EventRecord): EventFields {
  return {
    values: {
      'title.en': event.title.en,
      'title.ro': event.title.ro ?? '',
      'title.es': event.title.es ?? '',
      kind: event.kind,
      place: event.place ?? '',
      visibility: event.visibility,
      season: event.season ?? '',
      region: event.region ?? '',
      role: event.role ?? '',
      ...(event.allDay ? { allDay: 'yes' } : {}),
      startsOn: event.startsOn,
      startTime: event.allDay ? '' : event.startTime,
      endsOn: event.endsOn === event.startsOn ? '' : event.endsOn,
      endTime: event.allDay || event.endTime === event.startTime ? '' : event.endTime,
      timeZone: event.timeZone,
      'description.en': event.description?.en ?? '',
      'description.ro': event.description?.ro ?? '',
      'description.es': event.description?.es ?? '',
    },
    teams: event.teams.length > 0 ? event.teams : event.team === null ? [] : [event.team],
  };
}

/** What is known of a new event when its sheet opens. */
export interface NewEvent {
  day: string;
  season: string | undefined;
  /** The day is one of the mission's: it is a thing of its programme until somebody says otherwise. */
  programme: boolean;
  /** The hour the last thing of the day ends. */
  after: string | undefined;
}

/**
 * A new event's first values: a meeting of the season in hand, or a thing of the day's programme, for all who come, in
 * the season's zone; without a season in hand one for everybody, of no season. From whoever keeps the events of a region
 * alone it is for the people of that region.
 */
export function newFields(
  choices: FormChoices,
  { day, season, programme, after }: NewEvent,
): EventFields {
  const inHand = choices.seasons.find((each) => each.id === season);
  const regional = !choices.audiences.includes('season');
  const of = regional ? undefined : inHand;
  const ofDay = programme && of !== undefined;
  return {
    values: {
      kind: ofDay ? 'programme' : 'meeting',
      visibility: regional ? 'region' : of === undefined ? 'public' : 'season',
      season: of?.id ?? '',
      ...(regional ? { region: choices.regions[0]?.id ?? '' } : {}),
      timeZone: inHand?.timeZone ?? DEFAULT_TIME_ZONE,
      startsOn: day,
      startTime: ofDay ? (after ?? '09:00') : '19:00',
    },
    teams: [],
  };
}

/** What a form held that was refused, or that is asked about first. */
export function postedFields(form: URLSearchParams): EventFields {
  return { values: postedValues(form), teams: form.getAll('team') };
}
