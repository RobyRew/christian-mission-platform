/**
 * What a command says about an error it stops on: a kind and a code, never a value (P-185). The server's
 * messages can repeat a role's name, a value of a statement or a setting, so an error that carries a code is
 * named by its code alone. Any other message is cut to its head, the words before its first colon, which is
 * the kind in every message of the packages this calls ("could not migrate: ...", "The database carries a
 * mark: ..."), and printed only when it holds none of the settings' secrets.
 */

/** A SQLSTATE (`42501`) or a code of the system (`ECONNREFUSED`), as the driver passes them on. */
const CODE = /^(?:[0-9A-Z]{5}|E[A-Z_]+)$/;

export function codeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && CODE.test(code) ? code : undefined;
}

export function describe(error: unknown, secrets: readonly string[]): string {
  const code = codeOf(error);
  if (code !== undefined) return `code ${code}`;
  if (!(error instanceof Error)) return 'an unknown error';
  const head = error.message.split(': ', 1)[0] ?? '';
  if (head === '' || secrets.some((secret) => head.includes(secret))) return error.name;
  return head;
}
