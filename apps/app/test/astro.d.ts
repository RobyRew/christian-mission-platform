// A rendering test imports `app`'s pages. The compiler reads no `.astro` file, so the module is declared
// here as what the container's renderer takes; `astro check` reads the pages themselves.
declare module '*.astro' {
  import type { experimental_AstroContainer } from 'astro/container';

  const component: Parameters<experimental_AstroContainer['renderToResponse']>[0];
  export default component;
}
