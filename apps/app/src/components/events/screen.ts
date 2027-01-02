/**
 * The office's calendar as it is read for the page (docs/slices/P1-23.md, section 4): at `/calendar` for a read, and at
 * the address of a post that was refused or that asks something first, which stays where the posts are
 * (`/admin/events…`), with what was typed. The events are read under `events.manage`; the tasks and the arrivals each
 * under the permission of its own page, and only for whoever holds it.
 */
import type { Actor } from '@platform/core/access/authorize';
import { dayIn } from '@platform/core/season/time';
import { type Month, monthOfDay, monthSpan } from '@platform/season/events/calendar';
import type { EventRecord } from '@platform/season/events/events';
import type { EventNotice } from '@platform/season/events/newsletter';
import type { AstroGlobal } from 'astro';

import type { FrameSeason, PanelFrame } from '../../panel/season.ts';
import { sees } from '../../panel/nav.ts';
import { portalActor } from '../../portal/actor.ts';
import type { SecretWords } from '../panel/secret-words.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';
import { failure } from '../staff/refusal.ts';
import { givesTasksOf, loadSeasonTasks, type SeasonTasksPage } from '../tasks/load.ts';
import { officeFrame } from '../tasks/office.ts';

import {
  loadArrivalCounts,
  loadEventPage,
  loadOfficeCalendar,
  type OfficeCalendar,
  offersNotice,
} from './load.ts';
import {
  addressesOf,
  type Arrival,
  type Ask,
  dayAfter,
  isSeen,
  OFFICE_CALENDAR,
  type OfficeView,
  readView,
  type SeenEvent,
  type To,
  WEEKS,
} from './office.ts';
import { type Refusal, refusalOf } from './refusal.ts';

type Page = Pick<AstroGlobal, 'locals' | 'url' | 'params'>;

/**
 * The actor of whoever keeps the events, put on the request as a guard of the office puts it; nothing for everybody
 * else, who has their own calendar at the same address. The address is behind the session alone, so what the guard of
 * `/admin/events` asks is asked here.
 */
export async function calendarActor(locals: App.Locals): Promise<Actor | undefined> {
  const actor = locals.access.actor ?? (await portalActor(locals));
  if (actor?.secondFactor !== true || !sees(actor, OFFICE_CALENDAR, {})) return undefined;
  locals.access = { ...locals.access, actor };
  return actor;
}

/** What a post left to draw: why it was refused, or what it asks first, with the form as it was typed. */
export interface Posted {
  refusal?: Refusal | undefined;
  form?: URLSearchParams | undefined;
  asks?: SecretWords | undefined;
  /** What was pressed without its question, which is asked now. */
  ask?: Ask | undefined;
  /** The event whose sheet it came from; without one it was the sheet of a new event, when `adds`. */
  event?: string | undefined;
  adds?: boolean;
}

/** An event whose sheet is open, with what its form offers. */
export interface OpenEvent {
  event: EventRecord;
  notice: EventNotice | null;
  /** The newsletter's subscribers may be told of it. */
  offered: boolean;
}

export interface OfficeScreen {
  view: OfficeView;
  shown: Month;
  /** Today where the season takes place. */
  today: string;
  to: To;
  season: FrameSeason | undefined;
  /** The season takes no change once it is archived. */
  open: boolean;
  calendar: OfficeCalendar | undefined;
  tasks: SeasonTasksPage | undefined;
  arrivals: readonly Arrival[];
  opened: OpenEvent | undefined;
  /** The event the address names, for a reader who sees it and does not keep it. */
  seen: SeenEvent | undefined;
  /** The address names an event that is not there, or that is not theirs. */
  missing: boolean;
  /** The question of `?ask=`, for an event it can be asked of. */
  ask: Ask | undefined;
  posted: Posted;
  refusal: Refusal | undefined;
  status: number;
}

/** The days of the list before today. */
const EARLIER_DAYS = 366;

/** A part of the screen that is not the calendar: left out, and written down, when it cannot be read. */
async function part<T>(
  page: string,
  requestId: string,
  without: T,
  read: () => Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    failure(error, 'part of the calendar not read', { requestId, page });
    return without;
  }
}

function askable(view: OfficeView, opened: OpenEvent | undefined): Ask | undefined {
  if (opened === undefined || opened.event.archived) return undefined;
  const { cancelled } = opened.event;
  const can: Readonly<Record<Ask, boolean>> = {
    cancel: !cancelled,
    restore: cancelled,
    remove: true,
    newsletter: opened.offered,
  };
  return view.ask !== undefined && can[view.ask] ? view.ask : undefined;
}

