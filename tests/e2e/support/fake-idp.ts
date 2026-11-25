/**
 * Starts the stand-in identity provider for a browser test run; playwright.config.ts runs this file.
 *
 * It is the testing module of the session helper: it speaks the parts of the provider's protocol the
 * services use and signs in whichever of its accounts is picked. It exists for tests only.
 */
import { startFakeLogto } from '@robyrew/astro-logto/testing';

import { FAKE_IDP, IDP_ORIGIN } from './servers.ts';

const provider = await startFakeLogto({
  port: Number(new URL(IDP_ORIGIN).port),
  apps: { [FAKE_IDP.appId]: FAKE_IDP.appSecret },
  users: FAKE_IDP.users.map((user) => ({ ...user })),
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void provider.close();
  });
}
