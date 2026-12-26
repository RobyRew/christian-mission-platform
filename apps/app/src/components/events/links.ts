/**
 * "Add to my calendar" in its details (docs/slices/P1-24.md, section 6): the four kinds of calendar and the order they are
 * offered in on the device that asks, the address that hands a link to each, the steps that follow, and what the list of
 * a person's links says of one. Pure: the page passes the clock and the browser's name.
 *
 * Google and Outlook take a calendar by an address of theirs that carries the link; both are asked for in the browser,
 * and Google adds one by link only at a computer.
 */
import { dayIn } from '@platform/core/season/time';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import type { CalendarMaker, FeedLink } from '@platform/season/events/feed';
import type { IconName } from '@robyrew/ui/icons';

import { shortDay } from '../portal/words.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';

import { FEED_PATH } from './paths.ts';

/** The device a page is asked from, by the name its browser gives; an iPad gives that of a Mac. */
export type Device = 'iphone' | 'mac' | 'android' | 'windows' | 'other';

export function deviceOf(userAgent: string | null): Device {
  const name = userAgent ?? '';
  if (/iPhone|iPod/.test(name)) return 'iphone';
  if (/iPad|Macintosh/.test(name)) return 'mac';
  if (name.includes('Android')) return 'android';
  return name.includes('Windows') ? 'windows' : 'other';
}

export function isPhone(device: Device): boolean {
  return device === 'iphone' || device === 'android';
}

export const CALENDAR_NAMES: Readonly<Record<CalendarMaker, MessageKey>> = {
  apple: 'events.link.apple',
  google: 'events.link.google',
  outlook: 'events.link.outlook',
  other: 'events.link.other',
};

/** The drawing of a kind of calendar: a mark, or the first letter of its name. */
export const CALENDAR_MARKS: Readonly<
  Record<CalendarMaker, { icon: IconName } | { letter: string }>
> = {
  apple: { icon: 'apple' },
  google: { letter: 'G' },
  outlook: { letter: 'O' },
  other: { icon: 'copy' },
};

/** The one a device most likely keeps its dates in comes first; the others keep their order. */
const FIRST: Readonly<Record<Device, CalendarMaker>> = {
  iphone: 'apple',
  mac: 'apple',
  android: 'google',
  windows: 'outlook',
  other: 'google',
};

export interface Choice {
  maker: CalendarMaker;
  name: MessageKey;
  text: MessageKey;
}

export function choicesOf(device: Device): Choice[] {
  const texts: Readonly<Record<CalendarMaker, MessageKey>> = {
    apple:
      device === 'iphone'
        ? 'events.link.apple.phone'
        : device === 'mac'
          ? 'events.link.apple.device'
          : 'events.link.apple.other',
    google: isPhone(device) ? 'events.link.google.phone' : 'events.link.google.computer',
    outlook: 'events.link.outlook.text',
    other: 'events.link.other.text',
  };
  const order: CalendarMaker[] = ['apple', 'google', 'outlook', 'other'];
  const first = FIRST[device];
  return [first, ...order.filter((maker) => maker !== first)].map((maker) => ({
    maker,
    name: CALENDAR_NAMES[maker],
    text: texts[maker],
  }));
}

/** A calendar subscribes to an `https:` address under the scheme `webcal:`. */
export function subscribeAddress(link: string): string {
  return link.startsWith('https:') ? `webcal:${link.slice(6)}` : link;
}

function googleAddress(link: string): string {
  const query = new URLSearchParams({ cid: subscribeAddress(link) });
  return `https://calendar.google.com/calendar/render?${query.toString()}`;
}

/** The page of Outlook that adds a calendar from the web: one host for an account at home, one for one at work. */
function outlookAddress(host: string, link: string, name: string): string {
  const query = new URLSearchParams({ url: link, name });
  return `https://${host}/calendar/0/addfromweb?${query.toString()}`;
}

export interface LinkStep {
  title: MessageKey;
  text?: MessageKey;
}

