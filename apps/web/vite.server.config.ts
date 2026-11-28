import { defineConfig } from 'vite';

// The server that wraps the adapter's handler (src/server.ts), built beside the framework's own build
// into one file that carries the packages it imports (docs/slices/P0-10.md, decision 2).
export default defineConfig({
  ssr: { noExternal: true },
  build: {
    ssr: 'src/server.ts',
    outDir: 'dist',
    // The framework's build is in the same directory.
    emptyOutDir: false,
    target: 'node26',
    minify: false,
    rolldownOptions: {
      output: { entryFileNames: 'server.mjs' },
    },
  },
});
