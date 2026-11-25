import { defineConfig } from 'vite';

// Bundles the worker and every package it imports into dist/main.js, so the image needs no node_modules at
// run time.
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist',
    emptyOutDir: true,
    target: 'node26',
    minify: false,
    rolldownOptions: {
      output: { entryFileNames: 'main.js' },
    },
  },
});
