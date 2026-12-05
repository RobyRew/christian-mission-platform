/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';

import { getViteConfig } from 'astro/config';

// The site's rendering tests draw its Astro components with the container API (docs/slices/P1-08.md,
// after the review, ruling 13), and a `.astro` file compiles only under Astro's own Vite settings. The
// root vitest.config.ts runs this file as the project `web`; the site's other tests stay in `unit`.
const root = fileURLToPath(new URL('.', import.meta.url));

export default getViteConfig(
  {
    test: {
      name: 'web',
      root,
      include: ['test/**/*.render.test.ts'],
      environment: 'node',
      restoreMocks: true,
    },
  },
  { root, configFile: false, logLevel: 'error' },
);
