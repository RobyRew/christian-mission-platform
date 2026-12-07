/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';

import { getViteConfig } from 'astro/config';

// `app`'s rendering tests draw its pages with the container API (docs/slices/P1-12.md, part 2), and a
// `.astro` file compiles only under Astro's own Vite settings. The root vitest.config.ts runs this file as
// the project `app`; the service's other tests stay in `unit`.
const root = fileURLToPath(new URL('.', import.meta.url));

export default getViteConfig(
  {
    test: {
      name: 'app',
      root,
      include: ['test/**/*.render.test.ts'],
      environment: 'node',
      restoreMocks: true,
      // A style sheet imported as text (`?raw`) keeps its text, as it does in the build: the page of a
      // refused sign-in carries the theme's tokens (src/session.ts). Any other style sheet is read as empty.
      css: { include: [/\.css\?raw$/] },
    },
  },
  { root, configFile: false, logLevel: 'error' },
);
