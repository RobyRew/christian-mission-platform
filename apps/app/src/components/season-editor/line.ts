/**
 * Where the dates of a season stand on its line (docs/slices/P1-23.md, section 5; picture 21). Numbers alone, so that
 * the server draws the line and the script (./dates-line.ts) draws it again after a change from the same count.
 *
 * A place along the line is a share of its width. A field is hung on its day by a share and a length in rem, counted for
 * the narrowest line there is (`LINE_REM`): a wider one only sets the fields further apart. Each field stands over or
 * under the line, near its day, and none on another; where days are close together a field gives way to the side and a
 * slanted stem leads to it. Below that width the same fields stand under each other (./settings.css).
 */
import { type DayField, dayOf, numberOf } from './days.ts';

/** The narrowest line that is drawn across, in rem; the container query of ./settings.css is the same. */
export const LINE_REM = 42;
/** The width of the field of a day and of a period, and the room between two. */
export const DAY_REM = 6.75;
export const PERIOD_REM = 10;
const GAP = 0.375;
/** How near the edge of its field a stem may come. */
const INSET = 0.9;
/** The room the line keeps at both ends, for a mark that stands there. */
const EDGE = 1.125;

/**
 * The day the teams open to everybody (docs/slices/P1-24.md, section 4). It is no field of this form: the sheet of the
 * teams sets it, and its place on the line leads there.
 */
export const TEAMS_DAY = 'teams_open_on';

/** The days of the line by their columns; an empty text is no day. */
export type LineDays = Readonly<Partial<Record<DayField | typeof TEAMS_DAY, string>>>;

/** The dates of the line: a period hangs on two days, the others on one. */
export const ITEMS = [
  { key: 'registration', from: 'registration_opens_on', to: 'registration_closes_on' },
  { key: 'answers', from: 'answers_on' },
  { key: 'training', from: 'training_day' },
  { key: 'contribution', from: 'contribution_due_on' },
  { key: 'travel', from: 'travel_due_on' },
  { key: 'mission', from: 'starts_on', to: 'ends_on' },
  { key: 'teams', from: TEAMS_DAY },
  { key: 'evaluation', from: 'evaluation_day' },
] as const;
export type ItemKey = (typeof ITEMS)[number]['key'];

export interface LineItem {
  key: ItemKey;
  /** The first day of it and its last, the same one for a day. */
  from: string;
  to: string;
  period: boolean;
  /** Said under it, so it stands under the line. */
  wrong: boolean;
}

export interface Placed {
  key: ItemKey;
  /** Where its day, or the first and the last of it, stand: shares of the line, 0 to 1. */
  from: number;
  to: number;
  up: boolean;
  /** Where the stem leaves the mark, a share. */
  stem: number;
  /** How far to the side the stem reaches the field, in rem: 0 for one that is upright. */
  lean: number;
  /** Where along the field the stem reaches it, 0 to 1: a field is as wide as its words, and hangs by this share. */
  hold: number;
  past: boolean;
}

export interface MonthMark {
  /** The first day of the month. */
  day: string;
  /** Where it begins, for its tick; none for the first of the line. */
  tick: number | undefined;
  /** Where its name stands, and whether there is room for the short one alone; none when there is no room at all. */
  name: { at: number; short: boolean } | undefined;
}

export interface Line {
  /** The first day of the line and its last. */
  first: string;
  last: string;
  items: Placed[];
  months: MonthMark[];
  /** Where today stands, and its word over or under the line where there is room; none before the line and after it. */
  today: { at: number; word: { at: number; up: boolean } | undefined } | undefined;
}

/** The dates there are among `days`, in the order of the calendar. */
export function itemsOf(days: LineDays, wrong: ReadonlySet<string> = new Set()): LineItem[] {
  return ITEMS.flatMap((item) => {
    const ends = 'to' in item ? [days[item.from], days[item.to]] : [days[item.from]];
    const known = ends.filter((day): day is string => numberOf(day) !== undefined).sort();
    const [from] = known;
    const to = known.at(-1);
    if (from === undefined || to === undefined) return [];
    return [
      {
        key: item.key,
        from,
        to,
        period: 'to' in item,
        wrong: wrong.has(item.from) || ('to' in item && wrong.has(item.to)),
      },
    ];
  }).sort((one, other) => (one.from < other.from ? -1 : one.from > other.from ? 1 : 0));
}

const startOfMonth = (day: string): string => `${day.slice(0, 7)}-01`;

