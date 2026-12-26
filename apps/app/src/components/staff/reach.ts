/**
 * The addresses that call or write to a person (docs/slices/P1-22.md, 3.1), for every page that draws one. Both were
 * chosen by the person, so neither is written into a link as it came.
 */

/** The address that calls a number, when it holds one. */
export function callTo(phone: string | null): string | undefined {
  const digits = phone?.replace(/[^+0-9]/g, '') ?? '';
  return digits === '' ? undefined : `tel:${digits}`;
}

/**
 * The address that writes to `email`. An address may hold the letters that part a `mailto:` (`?`, `&`, `%`), so that one
 * chosen for it would open a letter to somebody else, or with a copy to them: its name is written escaped. `begun` is
 * what the letter holds when it opens.
 */
export function letterTo(
  email: string | null,
  begun?: { subject: string; body: string },
): string | undefined {
  if (email === null) return undefined;
  const at = email.lastIndexOf('@');
  if (at < 1) return undefined;
  const to = `mailto:${encodeURIComponent(email.slice(0, at))}@${encodeURIComponent(email.slice(at + 1))}`;
  return begun === undefined
    ? to
    : `${to}?subject=${encodeURIComponent(begun.subject)}&body=${encodeURIComponent(begun.body)}`;
}
