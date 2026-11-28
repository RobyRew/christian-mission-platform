/** Origins of the services a test run starts (see playwright.config.ts). */
export const WEB_ORIGIN = 'http://127.0.0.1:4401';
export const APP_ORIGIN = 'http://127.0.0.1:4402';
/** The stand-in identity provider (see fake-idp.ts). */
export const IDP_ORIGIN = 'http://127.0.0.1:4403';

/**
 * A second instance of the public site, set up as a deployment that search engines may index and that
 * counts its visits. The first one is set up as a deployment under test: hidden, counting nothing, and
 * answering the preview pages.
 */
export const WEB_LIVE_ORIGIN = 'http://127.0.0.1:4404';

/**
 * A third instance: indexed like the second and answering the preview pages like the first. Until the site
 * has a page of its own, the preview page is the only page that is not an error page, and what an indexed
 * deployment writes in such a page is read here.
 */
export const WEB_INDEXED_ORIGIN = 'http://127.0.0.1:4406';

/**
 * A fourth instance, started with nothing a deployment may leave out: no preview pages, no donate action,
 * no statistics. What an answer names only when a setting asks for it is read here as absent.
 */
export const WEB_PLAIN_ORIGIN = 'http://127.0.0.1:4407';

/** An invented organisation: the name the public site is started with. */
export const ORGANISATION = 'Harvest Road Mission';

/** The statistics script the second instance is told to load. Nothing listens there: a test answers it. */
export const ANALYTICS = {
  script: 'http://127.0.0.1:4405/script.js',
  websiteId: '0b5b4d0e-6a56-4d1c-9a55-2f7f3a2f9d10',
} as const;

export const LOCAL_ORIGINS: readonly string[] = [
  WEB_ORIGIN,
  APP_ORIGIN,
  IDP_ORIGIN,
  WEB_LIVE_ORIGIN,
  WEB_INDEXED_ORIGIN,
  WEB_PLAIN_ORIGIN,
  new URL(ANALYTICS.script).origin,
];

/**
 * What the stand-in provider is started with. The accounts are invented: no real person has these names
 * or addresses.
 */
export const FAKE_IDP = {
  appId: 'app-under-test',
  appSecret: 'not-a-secret-outside-tests',
  users: [
    { id: 'user-ana', name: 'Ana Example', primaryEmail: 'ana@example.org' },
    { id: 'user-sam', name: 'Sam Example', primaryEmail: 'sam@example.org' },
  ],
} as const;