function nextMonth(day: string, count = 1): string {
  const at = new Date(`${startOfMonth(day)}T00:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() + count);
  return at.toISOString().slice(0, 10);
}

interface Box {
  item: LineItem;
  /** The first and the last of it on the line, in rem of the narrowest line; its field may hang from any day between. */
  from: number;
  to: number;
  width: number;
}

const middleOf = ({ from, to }: Pick<Box, 'from' | 'to'>): number => (from + to) / 2;
const within = (low: number, high: number, value: number): number =>
  Math.min(high, Math.max(low, value));

/** How little a period minds that its field is not over its middle, beside a day, whose stem would lean. */
const EASY = 0.04;

/**
 * The left edges of the fields of one side, in rem: as near over their days as fields that do not lie on each other can
 * be, by the least squares. With the room before each taken off, the places have only to rise: where two would cross,
 * they and what is joined to them stand at the mean of their wishes.
 */
function row(boxes: readonly Box[]): number[] | undefined {
  const before: number[] = [];
  let total = 0;
  for (const { width } of boxes) {
    before.push(total);
    total += width + GAP;
  }
  const room = LINE_REM - (total - GAP);
  if (boxes.length > 0 && room < 0) return undefined;
  const groups: { sum: number; weight: number; count: number }[] = [];
  const place = ({ sum, weight }: { sum: number; weight: number }): number => sum / weight;
  boxes.forEach((box, index) => {
    const weight = box.item.period ? EASY : 1;
    const wish = middleOf(box) - box.width / 2 - (before[index] ?? 0);
    let group = { sum: wish * weight, weight, count: 1 };
    for (let last = groups.at(-1); last !== undefined && place(last) > place(group);) {
      group = {
        sum: last.sum + group.sum,
        weight: last.weight + group.weight,
        count: last.count + group.count,
      };
      groups.pop();
      last = groups.at(-1);
    }
    groups.push(group);
  });
  return groups
    .flatMap((group) => Array.from({ length: group.count }, () => within(0, room, place(group))))
    .map((at, index) => at + (before[index] ?? 0));
}

/** Where the stem leaves the line for a field that begins at `left`, and how far it leans to reach it. */
function stemOf(box: Box, left: number): { x: number; lean: number } {
  const [low, high] = [left + INSET, left + box.width - INSET];
  // A period hangs from the day under the middle of its field, or from the nearest it has.
  const x = box.item.period
    ? within(box.from, box.to, within(low, high, middleOf(box)))
    : middleOf(box);
  return { x, lean: within(low, high, x) - x };
}

/** The sides of the fields: the periods over the line, what is wrong under it, the others where all stand nearest. */
function sides(boxes: readonly Box[]): { up: boolean[]; left: number[] } {
  const free = boxes.flatMap(({ item }, index) => (item.period || item.wrong ? [] : [index]));
  let best: { cost: number; up: boolean[]; left: number[] } | undefined;
  for (let choice = 0; choice < 2 ** free.length; choice += 1) {
    const up = boxes.map(({ item }, index) => {
      const bit = free.indexOf(index);
      return bit === -1 ? item.period && !item.wrong : ((choice >> bit) & 1) === 1;
    });
    const left: number[] = [];
    let cost = 0;
    let fits = true;
    for (const side of [true, false]) {
      const of = boxes.flatMap((_, index) => (up[index] === side ? [index] : []));
      const laid = row(of.flatMap((index) => boxes[index] ?? []));
      if (laid === undefined) {
        fits = false;
        break;
      }
      of.forEach((index, place) => {
        const box = boxes[index];
        const at = laid[place] ?? 0;
        if (box === undefined) return;
        left[index] = at;
        // A stem that leans is worse than a field that is not in the middle over its day.
        cost +=
          stemOf(box, at).lean ** 2 * 10 +
          Math.abs(at + box.width / 2 - middleOf(box)) * (box.item.period ? 0.02 : 0.1);
        // A day stands under the line where nothing speaks against it.
        if (side && !box.item.period) cost += 1.5;
      });
    }
    if (fits && (best === undefined || cost < best.cost)) best = { cost, up, left };
  }
  return best ?? { up: boxes.map(({ item }) => item.period), left: boxes.map(({ from }) => from) };
}

/** Half the width of the name of a month, whole and short, and of the word at today, in rem. */
const NAME = 2.2;
const SHORT = 1;
const TODAY = 1.5;

/** The first day of a line and its last. */
export type Ends = Pick<Line, 'first' | 'last'>;

/**
 * The line of `days` as they are, with today where the season takes place. Nothing when there is no day at all. `held`
 * keeps the ends of a line while a mark is moved along it, so that it does not run from under the hand.
 */
export function lineOf(
  days: LineDays,
  {
    today,
    wrong = new Set(),
    held,
  }: { today: string; wrong?: ReadonlySet<string>; held?: Ends | undefined },
): Line | undefined {
  const items = itemsOf(days, wrong);
  const [earliest] = items;
  if (earliest === undefined) return undefined;
  const latest = items.reduce((last, item) => (item.to > last ? item.to : last), earliest.to);
  // Today belongs to the line while it is not a season away from it.
  const near = numberOf(today);
  const from = numberOf(earliest.from) ?? 0;
  const until = numberOf(latest) ?? 0;
  const reach = Math.max(31, (until - from) / 3);
  const seen = near !== undefined && near >= from - reach && near <= until + reach;
  const first = held?.first ?? startOfMonth(seen && today < earliest.from ? today : earliest.from);
  const end =
    held === undefined
      ? nextMonth(seen && today > latest ? today : latest)
      : dayOf((numberOf(held.last) ?? 0) + 1);
  const start = numberOf(first) ?? 0;
  const length = Math.max(1, (numberOf(end) ?? 0) - start);
  /** Where a day stands: the ends of the line keep a little room. */
  const share = (day: number): number =>
    (EDGE + ((day - start) / length) * (LINE_REM - 2 * EDGE)) / LINE_REM;
  const at = (day: string): number => share(numberOf(day) ?? start);

  const boxes = items.map((item): Box => {
    const width = item.period ? PERIOD_REM : DAY_REM;
    return { item, from: at(item.from) * LINE_REM, to: at(item.to) * LINE_REM, width };
  });
  const { up, left } = sides(boxes);
  const placed = boxes.map((box, index): Placed => {
    const { x, lean } = stemOf(box, left[index] ?? 0);
    return {
      key: box.item.key,
      from: at(box.item.from),
      to: at(box.item.to),
      up: up[index] ?? false,
      stem: x / LINE_REM,
      lean: Math.abs(lean) < 0.05 ? 0 : lean,
      hold: (x + lean - (left[index] ?? 0)) / box.width,
      past: box.item.to < today,
    };
  });

  /** What stands in the row of the months: the stems of the fields under the line, and the word at today. */
  const taken: [number, number][] = placed
    .filter((item) => !item.up)
    .map((item) => {
      const x = item.stem * LINE_REM;
      const ends = [x + item.lean * 0.15, x + item.lean * 0.7];
      return [Math.min(...ends) - 0.2, Math.max(...ends) + 0.2];
    });
  const over: [number, number][] = placed
    .filter((item) => item.up)
    .map((item) => {
      const x = item.stem * LINE_REM;
      const ends = [x + item.lean * 0.35, x + item.lean * 0.75];
      const [low, high] = [item.from * LINE_REM, item.to * LINE_REM];
      // The bar of a period lies in this row, and the stem of a day crosses it.
      return low === high
        ? [Math.min(...ends) - 0.2, Math.max(...ends) + 0.2]
        : [low - 0.5, high + 0.5];
    });
  const free = (row_: readonly [number, number][], middle: number, half: number): boolean =>
    row_.every(([low, high]) => middle + half <= low || middle - half >= high);

  let sun: Line['today'];
  if (seen) {
    const x = at(today) * LINE_REM;
    // Over the sun first, then under it, then a little to one side; where there is no room the sun says it alone.
    let word: NonNullable<Line['today']>['word'];
    for (let aside = 0; aside <= TODAY + 0.001 && word === undefined; aside += 0.25) {
      for (const [up, side] of [
        [true, -1],
        [true, 1],
        [false, -1],
        [false, 1],
      ] as const) {
        const place = x + side * aside;
        if (word === undefined && place - TODAY >= 0 && free(up ? over : taken, place, TODAY)) {
          word = { at: place / LINE_REM, up };
        }
      }
    }
    sun = { at: x / LINE_REM, word };
    if (word?.up === false) {
      taken.push([word.at * LINE_REM - TODAY - 0.2, word.at * LINE_REM + TODAY + 0.2]);
    }
  }

  const months: MonthMark[] = [];
  const every = Math.max(1, Math.ceil(length / 30 / 14));
  let count = 0;
  for (let day = first; day < end; day = nextMonth(day), count += 1) {
    const low = at(day) * LINE_REM;
    const high = share(numberOf(nextMonth(day)) ?? start) * LINE_REM;
    const middle = (low + high) / 2;
    let name: MonthMark['name'];
    if (count % every === 0) {
      // Near its middle first, then a little to one side and the other, and its short name before none at all.
      for (const short of [false, true]) {
        const half = short ? SHORT : NAME;
        const room = Math.max(0, (high - low) / 2 - half + (short ? 0.2 : 0.35));
        for (let step = 0; step <= room + 0.001 && name === undefined; step += 0.2) {
          for (const side of [1, -1]) {
            const place = middle + side * step;
            if (name === undefined && place - half >= -0.2 && free(taken, place, half)) {
              name = { at: place / LINE_REM, short };
            }
          }
        }
        if (name !== undefined) break;
      }
    }
    months.push({ day, tick: day === first ? undefined : low / LINE_REM, name });
  }
  return { first, last: dayOf((numberOf(end) ?? 0) - 1), items: placed, months, today: sun };
}

/** The day at `share` of a line from `first` to `last`, held to its ends: what a mark that is moved stands on. */
export function dayAt(line: Ends, share: number): string {
  const start = numberOf(line.first) ?? 0;
  const end = numberOf(line.last) ?? 0;
  const along = (share * LINE_REM - EDGE) / (LINE_REM - 2 * EDGE);
  return dayOf(Math.min(end, Math.max(start, start + Math.floor(along * (end + 1 - start)))));
}
