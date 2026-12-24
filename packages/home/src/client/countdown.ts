/// <reference lib="dom" />
/**
 * The countdown's ticking in the browser (docs/slices/P1-06.md, decision 8; SEA-09). Plain TypeScript, no
 * animation library. For each element that `components/Countdown.astro` marks `data-countdown`:
 *
 * - rewrites the start line in the visitor's zone, from the template the server put in
 *   `data-template-local` (`home.countdown.startsLocal`, which carries the "your time" qualifier) and the
 *   dates `Intl` formats in the page's language; the line keeps the height the server gave it;
 * - ticks on the second boundary of the time left, counted from the visitor's clock to the one instant
 *   (`remaining`), so the remaining time is the same in every zone; a changed digit rolls in by `transform`
 *   over `MOTION.digit` while the digit it replaces rolls out above it, and changes in place when the
 *   visitor asked for less motion;
 * - rewrites the screen readers' sentence and the day unit's word only when the day count changes, in the
 *   plural form `Intl.PluralRules` names (the forms travel in data attributes); nothing is announced;
 * - where the server drew the days alone (`DAYS_ALONE`), waits for the next change of the day count instead
 *   of the next second; the row of hours, minutes and seconds joins with the next page the server draws;
 * - stops while the page is hidden and starts again from the clock when it is shown;
 * - shows the pause control, which stops the ticking and starts it again from the clock, and gives it the
 *   name and the glyph of what a press does next;
 * - at the instant, puts the in-mission line in place of the figures.
 *
 * Every text is written through `textContent`. New digit cells are copies of a cell the server drew, so
 * the script names no class of the style sheet.
 */
import { remaining } from '@platform/core/season/time';
import { isLocale, type Locale } from '@platform/i18n';
import { cubicBezier, EASE_ENTRANCE, MOTION, REDUCED_MOTION_QUERY } from '@platform/ui/motion';

import { localStartLine } from '../countdown.ts';

type Form = 'one' | 'few' | 'other';

/** A day of 24 hours, as `remaining` counts them, in milliseconds. */
const DAY = 86_400_000;

/** The plural form `rules` names for `count`, or `other` for a form without a text of its own. */
function formOf(rules: Intl.PluralRules, count: number): Form {
  const category = rules.select(count);
  return category === 'one' || category === 'few' ? category : 'other';
}

/** The text of the form for `count` among the data attributes `<prefix>One`, `<prefix>Few`, `<prefix>Other`. */
function formText(
  data: DOMStringMap,
  prefix: 'days' | 'sentence',
  rules: Intl.PluralRules,
  count: number,
): string {
  const form = formOf(rules, count);
  const name = `${prefix}${form.charAt(0).toUpperCase()}${form.slice(1)}`;
  return data[name] ?? data[`${prefix}Other`] ?? '';
}

function padded(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Rolls a digit that has just changed from `previous` to its new text, unless the visitor asked for less
 * motion: a copy holding the outgoing digit, laid over the cell, rolls up and out while the new digit rolls
 * up into the cell, both by the same transform over the same time, so the clipped cell always shows one
 * whole glyph between the two. The copy leaves when its roll ends or is cancelled.
 */
function roll(digit: HTMLElement, previous: string): void {
  if (window.matchMedia(REDUCED_MOTION_QUERY).matches) return;
  const timing = { duration: MOTION.digit * 1000, easing: cubicBezier(EASE_ENTRANCE) };
  const outgoing = digit.cloneNode(false);
  if (outgoing instanceof HTMLElement) {
    outgoing.removeAttribute('data-digit');
    outgoing.textContent = previous;
    // Laid over the cell, which the server draws `relative`; through the CSSOM, which a policy on inline
    // style attributes allows.
    outgoing.style.position = 'absolute';
    outgoing.style.inset = '0';
    digit.before(outgoing);
    const leaving = outgoing.animate([{ transform: 'none' }, { transform: 'translateY(-100%)' }], {
      ...timing,
      fill: 'forwards',
    });
    const remove = (): void => {
      outgoing.remove();
    };
    leaving.addEventListener('finish', remove);
    leaving.addEventListener('cancel', remove);
  }
  digit.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], timing);
}

/**
 * Writes `text` into the digit cells of `unit`. A changed digit rolls; when the count of digits changes
 * (the days from 100 to 99) the cells are made again from a copy of the first, without a roll, inside the
 * box whose width the server set.
 */
function writeUnit(unit: HTMLElement, text: string): void {
  const digits = [...unit.querySelectorAll<HTMLElement>('[data-digit]')];
  const characters = Array.from(text);
  const cell = digits[0]?.parentElement;
  if (digits.length !== characters.length) {
    if (cell === null || cell === undefined) return;
    unit.replaceChildren(
      ...characters.map((character) => {
        const copy = cell.cloneNode(true);
        if (copy instanceof HTMLElement) {
          const digit = copy.querySelector<HTMLElement>('[data-digit]');
          if (digit !== null) {
            digit.textContent = character;
            // A copy of a cell in the middle of a roll keeps only its digit, not the outgoing one.
            copy.replaceChildren(digit);
          }
        }
        return copy;
      }),
    );
    return;
  }
  characters.forEach((character, index) => {
    const digit = digits[index];
    if (digit === undefined) return;
    const previous = digit.textContent.trim();
    if (previous === character) return;
    digit.textContent = character;
    roll(digit, previous);
  });
}