/** The first and the last day the office's month is drawn with: whole weeks from Monday, as many as every month has. */
function drawnDays({ year, month }: Month): [string, string] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const lead = (first.getUTCDay() + 6) % WEEK;
  return [dayOf(first, -lead), dayOf(first, WEEKS * WEEK - lead - 1)];
}

/** The month an address names, unless the day of its sheet is on none of the weeks that month is drawn with. */
function monthShown(view: OfficeView, day: string): Month {
  if (view.month === undefined) return monthOfDay(day);
  const [first, last] = drawnDays(view.month);
  const drawn = day >= first && day <= last;
  return view.day === undefined || drawn ? view.month : monthOfDay(day);
}

/** The season in hand, by the frame of the page. */
export async function calendarFrame(page: Page, actor: Actor): Promise<PanelFrame> {
  return officeFrame(page, actor, OFFICE_CALENDAR);
}

export async function readOffice(
  page: Page,
  actor: Actor,
  posted: Posted = {},
): Promise<OfficeScreen> {
  const { locals, url } = page;
  const { season } = await calendarFrame(page, actor);
  const { requestId } = locals;
  const now = new Date();
  const today = season?.today ?? dayIn(now, DEFAULT_TIME_ZONE) ?? now.toISOString().slice(0, 10);
  const asked = readView(url);
  const view: OfficeView = {
    ...asked,
    event: posted.adds === true ? undefined : (posted.event ?? asked.event),
    adds: posted.adds ?? asked.adds,
    ask: posted.ask ?? asked.ask,
  };
  const { pool } = locals.services();

  let refusal = posted.refusal;
  let opened: OpenEvent | undefined;
  let choices: OfficeCalendar['choices'] | undefined;
  // An address that names no event at all is one of an event that is not there.
  let missing = view.event === undefined && url.searchParams.has('event');
  if (view.event !== undefined) {
    try {
      const read = await loadEventPage(pool, actor, view.event);
      choices = read.choices;
      opened = {
        event: read.event,
        notice: read.notice,
        offered: offersNotice(read.event, read.notice, now),
      };
    } catch (error) {
      const failed = refusalOf(error, { requestId, page: 'events.event' });
      if (failed.kind === 'refused' && failed.code === 'not_found') missing = true;
      else refusal ??= failed;
    }
  }

  const shown = monthShown(view, view.day ?? opened?.event.startsOn ?? today);
  const start = new Date(`${dayAfter(today, view.earlier ? -EARLIER_DAYS : -1)}T00:00:00.000Z`);
  const span = monthSpan(shown);
  const id = season?.id ?? null;
  let calendar: OfficeCalendar | undefined;
  try {
    calendar = await loadOfficeCalendar(pool, actor, {
      season: id,
      // The weeks around the month are drawn whole, and the days after it until there are six.
      month: { from: weeksFrom(span.from, -1), to: weeksFrom(span.to, 2) },
      list: { from: start, to: null },
    });
    if (choices !== undefined) calendar = { ...calendar, choices };
  } catch (error) {
    refusal = refusalOf(error, { requestId, page: 'events.calendar' });
  }

  const seen = missing
    ? [...(calendar?.list ?? []), ...(calendar?.month ?? [])]
        .filter(isSeen)
        .find((event) => event.id === view.event)
    : undefined;
  if (seen !== undefined) missing = false;

  const tasks =
    season === undefined || calendar === undefined || !givesTasksOf(actor, season.id)
      ? undefined
      : await part('events.tasks', requestId, undefined, () =>
          loadSeasonTasks(pool, actor, season.id),
        );
  const arrivals =
    season === undefined || calendar === undefined
      ? []
      : await part('events.arrivals', requestId, [], () =>
          loadArrivalCounts(pool, actor, {
            season: season.id,
            from: min(dayOf(span.from, -WEEK), dayOf(start)),
            to: LAST_DAY,
          }),
        );

  return {
    view,
    shown,
    today,
    to: addressesOf(url, view, shown, today),
    season,
    open: season?.state !== 'archived',
    calendar,
    tasks,
    arrivals,
    opened,
    seen,
    missing,
    ask: askable(view, opened),
    posted,
    refusal,
    status: refusal?.status ?? (missing ? 404 : 200),
  };
}

const DAY_MS = 86_400_000;
const WEEK = 7;
/** The last day a season's days may name (packages/season/src/events/input.ts). */
const LAST_DAY = '9999-12-31';

/** Weeks after a moment, or before it: the days of the months around fill the first and the last week of a grid. */
function weeksFrom(at: Date, weeks: number): Date {
  return new Date(at.getTime() + weeks * WEEK * DAY_MS);
}

function dayOf(at: Date, days = 0): string {
  return new Date(at.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

const min = (one: string, other: string): string => (one < other ? one : other);
