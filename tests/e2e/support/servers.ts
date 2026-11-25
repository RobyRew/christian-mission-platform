/** Origins of the services a test run starts (see playwright.config.ts). */
export const WEB_ORIGIN = 'http://127.0.0.1:4401';
export const APP_ORIGIN = 'http://127.0.0.1:4402';
/** The stand-in identity provider (see fake-idp.ts). */
export const IDP_ORIGIN = 'http://127.0.0.1:4403';

export const LOCAL_ORIGINS: readonly string[] = [WEB_ORIGIN, APP_ORIGIN, IDP_ORIGIN];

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
