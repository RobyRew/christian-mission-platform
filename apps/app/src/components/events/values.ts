/**
 * The values an event's form is drawn with (docs/slices/P2-07.md): a stored event's, a new event's defaults,
 * or what a refused post held. Pure.
 */
import type { EventChoices, EventRecord } from '@platform/season/events/events';

import type { Values } from '../staff/form.ts';

/** A stored event's fields as its form writes them. */
export function recordValues(event: EventRecord): Values {
  return {
    'title.en': event.title.en,
    'title.ro': event.title.ro ?? '',
    'title.es': event.title.es ?? '',
    kind: event.kind,
    place: event.place ?? '',
    visibility: event.visibility,
    season: event.season ?? '',
    region: event.region ?? '',
    team: event.team ?? '',
    role: event.role ?? '',
    ...(event.allDay ? { allDay: 'yes' } : {}),
    startsOn: event.startsOn,
    startTime: event.allDay ? '' : event.startTime,
    endsOn: event.endsOn,
    endTime: event.allDay ? '' : event.endTime,
    timeZone: event.timeZone,
    'description.en': event.description?.en ?? '',
    'description.ro': event.description?.ro ?? '',
    'description.es': event.description?.es ?? '',
  };
}

/**
 * A new event's defaults: a public meeting of the first season offered, in that season's zone, on `today`
 * at seven in the evening.
 */
export function newValues(choices: EventChoices, today: string): Values {
  const season = choices.seasons[0];
  return {
    kind: 'meeting',
    visibility: 'public',
    season: season?.id ?? '',
    timeZone: season?.timeZone ?? 'UTC',
    startsOn: today,
    startTime: '19:00',
  };
}
