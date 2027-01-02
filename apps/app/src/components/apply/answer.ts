/**
 * What the two addresses of an applicant share of a request and its answer (docs/slices/P1-19.md, "The
 * contract"): the body of a post, whichever form it came in, and the answer in JSON a script asks for.
 */
import { CODE_BUCKETS, type CodeBuckets } from '../../limit.ts';
import { FormRefusal, readForm } from '../../staff.ts';
import { mediaTypeOf, readUploadForm, UploadRefusal } from '../../upload.ts';

import type { OneAnswer } from './one.ts';

/** A body that was not read: too large, of another type, or no form. */
export class Unread extends Error {
  readonly status: 400 | 413 | 415;

  constructor(status: 400 | 413 | 415) {
    super(`The form was refused with ${String(status)}`);
    this.name = 'Unread';
    this.status = status;
  }
}

/**
 * The form of a post, `multipart/form-data` or not, its body capped and counted while it is read. A large body takes
 * no place here: the page that reads one has made room for it, by the client address (./handle.ts).
 */
export async function readPost(request: Request, maxBytes: number): Promise<FormData> {
  try {
    if (mediaTypeOf(request) === 'multipart/form-data') {
      return await readUploadForm(request, null, maxBytes);
    }
    const data = new FormData();
    for (const [name, value] of await readForm(request, maxBytes)) data.append(name, value);
    return data;
  } catch (error) {
    if (error instanceof FormRefusal) throw new Unread(error.status);
    if (error instanceof UploadRefusal && error.status !== 503) throw new Unread(error.status);
    throw error;
  }
}

/** Whether the request asks for JSON: the form's script does, a browser's own post never. */
export function wantsJson(request: Request): boolean {
  const accept = (request.headers.get('accept') ?? '').toLowerCase();
  return accept.includes('application/json') && !accept.includes('text/html');
}

/** The status of each answer (the table of the contract). */
function statusOf(answer: OneAnswer, refused: number): number {
  switch (answer.state) {
    case 'code':
    case 'sent':
      return 200;
    case 'faults':
    case 'code-fault':
      return 422;
    case 'exists':
    case 'closed':
      return 409;
    case 'limited':
      return 429;
    case 'unavailable':
      return 503;
    case 'refused':
      return refused;
  }
}

/** The answer in JSON, stored by no one. `refused` is the status of a `refused`. */
export function jsonAnswer(answer: OneAnswer, refused = 400): Response {
  const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  if (answer.state === 'limited') headers.set('Retry-After', String(answer.seconds));
  return Response.json(answer, { status: statusOf(answer, refused), headers });
}

/** What a caller may put in place of the process's own buckets: the tests do. */
export function bucketsOf(options: { codes?: CodeBuckets }): CodeBuckets {
  return options.codes ?? CODE_BUCKETS;
}
