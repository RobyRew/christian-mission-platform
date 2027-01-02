/**
 * Changes that are gathered before they are saved (docs/slices/P1-23.md, section 5): "2 changes", Undo and Save in one
 * bar at the foot of the form. Each control of the form carries what is stored in `data-was`; those of one `data-group`,
 * the two days of a period, are one change. Without this script the bar stands there with Save and a way back.
 *
 * It holds the small things of the same form too: the line around a field that is changed (`data-holds`), the two
 * buttons of the age, and what a price was before.
 */
import { counted, type Forms, wordsOn } from '../panel/said.ts';

/** What the bar says, in the page's language. */
interface ChangeWords {
  changes: Forms;
  wrong: Forms;
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const isBox = (control: Control): control is HTMLInputElement =>
  control instanceof HTMLInputElement && control.type === 'checkbox';

const isRadio = (control: Control): control is HTMLInputElement =>
  control instanceof HTMLInputElement && control.type === 'radio';

/** Holds one form and its bar. */
export function holdChanges(form: HTMLFormElement): void {
  const bar = form.querySelector<HTMLElement>('[data-save]');
  const count = form.querySelector<HTMLElement>('[data-save-count]');
  const undo = form.querySelector<HTMLElement>('[data-save-undo]');
  if (bar === null || count === null) return;
  const says = wordsOn(bar) as ChangeWords;
  const { lang } = document.documentElement;
  /** What is stored of the fields that have no `data-was`: those the staff editors draw alike. */
  const stored = JSON.parse(form.dataset['stored'] ?? '{}') as Readonly<Record<string, string>>;
  const wasOf = (control: Control): string => control.dataset['was'] ?? stored[control.name] ?? '';
  const controls = (): Control[] =>
    [...form.querySelectorAll<Control>('input, select, textarea')].filter(
      (control) => control.dataset['was'] !== undefined || control.name in stored,
    );
  const isChanged = (control: Control): boolean => {
    const was = wasOf(control).trim();
    if (isBox(control)) return String(control.checked) !== was;
    // Each radio says what is stored of all of them: the one that is chosen speaks for them.
    if (isRadio(control)) return control.checked && control.value !== was;
    return control.value.trim() !== was;
  };
  /** The server said why nothing was saved; it stands until something is changed. */
  let told = bar.dataset['save'] === 'refused';

  const show = (): void => {
    const changed = controls().filter(isChanged);
    const number = new Set(changed.map((each) => each.dataset['group'] ?? each.name)).size;
    const wrong = form.querySelectorAll('[data-line-items] [data-wrong]').length;
    bar.hidden = number === 0 && !told;
    if (!told) {
      const text =
        wrong > 0 ? counted(says.wrong, wrong, lang) : counted(says.changes, number, lang);
      if (count.textContent !== text) count.textContent = text;
    }
    for (const holder of form.querySelectorAll<HTMLElement>('[data-holds]')) {
      holder.toggleAttribute(
        'data-changed',
        changed.some((each) => each.closest('[data-holds]') === holder),
      );
    }
    for (const said of form.querySelectorAll<HTMLElement>('[data-was-of]')) {
      said.hidden = !changed.some((each) => each.name === said.dataset['wasOf']);
    }
  };
  const touched = (): void => {
    told = false;
    show();
  };

  form.addEventListener('input', touched);
  // After the line has drawn itself again (./dates-line.ts), whichever of the two hears of the change first.
  form.addEventListener('change', () => {
    queueMicrotask(touched);
  });

  undo?.addEventListener('click', (event) => {
    event.preventDefault();
    for (const control of controls()) {
      const was = wasOf(control);
      if (isBox(control)) control.checked = was === 'true';
      else if (isRadio(control)) control.checked = control.value === was;
      else control.value = was;
      control.removeAttribute('aria-invalid');
    }
    form.dispatchEvent(new CustomEvent('season:undone'));
    touched();
    form.querySelector<HTMLElement>('h2')?.focus();
  });

  for (const button of form.querySelectorAll<HTMLButtonElement>('[data-step]')) {
    button.addEventListener('click', () => {
      const input = form.querySelector<HTMLInputElement>(`[name="${button.dataset['for'] ?? ''}"]`);
      if (input === null) return;
      const step = Number(button.dataset['step'] ?? 0);
      // No age is said yet: the first press says the age of an adult, and the next ones go from there.
      const next = /^\d{1,2}$/.test(input.value.trim()) ? Number(input.value) + step : 18;
      input.value = String(Math.min(99, Math.max(1, next)));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  bar.dataset['held'] = '';
  show();
}
