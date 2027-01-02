/**
 * The line of a season's dates across the page (docs/slices/P1-23.md, section 5; ./DatesLine.astro). The fields stand on
 * the page without this script, and what is stored is what they hold. The script puts each date at its day (./line.ts),
 * through the style of its element, which the policy of the pages allows where it refuses a `style` attribute; it draws
 * the line again from the fields after each change, and adds:
 *
 * - a mark can be taken along the line; a period by one of its ends, or whole between them. Escape puts it back;
 * - a date that does not fit the others says so at once, with the nearest day that does (./days.ts);
 * - a date that was not set goes to the line once it has a day, and one that is emptied goes back among those.
 */
import { filled, wordsOn } from '../panel/said.ts';

import { type DayField, dayOf, numberOf, wrongDays } from './days.ts';
import { dayAt, type Ends, type Line, type LineDays, lineOf, TEAMS_DAY } from './line.ts';
import { daySaid, daysSaid, monthSaid } from './said.ts';

/** What the line says, in the page's language. */
interface LineWords {
  was: string;
  use: string;
  today: string;
  faults: Readonly<Record<string, string>>;
}

const share = (value: number): string => `${(value * 100).toFixed(3)}%`;
const rem = (value: number): string => `${value.toFixed(3)}rem`;

function made(name: string, className: string, at?: number, text?: string): HTMLElement {
  const element = document.createElement(name);
  element.className = className;
  if (at !== undefined) element.style.setProperty('--at', share(at));
  if (text !== undefined) element.textContent = text;
  return element;
}

