/**
 * The script of AddPictures.astro: several pictures go up one after the other, each in a post of its own, so that one
 * that is refused stops no other and each says for itself where it is. The form beside it does the same in one post
 * where no script runs.
 */
import { wordsOn } from '../panel/said.ts';

/** What the line of a picture may say. */
export type Going = 'waiting' | 'going' | 'added' | 'type' | 'large' | 'many' | 'failed';
export type AddingWords = Record<Going, string>;

/** What came of a post: the address of the picture that was added, or why it was not. */
export type Came =
  { state: 'added'; at: string } | { state: Exclude<Going, 'waiting' | 'going' | 'added'> };

/** What an answer of the upload means: its status, and for one it took or refused by name its JSON. */
export function cameOf(status: number, body: unknown): Came {
  const { at, error } = (body ?? {}) as { at?: unknown; error?: unknown };
  if (status === 201 && typeof at === 'string') return { state: 'added', at };
  if (status === 413) return { state: 'large' };
  if (status === 429) return { state: 'many' };
  return { state: status === 415 || error === 'type' ? 'type' : 'failed' };
}

/**
 * Sends each of `files` in turn and tells what becomes of it; those put behind them while they go up have their turn
 * too. Once the limit of uploads is reached the others are not sent: each would be refused too, and would count against
 * the next ones.
 */
export async function inTurn<F>(
  files: readonly F[],
  send: (file: F) => Promise<Came>,
  tell: (index: number, state: Going) => void,
): Promise<string[]> {
  const added: string[] = [];
  let full = false;
  for (const [index, file] of files.entries()) {
    if (full) {
      tell(index, 'many');
      continue;
    }
    tell(index, 'going');
    const came = await send(file).catch((): Came => ({ state: 'failed' }));
    tell(index, came.state);
    if (came.state === 'added') added.push(came.at);
    full = came.state === 'many';
  }
  return added;
}

async function post(action: string, file: File): Promise<Came> {
  const body = new FormData();
  body.append('file', file);
  const answer = await fetch(action, {
    method: 'POST',
    headers: { Accept: 'application/json' },
    body,
  });
  const said: unknown = await answer.json().catch(() => undefined);
  return cameOf(answer.status, said);
}

/** Whether what is dragged over the page holds files. */
const holdsFiles = (event: DragEvent): boolean =>
  event.dataTransfer?.types.includes('Files') === true;

export function startAdding(document: Document): void {
  const form = document.querySelector<HTMLFormElement>('[data-add-pictures]');
  const input = form?.querySelector<HTMLInputElement>('input[type="file"]');
  const list = form?.querySelector<HTMLUListElement>('[data-add-list]');
  const after = form?.querySelector<HTMLAnchorElement>('[data-add-after]');
  const status = form?.querySelector<HTMLElement>('[data-add-said]');
  const send = form?.querySelector<HTMLElement>('[data-add-send]');
  if (!form || !input || !list || !after || !status || !send) return;
  const words = wordsOn(form) as AddingWords;
  const window = document.defaultView;
  /** What goes up now, each with its line: what is chosen or let go meanwhile is put behind it. */
  let queue: File[] = [];
  let lines: { line: HTMLLIElement; state: HTMLSpanElement }[] = [];
  // What is chosen goes up at once, so there is nothing to send.
  send.hidden = true;

  const leaving = (event: BeforeUnloadEvent): void => {
    event.preventDefault();
  };

  const take = async (files: readonly File[]): Promise<void> => {
    if (files.length === 0) return;
    const going = queue.length > 0;
    if (!going) {
      lines = [];
      list.replaceChildren();
    }
    queue.push(...files);
    form.hidden = false;
    after.hidden = true;
    list.hidden = false;
    const more = files.map((file) => {
      const line = document.createElement('li');
      const name = document.createElement('span');
      const state = document.createElement('span');
      name.textContent = file.name;
      state.textContent = words.waiting;
      line.append(name, state);
      return { line, state };
    });
    lines.push(...more);
    list.append(...more.map(({ line }) => line));
    if (going) return;
    window?.addEventListener('beforeunload', leaving);
    const added = await inTurn(
      queue,
      (file) => post(form.action, file),
      (index, state) => {
        const line = lines[index];
        if (line === undefined) return;
        line.line.dataset['state'] = state;
        line.state.textContent = words[state];
        if (state !== 'going') status.textContent = `${queue[index]?.name ?? ''}: ${words[state]}`;
      },
    );
    window?.removeEventListener('beforeunload', leaving);
    const sent = queue.length;
    queue = [];
    form.reset();
    const [only] = added;
    if (only !== undefined && added.length === sent) {
      // One picture opens, to be given its words; several stand in the list.
      window?.location.assign(added.length === 1 ? only : (form.dataset['after'] ?? only));
      return;
    }
    // Something was refused: its line stays to be read, and the others are one press away.
    after.hidden = added.length === 0;
  };

  input.addEventListener('change', () => {
    void take([...(input.files ?? [])]);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void take([...(input.files ?? [])]);
  });
  for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-add-open]')) {
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      form.hidden = false;
      input.click();
      input.focus();
    });
  }
  // A picture may be let go anywhere on the page: the browser would open it in place of the page otherwise.
  document.addEventListener('dragover', (event) => {
    if (!holdsFiles(event)) return;
    event.preventDefault();
    form.hidden = false;
    form.dataset['over'] = '';
  });
  document.addEventListener('dragleave', (event) => {
    if (event.relatedTarget === null) delete form.dataset['over'];
  });
  document.addEventListener('drop', (event) => {
    delete form.dataset['over'];
    if (!holdsFiles(event)) return;
    event.preventDefault();
    void take([...(event.dataTransfer?.files ?? [])]);
  });
}

/** How often, and how many times, a picture that is being prepared is asked for. */
const ASK_EVERY = 4_000;
const ASK_MOST = 30;

/** Puts a picture into its tile once it is prepared; until then its address answers 404. */
export function startPreparing(document: Document): void {
  for (const tile of document.querySelectorAll<HTMLElement>('[data-preparing]')) {
    const address = tile.dataset['preparing'] ?? '';
    const empty = tile.querySelector('.sc-picture');
    const name = tile.querySelector<HTMLElement>('[data-name]');
    let asked = 0;
    const ask = async (): Promise<void> => {
      asked += 1;
      const answer = await fetch(address).catch(() => undefined);
      if (answer?.ok === true && empty !== null) {
        const picture = document.createElement('img');
        picture.className = 'sc-picture';
        picture.alt = '';
        picture.src = address;
        empty.replaceWith(picture);
        name?.replaceChildren(name.dataset['then'] ?? '');
        name?.classList.toggle('sc-warn', name.dataset['lacks'] !== undefined);
        return;
      }
      if (asked < ASK_MOST) setTimeout(() => void ask(), ASK_EVERY);
    };
    setTimeout(() => void ask(), ASK_EVERY);
  }
}
