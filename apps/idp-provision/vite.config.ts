import { defineConfig } from 'vite';

// Bundles the script and every package it imports into dist/main.js, so it runs from that file alone.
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
