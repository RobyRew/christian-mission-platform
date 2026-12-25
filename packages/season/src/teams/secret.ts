/**
 * Words typed by hand that name a village, a team or a leader of a team that is still a secret (docs/slices/P1-24.md,
 * rule 6). The names are read by `secret_names` of 0090 in the context of the act itself, so a form learns only the
 * names within its reach, and its leaders only for whoever reads the teams. The comparison folds case and accents
 * and takes whole words alone. What is found is asked about once and never refused.
 */
import type { Queryable } from '@platform/db/context';
import { foldText } from '@platform/db/search';

export const SECRET_KINDS = ['place', 'team', 'leader'] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/** A name that is still a secret, with every way it is written. */
export interface SecretName {
  kind: SecretKind;
  name: string;
  written: readonly string[];
}

/** The secret names of a season, or of every season in reach with `null`; none once its teams are out. */
export async function secretNames(client: Queryable, season: string | null): Promise<SecretName[]> {
  const { rows } = (await client.query(
    'select kind, name, written from secret_names($1::uuid) order by kind, name',
    [season],
  )) as { rows: SecretName[] };
  return rows;
}

/** A text as its words alone: folded, and with one space for whatever parts them. */
function wordsOf(text: string): string {
  return ` ${foldText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
}

/**
 * The names that stand in the texts, the villages first and each name once: a team is mostly called after its
 * village. The texts are compared one by one, so that the end of one and the start of the next make no name.
 */
export function secretsIn(
  names: readonly SecretName[],
  texts: readonly (string | null | undefined)[],
): SecretName[] {
  const read = texts.flatMap((text) =>
    text === null || text === undefined || text === '' ? [] : [wordsOf(text)],
  );
  const found = new Map<string, SecretName>();
  for (const kind of SECRET_KINDS) {
    for (const name of names) {
      if (name.kind !== kind) continue;
      const known = wordsOf(name.name);
      if (found.has(known)) continue;
      const stands = name.written
        .map(wordsOf)
        .some((written) => written.trim() !== '' && read.some((text) => text.includes(written)));
      if (stands) found.set(known, name);
    }
  }
  return [...found.values()];
}

/** The secret names that stand in the texts of a form of the season, or of any season in reach with `null`. */
export async function findSecrets(
  client: Queryable,
  season: string | null,
  texts: readonly (string | null | undefined)[],
): Promise<SecretName[]> {
  return secretsIn(await secretNames(client, season), texts);
}
