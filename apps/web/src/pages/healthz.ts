import type { APIRoute } from 'astro';

export const prerender = false;

/**
 * Answers the host's HTTP probe (docs/plan/02-architecture.md §12). It reports that this process serves
 * requests; it checks no dependency.
 */
export const GET = (() =>
  Response.json(
    { status: 'ok', service: 'web' },
    { headers: { 'cache-control': 'no-store' } },
  )) satisfies APIRoute;
