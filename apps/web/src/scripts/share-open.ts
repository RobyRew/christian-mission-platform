/**
 * Opens the Share popup from its link (docs/slices/P1-21.md, "The popup").
 *
 * The page holds the link and an empty sheet. The panel (src/pages/share/panel.astro), its style sheet and its script
 * are asked for once, after the page has loaded and when the link is within a screen of the visitor: together they are
 * near 40 KB before compression, which stood in front of the home page's first picture while they came with it. The link stays a link to
 * `/share` where the browser has no dialog, with a modifier key, and when the panel does not come.
 */

export {};

/** How long a press waits for a panel that is not there yet, before it is followed to the page `/share`. */
const PANEL_WITHIN = 4_000;

/** The style sheet of the panel, once the browser has it: a panel without it would be drawn bare. */
function styled(sheet: HTMLLinkElement | null): Promise<unknown> {
  if (!sheet || sheet.sheet) return Promise.resolve();
  return new Promise((resolve, reject) => {
    sheet.addEventListener('load', resolve, { once: true });
    sheet.addEventListener('error', reject, { once: true });
  });
}

async function fill(dialog: HTMLDialogElement, address: string): Promise<() => void> {
  const [{ start }, answer] = await Promise.all([import('./share.ts'), fetch(address)]);
  if (!answer.ok) throw new Error(String(answer.status));
  const drawn = new DOMParser().parseFromString(await answer.text(), 'text/html');
  const panel = drawn.querySelector<HTMLElement>('[data-share]');
  if (!panel) throw new Error('no panel');
  const sheet = panel.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');
  dialog.querySelector('.rw-sheet__body')?.replaceChildren(panel);
  await styled(sheet);
  return start(panel);
}

const opener = document.querySelector<HTMLAnchorElement>('[data-share-open]');
const dialog = document.querySelector<HTMLDialogElement>('#share-sheet');
const address = opener?.dataset['shareOpen'];

if (opener && dialog && address && typeof dialog.showModal === 'function') {
  let filled: Promise<() => void> | undefined;
  const ready = (): Promise<() => void> => {
    filled ??= fill(dialog, address).catch((failure: unknown) => {
      // The next press asks again.
      filled = undefined;
      throw failure;
    });
    return filled;
  };

  const near = new IntersectionObserver(
    (seen) => {
      if (!seen.some((entry) => entry.isIntersecting)) return;
      near.disconnect();
      ready().catch(() => undefined);
    },
    { rootMargin: '100%' },
  );
  const watch = (): void => {
    near.observe(opener);
  };
  if (document.readyState === 'complete') watch();
  else window.addEventListener('load', watch, { once: true });

  const open = async (): Promise<void> => {
    try {
      const begin = await Promise.race([
        ready(),
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => {
            reject(new Error('late'));
          }, PANEL_WITHIN);
        }),
      ]);
      if (dialog.open) return;
      begin();
      dialog.classList.remove('is-closing');
      dialog.showModal();
    } catch {
      window.location.assign(opener.href);
    }
  };

  opener.addEventListener('click', (event) => {
    // A new tab, a new window and a download stay the browser's.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void open();
  });
  // A browser that does not give a link the focus when it is pressed has nothing to give it back to.
  dialog.addEventListener('close', () => {
    opener.focus();
  });
}
