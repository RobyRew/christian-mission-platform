import { defineConfig } from 'vite';

// Bundles the worker and every package it imports into dist/main.js, so the image needs no node_modules at
// run time, with one exception: `sharp` loads a native binary and libvips beside its JavaScript, which a
// bundle cannot hold. A name listed in `external` takes priority over `noExternal: true`, so the bundle
// imports `sharp` at run time, from the copy tools/image/natives.ts puts in the image's /srv/node_modules
// (docs/slices/P1-03.md, P-23).
export default defineConfig({
  ssr: { noExternal: true, external: ['sharp'] },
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
