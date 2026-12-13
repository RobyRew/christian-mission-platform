/**
 * The input of a resource (docs/slices/P1-08.md, decision 18): one Zod schema per form, checked on the
 * server, with the table's lengths. Texts go through `normaliseText` (P-91) by `translatedSchema`; an
 * address goes through `safeHref` (P-177). A refusal names the field it is about, never a value.
 */
import { isId } from '@platform/core/access/scopes';
import { safeHref } from '@platform/content/links';
import { translatedSchema, type Translated } from '@platform/forms/definition';
import { z } from 'zod';

import { charCount, normaliseText } from '@platform/forms/text';

import { DESCRIPTION_MAX, LYRICS_MAX, SEASONS_MAX, TITLE_MAX } from './limits.ts';

/** The kinds of PUB-04, in the order every list shows them (decision 2). */
export const RESOURCE_KINDS = ['lesson', 'song', 'planning', 'game', 'support_letter'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

/** The languages an item may be in (decision 4). */
export const RESOURCE_LOCALES = ['en', 'ro', 'es'] as const;
export type ResourceLocale = (typeof RESOURCE_LOCALES)[number];

export function isResourceKind(value: unknown): value is ResourceKind {
  return typeof value === 'string' && (RESOURCE_KINDS as readonly string[]).includes(value);
}

export function isResourceLocale(value: unknown): value is ResourceLocale {
  return typeof value === 'string' && (RESOURCE_LOCALES as readonly string[]).includes(value);
}

const titleSchema = translatedSchema(TITLE_MAX, false);
const descriptionText = translatedSchema(DESCRIPTION_MAX, true);

/** True for a value whose every text is blank once trimmed, as `normaliseText` trims. */
function isBlank(value: {
  en?: string | undefined;
  ro?: string | undefined;
  es?: string | undefined;
}): boolean {
  return [value.en, value.ro, value.es].every((text) => text === undefined || text.trim() === '');
}

/**
 * The description, which is optional (decision 4): nothing, `null` or texts all blank are `null`; otherwise
 * the texts of `translatedSchema`, English required, each at most `DESCRIPTION_MAX`, line breaks kept.
 */
const descriptionSchema = z
  .strictObject({
    en: z.string().optional(),
    ro: z.string().optional(),
    es: z.string().optional(),
  })
  .nullish()
  .transform((value, ctx): Translated | null => {
    if (value === undefined || value === null || isBlank(value)) return null;
    // A missing English text is given as blank, so the refusal is `translatedSchema`'s `blank`.
    const parsed = descriptionText.safeParse({ ...value, en: value.en ?? '' });
    if (parsed.success) return parsed.data;
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ code: 'custom', path: [...issue.path], message: issue.message });
    }
    return z.NEVER;
  });

/** What `createResource` and `updateResource` write: the kind, the title and the description. */
export const resourceInput = z.object({
  kind: z.enum(RESOURCE_KINDS, { error: 'unknown' }),
  title: titleSchema,
  description: descriptionSchema,
});

/** What a caller gives `createResource` and `updateResource`. */
export type ResourceInput = z.input<typeof resourceInput>;
/** The same, checked and normalised. */
export type ResourceValues = z.output<typeof resourceInput>;

/**
 * The season tags of a resource: at most `SEASONS_MAX` ids, each once, each in the normal form of an id (a
 * UUID in lower case, `normalId`). Whether each names a season is the store's question.
 */
export const seasonsInput = z
  .array(z.string().refine((value) => isId(value), { error: 'format' }))
  .max(SEASONS_MAX, { error: 'too_many' })
  .superRefine((ids, ctx) => {
    const seen = new Set<string>();
    ids.forEach((id, index) => {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', path: [index], message: 'repeated' });
      seen.add(id);
    });
  });

/** The address of a link item: what `safeHref` gives back, an `https:` address or a path of the site. */
export const linkInput = z.string().transform((value, ctx): string => {
  const result = safeHref(value);
  if ('error' in result) {
    ctx.addIssue({ code: 'custom', message: result.error });
    return z.NEVER;
  }
  return result.href;
});

/**
 * The fields named by the issues of a failed parse of `resourceInput`, `seasonsInput` or `linkInput`, each
 * once, in the order of the issues: the first step of each issue's path, which is the column's name for
 * `resourceInput`; `field` for an issue about the value as a whole.
 */
export function fieldsOf(error: z.ZodError, field = 'input'): string[] {
  const fields: string[] = [];
  for (const issue of error.issues) {
    const [first] = issue.path;
    const name = typeof first === 'string' ? first : field;
    if (!fields.includes(name)) fields.push(name);
  }
  return fields;
}

/**
 * Who may read a resource (docs/slices/P2-05.md, choice 1): everyone, those who use the portal of a season it
 * shows in, or those who lead there. In this order everywhere, from the widest.
 */
export const ACCESS_LEVELS = ['public', 'missionaries', 'leaders'] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

export function isAccessLevel(value: unknown): value is AccessLevel {
  return typeof value === 'string' && (ACCESS_LEVELS as readonly string[]).includes(value);
}

/** What `setAccess` writes: the level, and whether a reader's device keeps the resource for offline reading. */
export const accessInput = z.object({
  level: z.enum(ACCESS_LEVELS, { error: 'unknown' }),
  offline: z.boolean({ error: 'unknown' }),
});

export type AccessInput = z.input<typeof accessInput>;

/**
 * A song's text in one language (POR-03): lyrics, required, and the chords, optional; each through
 * `normaliseText` with its lines kept, at most `LYRICS_MAX` code points. Blank chords are none.
 */
function longText(optional: boolean) {
  return z
    .string()
    .optional()
    .transform((value, ctx): string | null => {
      const given = value ?? '';
      if (given.trim() === '') {
        if (optional) return null;
        ctx.addIssue({ code: 'custom', message: 'blank' });
        return z.NEVER;
      }
      const result = normaliseText(given, true);
      if ('error' in result) {
        ctx.addIssue({ code: 'custom', message: result.error });
        return z.NEVER;
      }
      if (charCount(result.text) > LYRICS_MAX) {
        ctx.addIssue({ code: 'custom', message: 'too_long' });
        return z.NEVER;
      }
      return result.text;
    });
}

export const lyricsInput = z.object({
  locale: z.enum(RESOURCE_LOCALES, { error: 'unknown' }),
  lyrics: longText(false),
  chords: longText(true),
});

export type LyricsInput = z.input<typeof lyricsInput>;
export type LyricsValues = z.output<typeof lyricsInput>;

/**
 * A song's video link: an `https:` address of another site, through `safeHref`, or nothing. A path of this
 * site is refused: a video is a link to where it is hosted (01 §16).
 */
export const videoInput = z
  .string()
  .optional()
  .transform((value, ctx): string | null => {
    const given = (value ?? '').trim();
    if (given === '') return null;
    const result = safeHref(given);
    if ('error' in result) {
      ctx.addIssue({ code: 'custom', message: result.error });
      return z.NEVER;
    }
    if (!result.href.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', message: 'link' });
      return z.NEVER;
    }
    return result.href;
  });
