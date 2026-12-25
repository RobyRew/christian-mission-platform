/**
 * The server this service runs (docs/slices/P0-10.md, decisions 1 to 3): the adapter's handler behind a
 * server of this repository, which refuses a request target that is not in normal form before the
 * framework reads it, and sets the base headers on every answer, the files of the build included.
 *
 * Built into `dist/server.mjs`, which the service's `main` names: `node .` starts it.
 */
import { type RequestHandler, serve } from '@platform/core/http/server';
import { createLogger } from '@platform/core/log';
import { isSecureOrigin } from '@platform/core/origin';

import { SITE_DOMAIN_SETTING, siteDomainProblem } from './site-domain.ts';

const SERVICE = 'app';

const log = createLogger({ service: SERVICE });

// The other settings are read at the first request. A wrong SITE_COOKIE_DOMAIN shows on no page of the app, only as a
// word that never comes on the public site, so the server ends here with the sentence that says why
// (docs/slices/P1-23.md, section 2).
const domainProblem = siteDomainProblem(process.env);
if (domainProblem !== undefined) {
  log.error(domainProblem, { setting: SITE_DOMAIN_SETTING });
  process.exit(1);
}

// The adapter starts a server of its own when its entry is loaded, unless it is told not to.
process.env['ASTRO_NODE_AUTOSTART'] = 'disabled';

/** What the adapter's built entry gives: its handler, and the host and port of the configuration. */
interface AdapterEntry {
  handler: RequestHandler;
  options: { host?: string | boolean; port?: number };
}

// Named by its place beside this file once both are built, so that the bundler leaves the import as it is.
const built = new URL('./server/entry.mjs', import.meta.url).href;
const entry = (await import(/* @vite-ignore */ built)) as AdapterEntry;

// The host and the port as the adapter's own start chooses them. Inside the framework a request's
// address names `localhost` and the port of the configuration either way: no host is trusted
// (`security.allowedDomains` is empty), and the public origin is a setting.
const configured = entry.options.host;
const host =
  process.env['HOST'] ??
  (typeof configured === 'string' ? configured : configured === true ? '0.0.0.0' : 'localhost');
const port = Number(process.env['PORT'] ?? entry.options.port ?? 8080);

const server = serve({
  handler: entry.handler,
  service: SERVICE,
  // Read as the settings read it. A setting out of form fails every request in the middleware, not the
  // start.
  secure: isSecureOrigin(process.env['APP_ORIGIN']),
  host,
  port,
});

// The adapter's own line at its start went with its start; this one is in the form of every other line
// of the services (docs/plan/02-architecture.md §12).
server.once('listening', () => {
  log.info('listening', { host, port });
});
server.on('error', (error: Error & { code?: string }) => {
  log.error('server error', { code: error.code ?? 'unknown' });
  process.exit(1);
});
