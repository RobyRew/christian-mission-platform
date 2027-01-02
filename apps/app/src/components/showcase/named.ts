/**
 * What the words of a picture name before visitors read them (hardening review H7): a village, which the site never
 * puts beside a person (docs/slices/P1-24.md, rule 9), or a village, a team or a leader that is still a secret (rule
 * 6). A village may stand under a picture of the place alone, and the database does not know who is seen on a picture,
 * so what is found is asked about and not refused. The caption of a synced post is the provider's and is not read.
 */
import type { Queryable } from '@platform/db/context';
import { findSecrets, type SecretName } from '@platform/season/teams/secret';
import type { GalleryItem } from '@platform/showcase/gallery';
import { LANGUAGES } from '@platform/showcase/input';

export interface NamedWords {
  /** The villages, the teams and the leaders that are still a secret. */
  secrets: readonly SecretName[];
  /** Whether one of the texts names a village of the list, open or secret: the database never says which. */
  village: boolean;
}

type PictureWords = Pick<GalleryItem, 'alt' | 'caption'>;

/**
 * What `words` name, or nothing. A text that `shown`, the picture as it is on the site, has already is not asked about
 * again. Both questions are answered under `content.manage`.
 */
export async function namedIn(
  client: Queryable,
  words: Partial<PictureWords>,
  shown?: PictureWords,
): Promise<NamedWords | undefined> {
  const texts = LANGUAGES.flatMap((language) =>
    (['alt', 'caption'] as const).flatMap((field) => {
      const text = words[field]?.[language];
      return text === undefined || text === shown?.[field]?.[language] ? [] : [text];
    }),
  );
  if (texts.length === 0) return undefined;
  const secrets = await findSecrets(client, null, texts);
  const { rows } = (await client.query('select names_a_village($1::text[]) as named', [texts])) as {
    rows: { named?: readonly boolean[] }[];
  };
  const village = rows[0]?.named?.includes(true) ?? false;
  return secrets.length > 0 || village ? { secrets, village } : undefined;
}
