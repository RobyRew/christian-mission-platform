import { defineConfig } from 'vite';

// Bundles the commands and every package they import into dist/main.js, so the image needs no
// node_modules at run time (docs/slices/P0-07.md, decision 3; P-23). The SQL files of the migrations are
// copied beside the bundle by tools/image/copy-migrations.ts, which the build script runs after this.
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
