/**
 * The words the portal's resources draw (docs/slices/P2-05.md): a level, a file or a link, the languages of a
 * song's lyrics in the reader's order, and a description cut into its paragraphs. Each from the messages.
 */
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import type { AccessLevel, ResourceLocale } from '@platform/resources/input';
import { sizeLabel } from '@platform/resources/listing';
import type { PortalItem } from '@platform/resources/portal';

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
