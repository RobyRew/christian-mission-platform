import { defineConfig } from 'vite';

// Bundles the tool and every package it imports into dist/main.js, so it runs from that file alone, as the
// provisioning script does (P-28).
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
