/**
 * What the preview pages put in the frame (docs/slices/P1-05.md): every launch page, and an apply and a
 * donate action, so the frame can be looked at as the finished site will fill it.
 */
import type { SiteActions } from './site-actions.ts';
import { LAUNCH_PAGES, navigation, type Navigation } from './navigation.ts';

export const PREVIEW_FRAME: SiteActions & { navigation: Navigation } = {
  navigation: navigation(new Set(LAUNCH_PAGES.map(({ path }) => path))),
  apply: '/preview/shell#apply',
  donate: '/preview/shell#donate',
};
