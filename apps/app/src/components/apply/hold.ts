/**
 * One send at a time for the form of a step, where script runs (docs/plan/04-security-privacy.md §3): once
 * a post is on its way its buttons are disabled, so a second press sends nothing and the draft's version is
 * not refused as another device's. They come back with a page shown again from the browser's history. Without
 * script the buttons stay as they are, and the version decides.
 *
 * The form of the season's questions is left to the script of `@platform/forms`, which does the same after
 * its own checks.
 */
export function holdForm(form: HTMLFormElement): void {
  let held: HTMLButtonElement[] = [];
  form.addEventListener('submit', (event) => {
    // After the event: a button disabled during it would be left out of what the form sends.
    setTimeout(() => {
      if (event.defaultPrevented) return;
      held = [...form.querySelectorAll<HTMLButtonElement>('button[type="submit"]:enabled')];
      for (const button of held) button.disabled = true;
    }, 0);
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    for (const button of held) button.disabled = false;
    held = [];
  });
}
