/**
 * The search and the type of the portal's resources (docs/slices/P2-05.md): what the address asks for, and which
 * rows it leaves. A search reads letters without their accents and in either case, so that "canta" finds
 * "Cântă"; the page's script folds what is typed the same way.
 */
import { RESOURCE_KINDS, type ResourceKind } from '@platform/resources/input';

/** The longest search an address may carry; the rest is not read. */
const SEARCH_MOST = 80;

/** The type an address names, or none. */
export function kindOf(value: string | null): ResourceKind | undefined {
  return RESOURCE_KINDS.find((kind) => kind === value);
}

/** The search of an address, trimmed. */
export function searchOf(value: string | null): string {
  return (value ?? '').trim().slice(0, SEARCH_MOST);
}

/** A text as a search compares it: small letters without accents. */
export function folded(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** Whether every word of `search` is in `text`. */
export function found(text: string, search: string): boolean {
  const name = folded(text);
  return folded(search)
    .split(/\s+/)
    .every((word) => name.includes(word));
}
