// A rendering test imports the site's components. The compiler reads no `.astro` file, so the module is
// declared here as what the test renderer takes; `astro check` reads the components themselves.
declare module '*.astro' {
  import type { experimental_AstroContainer } from 'astro/container';

  const component: Parameters<experimental_AstroContainer['renderToString']>[0];
  export default component;
}
