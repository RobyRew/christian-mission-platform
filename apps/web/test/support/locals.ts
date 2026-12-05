/**
 * What the middleware gives a request (`App.Locals`), for a rendering test that draws a component with the
 * container API: the settings of a deployment with invented values, and the language of the page.
 */
import type { Locale } from '@platform/i18n';

import { loadSettings, type WebSettings } from '../../src/settings.ts';

/** The settings a deployment cannot start without, with invented values, and `extra` over them. */
export function testSettings(extra: Record<string, string> = {}): WebSettings {
  return loadSettings({
    WEB_ORIGIN: 'https://www.example.org',
    APP_ORIGIN: 'https://app.example.org',
    ORG_NAME: 'Lantern Hollow Fellowship',
    ...extra,
  });
}

/** The locals of a request for `path` in `locale`, on a deployment with `settings`. */
export function testLocals(
  locale: Locale = 'en',
  options: { path?: string; settings?: WebSettings } = {},
): App.Locals {
  return {
    settings: options.settings ?? testSettings(),
    requestId: 'test-request',
    path: options.path ?? '/',
    locale,
    requestedLocale: undefined,
  };
}
