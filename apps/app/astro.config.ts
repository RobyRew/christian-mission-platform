import node from '@astrojs/node';
import { defineConfig, passthroughImageService } from 'astro/config';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // Images are re-encoded by the worker (docs/plan/02-architecture.md §5); this service transforms none.
  image: { service: passthroughImageService() },
  // The origin of a request that changes something is checked by the guard of this service
  // (docs/slices/P0-10.md): behind the reverse proxy the framework's own check compares with the address
  // the proxy reached, not the one the browser used.
  security: { checkOrigin: false },
  // The server build carries every package it imports, so the image needs no node_modules at run time.
  vite: { ssr: { noExternal: true } },
  server: { port: 4322 },
});
