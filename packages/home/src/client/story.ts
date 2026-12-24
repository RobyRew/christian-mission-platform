/// <reference lib="dom" />
/**
 * The story's motion in the browser (docs/slices/P1-06.md, decisions 11 and 12; 05 §3). For each element
 * that `components/HomeStory.astro` marks `data-story`:
 *
 * - From 48 rem, with motion allowed, when every scene fits the viewport below the bar and the root font
 *   size is not enlarged above 125%: the first scenes (`SCENE.most`) are pinned, half a viewport of scroll each
 *   (`SCENE.pin`), the next taking its place over the middle 40% of that scroll (`SCENE.crossFade`): the
 *   photographs fade into one another, while the old words leave in the first half and the new ones come in
 *   during the second, since two headlines over each other cannot be read where the reader stops; a later scene stands under them, stacked (`data-story-rest`).
 *   Each frame stands still below the bar and its picture drifts inside it, `MOTION.drift` of the
 *   viewport's height in all, clipped by the frame and scaled just enough that the drift shows no edge
 *   (ruling 22; `pictureDrift`), so no frame slides under the bar. Only opacity and transform change. The checks run again on resize and when the media queries change; a failed check
 *   takes the pins down and leaves the stacked form the server drew.
 * - GSAP and ScrollTrigger are loaded by a dynamic `import()` only for a story that pins, after the `load`
 *   event, when the browser is idle or the story comes within one viewport, whichever is first. A phone,
 *   a visitor who asked for less motion and enlarged text load no GSAP.
 * - With reduced motion, from 48 rem: each scene still below the screen is hidden just before it is
 *   observed and fades in over `--mp-duration-hero` (300 ms in that mode) from its first pixel on screen;
 *   every scene still waiting is shown before the page prints. A page without script shows every scene.
 */
import { MOTION, REDUCED_MOTION_QUERY, SCENE } from '@platform/ui/motion';
// Types only: the library itself is loaded by the dynamic import below, never with the page.
import type { gsap } from 'gsap';
import type { ScrollTrigger } from 'gsap/ScrollTrigger';

/** The breakpoint from which the story is stacked and may pin (`md` of the theme). */
const WIDE_QUERY = '(min-width: 48rem)';

/** The largest root font size, as a share of the browser's default of 16, at which scenes still pin. */
const ROOT_FONT_MAX = 1.25;
const DEFAULT_ROOT_FONT = 16;

/** How long a resize settles before the checks run again, in milliseconds. */
const RESIZE_SETTLE = 200;

interface Library {
  gsap: typeof gsap;
  ScrollTrigger: typeof ScrollTrigger;
}

let library: Promise<Library> | undefined;

/** GSAP with ScrollTrigger registered, loaded once, at the first story that pins. */
function loadLibrary(): Promise<Library> {
  library ??= Promise.all([import('gsap'), import('gsap/ScrollTrigger')]).then(([core, plugin]) => {
    core.gsap.registerPlugin(plugin.ScrollTrigger);
    return { gsap: core.gsap, ScrollTrigger: plugin.ScrollTrigger };
  });
  return library;
}

/**
 * The drift of a pinned scene's picture inside its still frame: `travel` pixels below its rest at the start
 * of the pin to as many above at its end, `MOTION.drift` of the viewport's height in all, and the `scale`,
 * about the picture's centre, that keeps its edges past the frame's at either end of that travel. The
 * scale reaches one pixel past the travel on each side, so a rounding of the layout shows no seam; a frame
 * with no height is left unscaled.
 */
export function pictureDrift(
  viewportHeight: number,
  frameHeight: number,
): { travel: number; scale: number } {
  const travel = (viewportHeight * MOTION.drift) / 2;
  const scale = frameHeight > 0 ? 1 + (2 * (travel + 1)) / frameHeight : 1;
  return { travel, scale };
}

/** The height of the site's sticky bar, which a pinned scene sits below. */
function barHeight(): number {
  return document.querySelector('[data-site-bar]')?.getBoundingClientRect().height ?? 0;
}

/** Whether the visitor enlarged the text above the share the pins allow. */
function textEnlarged(): boolean {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > DEFAULT_ROOT_FONT * ROOT_FONT_MAX;
}

/** A story and its pins, made and taken down as the checks decide. */
class Story {
  readonly #root: HTMLElement;
  readonly #track: HTMLElement | null;
  readonly #scenes: HTMLElement[];
  #revert: (() => void) | undefined;
  #building = false;

  constructor(root: HTMLElement) {
    this.#root = root;
    this.#track = root.querySelector<HTMLElement>('[data-story-track]');
    this.#scenes = [...root.querySelectorAll<HTMLElement>('[data-story-scene]')];
  }

  /** Whether every scene's content fits the viewport below the bar, measured as it is laid out now. */
  fits(): boolean {
    const room = window.innerHeight - barHeight();
    return this.pinning.every((scene) => scene.getBoundingClientRect().height <= room);
  }

  /** The scenes the story pins: its first ones, at most `SCENE.most`. */
  get pinning(): HTMLElement[] {
    return this.#scenes.slice(0, SCENE.most);
  }

  /** Whether the story has more than one scene, the least a cross-fade needs. */
  get pinnable(): boolean {
    return this.#track !== null && this.#scenes.length > 1;
  }

  get pinned(): boolean {
    return this.#revert !== undefined;
  }

  get root(): HTMLElement {
    return this.#root;
  }

