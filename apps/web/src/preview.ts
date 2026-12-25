/**
 * What the preview pages put in the frame (docs/slices/P1-05.md, P1-10.md): every page of the navigation, an invented
 * season with its apply action, and a donate action, so the frame can be looked at as the finished site will fill it.
 * The donate action carries an invented button id, whatever the settings say.
 */
import type { MenuSeason } from './components/menu-season.ts';
import type { SiteActions } from './site-actions.ts';
import { LAUNCH_PAGES, navigation, type Navigation } from './navigation.ts';

export const PREVIEW_FRAME: SiteActions & {
  navigation: Navigation;
  donateButtonId: string;
  season: MenuSeason;
} = {
  navigation: navigation(new Set(LAUNCH_PAGES.map(({ path }) => path))),
  apply: '/preview/shell#apply',
  donateButtonId: 'PREVIEWBUTTON1',
  season: {
    name: { en: 'Summer of 2027' },
    place: { en: 'Example Valley' },
    startsOn: '2027-08-02',
    endsOn: '2027-08-13',
  },
};
