/// <reference lib="dom" />
/**
 * The numbers counting up once as they enter (docs/slices/P1-06.md, decision 12; 05 §3 "Count-up 1.2 s,
 * once"). For each section that `components/HomeNumbers.astro` marks `data-count-up`: when the section is
 * still below or above the screen as the script starts, its figures are set to zero and count to their
 * final values over `MOTION.countUp` with the entrance easing, by `requestAnimationFrame`, the first time
 * the section enters; then the text the server wrote is put back. A section already on screen keeps its
 * final figures, and a visitor who asked for less motion gets no count.
 *
 * Each figure is written by `Intl.NumberFormat` of the page's language, grouped always, as the server
 * writes it; the boxes keep the width of the final text, so the count moves nothing.
 */
import { BASE_LOCALE, isLocale, type Locale } from '@platform/i18n';
import { EASE_ENTRANCE, MOTION, REDUCED_MOTION_QUERY, type Bezier } from '@platform/ui/motion';

/** The share of a section on screen at which its count starts. */
const ENTRY_THRESHOLD = 0.25;

/** The curve `bezier` as a function of time from 0 to 1, solved for x by bisection. */
export function easing([x1, y1, x2, y2]: Bezier): (time: number) => number {
  const at = (one: number, two: number, t: number): number =>
    3 * one * (1 - t) ** 2 * t + 3 * two * (1 - t) * t ** 2 + t ** 3;
  return (time) => {
    if (time <= 0) return 0;
    if (time >= 1) return 1;
    let low = 0;
    let high = 1;
    let t = time;
    for (let step = 0; step < 24; step += 1) {
      t = (low + high) / 2;
      if (at(x1, x2, t) < time) low = t;
      else high = t;
    }
    return at(y1, y2, t);
  };
}

interface Figure {
  element: HTMLElement;
  target: number;
  final: string;
}

function count(figures: readonly Figure[], format: Intl.NumberFormat): void {
  const ease = easing(EASE_ENTRANCE);
  const duration = MOTION.countUp * 1000;
  let started: number | undefined;
  const frame = (now: number): void => {
    started ??= now;
    const progress = Math.min(1, (now - started) / duration);
    const share = ease(progress);
    for (const { element, target, final } of figures) {
      element.textContent = progress >= 1 ? final : format.format(Math.round(target * share));
    }
    if (progress < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/**
 * The language `section` is written in, always one: its own mark, else the page's `lang`, else the base
 * language. An attribute that is missing or holds no language would leave `Intl` the runtime's own.
 */
function localeOf(section: HTMLElement): Locale {
  const marked = section.dataset['locale'];
  if (isLocale(marked)) return marked;
  const page = document.documentElement.lang;
  return isLocale(page) ? page : BASE_LOCALE;
}

/** Whether any part of `element` is inside the viewport. */
function onScreen(element: HTMLElement): boolean {
  const box = element.getBoundingClientRect();
  return box.bottom > 0 && box.top < window.innerHeight;
}

/** Starts the count of every numbers section of the page. */
export function startCountUps(): void {
  if (window.matchMedia(REDUCED_MOTION_QUERY).matches) return;
  if (!('IntersectionObserver' in window)) return;
  for (const section of document.querySelectorAll<HTMLElement>('[data-count-up]')) {
    if (onScreen(section)) continue;
    const format = new Intl.NumberFormat(localeOf(section), { useGrouping: 'always' });
    const figures = [...section.querySelectorAll<HTMLElement>('[data-count-to]')].flatMap(
      (element): Figure[] => {
        const target = Number(element.dataset['countTo']);
        return Number.isFinite(target)
          ? [{ element, target, final: element.textContent.trim() }]
          : [];
      },
    );
    if (figures.length === 0) continue;
    for (const { element } of figures) element.textContent = format.format(0);
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        count(figures, format);
      },
      { threshold: ENTRY_THRESHOLD },
    );
    observer.observe(section);
  }
}
