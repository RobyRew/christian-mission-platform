/**
 * The values a form of testimonials or the gallery is drawn with (docs/slices/P2-09.md): a row's, by the
 * names of the fields, so that a refused post is drawn again with what was typed and a page with what is
 * stored, through one shape.
 */
import type { GalleryItem } from '@platform/showcase/gallery';
import { LANGUAGES, type Words } from '@platform/showcase/input';
import type { Testimonial } from '@platform/showcase/testimonials';

import type { Values } from '../staff/form.ts';

function wordsFields(name: string, words: Words | null): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const language of LANGUAGES) fields[`${name}.${language}`] = words?.[language] ?? '';
  return fields;
}

export function testimonialValues(testimonial: Testimonial): Values {
  return {
    name: testimonial.name,
    ...wordsFields('quote', testimonial.quote),
    originalLocale: testimonial.originalLocale,
    season: testimonial.season?.id ?? '',
  };
}

export function pictureValues(item: GalleryItem): Values {
  return {
    ...wordsFields('alt', item.alt),
    ...wordsFields('caption', item.caption),
    season: item.season?.id ?? '',
    consent: item.consentAt === null ? '' : 'yes',
  };
}
