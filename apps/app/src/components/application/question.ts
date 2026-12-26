/** The way to write to the team from a page of an application: the form of About us on the site, in the page's language. */
import type { Locale } from '@platform/i18n';

import { webAddress } from '../../layouts/frame.ts';
import type { AppSettings } from '../../settings.ts';

export function siteContact(settings: Pick<AppSettings, 'webOrigin'>, locale: Locale): string {
  return webAddress(settings.webOrigin, '/about#write', locale);
}
