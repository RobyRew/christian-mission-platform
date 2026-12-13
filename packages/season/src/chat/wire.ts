/**
 * The provisioning interface, the platform's calls to the chat service (docs/slices/P2-14.md, "The wire"):
 * a season's roster, a reset request, the unread totals. Every call carries the service credential; none
 * carries message content. Each answers an outcome and never throws for what the network or the service did.
 */
import { isId } from '@platform/core/access/scopes';

import { bearerOf, type ChatService } from './settings.ts';
import type { Roster } from './roster.ts';

/** What a call met: taken, refused by the service (4xx), not reached (network, time, 5xx), an answer out of form. */
export type WireFailure = 'refused' | 'unreachable' | 'answer';

export type WireOutcome<T> = { kind: 'done'; value: T } | { kind: 'failed'; failure: WireFailure };

/** How long a call waits for the service. */
export const WIRE_TIMEOUT_MS = 10_000;

/** The path of the provisioning interface under the service's origin. */
export const PROVISIONING_PATH = '/provisioning/v1';

/** The most unread a person's total holds, as the table's check does. */
const MOST_UNREAD = 1_000_000;

export interface WireOptions {
  /** The fetch to call through; the platform's own by default. */
  fetch?: typeof fetch;
}

async function call(
  service: ChatService,
  path: string,
  init: { method: 'GET' | 'PUT' | 'POST'; body?: unknown },
  options: WireOptions,
): Promise<{ kind: 'answered'; body: unknown } | { kind: 'failed'; failure: WireFailure }> {
  const send = options.fetch ?? fetch;
  let answer: Response;
  try {
    answer = await send(`${service.origin}${PROVISIONING_PATH}${path}`, {
      method: init.method,
      headers: {
        authorization: bearerOf(service),
        accept: 'application/json',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(WIRE_TIMEOUT_MS),
    });
  } catch {
    return { kind: 'failed', failure: 'unreachable' };
  }
  if (answer.status >= 500) return { kind: 'failed', failure: 'unreachable' };
  if (answer.status < 200 || answer.status >= 300) return { kind: 'failed', failure: 'refused' };
  const text = await answer.text().catch(() => undefined);
  if (text === undefined) return { kind: 'failed', failure: 'unreachable' };
  if (text === '') return { kind: 'answered', body: undefined };
  try {
    return { kind: 'answered', body: JSON.parse(text) as unknown };
  } catch {
    return { kind: 'failed', failure: 'answer' };
  }
}

/** Sends a season's whole roster with its digest. */
export async function sendRoster(
  service: ChatService,
  roster: Roster,
  digest: string,
  options: WireOptions = {},
): Promise<WireOutcome<true>> {
  const answered = await call(
    service,
    `/seasons/${roster.season}`,
    { method: 'PUT', body: { ...roster, digest } },
    options,
  );
  return answered.kind === 'failed' ? answered : { kind: 'done', value: true };
}

export interface ResetToSend {
  request: string;
  person: string;
  requestedBy: string;
  requestedAt: Date;
}

/** Sends a reset request; the service answers when it takes effect. */
export async function sendReset(
  service: ChatService,
  reset: ResetToSend,
  options: WireOptions = {},
): Promise<WireOutcome<Date>> {
  const answered = await call(
    service,
    '/resets',
    {
      method: 'POST',
      body: {
        request: reset.request,
        person: reset.person,
        requestedBy: reset.requestedBy,
        requestedAt: reset.requestedAt.toISOString(),
      },
    },
    options,
  );
  if (answered.kind === 'failed') return answered;
  const effective =
    typeof answered.body === 'object' && answered.body !== null && 'effectiveAt' in answered.body
      ? answered.body.effectiveAt
      : undefined;
  const at = typeof effective === 'string' ? new Date(effective) : undefined;
  if (at === undefined || Number.isNaN(at.getTime()) || at < reset.requestedAt) {
    return { kind: 'failed', failure: 'answer' };
  }
  return { kind: 'done', value: at };
}

/** A person's unread total, above 0. */
export interface UnreadTotal {
  person: string;
  unread: number;
}

/**
 * Fetches the unread totals of the people who have some. An entry out of form makes the whole answer out
 * of form: a badge drawn from half a list would be wrong for the other half.
 */
export async function fetchUnread(
  service: ChatService,
  options: WireOptions = {},
): Promise<WireOutcome<UnreadTotal[]>> {
  const answered = await call(service, '/unread', { method: 'GET' }, options);
  if (answered.kind === 'failed') return answered;
  const totals =
    typeof answered.body === 'object' && answered.body !== null && 'totals' in answered.body
      ? answered.body.totals
      : undefined;
  if (!Array.isArray(totals)) return { kind: 'failed', failure: 'answer' };
  const read: UnreadTotal[] = [];
  const seen = new Set<string>();
  for (const entry of totals as unknown[]) {
    if (typeof entry !== 'object' || entry === null) return { kind: 'failed', failure: 'answer' };
    const person = 'person' in entry ? entry.person : undefined;
    const unread = 'unread' in entry ? entry.unread : undefined;
    if (
      !isId(person) ||
      seen.has(person) ||
      typeof unread !== 'number' ||
      !Number.isInteger(unread) ||
      unread < 0
    ) {
      return { kind: 'failed', failure: 'answer' };
    }
    seen.add(person);
    if (unread > 0) read.push({ person, unread: Math.min(unread, MOST_UNREAD) });
  }
  return { kind: 'done', value: read };
}
