/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';

import { getViteConfig } from 'astro/config';

// The site's rendering tests that read a database (`*.render.integration.test.ts`, docs/slices/P1-15.md,
// decision 18) draw its pages with the container API, which needs Astro's own Vite settings. The root
// vitest.integration.config.ts runs this file as the project `web-integration`, with the same setup of the
// local PostgreSQL as its other integration tests.
const root = fileURLToPath(new URL('.', import.meta.url));

export default getViteConfig(
  {
    test: {
      name: 'web-integration',
      root,
      include: ['test/**/*.render.integration.test.ts'],
      environment: 'node',
      restoreMocks: true,
      // The head reads the theme's colours from its style sheet as text (packages/ui/src/icons.ts), and the popup
      // names its own by address; any other style sheet is read as empty, the test runner's default.
      css: { include: [/\.css\?(?:raw|url)$/] },
      globalSetup: ['../../tools/db/integration-setup.ts'],
      testTimeout: 30_000,
      hookTimeout: 30_000,
    },
  },
  { root, configFile: false, logLevel: 'error' },
);
