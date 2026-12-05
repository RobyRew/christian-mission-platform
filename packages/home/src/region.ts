/**
 * The visitor's region for the contribution fact (docs/slices/P1-06.md, decision 10): read from the
 * browser's `Accept-Language`, with no third party, no cookie, no parameter and nothing stored. The first
 * entry, most wanted first, whose region subtag is a country of a region names that region (`en-ES` gives
 * the region holding ES). A numeric region (`es-419`), an entry without a region and a country no region
 * holds detect nothing; the facts then list every region, since a guess would show a wrong price as the
 * visitor's.
 */
import { browserLanguages } from '@platform/i18n';
import type { PublicRegion } from '@platform/season/public';

interface Entry {
  country: string | null;
  quality: number;
  position: number;
}

/** The two-letter region subtag of a language tag, upper-cased; a script (`Latn`) may stand before it. */
function countryOf(tag: string): string | null {
  const region = tag
    .split('-')
    .slice(1)
    .find((subtag) => /^[a-z]{2}$/i.test(subtag));
  return region === undefined ? null : region.toUpperCase();
}

function qualityOf(parameters: readonly string[]): number {
  const stated = parameters.find((parameter) => /^q\s*=/i.test(parameter));
  return stated === undefined ? 1 : Number(stated.replace(/^q\s*=\s*/i, ''));
}

/**
 * The key of the region whose countries hold the region subtag of the first such entry of
 * `acceptLanguage`, or null. An entry counts by the rule of `browserLanguages` (a language of two or three
 * letters, a quality above zero and at most one) and the entries are taken in its order: by quality, then
 * as written.
 */
export function regionFromLanguages(
  acceptLanguage: string | null,
  regions: readonly PublicRegion[],
): string | null {
  if (acceptLanguage === null || acceptLanguage.trim() === '') return null;

  const entries: Entry[] = [];
  acceptLanguage.split(',').forEach((part, position) => {
    // One entry at a time through browserLanguages: it gives nothing for a refusal or a malformed entry.
    if (browserLanguages(part).length === 0) return;
    const [tag = '', ...parameters] = part.split(';').map((piece) => piece.trim());
    entries.push({ country: countryOf(tag), quality: qualityOf(parameters), position });
  });
  entries.sort((one, other) => other.quality - one.quality || one.position - other.position);

  for (const { country } of entries) {
    if (country === null) continue;
    const region = regions.find((candidate) =>
      candidate.countries.some((code) => code.toUpperCase() === country),
    );
    if (region !== undefined) return region.key;
  }
  return null;
}
