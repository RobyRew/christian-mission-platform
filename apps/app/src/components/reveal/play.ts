/**
 * The morning by hand (docs/slices/P1-24.md, section 3). Without this script the button sends the form and the page comes
 * back open; with it the sun can be drawn up as well, with a finger, a mouse or the arrow keys, and the same form is
 * sent by the script, which puts the morning that comes back in the place of the page. Nothing of the team is known
 * before the answer: there is nothing here to read it from.
 */

/** From here on the words say that a little more is asked, and from here on the sun is let go upwards. */
const HIGHER = 0.4;
const ENOUGH = 0.92;
/** The whole of the morning, and until when its button is not seen (./reveal.css). */
const PLAYED_MS = 7600;
const UNSEEN_MS = 6900;

const lessMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The last way the sun was sent, so that one that has begun ends where the next begins. */
let sent = 0;

/** Moves the sun from where it stands to `to`, and says when it is there, or when it was sent another way. */
function moveTo(stage: HTMLElement, to: number, milliseconds: number): Promise<void> {
  const from = Number(stage.style.getPropertyValue('--rv-up')) || 0;
  sent += 1;
  const own = sent;
  if (lessMotion() || from === to) {
    raise(stage, to);
    return Promise.resolve();
  }
  return new Promise((done) => {
    const began = performance.now();
    const step = (now: number): void => {
      if (own !== sent) {
        done();
        return;
      }
      const share = Math.min(1, Math.max(0, (now - began) / milliseconds));
      raise(stage, from + (to - from) * (1 - (1 - share) ** 3));
      if (share < 1) requestAnimationFrame(step);
      else done();
    };
    requestAnimationFrame(step);
  });
}

function raise(stage: HTMLElement, up: number): void {
  stage.style.setProperty('--rv-up', up.toFixed(4));
  stage.classList.toggle('rv--higher', up > HIGHER);
}

/** A morning in the page: it ends by itself, or at a key or a tap, and then stands as its last picture. */
export function playMorning(stage: HTMLElement, ended?: () => void): void {
  const { ownerDocument: page } = stage;
  const began = Date.now();
  const end = (): void => {
    clearTimeout(timer);
    page.removeEventListener('keydown', end, true);
    page.removeEventListener('pointerdown', tapped, true);
    stage.classList.remove('rv--plays', 'rv--up');
    ended?.();
  };
  // A tap that ends it does not press the button that stood unseen under the finger.
  const tapped = (): void => {
    if (Date.now() - began < UNSEEN_MS && !lessMotion()) {
      const swallow = (event: Event): void => {
        event.preventDefault();
        event.stopPropagation();
      };
      page.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => {
        page.removeEventListener('click', swallow, true);
      }, 700);
    }
    end();
  };
  const timer = setTimeout(end, PLAYED_MS);
  page.addEventListener('keydown', end, true);
  page.addEventListener('pointerdown', tapped, true);
}

/** The address of the team's page, which a reload of a morning that has been played leads to. */
function stands(stage: HTMLElement): void {
  const meet = stage.querySelector<HTMLAnchorElement>('.rv-act a');
  if (meet !== null) history.replaceState(history.state, '', meet.href);
}

/** The page of a morning, as the server sent it. */
export function startMorning(document: Document): void {
  for (const stage of document.querySelectorAll<HTMLElement>('.pn-page > .rv--plays')) {
    playMorning(stage, () => {
      stands(stage);
    });
  }
  const again = document.querySelector<HTMLAnchorElement>('[data-rv-again]');
  const kept = document.querySelector<HTMLTemplateElement>('template[data-rv-morning]');
  if (again === null || kept === null) return;
  again.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const sheet = document.createElement('dialog');
    sheet.className = 'rv-sheet';
    sheet.setAttribute('aria-label', again.textContent.trim());
    sheet.append(kept.content.cloneNode(true));
    // What Morning.astro brings with it: put into the page, a copy of a script is asked for and runs.
    for (const script of sheet.querySelectorAll('script')) script.remove();
    const stage = sheet.querySelector<HTMLElement>('.rv');
    if (stage === null) return;
    event.preventDefault();
    document.body.append(sheet);
    sheet.addEventListener('close', () => {
      sheet.remove();
      again.focus();
    });
    sheet.querySelector('.rv-act a')?.addEventListener('click', (press) => {
      press.preventDefault();
      sheet.close();
    });
    sheet.showModal();
    playMorning(stage);
  });
}

