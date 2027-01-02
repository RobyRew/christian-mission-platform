/**
 * The class of a part of the home page: the section every page of the site uses, a little closer to the one before on a
 * phone. Home has more parts than any other page and is at most five screens of a phone long (docs/slices/P1-22.md,
 * 3.14); at the distance of the other pages the same parts took half a screen more.
 */
import { SECTION_CLASS } from '@platform/content/section';

export const HOME_SECTION = `${SECTION_CLASS} max-md:pt-12`;
