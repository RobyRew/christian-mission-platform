/**
 * A form that is sent only when the server is reached (docs/slices/P1-22.md, 3.13): the note of the evening, and the
 * press that opens the health of the team. No device keeps either of them, and a post that did not arrive had the page
 * replaced by the offline one, with what was typed in it. So the press asks first for a file of the app that says nothing
 * of anybody: a phone calls itself online as well where the signal comes and goes. Without an answer the page stays as it
 * is, and the line of the form says why.
 *
 * Without a script the form is posted like any other.
 */

/** What is asked for: public, small, and the same for everybody. */
export const ASKED = '/manifest.webmanifest';
const WAITS_MS = 8000;

/** Whether the server answers, whatever it answers. */
export async function reached(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    await fetch(ASKED, {
      method: 'HEAD',
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(WAITS_MS),
    });
    return true;
  } catch {
    return false;
  }
}

/** The form, as far as this asks of one: `submit` posts it and raises no second event. */
type Sent = Pick<HTMLFormElement, 'submit'> & {
  addEventListener: (type: 'submit', work: (event: Pick<Event, 'preventDefault'>) => void) => void;
};

/** Holds the posts of `form` until the server answers; `said` is the line that says otherwise, with its words. */
export function sendWithSignal(
  form: Sent,
  said: { textContent: string | null; dataset: DOMStringMap },
  ask: () => Promise<boolean> = reached,
): void {
  let asking = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (asking) return;
    asking = true;
    said.textContent = '';
    void ask().then((there) => {
      asking = false;
      if (there) form.submit();
      else said.textContent = said.dataset['offline'] ?? '';
    });
  });
}

/** The same for the form of the part `name` of the page (`data-ld-part`), where the page has it. */
export function startSignal(name: string): void {
  const part = document.querySelector<HTMLElement>(`[data-ld-part="${name}"]`);
  const form = part?.querySelector('form');
  const said = part?.querySelector<HTMLElement>('[data-ld-said]');
  if (form && said) sendWithSignal(form, said);
}
