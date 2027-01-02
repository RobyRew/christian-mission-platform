/**
 * The posts that wait for a signal (src/components/leader/signal.ts; docs/slices/P1-22.md, 3.13): the note of the evening
 * and the press that opens the health of the team. Without an answer from the server nothing is posted, the page stays
 * and its line says why.
 */
import { afterEach, describe, expect, test, vi } from 'vitest';

import { ASKED, reached, sendWithSignal } from '../src/components/leader/signal.ts';
import { ROUTES } from '../src/routes.ts';

const WORDS = 'No signal now.';

/** A form with its line, and a press on its button. */
function form(ask: () => Promise<boolean>) {
  let pressed: (event: { preventDefault: () => void }) => void = () => undefined;
  const submit = vi.fn();
  const said = { textContent: '' as string | null, dataset: { offline: WORDS } };
  sendWithSignal({ submit, addEventListener: (_, work) => (pressed = work) }, said, ask);
  const press = async () => {
    const preventDefault = vi.fn();
    pressed({ preventDefault });
    await Promise.resolve();
    return preventDefault;
  };
  return { submit, said, press };
}

describe('a form that waits for a signal', () => {
  test('is posted once the server answers, and says nothing', async () => {
    const { submit, said, press } = form(() => Promise.resolve(true));
    expect(await press()).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledOnce();
    expect(said.textContent).toBe('');
  });

  test('is not posted without one: it says so, and a later press tries again', async () => {
    let there = false;
    const { submit, said, press } = form(() => Promise.resolve(there));
    await press();
    expect(submit).not.toHaveBeenCalled();
    expect(said.textContent).toBe(WORDS);
    there = true;
    await press();
    expect(submit).toHaveBeenCalledOnce();
    expect(said.textContent).toBe('');
  });

  test('pressed twice while it asks, it is posted once', async () => {
    let answer: (there: boolean) => void = () => undefined;
    const ask = vi.fn(() => new Promise<boolean>((done) => (answer = done)));
    const { submit, press } = form(ask);
    await press();
    await press();
    answer(true);
    await Promise.resolve();
    expect(ask).toHaveBeenCalledOnce();
    expect(submit).toHaveBeenCalledOnce();
  });
});

describe('whether the server is reached', () => {
  afterEach(() => vi.unstubAllGlobals());

  const at = (onLine: boolean, answer: () => Promise<unknown>) => {
    const asked = vi.fn(answer);
    vi.stubGlobal('navigator', { onLine });
    vi.stubGlobal('fetch', asked);
    return asked;
  };

  test('any answer is one, and a phone that calls itself online without one is not', async () => {
    const asked = at(true, () => Promise.resolve({ ok: false }));
    expect(await reached()).toBe(true);
    // It says nothing of whoever asks: neither who they are nor what is sent.
    expect(asked).toHaveBeenCalledWith(
      ASKED,
      expect.objectContaining({ method: 'HEAD', credentials: 'omit', cache: 'no-store' }),
    );
    at(true, () => Promise.reject(new TypeError('Failed to fetch')));
    expect(await reached()).toBe(false);
    const none = at(false, () => Promise.resolve({ ok: true }));
    expect(await reached()).toBe(false);
    expect(none).not.toHaveBeenCalled();
  });

  test('what it asks for is open to everybody', () => {
    expect(ROUTES[ASKED]?.methods.GET).toEqual(ROUTES['/healthz']?.methods.GET);
  });
});
