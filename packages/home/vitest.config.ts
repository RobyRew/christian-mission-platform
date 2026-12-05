/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';

import { getViteConfig } from 'astro/config';

// The package's tests render Astro components (docs/slices/P1-06.md), and a `.astro` file compiles only
// under Astro's own Vite settings. The root vitest.config.ts runs this file as a project of its own.
const root = fileURLToPath(new URL('.', import.meta.url));

export default getViteConfig(
  {
    test: {
      name: 'home',
      root,
      include: ['test/**/*.test.ts'],
      exclude: ['test/**/*.integration.test.ts'],
      environment: 'node',
      restoreMocks: true,
    },
  },
  { root, configFile: false, logLevel: 'error' },
);