/** Puts the morning of the answer in the place of the page's stage; false when the answer is another page. */
function takeOver(stage: HTMLElement, text: string, address: string, risen: boolean): boolean {
  const { ownerDocument: page } = stage;
  const answer = new DOMParser().parseFromString(text, 'text/html');
  const next = answer.querySelector<HTMLElement>('.rv--day:not(.rv--hero)');
  if (next === null) return false;
  const morning = page.importNode(next, true);
  if (risen) morning.classList.add('rv--up');
  page.title = answer.title;
  history.replaceState(history.state, '', address);
  const heading = page.querySelector<HTMLElement>('.pn-title');
  const named = answer.querySelector('.pn-title');
  stage.replaceWith(morning);
  if (heading !== null && named !== null) {
    heading.textContent = named.textContent;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  playMorning(morning, () => {
    stands(morning);
  });
  return true;
}

/** What the form holds, sent as the browser would send it without a script. */
function fieldsOf(form: HTMLFormElement): URLSearchParams {
  const fields = new URLSearchParams();
  new FormData(form).forEach((value, name) => {
    if (typeof value === 'string') fields.append(name, value);
  });
  return fields;
}

/** The sun at the horizon. */
export function startReady(document: Document): void {
  const stage = document.querySelector<HTMLElement>('.rv--ready');
  const form = stage?.querySelector<HTMLFormElement>('[data-rv-form]');
  const reach = stage?.querySelector<HTMLElement>('[data-rv-reach]');
  const range = stage?.querySelector<HTMLInputElement>('[data-rv-range]');
  const sun = stage?.querySelector<HTMLElement>('.rv-sun');
  const goal = stage?.querySelector<HTMLElement>('.rv-goal');
  if (!stage || !form || !reach || !range || !sun || !goal) return;
  const failed = stage.querySelector<HTMLElement>('[data-rv-failed]');
  let busy = false;

  reach.hidden = false;
  for (const words of stage.querySelectorAll<HTMLElement>('[data-rv-hand]')) words.hidden = false;
  for (const words of stage.querySelectorAll<HTMLElement>('[data-rv-button]')) words.hidden = true;

  const back = (): void => {
    range.value = '0';
    void moveTo(stage, 0, 420);
  };
  const open = (): void => {
    if (!busy) form.requestSubmit();
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    if (failed !== null) failed.textContent = '';
    stage.setAttribute('aria-busy', 'true');
    void (async () => {
      try {
        const [answer] = await Promise.all([
          fetch(form.action, {
            method: 'POST',
            body: fieldsOf(form),
            credentials: 'same-origin',
          }),
          moveTo(stage, 1, 900),
        ]);
        // The session ended while the page stood open: asked for again, the page leads to the sign-in and back.
        if (answer.status === 401) {
          document.location.reload();
          return;
        }
        if (!answer.ok) throw new Error(String(answer.status));
        // Not open after all: the page the server leads to.
        if (!takeOver(stage, await answer.text(), answer.url, true)) {
          document.location.assign(answer.url);
        }
      } catch {
        busy = false;
        stage.removeAttribute('aria-busy');
        if (failed !== null) failed.textContent = failed.dataset['words'] ?? '';
        back();
      }
    })();
  });

  range.addEventListener('input', () => {
    if (busy) return;
    const up = Number(range.value) / 100;
    void moveTo(stage, up, 180);
    if (up >= 1) open();
  });

  // The sun goes with the finger, as far as the ring: what is measured is the way between the two on this screen.
  let held: { pointer: number; from: number; way: number } | undefined;
  const middle = (element: HTMLElement): number => {
    const { top, height } = element.getBoundingClientRect();
    return top + height / 2;
  };
  const upOf = (y: number): number =>
    held === undefined ? 0 : Math.min(1, Math.max(0, (held.from - y) / held.way));
  reach.addEventListener('pointerdown', (event) => {
    if (busy || !event.isPrimary || event.button !== 0) return;
    const way = middle(sun) - middle(goal);
    if (way < 1) return;
    // The finger has it now: a sun that is still sinking stops.
    sent += 1;
    held = { pointer: event.pointerId, from: event.clientY, way };
    reach.setPointerCapture(event.pointerId);
    stage.classList.add('rv--held');
  });
  reach.addEventListener('pointermove', (event) => {
    if (held?.pointer !== event.pointerId) return;
    raise(stage, upOf(event.clientY));
  });
  const letGo = (event: PointerEvent): void => {
    if (held?.pointer !== event.pointerId) return;
    const up = event.type === 'pointerup' ? upOf(event.clientY) : 0;
    held = undefined;
    stage.classList.remove('rv--held');
    if (up >= ENOUGH) open();
    else back();
  };
  reach.addEventListener('pointerup', letGo);
  reach.addEventListener('pointercancel', letGo);
}
