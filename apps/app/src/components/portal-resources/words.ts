/**
 * The words the portal's resources draw (docs/slices/P2-05.md): a level, a file or a link, the languages of a
 * song's lyrics in the reader's order, and a description cut into its paragraphs. Each from the messages.
 */
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import type { AccessLevel, ResourceLocale } from '@platform/resources/input';
import { sizeLabel } from '@platform/resources/listing';
import type { PortalItem, PortalResource } from '@platform/resources/portal';

import { textIn } from '../staff/words.ts';

/** The name of each level, as staff choose it and a reader sees it. */
export const LEVEL_WORDS: Readonly<Record<AccessLevel, MessageKey>> = {
  public: 'resources.level.public',
  missionaries: 'resources.level.missionaries',
  leaders: 'resources.level.leaders',
};

/** A file or a link as a row names it: "PDF in English, 1.2 MB", "Link in Romanian". */
export function itemText(t: Translate, item: PortalItem, locale: Locale): string {
  const language = t(`resources.public.language.${item.locale}`);
  return item.type === 'pdf'
    ? t('resources.public.pdf', { language, size: sizeLabel(item.bytes, locale) })
    : t('resources.public.link', { language });
}

/** The languages in the reader's order: their own first, then English, Romanian, Spanish. */
export function inReadersOrder<T extends { locale: ResourceLocale }>(
  entries: readonly T[],
  locale: Locale,
): T[] {
  const order: readonly ResourceLocale[] = ['en', 'ro', 'es'];
  const rank = (entry: T): number => (entry.locale === locale ? -1 : order.indexOf(entry.locale));
  return [...entries].sort((one, other) => rank(one) - rank(other));
}

/** A text as it stands inside a line, after another. */
export function lowered(text: string, locale: Locale): string {
  return text.charAt(0).toLocaleLowerCase(locale) + text.slice(1);
}

/** What a song has, or the file or link somebody opens: the one in their own language, else the first there is. */
function heldText(t: Translate, resource: PortalResource, locale: Locale): string | undefined {
  const { song, items } = resource;
  if (song !== null && song.lyrics.length > 0) {
    const read = inReadersOrder(
      song.lyrics.map((language) => ({ locale: language })),
      locale,
    ).map((each) => t(`resources.public.language.${each.locale}`));
    const languages = new Intl.ListFormat(locale, { type: 'conjunction' }).format(read);
    return song.audio === null ? languages : t('resources.row.sung', { languages });
  }
  if (song?.audio) return lowered(t('resources.song.recording'), locale);
  const [item] = inReadersOrder(items, locale);
  if (item === undefined) return undefined;
  if (item.type === 'link') return lowered(itemText(t, item, locale), locale);
  return item.locale === locale
    ? t('resources.admin.item.pdf', { size: sizeLabel(item.bytes, locale) })
    : itemText(t, item, locale);
}

/**
 * The line under a title: that it is for leaders, and what is in it. One that holds neither words nor a file is told by
 * the start of what it is about.
 */
export function rowText(
  t: Translate,
  resource: PortalResource,
  locale: Locale,
): string | undefined {
  const { access, description } = resource;
  const said = [
    access === 'leaders' ? t('materials.row.leaders') : undefined,
    heldText(t, resource, locale),
  ].filter((part) => part !== undefined);
  if (said.length === 0) {
    return description === null ? undefined : paragraphsOf(textIn(description, locale))[0];
  }
  const text = said.join(', ');
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

/** Whether a request comes from a phone, for what is said of the device: the pattern of pages/me/index.astro. */
export function fromPhone(request: Request): boolean {
  return /iPhone|iPod|Android|Mobile/.test(request.headers.get('user-agent') ?? '');
}

/** A plain text's paragraphs: blank lines part them, and a single line break stays in its paragraph. */
export function paragraphsOf(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

/** One line on who reads at each level, beside its name where staff choose it. */
export const LEVEL_HINTS: Readonly<Record<AccessLevel, MessageKey>> = {
  public: 'resources.level.publicHint',
  missionaries: 'resources.level.missionariesHint',
  leaders: 'resources.level.leadersHint',
};
