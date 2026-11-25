import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, test } from 'vitest';
import { z } from 'zod';

import { createManagementApi, expectShape, ProviderError } from '../src/management-api.ts';

const servers: Server[] = [];

/** A server that answers the token request, then every other request with one fixed answer. */
async function answering(status: number, body: string): Promise<string> {
  const server = createServer((request, response) => {
    request.resume();
    if (request.url === '/oidc/token') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ access_token: 'token' }));
      return;
    }
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

async function failure(status: number, body: string): Promise<ProviderError> {
  const api = createManagementApi({
    endpoint: await answering(status, body),
    appId: 'management-app',
    appSecret: 'management-secret-4X',
    resource: 'https://default.logto.app/api',
  });
  try {
    await api.patch('/api/connectors/connector-1', {
      config: { auth: { pass: 'sent-secret-8L' } },
    });
  } catch (error) {
    if (error instanceof ProviderError) return error;
    throw error;
  }
  throw new Error('the request was expected to fail');
}

describe('ProviderError', () => {
  test('names the request, the status and the code, and nothing of either body', async () => {
    const error = await failure(
      422,
      JSON.stringify({
        code: 'connector.invalid_config',
        message: 'the password answered-secret-6M is too short',
        data: { received: 'answered-secret-6M' },
      }),
    );

    expect(error.message).toBe(
      'PATCH /api/connectors/connector-1: status 422 (connector.invalid_config)',
    );
    expect(error).toMatchObject({
      name: 'ProviderError',
      method: 'PATCH',
      path: '/api/connectors/connector-1',
      status: 422,
      code: 'connector.invalid_config',
    });
    expect(Object.keys(error).sort()).toEqual(['code', 'method', 'name', 'path', 'status']);
    const everything = `${error.message} ${JSON.stringify(error)} ${error.stack ?? ''}`;
    expect(everything).not.toContain('answered-secret-6M');
    expect(everything).not.toContain('sent-secret-8L');
    expect(everything).not.toContain('management-secret-4X');
  });

  test('reduces a code that is not of the expected form to a fixed word', async () => {
    const sentence = await failure(400, JSON.stringify({ code: 'the value answered-secret-6M' }));
    const long = await failure(400, JSON.stringify({ code: 'x'.repeat(200) }));
    const other = await failure(400, JSON.stringify({ code: 42 }));

    expect(sentence.code).toBe('unrecognised_code');
    expect(sentence.message).not.toContain('answered-secret-6M');
    expect(long.code).toBe('unrecognised_code');
    expect(other.code).toBeNull();
  });

  test('reports an answer that is not JSON without repeating it', async () => {
    const error = await failure(502, '<html>gateway answered-secret-6M</html>');

    expect(error).toMatchObject({ status: 502, code: 'unreadable_answer' });
    expect(error.message).not.toContain('answered-secret-6M');
  });
});

describe('expectShape', () => {
  test('returns the answer when it has the shape, and names only the request when it has not', () => {
    const shape = z.looseObject({ id: z.string() });

    expect(expectShape(shape, { id: 'a', extra: 1 }, 'GET', '/api/things')).toMatchObject({
      id: 'a',
    });
    try {
      expectShape(shape, { id: 7, secret: 'answered-secret-6M' }, 'GET', '/api/things');
      expect.unreachable('the answer has another shape');
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).message).toBe(
        'GET /api/things: status 200 (unexpected_answer)',
      );
    }
  });
});
