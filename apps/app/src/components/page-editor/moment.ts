/**
 * A moment as a person types it, the hour a page goes out (docs/slices/P1-22.md, 3.8): a day and a clock time of a zone.
 * It is the zone of whoever types where their browser says it, and the organisation's without a script; the sheet names
 * it beside the field.
 */
import { ORGANISATION_ZONE } from '../staff/words.ts';

/** A day and a time as a `datetime-local` control posts them. Seconds are not taken: the control posts minutes. */
const MOMENT = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})$/;

/** The zone a post names, or the organisation's for none and for a text that is no zone. */
export function zoneOf(text: string | null): string {
  if (text === null || text === '' || text.length > 64) return ORGANISATION_ZONE;
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: text }).resolvedOptions().timeZone;
  } catch {
    return ORGANISATION_ZONE;
  }
}

/** The clock of `zone` at `at`, as the control writes it: `2027-05-20T08:00`. */
export function momentValue(at: Date, zone: string = ORGANISATION_ZONE): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(at)
    .replace(' ', 'T');
}

/** The instant `text` names in `zone`; `null` for a text out of its form, a day or an hour the calendar lacks. */
export function momentIn(text: string, zone: string): Date | null {
  const match = MOMENT.exec(text);
  if (match === null) return null;
  const wall = Date.parse(`${text}:00Z`);
  if (Number.isNaN(wall)) return null;
  // The clock of the zone is read at the instant the text would be in UTC, and the difference taken off. A second turn
  // is for a text so near a change of the clocks that the first instant had the other offset.
  let at = wall;
  for (let turn = 0; turn < 2; turn += 1) {
    at = wall - (Date.parse(`${momentValue(new Date(at), zone)}:00Z`) - at);
  }
  const found = new Date(at);
  // A day such as 31 April, or the hour the clocks pass over, is read back as another.
  return momentValue(found, zone) === text ? found : null;
}
