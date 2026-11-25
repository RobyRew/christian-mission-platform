import { expect, test } from 'vitest';

import { GET } from '../src/pages/healthz.ts';

test('the health route answers 200 with the service name and is never cached', async () => {
  const response = GET();

  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(response.headers.get('cache-control')).toBe('no-store');
  await expect(response.json()).resolves.toEqual({ status: 'ok', service: 'web' });
});
