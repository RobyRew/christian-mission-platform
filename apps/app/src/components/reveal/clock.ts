/**
 * Keeps the number of the countdown moving (docs/slices/P1-24.md, section 3) and asks the server once its hour has come.
 * The number is counted from the server's clock and what has gone by since the page came, so a phone whose clock is
 * wrong counts the same. Nothing opens here: the page is asked for again and drawn when the server says another state.
 */
import { askAfter, leftOf, staysFor } from './countdown.ts';
import type { UnitWords } from './words.ts';

/** The longest a timer is set for; a browser cuts a longer one to nothing. */
const LONGEST_MS = 3_600_000;

/** What a page says of the door: its state, and the hour it shows. */
function doorOf(root: ParentNode): string | undefined {
  const stage = root.querySelector<HTMLElement>('[data-rv-state]');
  if (stage === null) return undefined;
  const opens = root.querySelector<HTMLElement>('[data-rv-clock]')?.dataset['opens'] ?? '';
  return `${stage.dataset['rvState'] ?? ''} ${opens}`;
}

/** Whether the server's answer for this address says another door than the page does. */
async function changed(document: Document): Promise<boolean> {
  try {
    const answer = await fetch(document.location.href, {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!answer.ok) return false;
    // A session that has ended leads to the sign-in, which is another page: the person is led there too.
    const page = new DOMParser().parseFromString(await answer.text(), 'text/html');
    return doorOf(page) !== doorOf(document);
  } catch {
    return false;
  }
}

export function startClock(document: Document): void {
  const clock = document.querySelector<HTMLElement>('[data-rv-clock]');
  const number = clock?.querySelector('b');
  const word = clock?.querySelector('span');
  if (!clock || !number || !word) return;
  const opens = Number(clock.dataset['opens']);
  const now = Number(clock.dataset['now']);
  const words = JSON.parse(clock.dataset['words'] ?? '{}') as UnitWords;
  if (!Number.isFinite(opens) || !Number.isFinite(now)) return;
  const rules = new Intl.PluralRules(document.documentElement.lang);
  const came = Date.now();
  const left = (): number => opens - now - (Date.now() - came);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  let last = 0;

  const ask = async (): Promise<void> => {
    asked += 1;
    last = Date.now();
    if (await changed(document)) {
      document.location.reload();
      return;
    }
    later();
  };
  const later = (): void => {
    clearTimeout(timer);
    const wait = askAfter(asked, Math.random());
    if (wait !== undefined) timer = setTimeout(() => void ask(), wait);
  };
  const tick = (): void => {
    clearTimeout(timer);
    const remains = left();
    const said = leftOf(remains);
    if (said === undefined) {
      clock.hidden = true;
      later();
      return;
    }
    // A phone whose clock was set back while the page stood open has time left again.
    clock.hidden = false;
    number.textContent = String(said.count);
    word.textContent =
      words[said.unit][rules.select(said.count)] ?? words[said.unit]['other'] ?? '';
    timer = setTimeout(tick, Math.min(LONGEST_MS, staysFor(remains)));
  };
  tick();

  // A phone taken out of a pocket: its timers slept. The number is counted anew, and past the hour it asks again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (left() > 0) {
      tick();
      return;
    }
    // The number it stood at when it fell asleep is of a time that is gone.
    clock.hidden = true;
    if (Date.now() - last > 30_000) {
      asked = 0;
      later();
    }
  });
}
