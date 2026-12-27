/**
 * What "For me" reads (docs/slices/P1-23.md, sections 4 and 10): the notifications of the person of this session, the
 * newest fifty, in their own context (`asOwn`), where the database gives a person their own rows alone. Whoever sees the
 * list has read it, so the rows it shows are marked read with the reading and are drawn once more as new; a browser that
 * fetches the page before anybody opens it marks nothing, and neither does a request for the head of the answer alone
 * (`HEAD`), which shows nobody a row. The rows read before stay as they were.
 */
import type { Locale, Translate } from '@platform/i18n';
import type { AstroGlobal } from 'astro';

import { applicantRequest, asOwn } from '../../applicant.ts';
import { failure } from '../staff/refusal.ts';
import { type ListPage, loadList, loadSeen } from './load.ts';

export interface ForMe {
  locale: Locale;
  t: Translate;
  page: ListPage;
  /** The list could not be read; the failure is logged by its name and code. */
  failed: boolean;
}

/** Whether the answer is seen by nobody yet: asked for ahead of the person, or for its head alone. */
export function isUnseen({ method, headers }: Pick<Request, 'method' | 'headers'>): boolean {
  return (
    method === 'HEAD' ||
    /prefetch|prerender/.test(`${headers.get('sec-purpose') ?? ''} ${headers.get('purpose') ?? ''}`)
  );
}

export async function readForMe(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
): Promise<ForMe> {
  const { person, locale, t } = await applicantRequest(astro);
  const { locals, request } = astro;
  let page: ListPage = { rows: [], subjects: new Map() };
  let failed = false;
  if (person !== undefined) {
    try {
      const { pool } = locals.services();
      page = await asOwn(pool, person, isUnseen(request) ? loadList : loadSeen);
    } catch (error) {
      failure(error, 'notifications failed', {
        requestId: locals.requestId,
        page: 'notifications',
      });
      failed = true;
    }
  }
  return { locale, t, page, failed };
}
