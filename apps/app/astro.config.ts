import node from '@astrojs/node';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, passthroughImageService } from 'astro/config';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // Images are re-encoded by the worker (docs/plan/02-architecture.md §5); this service transforms none.
  image: { service: passthroughImageService() },
  // The origin of a request that changes something is checked by the guard of this service
  // (docs/slices/P0-10.md): behind the reverse proxy the framework's own check compares with the address
  // the proxy reached, not the one the browser used.
  //
  // The framework allows the scripts and styles of a page by their hashes and refuses a `style` attribute;
  // the middleware completes that policy with everything else a page may load (decision 4 there).
  security: {
    checkOrigin: false,
    csp: {
      algorithm: 'SHA-256',
      styleDirective: { resources: [{ resource: "'none'", kind: 'attribute' }] },
    },
  },
  // No page is written in Markdown, and the highlighter the framework would use writes `style` attributes.
  markdown: { syntaxHighlight: false },
  // The server build carries every package it imports, so the image needs no node_modules at run time. It
  // is asked of the build alone: the development server loads a package from node_modules as it is, and a
  // CommonJS package taken into its module graph fails there ("require is not defined").
  integrations: [
    {
      name: 'bundle-on-build',
      hooks: {
        'astro:config:setup': ({ command, updateConfig }) => {
          if (command === 'build') updateConfig({ vite: { ssr: { noExternal: true } } });
        },
      },
    },
  ],
  server: { port: 4322 },
  // Tailwind reads the style sheets that ask for it: src/styles/site.css, for the pages that draw components
  // of the other packages (docs/slices/P1-11.md, part 2, ruling 38). The staff sheets ask for nothing.
  vite: { plugins: [tailwindcss()] },
});
