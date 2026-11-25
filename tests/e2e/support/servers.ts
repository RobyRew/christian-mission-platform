/** Origins of the services a test run starts (see playwright.config.ts). */
export const WEB_ORIGIN = 'http://127.0.0.1:4401';
export const APP_ORIGIN = 'http://127.0.0.1:4402';

export const LOCAL_ORIGINS: readonly string[] = [WEB_ORIGIN, APP_ORIGIN];
