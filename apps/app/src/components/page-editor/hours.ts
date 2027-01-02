/**
 * The hours of the page editor in the zone of whoever reads them (./Hour.astro). The server cannot know that zone, so it
 * writes the organisation's; where the browser's is another, each hour is written again in the same form.
 */
import type { Locale } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { filled } from '../panel/said.ts';

const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;

/** What an hour says, beside the instant itself. */
export interface HourWords {
  shape: string;
  today: string;
  yesterday: string;
}

/** `at` in `zone`, in the form the server gave it. */
export function hourText(
  at: Date,
  words: HourWords,
  dateLocale: string,
  zone: string,
  now: Date = new Date(),
): string {
  const time = new Intl.DateTimeFormat(dateLocale, { ...CLOCK, timeZone: zone }).format(at);
  const dayOf = (moment: Date): string =>
    new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone: zone }).format(moment);
  const [day, today] = [dayOf(at), dayOf(now)];
  if (words.shape === 'saved' && day === today) return time;
  const before = new Date(`${today}T12:00:00Z`);
  before.setUTCDate(before.getUTCDate() - 1);
  if (words.shape === 'when') {
    if (day === today) return filled(words.today, { time });
    if (day === before.toISOString().slice(0, 10)) return filled(words.yesterday, { time });
  }
  const date = new Intl.DateTimeFormat(dateLocale, {
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
    timeZone: zone,
  }).format(at);
  return `${date}, ${time}`;
}

/**
 * An hour inside a sentence that another component draws as text, such as a question: the element round it names each
 * hour as the server wrote it, with its instant (`data-dates`, `datesIn`).
 */
export const datesIn = (dates: readonly (readonly [text: string, at: Date])[]): string =>
  JSON.stringify(Object.fromEntries(dates.map(([text, at]) => [text, at.toISOString()])));

/** Writes the hours an element names in its sentences in the zone `zone`. */
function ownDates(holder: HTMLElement, dateLocale: string, zone: string): void {
  const dates = JSON.parse(holder.dataset['dates'] ?? '{}') as Record<string, string>;
  const words = { shape: 'date', today: '', yesterday: '' };
  const texts = holder.ownerDocument.createTreeWalker(holder, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
    const found = Object.entries(dates).find(([text]) => node.nodeValue?.includes(text) === true);
    if (found === undefined) continue;
    const [text, at] = found;
    node.nodeValue = (node.nodeValue ?? '').replace(
      text,
      hourText(new Date(at), words, dateLocale, zone),
    );
  }
  delete holder.dataset['dates'];
}

/** The zone of whoever reads the page. */
export const readerZone = (): string =>
  // time zone: the browser's own, which is what is asked here.
  new Intl.DateTimeFormat('en-GB', { ...CLOCK }).resolvedOptions().timeZone;

/** What days and hours are written in on a page: the page says its language itself. */
export const pageDateLocale = (document: Document): string =>
  siteDateLocale(document.documentElement.lang as Locale);

/** Writes every hour of the page in the reader's zone; one that is the same there is left as it is. */
export function ownHours(document: Document): void {
  const zone = readerZone();
  const dateLocale = pageDateLocale(document);
  for (const element of document.querySelectorAll<HTMLTimeElement>('time[data-hour]')) {
    const at = new Date(element.dateTime);
    const { hour = 'when', today = '', yesterday = '', zone: given = zone } = element.dataset;
    if (given === zone || Number.isNaN(at.getTime())) continue;
    element.textContent = hourText(at, { shape: hour, today, yesterday }, dateLocale, zone);
    element.title = new Intl.DateTimeFormat(dateLocale, {
      dateStyle: 'full',
      timeStyle: 'long',
      timeZone: zone,
    }).format(at);
    element.dataset['zone'] = zone;
  }
  for (const holder of document.querySelectorAll<HTMLElement>('[data-dates]')) {
    ownDates(holder, dateLocale, zone);
  }
}
