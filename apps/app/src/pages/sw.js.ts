import type { APIRoute } from 'astro';

import { serviceWorkerScript } from '../portal/worker.ts';

export const prerender = false;

/**
 * The portal's service worker (docs/slices/P2-02.md, decision 10): its script, from the root so that its
 * scope is the whole service. A browser asks for it again at each visit and compares the bytes, so it is
 * kept by no cache.
 */
export const GET = (() =>
  new Response(serviceWorkerScript(), {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-cache',
    },
  })) satisfies APIRoute;
