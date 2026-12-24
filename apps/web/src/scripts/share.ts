/**
 * What the Share panel does in a browser (docs/slices/P1-21.md, "The popup"): follows the choices, and shares, copies
 * or downloads. The popup asks for it with its panel (src/scripts/share-open.ts); the page `/share` runs it on the
 * choice it was drawn with.
 *
 * What the filled button does is decided once, when the popup opens: a phone (a device pointed at with a finger)
 * whose browser can share gives the link or the picture to the phone's own share sheet; anywhere else the link
 * is copied and the picture downloaded. A computer copies even where its browser has a share sheet, which is not
 * known to lead to the networks.
 */
import { PICTURE_FORMATS, type PictureFormat } from '@platform/season/pictures/formats';

import type { ShareData } from '../share.ts';
import { type Network, networkAddress } from '../share-networks.ts';

/** How long a picture may take before the popup goes back to the link, and how long "Copied" stands. */
const LOAD_WITHIN = 15_000;
const COPIED_FOR = 2_000;

type Act = 'share' | 'copy' | 'download';

interface Choice {
  format: PictureFormat;
  style: string;
  language: keyof ShareData['links'];
}

const off = (element: Element | null | undefined, hidden: boolean): void => {
  element?.toggleAttribute('data-off', hidden);
};

/** The image at `src`, once the browser has it whole. */
async function load(src: string): Promise<void> {
  const image = new Image();
  image.src = src;
  await image.decode();
}