/** What is drawn once a link is made: the one button that hands it over, and the steps that follow. */
export interface MadeWay {
  steps: LinkStep[];
  /** The one main button; none for another app, where the link is copied. */
  open?: { href: string; label: MessageKey };
  /** The same for an account at work, and what to do when nothing opens. */
  also?: { href: string; label: MessageKey; hint: MessageKey };
}

export function wayOf(
  maker: CalendarMaker,
  options: { link: string; name: string; device: Device },
): MadeWay {
  const { link, name, device } = options;
  const below = { text: 'events.link.step.below' } as const;
  switch (maker) {
    case 'apple': {
      const phone = device === 'iphone';
      return {
        open: { href: subscribeAddress(link), label: 'events.feed.subscribe' },
        steps: [
          { title: 'events.link.step.apple', ...below },
          {
            title: 'events.link.step.subscribe',
            text: phone ? 'events.link.step.subscribe.phone' : 'events.link.step.subscribe.other',
          },
          {
            title: 'events.link.step.icloud',
            text: phone ? 'events.link.step.icloud.phone' : 'events.link.step.icloud.other',
          },
        ],
      };
    }
    case 'google':
      return {
        open: { href: googleAddress(link), label: 'events.link.open.google' },
        steps: [
          { title: 'events.link.step.google', ...below },
          { title: 'events.link.step.add', text: 'events.link.step.add.text' },
        ],
      };
    case 'outlook':
      return {
        open: {
          href: outlookAddress('outlook.live.com', link, name),
          label: 'events.link.open.outlook',
        },
        also: {
          href: outlookAddress('outlook.office.com', link, name),
          label: 'events.link.open.work',
          hint: 'events.link.outlook.by',
        },
        steps: [
          { title: 'events.link.step.outlook', ...below },
          { title: 'events.link.step.import', text: 'events.link.step.import.text' },
        ],
      };
    case 'other':
      return {
        steps: [
          { title: 'events.link.step.copy', ...below },
          { title: 'events.link.step.paste', text: 'events.link.step.paste.text' },
        ],
      };
  }
}

/** The program a link was made for, as the question whether it was finished names it; another app has no name here. */
const PROGRAMS: Readonly<Partial<Record<CalendarMaker, MessageKey>>> = {
  apple: 'events.link.app',
  google: 'events.link.google',
  outlook: 'events.link.outlook',
};

/**
 * When a link was last read. One that nothing has read since before today was most likely never added where it was made
 * for, and asks so.
 */
export function readText(
  t: Translate,
  locale: Locale,
  link: Pick<FeedLink, 'madeFor' | 'createdAt' | 'lastReadOn'>,
  now: Date,
): { text: string; waits: boolean } {
  const today = dayIn(now, DEFAULT_TIME_ZONE);
  if (link.lastReadOn !== null) {
    const text =
      link.lastReadOn === today
        ? t('events.link.read.today')
        : t('events.link.read.on', { day: shortDay(link.lastReadOn, locale) });
    return { text, waits: false };
  }
  const program = PROGRAMS[link.madeFor];
  return program === undefined || dayIn(link.createdAt, DEFAULT_TIME_ZONE) === today
    ? { text: t('events.link.read.never'), waits: false }
    : { text: t('events.link.read.unfinished', { app: t(program) }), waits: true };
}

/** How many more can be added, in words; nothing with none yet and with none left. */
export function moreKey(links: number, most: number): MessageKey | undefined {
  const words: readonly MessageKey[] = [
    'events.link.more.1',
    'events.link.more.2',
    'events.link.more.3',
    'events.link.more.4',
  ];
  return links === 0 ? undefined : words[most - links - 1];
}

/** The name of the calendar a link is drawn as beside its token: the address without its scheme. */
export function shownAddress(link: string): string {
  return link.replace(/^https?:\/\//, '');
}

/** The page's own address, as somebody types it at a computer. */
export function typedAddress(origin: string): string {
  return shownAddress(new URL(FEED_PATH, origin).href);
}
