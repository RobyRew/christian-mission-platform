// The route of the history's file (docs/slices/P1-22.md, 3.9): `src/routes.ts` asks `exports.people` with a recent
// sign-in, one permission for a route, so the route asks `audit.read` itself; the file of whoever holds both is counted
// with their other exports. What stands in the file is in history.integration.test.ts.
//
// Every name is invented.
import type { APIContext } from 'astro';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { ReportError } from '@platform/db/reports/errors';

import { makeHistoryFile } from '../src/components/audit/file.ts';
import { GET } from '../src/pages/settings/history/file.ts';
import { actorNamed } from './support/shell-world.ts';

vi.mock('../src/components/audit/file.ts', () => ({ makeHistoryFile: vi.fn() }));

const FILE = {
  bytes: new Uint8Array([1, 2, 3]),
  contentType: 'application/example',
  name: 'history-2027-05-18.xlsx',
  rows: 1,
  columns: 7,
};

let next = 0;
/** A Director with the second factor, a new person each time, with `without` taken out of what they hold. */
function director(without?: string): Actor {
  const actor = actorNamed('director');
  next += 1;
  return {
    ...actor,
    person: `5eed0310-0000-4000-8000-${String(next).padStart(12, '0')}`,
    secondFactor: true,
    assignments: actor.assignments.map((each) => ({
      ...each,
      grants: each.grants.filter(({ permission }) => permission !== without),
    })),
  };
}

async function ask(actor: Actor, query = ''): Promise<Response> {
  const url = new URL(`https://app.example.org/settings/history/file${query}`);
  const context = {
    url,
    request: new Request(url),
    cookies: { get: () => undefined },
    locals: { access: { actor }, requestId: 'example-request-id', services: () => ({ pool: {} }) },
  };
  return await GET(context as unknown as APIContext);
}

beforeEach(() => {
  vi.mocked(makeHistoryFile).mockReset().mockResolvedValue(FILE);
});

describe('the file of the history', () => {
  test('is given to whoever may read the history, as a download no store keeps', async () => {
    const answer = await ask(director(), '?show=changes');
    expect(answer.status).toBe(200);
    expect(answer.headers.get('Content-Disposition')).toBe(`attachment; filename="${FILE.name}"`);
    expect(answer.headers.get('Cache-Control')).toBe('no-store');
    expect(vi.mocked(makeHistoryFile).mock.calls[0]?.[2].url.search).toBe('?show=changes');
  });

  test('is refused to whoever exports people and may not read the history, before anything is read', async () => {
    const answer = await ask(director('audit.read'));
    expect(answer.status).toBe(403);
    expect(await answer.text()).toBe('');
    expect(makeHistoryFile).not.toHaveBeenCalled();
  });

  test('is counted with the other exports of the person, and waits when there were many', async () => {
    const actor = director();
    for (let at = 0; at < 10; at += 1) expect((await ask(actor)).status).toBe(200);
    const answer = await ask(actor);
    expect(answer.status).toBe(429);
    expect(Number(answer.headers.get('Retry-After'))).toBeGreaterThan(0);
    // Somebody else is not held back.
    expect((await ask(director())).status).toBe(200);
  });

  test('of a filter out of form leads back to the page, which says so', async () => {
    vi.mocked(makeHistoryFile).mockRejectedValue(new ReportError('invalid', ['from']));
    const answer = await ask(director(), '?from=yesterday');
    expect([answer.status, answer.headers.get('Location')]).toEqual([
      303,
      '/settings/history?from=yesterday',
    ]);
  });
});
