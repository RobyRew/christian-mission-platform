/**
 * How often a page of the site is opened (docs/slices/P1-22.md, repair 40; packages/db/migrations/0107_page_visits.sql):
 * a day, a page and a number, and nothing of the visitor. No cookie is set, no address is written down, and nothing tells
 * two visits of one person from those of two: what the list of the pages in `app` says is that a page is opened.
 *
 * The server counts, so a browser that lets no script measure it is counted like any other. What is no visit is left
 * out: a page a browser fetched before anybody asked for it, a program that says it is one, an answer that is not the
 * page, and a test address.
 *
 * As with a press of Donate, one address counts so many at once and then a few a minute, so that nobody writes the
 * number themselves; the addresses are held in memory by the limit alone.
 */
import type { PageKey } from '@platform/content/blocks';
import { type LimitContext, limitKey } from '@platform/core/http/client-address';
import { TokenBucket } from '@platform/core/http/rate-limit';
import type { Logger } from '@platform/core/log';
import type { Queryable } from '@platform/db/context';

import { failureFields, webDatabase } from './database.ts';
import type { WebSettings } from './settings.ts';

/** The pages that are counted, by the pattern of their route. */
const PAGES: Readonly<Record<string, PageKey>> = {
  '/': 'home',
  '/rules': 'rules',
  '/about': 'about',
  '/get-involved': 'get-involved',
  '/privacy': 'privacy',
  '/terms': 'terms',
};

/** One address counts 30 pages at once, and gets one back every ten seconds; at most 10,000 addresses are held. */
export const VISIT_LIMIT = { capacity: 30, refillPerSecond: 0.1, maxKeys: 10_000 } as const;

const BUCKET = new TokenBucket({ ...VISIT_LIMIT });

/** What a program that reads pages calls itself. */
const PROGRAM = /bot\b|bot\/|crawl|spider|slurp|preview|monitor|headless|curl|wget|python|scrap/i;

/** The page a visit is of, or nothing for what is no visit. */
export function visitOf(
  request: Pick<Request, 'method' | 'headers'>,
  routePattern: string,
  response: Pick<Response, 'status' | 'headers'>,
): PageKey | undefined {
  const page = PAGES[routePattern];
  if (page === undefined || request.method !== 'GET' || response.status !== 200) return undefined;
  const type = response.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('text/html')) return undefined;
  const { headers } = request;
  const purpose = `${headers.get('sec-purpose') ?? ''} ${headers.get('purpose') ?? ''}`;
  if (/prefetch|prerender/i.test(purpose)) return undefined;
  const agent = headers.get('user-agent') ?? '';
  return agent === '' || PROGRAM.test(agent) ? undefined : page;
}

export interface VisitContext extends LimitContext {
  readonly routePattern: string;
  readonly locals: {
    readonly settings: Pick<WebSettings, 'preview' | 'trustedProxies'>;
    readonly requestId?: string;
  };
}

/** What a caller may put in place of the process's own: the tests do. */
export interface VisitOptions {
  database?: Queryable;
  bucket?: TokenBucket;
  log?: Logger;
}

/**
 * Counts one visit of a page. It never rejects and nobody waits for it: a failure is one log line with the error's name
 * and code.
 */
export async function countVisit(
  context: VisitContext,
  response: Pick<Response, 'status' | 'headers'>,
  options: VisitOptions = {},
): Promise<void> {
  const { settings, requestId } = context.locals;
  const page = visitOf(context.request, context.routePattern, response);
  if (page === undefined || settings.preview) return;
  try {
    const database = options.database ?? webDatabase().pool?.();
    if (database === undefined) return;
    const bucket = options.bucket ?? BUCKET;
    if (!bucket.take(limitKey(context, settings.trustedProxies ?? new Set())).allowed) return;
    await database.query('select public.count_page_visit($1)', [page]);
  } catch (error) {
    (options.log ?? webDatabase().log).error('page visit count failed', {
      ...(requestId === undefined ? {} : { requestId }),
      ...failureFields(error),
    });
  }
}
