/**
 * A stand-in of the reading service (docs/slices/P3-02.md) on this machine: it keeps what it was asked and
 * answers with what the test sets, in the service's envelope or raw.
 */
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { ReaderService } from '../../src/finance/reader-service.ts';

export interface Asked {
  path: string;
  headers: IncomingHttpHeaders;
  body: {
    messages: { role: string; content: unknown }[];
    response_format: { type: string };
    [key: string]: unknown;
  };
}

/** The ten fields of an answer in form, an invented receipt's; a test changes the ones it is about. */
export const READ = {
  merchant: 'Example Shop SRL',
  merchantConfidence: 0.95,
  spentOn: '2026-07-02',
  spentOnConfidence: 0.9,
  total: '387.27',
  totalConfidence: 0.99,
  currency: 'MDL',
  currencyConfidence: 0.7,
  tax: '64.55',
  taxConfidence: 0.85,
} as const;

/** The service's envelope around `content`, with the model's own thoughts beside it as it sends them. */
export function envelope(content: unknown): string {
  return JSON.stringify({
    success: true,
    errors: [],
    messages: [],
    result: {
      choices: [
        {
          message: {
            role: 'assistant',
            reasoning: 'Example thoughts of the model',
            content: typeof content === 'string' ? content : JSON.stringify(content),
          },
        },
      ],
      usage: { total_tokens: 1 },
    },
  });
}

export interface StandIn {
  service: ReaderService;
  asked: Asked[];
  /** What the next questions are answered with. */
  answer: (respond: (response: ServerResponse) => void) => void;
  close: () => Promise<void>;
}

export async function readerStandIn(): Promise<StandIn> {
  const asked: Asked[] = [];
  let respond = (response: ServerResponse): void => {
    response.end(envelope(READ));
  };
  const server = createServer((request, response) => {
    const pieces: Buffer[] = [];
    request.on('data', (piece: Buffer) => pieces.push(piece));
    request.on('end', () => {
      asked.push({
        path: request.url ?? '',
        headers: request.headers,
        body: JSON.parse(Buffer.concat(pieces).toString('utf8')) as Asked['body'],
      });
      response.setHeader('content-type', 'application/json');
      respond(response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    service: {
      address: `http://127.0.0.1:${String(port)}`,
      account: '0123456789abcdef0123456789abcdef',
      token: 'example-token-for-tests-only',
    },
    asked,
    answer: (next) => {
      respond = next;
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
