/**
 * What the lists of routes of the services share (docs/slices/P0-02c.md): the methods a route may be listed
 * with, and the pattern the router gives a route file.
 */

/** The methods a route may be listed with. A request with any other reaches no route. */
export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type Method = (typeof METHODS)[number];

export function isMethod(value: string): value is Method {
  return (METHODS as readonly string[]).includes(value);
}

/**
 * The pattern the router gives a route file, named from the `src` directory of its service:
 * `./pages/index.astro` is `/`, `./pages/teams/index.astro` is `/teams`, `./pages/seasons/[season].ts` is
 * `/seasons/[season]` and `./pages/robots.txt.ts` is `/robots.txt`. Only the extension of a route file is
 * dropped, and a parameter stays as it is written.
 */
export function patternOf(file: string): string {
  const route = file.replace(/^\.\/pages\//, '').replace(/\.(?:astro|ts)$/, '');
  if (route === 'index') return '/';
  return `/${route.replace(/\/index$/, '')}`;
}

/**
 * The methods a route answers when it names `named`: those, and `HEAD` wherever `GET` is, since a read
 * without its body is the same read. In the order of `METHODS`, each once.
 */
export function allowedMethods(named: readonly Method[]): Method[] {
  return METHODS.filter(
    (method) => named.includes(method) || (method === 'HEAD' && named.includes('GET')),
  );
}