/** Starts `panel`; what it gives back is called each time the popup opens, and does nothing on the page. */
export function start(panel: HTMLElement): () => void {
  const one = (name: string): HTMLElement | null =>
    panel.querySelector<HTMLElement>(`[data-share-${name}]`);
  const all = <T extends HTMLElement>(name: string): T[] => [
    ...panel.querySelectorAll<T>(`[data-share-${name}]`),
  ];
  const data = JSON.parse(panel.dataset['share'] ?? '{}') as ShareData;
  const popup = panel.dataset['shareAt'] === 'popup';
  const link = panel.querySelector<HTMLAnchorElement>('[data-share-file]');
  const drawn = link?.querySelector('img');
  const status = one('status');
  const field = one('field');

  /** What the device's own share sheet takes from this page. */
  let takes = { link: false, file: false };
  /** The choice the panel shows, and the count of choices: a picture that comes late belongs to an older one. */
  let choice: Choice;
  let turn = 0;
  let file: File | undefined;
  let sharing = false;

  const radio = (name: string, value?: string): HTMLInputElement | null =>
    panel.querySelector(
      `input[name="share-${name}"]${value === undefined ? ':checked' : `[value="${value}"]`}`,
    );

  const read = (): Choice => {
    if (!popup) {
      const { shareFormat, shareStyle, shareLanguage } = panel.dataset;
      return { format: shareFormat, style: shareStyle, language: shareLanguage } as Choice;
    }
    const format = (radio('format')?.value ?? 'link') as PictureFormat;
    const styles: readonly string[] = data.styles[format] ?? [];
    // While a set is being drawn a format may lack a style: it takes its first, and the others are not drawn.
    if (styles.length > 0) {
      for (const input of panel.querySelectorAll<HTMLInputElement>('input[name="share-style"]')) {
        input.closest('label')?.toggleAttribute('hidden', !styles.includes(input.value));
      }
      if (!styles.includes(radio('style')?.value ?? '')) {
        const first = radio('style', styles[0]);
        if (first) first.checked = true;
      }
    }
    return {
      format,
      style: radio('style')?.value ?? '',
      language: (radio('language')?.value ??
        one('card')?.dataset['shareCard']) as Choice['language'],
    };
  };

  const wait = (waiting: boolean): void => {
    for (const button of panel.querySelectorAll(
      '[data-share-main], [data-share-round="download"]',
    )) {
      if (waiting) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    }
  };

  /** Draws the card of the language, or the picture, in the place of what stood there. */
  const show = (): void => {
    const isLink = choice.format === 'link';
    if (link) link.hidden = isLink;
    for (const card of all('card')) {
      card.hidden = !isLink || card.dataset['shareCard'] !== choice.language;
    }
  };

  /** Says that a picture did not load, in the place of the line that says where the choice fits. */
  const noticed = (missing: boolean): void => {
    one('missed')?.toggleAttribute('hidden', !missing);
    one('lines')?.toggleAttribute('hidden', missing);
  };

  /** Back to the link, which needs no file; on the page the picture's own link and its download stay. */
  const missed = (): void => {
    if (!popup) {
      takes.file = false;
      actions();
      wait(false);
      return;
    }
    const first = radio('format', 'link');
    if (first) first.checked = true;
    follow();
    noticed(true);
    if (status) status.textContent = status.dataset['missed'] ?? '';
  };

  /** Which buttons are drawn: one filled, and round the others that do something else. */
  const actions = (): void => {
    const isLink = choice.format === 'link';
    const main: Act = (isLink ? takes.link : takes.file) ? 'share' : isLink ? 'copy' : 'download';
    for (const button of all('main')) button.hidden = button.dataset['shareMain'] !== main;
    for (const button of all('round')) {
      const act = button.dataset['shareRound'];
      button.hidden = act === main || (act === 'download' && isLink);
    }
    off(one('styles'), isLink);
    const networks = one('networks');
    off(networks, !isLink || takes.link);
    // On the page nothing changes any more, so what is not drawn leaves no room.
    if (networks && !popup) networks.hidden = networks.hasAttribute('data-off');
    const hold = one('hold');
    off(hold, isLink);
    if (hold) hold.hidden = takes.file;
  };

  /** Fetches the picture of the choice, its file too where files are shared, and draws it once it is there. */
  const picture = async (): Promise<void> => {
    const { format, style, language } = choice;
    const mine = turn;
    const src = `/files/${data.files[`${format}/${style}/${language}`] ?? ''}`;
    const name = `${data.slug}-${format}-${language}.jpg`;
    wait(true);
    let late: ReturnType<typeof setTimeout> | undefined;
    try {
      const [, sent] = await Promise.race([
        Promise.all([
          load(src),
          takes.file
            ? fetch(src).then(async (answer) => {
                if (!answer.ok) throw new Error(String(answer.status));
                return new File([await answer.blob()], name, { type: 'image/jpeg' });
              })
            : undefined,
        ]),
        new Promise<never>((_resolve, reject) => {
          late = setTimeout(() => {
            reject(new Error('late'));
          }, LOAD_WITHIN);
        }),
      ]);
      if (mine !== turn) return;
      file = sent;
      if (link && drawn && popup) {
        drawn.width = PICTURE_FORMATS[format].width;
        drawn.height = PICTURE_FORMATS[format].height;
        drawn.src = src;
        drawn.alt = data.alts[`${format}/${language}`] ?? '';
        link.href = src;
        link.lang = language;
        for (const anchor of panel.querySelectorAll<HTMLAnchorElement>('a[download]')) {
          anchor.href = src;
          anchor.download = name;
        }
      }
      show();
      wait(false);
    } catch {
      if (mine === turn) missed();
    } finally {
      clearTimeout(late);
    }
  };

  const card = async (): Promise<void> => {
    const mine = turn;
    const image = panel.querySelector<HTMLImageElement>(
      `[data-share-card="${choice.language}"] img[data-src]`,
    );
    const src = image?.dataset['src'];
    if (image && src !== undefined) {
      image.src = src;
      delete image.dataset['src'];
      // The card waits for its picture for a moment, not for good: the words and the address need none.
      await Promise.race([
        image.decode().catch(() => undefined),
        new Promise((go) => setTimeout(go, 800)),
      ]);
    }
    if (mine === turn) show();
  };

  /** Follows the choice: the words and the buttons at once, the picture when it has come. */
  function follow(): void {
    choice = read();
    turn += 1;
    file = undefined;
    for (const line of all('fits')) off(line, line.dataset['shareFits'] !== choice.format);
    noticed(false);
    if (status) status.textContent = '';
    const target = data.links[choice.language];
    if (target) {
      for (const anchor of all<HTMLAnchorElement>('network')) {
        const network = anchor.dataset['shareNetwork'] as Network;
        anchor.href = networkAddress(network, target.name, target.address);
      }
      const input = field?.querySelector('input');
      if (input) input.value = target.address;
    }
    if (field && popup) field.hidden = true;
    actions();
    if (choice.format !== 'link') void picture();
    else {
      wait(false);
      void card();
    }
  }

  let copied: ReturnType<typeof setTimeout> | undefined;
  const copy = async (): Promise<void> => {
    const address = data.links[choice.language]?.address ?? '';
    try {
      await navigator.clipboard.writeText(address);
    } catch {
      // No clipboard, or it refused: the address stands in its field, selected, for the person to copy.
      if (field) field.hidden = false;
      const input = field?.querySelector('input');
      input?.focus();
      input?.select();
      return;
    }
    panel.setAttribute('data-copied', '');
    if (status) status.textContent = status.dataset['copied'] ?? '';
    clearTimeout(copied);
    copied = setTimeout(() => {
      panel.removeAttribute('data-copied');
      if (status) status.textContent = '';
    }, COPIED_FOR);
  };

  const share = async (): Promise<void> => {
    if (sharing) return;
    const target = data.links[choice.language];
    sharing = true;
    try {
      // A picture goes without words or an address: an iPhone drops the picture when a text comes with it.
      await navigator.share(
        file === undefined
          ? { title: target?.name ?? '', url: target?.address ?? '' }
          : { files: [file], title: '' },
      );
    } catch (refusal) {
      if (refusal instanceof DOMException && refusal.name === 'AbortError') return;
      if (choice.format === 'link') await copy();
      else panel.querySelector<HTMLAnchorElement>('a[data-share-main="download"]')?.click();
    } finally {
      sharing = false;
    }
  };

  panel.addEventListener('click', (event) => {
    const button =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-share-main], [data-share-round]')
        : null;
    if (!button) return;
    if (button.getAttribute('aria-disabled') === 'true') {
      event.preventDefault();
      return;
    }
    const act = button.dataset['shareMain'] ?? button.dataset['shareRound'];
    if (act === 'copy') void copy();
    else if (act === 'share') void share();
  });

  const taken = (): typeof takes => {
    const test = new File([new Uint8Array(1)], 'a.jpg', { type: 'image/jpeg' });
    const link = matchMedia('(pointer: coarse)').matches && 'share' in navigator;
    return { link, file: link && 'canShare' in navigator && navigator.canShare({ files: [test] }) };
  };

  if (!popup) {
    takes = taken();
    choice = read();
    actions();
    if (choice.format !== 'link' && takes.file) void picture();
    return () => undefined;
  }

  panel.addEventListener('change', follow);

  return () => {
    takes = taken();
    for (const swatch of panel.querySelectorAll<HTMLImageElement>('.share-swatch img[data-src]')) {
      swatch.src = swatch.dataset['src'] ?? '';
      delete swatch.dataset['src'];
    }
    follow();
  };
}
