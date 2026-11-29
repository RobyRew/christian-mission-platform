/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';

import { getViteConfig } from 'astro/config';

// The package's tests render Astro components (docs/slices/P1-04.md), and a `.astro` file compiles only
// under Astro's own Vite settings. The root vitest.config.ts runs this file as a project of its own; the
// tests that need a database run under vitest.integration.config.ts, which needs no such settings.
const root = fileURLToPath(new URL('.', import.meta.url));

export default getViteConfig(
  {
    test: {
      name: 'content',
      root,
      include: ['test/**/*.test.ts'],
      exclude: ['test/**/*.integration.test.ts'],
      environment: 'node',
      restoreMocks: true,
      passWithNoTests: true,
    },
  },
  { root, configFile: false, logLevel: 'error' },
);