interface Parts {
  root: HTMLElement;
  startsAt: Date;
  locale: Locale;
  days: HTMLElement;
  /** The row that ticks, or null where the server drew the days alone. */
  small: Record<'hours' | 'minutes' | 'seconds', HTMLElement> | null;
  sentence: HTMLElement;
  dayLabel: HTMLElement | null;
  startLine: HTMLElement | null;
  nowLine: HTMLElement | null;
  row: HTMLElement | null;
  pause: HTMLButtonElement | null;
}

/** The parts of one countdown, or null when the markup lacks one it cannot tick without. */
function partsOf(root: HTMLElement): Parts | null {
  const startsAt = new Date(root.dataset['startsAt'] ?? '');
  const locale = root.dataset['locale'] ?? '';
  if (Number.isNaN(startsAt.getTime()) || !isLocale(locale)) return null;
  const unit = (name: string): HTMLElement | null =>
    root.querySelector<HTMLElement>(`[data-unit="${name}"]`);
  const days = unit('days');
  const hours = unit('hours');
  const minutes = unit('minutes');
  const seconds = unit('seconds');
  const sentence = root.querySelector<HTMLElement>('[data-countdown-sentence]');
  if (days === null || sentence === null) return null;
  return {
    root,
    startsAt,
    locale,
    days,
    small:
      hours === null || minutes === null || seconds === null ? null : { hours, minutes, seconds },
    sentence,
    dayLabel: root.querySelector<HTMLElement>('[data-days-label]'),
    startLine: root.querySelector<HTMLElement>('[data-start-line]'),
    nowLine: root.querySelector<HTMLElement>('[data-countdown-now]'),
    row: root.querySelector<HTMLElement>('[data-countdown-row]'),
    pause: root.querySelector<HTMLButtonElement>('[data-countdown-pause]'),
  };
}

function start(parts: Parts): void {
  const { root, startsAt, locale, days, small, sentence } = parts;
  const rules = new Intl.PluralRules(locale);
  const template = root.dataset['templateLocal'];
  if (template !== undefined && template !== '' && parts.startLine !== null) {
    parts.startLine.textContent = localStartLine(startsAt, template, locale);
  }

  // The day count the server drew: the sentence is rewritten only when the count moves from it.
  let shownDays = Number(days.textContent.replace(/\D/g, ''));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let paused = false;
  let finished = false;

  const stop = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const finish = (): void => {
    stop();
    finished = true;
    if (parts.row !== null) parts.row.hidden = true;
    if (parts.startLine !== null) parts.startLine.hidden = true;
    sentence.textContent = '';
    if (parts.nowLine !== null) {
      parts.nowLine.textContent = root.dataset['nowLine'] ?? '';
      parts.nowLine.classList.remove('hidden');
    }
  };

  const tick = (): void => {
    stop();
    const left = remaining(startsAt, new Date());
    if (left === null) {
      finish();
      return;
    }
    writeUnit(days, String(left.days));
    if (small !== null) {
      writeUnit(small.hours, padded(left.hours));
      writeUnit(small.minutes, padded(left.minutes));
      writeUnit(small.seconds, padded(left.seconds));
    }
    if (left.days !== shownDays) {
      shownDays = left.days;
      const count = String(left.days);
      sentence.textContent = formText(root.dataset, 'sentence', rules, left.days).replace(
        /\{count\}/g,
        count,
      );
      if (parts.dayLabel !== null) {
        parts.dayLabel.textContent = formText(root.dataset, 'days', rules, left.days);
      }
    }
    // The next change of a second, or of the day count where the days stand alone: the time left crosses a
    // whole one a few milliseconds after it.
    const untilNext = ((startsAt.getTime() - Date.now()) % (small === null ? DAY : 1000)) + 5;
    timer = setTimeout(tick, untilNext);
  };

  document.addEventListener('visibilitychange', () => {
    if (finished) return;
    if (document.hidden) stop();
    else if (!paused) tick();
  });

  const { pause } = parts;
  if (pause !== null) {
    const pauseIcon = pause.querySelector<HTMLElement>('[data-icon="pause"]');
    const playIcon = pause.querySelector<HTMLElement>('[data-icon="play"]');
    pause.classList.remove('invisible');
    pause.addEventListener('click', () => {
      paused = !paused;
      // The control is named by its label and shows the glyph of what a press does next.
      pause.setAttribute(
        'aria-label',
        (paused ? root.dataset['play'] : root.dataset['pause']) ?? '',
      );
      if (pauseIcon !== null) pauseIcon.hidden = paused;
      if (playIcon !== null) playIcon.hidden = !paused;
      if (paused) stop();
      else tick();
    });
  }

  if (!document.hidden) tick();
}

/** Starts every countdown of the page. */
export function startCountdowns(): void {
  for (const root of document.querySelectorAll<HTMLElement>('[data-countdown]')) {
    const parts = partsOf(root);
    if (parts !== null) start(parts);
  }
}