  async pin(): Promise<void> {
    const track = this.#track;
    if (this.pinned || this.#building || track === null) return;
    this.#building = true;
    try {
      const { gsap, ScrollTrigger } = await loadLibrary();
      const scenes = this.pinning;
      this.#root.setAttribute('data-story-pinned', '');
      for (const scene of this.#scenes.slice(SCENE.most)) scene.setAttribute('data-story-rest', '');
      const context = gsap.context(() => {
        const timeline = gsap.timeline({
          defaults: { ease: 'none' },
          scrollTrigger: {
            trigger: track,
            start: () => `top ${String(barHeight())}px`,
            end: () => `+=${String(scenes.length * SCENE.pin * window.innerHeight)}`,
            pin: true,
            scrub: true,
            invalidateOnRefresh: true,
          },
        });
        const [from, to] = SCENE.crossFade;
        const half = (to - from) / 2;
        const part = (scene: HTMLElement | undefined, name: string): HTMLElement | null =>
          scene?.querySelector<HTMLElement>(`[${name}]`) ?? null;
        scenes.forEach((scene, index) => {
          if (index === 0) return;
          const previous = scenes[index - 1];
          const at = index - 1 + from;
          for (const [name, duration, wait] of [
            ['data-story-media', to - from, 0],
            ['data-scene-words', half, half],
          ] as const) {
            const next = part(scene, name);
            const last = part(previous, name);
            if (next !== null)
              timeline.fromTo(next, { opacity: 0 }, { opacity: 1, duration }, at + wait);
            if (last !== null) timeline.to(last, { opacity: 0, duration }, at);
          }
        });
        // The last scene keeps its own share of scroll: the timeline lasts one unit per scene.
        timeline.set({}, {}, scenes.length);
        // The frame (`data-story-media`, which clips) stays where the pin holds it; only its picture moves.
        for (const scene of scenes) {
          const frame = scene.querySelector<HTMLElement>('[data-story-media]');
          if (frame === null) continue;
          const picture = frame.querySelector<HTMLElement>('img');
          if (picture === null) continue;
          const drift = (): { travel: number; scale: number } =>
            pictureDrift(window.innerHeight, frame.getBoundingClientRect().height);
          timeline.fromTo(
            picture,
            { y: () => drift().travel, scale: () => drift().scale },
            { y: () => -drift().travel, scale: () => drift().scale, duration: scenes.length },
            0,
          );
        }
      }, this.#root);
      this.#revert = () => {
        context.revert();
        this.#root.removeAttribute('data-story-pinned');
        for (const scene of this.#scenes) scene.removeAttribute('data-story-rest');
      };
      ScrollTrigger.refresh();
      // The pinned form lays the scenes on one another; a scene that no longer fits takes the pins down.
      if (!this.fits()) this.unpin();
    } finally {
      this.#building = false;
    }
  }

  unpin(): void {
    const revert = this.#revert;
    this.#revert = undefined;
    revert?.();
  }
}

/**
 * The reduced-motion form: each scene below the screen fades in as it enters. A scene is shown from its
 * first pixel on screen (threshold 0), so none waits hidden while part of it is in view; before the page is
 * printed every scene still waiting is shown, since a print scrolls nothing into view.
 */
function fadeIn(root: HTMLElement): void {
  if (!('IntersectionObserver' in window)) return;
  const waiting = new Set<Element>();
  const show = (scene: Element): void => {
    scene.setAttribute('data-story-fade', 'shown');
    waiting.delete(scene);
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        show(entry.target);
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0 },
  );
  for (const scene of root.querySelectorAll<HTMLElement>('[data-story-scene]')) {
    // A scene already on screen stays as drawn: nothing in view starts invisible.
    if (scene.getBoundingClientRect().top < window.innerHeight) continue;
    scene.setAttribute('data-story-fade', '');
    waiting.add(scene);
    observer.observe(scene);
  }
  if (waiting.size === 0) return;
  window.addEventListener(
    'beforeprint',
    () => {
      for (const scene of [...waiting]) show(scene);
      observer.disconnect();
    },
    { once: true },
  );
}

/**
 * Runs `start` once, after the `load` event, at the first of: the browser being idle, or one of `roots`
 * coming within one viewport of the screen.
 */
function whenReady(roots: readonly HTMLElement[], start: () => void): void {
  let started = false;
  let near: IntersectionObserver | undefined;
  const once = (): void => {
    if (started) return;
    started = true;
    near?.disconnect();
    start();
  };
  const afterLoad = (): void => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(once);
    else setTimeout(once, 1);
    if ('IntersectionObserver' in window) {
      near = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) once();
        },
        { rootMargin: '100% 0%' },
      );
      for (const root of roots) near.observe(root);
    }
  };
  if (document.readyState === 'complete') afterLoad();
  else window.addEventListener('load', afterLoad, { once: true });
}

/** Starts the motion of every story of the page. */
export function startStories(): void {
  const roots = [...document.querySelectorAll<HTMLElement>('[data-story]')];
  if (roots.length === 0) return;
  const reduced = window.matchMedia(REDUCED_MOTION_QUERY);
  const wide = window.matchMedia(WIDE_QUERY);

  if (reduced.matches) {
    if (wide.matches) roots.forEach(fadeIn);
    return;
  }

  const stories = roots.map((root) => new Story(root)).filter((story) => story.pinnable);
  const check = (): void => {
    const allowed = wide.matches && !reduced.matches && !textEnlarged();
    for (const story of stories) {
      if (!allowed) story.unpin();
      else if (!story.pinned && story.fits()) void story.pin();
      else if (story.pinned && !story.fits()) story.unpin();
    }
  };

  whenReady(
    stories.map((story) => story.root),
    () => {
      check();
      let settle: ReturnType<typeof setTimeout> | undefined;
      window.addEventListener('resize', () => {
        clearTimeout(settle);
        settle = setTimeout(check, RESIZE_SETTLE);
      });
      wide.addEventListener('change', check);
      reduced.addEventListener('change', check);
    },
  );
}
