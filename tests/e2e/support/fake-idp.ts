/**
 * Starts the stand-in identity provider for a browser test run; playwright.config.ts runs this file.
 *
 * It is the testing module of the session helper: it speaks the parts of the provider's protocol the
 * services use and signs in whichever of its accounts is picked. Besides the application `app` signs in
 * as, it knows a machine-to-machine application (`FAKE_IDP.changer`), with which a test changes an account
 * through its Management API, and it sends its events about accounts (deleted, suspended, data updated)
 * to `app`'s receiver, signed with the webhook's key (docs/slices/P0-02c.md, part 2, decision 29).
 *
 * The helper's stand-in answers nothing of second factors, nor the search of accounts by email that the
 * roles screen asks (docs/slices/P1-02.md, part 2, ruling 17), so the stand-in of the factor list
 * (fake-factors.ts) is started here first, with the same accounts to search: the runner waits for this
 * provider's discovery document, which is served only once both listen. Both exist for tests only.
 */
import { IDENTITY_PATHS, urlAt } from '@platform/core/identity';
import { startFakeLogto } from '@robyrew/astro-logto/testing';

import { startFakeFactors } from './fake-factors.ts';
import { APP_ORIGIN, FACTORS_ORIGIN, FAKE_IDP, IDP_ORIGIN } from './servers.ts';

/** The events of the provider's webhook `app`'s receiver acts on (decision 23). */
const EVENTS = ['User.Deleted', 'User.SuspensionStatus.Updated', 'User.Data.Updated'];

const factors = await startFakeFactors({
  port: Number(new URL(FACTORS_ORIGIN).port),
  reader: FAKE_IDP.reader,
  resource: FAKE_IDP.managementResource,
  accounts: FAKE_IDP.users,
});

const provider = await startFakeLogto({
  port: Number(new URL(IDP_ORIGIN).port),
  apps: { [FAKE_IDP.appId]: FAKE_IDP.appSecret },
  m2mApps: { [FAKE_IDP.changer.appId]: FAKE_IDP.changer.appSecret },
  users: FAKE_IDP.users.map((user) => ({ ...user })),
});

provider.addHook({
  url: urlAt(APP_ORIGIN, IDENTITY_PATHS.webhook),
  signingKey: FAKE_IDP.webhookSigningKey,
  events: [...EVENTS],
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void Promise.all([provider.close(), factors.close()]);
  });
}
