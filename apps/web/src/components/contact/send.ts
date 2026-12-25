/**
 * The send of a form that carries the bot check (docs/slices/P1-09.md, decision 11), run in the browser by
 * the script of the two forms (Write.astro) and of the newsletter's (NewsletterForm.astro).
 *
 * - A send before the widget has put its token in the form is held, and goes when the widget calls the
 *   function its element names (`data-callback`), which this defines. A send held longer than
 *   `TOKEN_WAIT_MS` goes without a token, and the server answers it with the form, what was typed and a
 *   sentence (decision 8, step 8), rather than leave the visitor waiting on a widget that never answers.
 * - The send button is disabled and marked busy while a post is in flight (04 §3), so a second press
 *   sends nothing; a page shown again from the browser's history gets its button back.
 */

/** How long a held send waits for the widget's token, in milliseconds. */
export const TOKEN_WAIT_MS = 15_000;

/** The field the widget writes its token in when its element names none. */
const DEFAULT_RESPONSE_FIELD = 'cf-turnstile-response';

/** Holds the send of `form` until its bot check has given a token, and marks the button while it posts. */
export function holdSend(form: HTMLFormElement): void {
  const widget = form.querySelector<HTMLElement>('[data-bot-check]');
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const callback = widget?.dataset['callback'];
  if (!widget || !button || callback === undefined || callback === '') return;
  const responseField = widget.dataset['responseFieldName'] ?? DEFAULT_RESPONSE_FIELD;

  let held = false;
  let sent = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** The widget's token, or empty while it has given none. */
  const token = (): string => {
    const field = form.elements.namedItem(responseField);
    return field instanceof HTMLInputElement ? field.value : '';
  };

  const busy = (on: boolean): void => {
    button.disabled = on;
    if (on) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
  };

  /** Sends a held post. `submit()` fires no submit event, so the handler below does not hold it again. */
  const send = (): void => {
    if (sent) return;
    sent = true;
    held = false;
    clearTimeout(timer);
    busy(true);
    form.submit();
  };

  (window as unknown as Record<string, unknown>)[callback] = (): void => {
    if (held) send();
  };

  form.addEventListener('submit', (event) => {
    if (sent) {
      event.preventDefault();
      return;
    }
    if (token() !== '') {
      sent = true;
      busy(true);
      return;
    }
    event.preventDefault();
    if (held) return;
    held = true;
    busy(true);
    timer = setTimeout(send, TOKEN_WAIT_MS);
  });

  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    sent = false;
    held = false;
    clearTimeout(timer);
    busy(false);
  });
}
