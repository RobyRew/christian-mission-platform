/**
 * The bot check of a form that asks for the vendor's script at the first touch (BotCheck.astro, `at="touch"`), run
 * in the browser by the script of Write.astro.
 *
 * The first field that takes focus, or a send without one, loads the script, once for the page, and draws the
 * widget of that form alone: a widget in the form that is not shown would wait for a visitor who cannot see it. The
 * choice of the subject is not a touch, as it is what brings the other form in place. The widget is drawn with the
 * settings its element carries and calls the function `data-callback` names (send.ts), as one drawn with the page.
 * A script that did not arrive is asked for again at the next touch.
 */

/** The part of the vendor's interface used here. */
interface Vendor {
  render: (element: HTMLElement, settings: Readonly<Record<string, unknown>>) => unknown;
}

/** The global function the vendor's script calls once it can draw. */
const READY = 'botCheckLoaded';

const globals = window as unknown as Record<string, unknown>;

let vendor: Promise<Vendor> | undefined;

/** The vendor's interface, from the script at `address`. */
function load(address: string): Promise<Vendor> {
  vendor ??= new Promise<Vendor>((resolve, reject) => {
    globals[READY] = (): void => {
      resolve(globals['turnstile'] as Vendor);
    };
    const url = new URL(address);
    url.searchParams.set('render', 'explicit');
    url.searchParams.set('onload', READY);
    const script = document.createElement('script');
    script.src = url.href;
    script.async = true;
    script.addEventListener('error', () => {
      vendor = undefined;
      script.remove();
      reject(new Error('the bot check did not load'));
    });
    document.head.append(script);
  });
  return vendor;
}

/** Draws the bot check of `form` at its first touch. */
export function wakeBotCheck(form: HTMLFormElement): void {
  const widget = form.querySelector<HTMLElement>('[data-bot-check][data-script]');
  const address = widget?.dataset['script'];
  if (!widget || address === undefined) return;
  let awake = false;

  const wake = (): void => {
    if (awake) return;
    awake = true;
    const { sitekey, action, language, callback, responseFieldName, appearance } = widget.dataset;
    load(address)
      .then((drawn) => {
        drawn.render(widget, {
          sitekey,
          action,
          language,
          appearance,
          'response-field-name': responseFieldName,
          callback: (): void => {
            const ready = callback === undefined ? undefined : globals[callback];
            if (typeof ready === 'function') (ready as () => void)();
          },
        });
      })
      .catch(() => {
        awake = false;
      });
  };

  /** Whether `target` is a field of the form that is not the choice of its subject. */
  const touches = (target: EventTarget | null): boolean =>
    target instanceof HTMLElement &&
    form.contains(target) &&
    target.getAttribute('name') !== 'route';

  form.addEventListener('focusin', (event) => {
    if (touches(event.target)) wake();
  });
  form.addEventListener('submit', wake);
  // A form drawn again after a refusal has taken its focus before this runs.
  if (touches(document.activeElement)) wake();
}