/** Holds the line of `form`. */
export function holdLine(form: HTMLElement): void {
  const box = form.querySelector<HTMLElement>('[data-line-box]');
  const root = form.querySelector<HTMLElement>('[data-line]');
  const list = form.querySelector<HTMLElement>('[data-line-items]');
  const across = form.querySelector<HTMLElement>('[data-line-across]');
  const more = form.querySelector<HTMLElement>('[data-line-more]');
  const unset = form.querySelector<HTMLDetailsElement>('[data-line-add]');
  if (box === null || root === null || list === null || across === null) return;
  const says = wordsOn(root) as LineWords;
  const lang = root.dataset['lang'] ?? 'en-GB';
  const today = root.dataset['today'] ?? '';
  const items = (): HTMLElement[] => [...form.querySelectorAll<HTMLElement>('[data-item]')];
  const daysOf = (item: HTMLElement): HTMLInputElement[] => [
    ...item.querySelectorAll<HTMLInputElement>('input[type="date"]'),
  ];
  /** What is on the line now; none before a first date. */
  let drawn: Line | undefined;

  /** The days of the fields, or those that are stored. */
  const read = (stored: boolean): LineDays => {
    const days: Record<string, string> = { [TEAMS_DAY]: root.dataset['teams'] ?? '' };
    for (const input of items().flatMap(daysOf)) {
      days[input.name] = stored ? (input.dataset['was'] ?? '') : input.value;
    }
    return days;
  };

  const drawAcross = (line: Line | undefined): void => {
    const past = made('span', 'sl-axis sl-axis--past');
    past.style.setProperty(
      '--today',
      share(line?.today?.at ?? (line !== undefined && line.last < today ? 1 : 0)),
    );
    across.replaceChildren(
      made('span', 'sl-axis'),
      past,
      ...(line?.months ?? []).flatMap(({ day, tick, name }) => [
        ...(tick === undefined ? [] : [made('i', 'sl-tick', tick)]),
        ...(name === undefined
          ? []
          : [made('span', 'sl-month', name.at, monthSaid(lang, day, name.short))]),
      ]),
      ...(line?.today === undefined
        ? []
        : [
            ...(line.today.word === undefined
              ? []
              : [
                  made(
                    'span',
                    line.today.word.up ? 'sl-today' : 'sl-today sl-today--under',
                    line.today.word.at,
                    says.today,
                  ),
                ]),
            made('i', 'sl-sun', line.today.at),
          ]),
    );
  };

  /** Puts each date at its day, and those without one among the dates that can be added. */
  const place = (line: Line | undefined): void => {
    drawn = line;
    drawAcross(line);
    for (const item of items()) {
      const placed = line?.items.find(({ key }) => key === item.dataset['item']);
      const inputs = daysOf(item);
      const focused = inputs.find((input) => input === document.activeElement);
      const home: HTMLElement | null = placed === undefined ? more : list;
      if (home !== null && item.parentElement !== home) {
        home.append(item);
        // It stands on the line now: the list it came from would lie over it.
        if (home === list && unset !== null) unset.open = false;
        focused?.focus();
      }
      if (placed !== undefined) {
        const { style } = item;
        style.setProperty('--from', share(placed.from));
        style.setProperty('--to', share(placed.to));
        style.setProperty('--stem', share(placed.stem));
        style.setProperty('--lean', rem(placed.lean));
        style.setProperty('--hold', placed.hold.toFixed(3));
        style.order = String(line?.items.indexOf(placed) ?? 0);
        item.querySelector('.sl-stem line')?.setAttribute('x1', rem(placed.lean));
      }
      item.toggleAttribute('data-up', placed?.up === true);
      item.toggleAttribute('data-past', placed?.past === true);
    }
    root.toggleAttribute('data-empty', line === undefined);
  };

  /** Draws the line from the fields; `held` keeps its ends while a mark is in hand. */
  const draw = (held?: Ends): void => {
    const days = read(false);
    const wrong = wrongDays(days, read(true));
    const line = lineOf(days, { today, wrong: new Set(wrong.keys()), held });
    place(line);
    for (const item of items()) {
      const inputs = daysOf(item);
      const was = inputs.map((input) => input.dataset['was'] ?? '');
      const changed = inputs.some((input, index) => input.value !== was[index]);
      item.toggleAttribute('data-changed', changed);
      const words = item.querySelector<HTMLElement>('[data-said]');
      if (words !== null)
        words.textContent = daysSaid(
          lang,
          inputs.map((input) => input.value),
        );

      const at = inputs.find((input) => wrong.has(input.name as DayField));
      const why = at === undefined ? undefined : wrong.get(at.name as DayField);
      item.toggleAttribute('data-wrong', why !== undefined);
      for (const input of inputs) {
        if (input === at) input.setAttribute('aria-invalid', 'true');
        else input.removeAttribute('aria-invalid');
      }
      const fault = item.querySelector<HTMLElement>('[data-fault]');
      const use = item.querySelector<HTMLButtonElement>('[data-use]');
      if (fault !== null && use !== null) {
        fault.hidden = why === undefined;
        const sentence = fault.querySelector('span');
        const text = why === undefined ? '' : (says.faults[why.code] ?? '');
        if (sentence !== null && sentence.textContent !== text) sentence.textContent = text;
        use.hidden = why?.use === undefined;
        use.dataset['use'] = why?.use ?? '';
        use.dataset['useFor'] = at?.name ?? '';
        use.textContent =
          why?.use === undefined ? '' : filled(says.use, { day: daySaid(lang, why.use) });
      }
      const before = item.querySelector<HTMLElement>('[data-was-said]');
      if (before !== null) {
        const text = daysSaid(lang, was);
        before.hidden = !changed || text === '' || why !== undefined;
        before.textContent = filled(says.was, { was: text });
      }
    }
    if (unset !== null && more !== null) {
      unset.hidden = more.childElementCount === 0;
      if (line === undefined) unset.open = true;
    }
  };

  form.addEventListener('change', (event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'date') draw();
  });
  // An Undo of the form (./changes.ts) has put the fields back.
  form.addEventListener('season:undone', () => {
    draw();
  });
  form.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-use]') : null;
    if (!(button instanceof HTMLButtonElement)) return;
    const { use, useFor } = button.dataset;
    const input = form.querySelector<HTMLInputElement>(`input[name="${useFor ?? ''}"]`);
    if (input === null || use === undefined || use === '') return;
    input.value = use;
    input.focus();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });

  /** What is in hand: its fields, the days they had, and where it was taken. */
  let hand:
    | { item: HTMLElement; inputs: HTMLInputElement[]; had: string[]; day: string; ends: Ends }
    | undefined;
  const shareAt = (x: number): number => {
    const { left, width } = root.getBoundingClientRect();
    return width === 0 ? 0 : (x - left) / width;
  };
  const letGo = (keep: boolean): void => {
    if (hand === undefined) return;
    const { item, inputs, had } = hand;
    hand = undefined;
    item.removeAttribute('data-held');
    if (!keep) inputs.forEach((input, index) => (input.value = had[index] ?? ''));
    draw();
    const [first] = inputs;
    if (keep) first?.dispatchEvent(new Event('change', { bubbles: true }));
  };
  root.addEventListener('pointerdown', (event) => {
    const mark = event.target instanceof Element ? event.target.closest('[data-mark]') : null;
    const item = mark?.closest<HTMLElement>('[data-item]');
    if (!(mark instanceof HTMLElement) || item === null || item === undefined) return;
    if (event.button !== 0 || drawn === undefined) return;
    const all = daysOf(item).filter((input) => input.value !== '');
    const [first] = all;
    const last = all.at(-1);
    if (first === undefined || last === undefined) return;
    event.preventDefault();
    const { left, right, width } = mark.getBoundingClientRect();
    // An end of a period is taken within a finger's breadth of it; between the two the whole of it moves.
    const end = Math.min(14, width / 3);
    const inputs =
      first === last
        ? [first]
        : event.clientX - left <= end
          ? [first]
          : right - event.clientX <= end
            ? [last]
            : [first, last];
    const { first: from, last: to } = drawn;
    hand = {
      item,
      inputs,
      had: inputs.map((input) => input.value),
      day: dayAt({ first: from, last: to }, shareAt(event.clientX)),
      ends: { first: from, last: to },
    };
    item.setAttribute('data-held', '');
    mark.setPointerCapture(event.pointerId);
  });
  root.addEventListener('pointermove', (event) => {
    if (hand === undefined) return;
    const { inputs, had, ends } = hand;
    const day = dayAt(ends, shareAt(event.clientX));
    const moved = (numberOf(day) ?? 0) - (numberOf(hand.day) ?? 0);
    inputs.forEach((input, index) => {
      input.value = dayOf((numberOf(had[index]) ?? 0) + moved);
    });
    draw(ends);
  });
  root.addEventListener('pointerup', () => {
    letGo(true);
  });
  root.addEventListener('pointercancel', () => {
    letGo(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') letGo(false);
  });

  // The page as it came: what the server says under a date stays, so the dates are placed and not judged again.
  const refused = items()
    .filter((item) => item.hasAttribute('data-wrong'))
    .flatMap((item) => daysOf(item).map(({ name }) => name));
  place(lineOf(read(false), { today, wrong: new Set(refused) }));
  // The styles of the line across count from here on (./settings.css).
  box.setAttribute('data-drawn', '');
}
