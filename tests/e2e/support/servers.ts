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

/**
 * A fifth instance, the home page's (docs/slices/P1-06.md, "Shared files"): the only one with a database,
 * `HOME_DATABASE`, which the home fixture creates, migrates, seeds and fills with generated pictures before
 * the first test (home-fixture.ts), and with a public file store of its own that holds their copies.
 */
export const WEB_HOME_ORIGIN = 'http://127.0.0.1:4408';

/**
 * The database of the fifth instance, on the local server whose addresses the environment gives. One name
 * for every run: the fixture drops what a run that ended early left under it before it creates it again,
 * and two runs cannot share a machine anyway, since each starts its servers on the same ports.
 */
export const HOME_DATABASE = 'e2e_home';

/**
 * The tag of the home page's tests (docs/slices/P1-06.md, ruling 3). They change the fifth instance's one
 * database, so they run in an invocation of their own with one worker, after the other tests, which keep
 * their parallel workers: the scripts of package.json select them by this tag (`--grep @home`) and the
 * others by its absence (`--grep-invert @home`).
 */
export const HOME_TAG = '@home';

/** The donate button the second and the fifth instances are started with: an invented id. */
export const DONATE_BUTTON_ID = 'TESTBUTTON0001';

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
  WEB_HOME_ORIGIN,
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
