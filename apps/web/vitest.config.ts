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
      // The head reads the theme's colours from its style sheet as text (packages/ui/src/icons.ts), and the popup
      // names its own by address; any other style sheet is read as empty, the test runner's default.
      css: { include: [/\.css\?(?:raw|url)$/] },
    },
  },
  { root, configFile: false, logLevel: 'error' },
);
