/**
 * The server each service runs around the adapter's handler (docs/slices/P0-10.md, decisions 1 and 2).
 *
 * It refuses a request target outside normal form with 400 and an empty body before the handler, and so
 * the framework, reads it. It sets the base headers before the handler runs, so that every answer carries
 * them: the handler's own, and the files of the build, which the adapter answers without the middleware.
 *
 * Beside them it sets `Content-Security-Policy` to the five directives in their narrowest form
 * (`policyHeader` with no option but the service; docs/slices/P1-04.md, ruling 20). The adapter writes an
 * answer's own headers over the ones set here, so an answer that carries a policy of its own, such as the
 * one the middleware decided, replaces it; an answer the framework writes past the middleware (its own
 * answer to an error, a redirect, a refusal of an encoding) leaves with these directives instead of none.
 *
 * The answers Node would write by itself are written here instead, with the same headers and policy: to
 * a request its parser cannot read, and to an expectation the server does not meet. A handler that
 * throws, or whose promise rejects, is answered with 500 and no body, or has its connection ended when
 * its answer had begun.
 */

import {
  createServer,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from 'node:http';
import { type Socket } from 'node:net';

import { baseHeaders, policyHeader, type Service } from './headers.ts';
import { isNormalTarget } from './request-target.ts';

export type RequestHandler = (
  request: IncomingMessage,
  response: ServerResponse,
) => void | Promise<void>;

export interface ServeOptions {
  /** The adapter's handler. */
  handler: RequestHandler;
  service: Service;
  /** The service's origin is `https`. */
  secure: boolean;
  host: string;
  port: number;
}

/** An answer with no body, closed at once when `close` is set. */
function emptyAnswer(response: ServerResponse, status: number): void {
  response.statusCode = status;
  response.setHeader('Content-Length', '0');
  response.end();
}

/**
 * The status Node's own parser answers for an error it meets before a request exists: a head too long,
 * a head that took too long, anything else unreadable.
 */
function clientErrorStatus(error: Error & { code?: string }): { status: number; reason: string } {
  if (error.code === 'HPE_HEADER_OVERFLOW') {
    return { status: 431, reason: 'Request Header Fields Too Large' };
  }
  if (error.code === 'ERR_HTTP_REQUEST_TIMEOUT') return { status: 408, reason: 'Request Timeout' };
  return { status: 400, reason: 'Bad Request' };
}

/** Starts the service's server on `host` and `port` and returns it. */
export function serve(options: ServeOptions): Server {
  // The base headers and the server's policy, set on every answer this server sends.
  const headers: Readonly<Record<string, string>> = Object.freeze({
    ...baseHeaders(options.service, options.secure),
    'Content-Security-Policy': policyHeader({ service: options.service }),
  });

  /** Answers one request. `expectsContinue`: the sender waits for a word before it sends its body. */
  const answer = (
    request: IncomingMessage,
    response: ServerResponse,
    expectsContinue: boolean,
  ): void => {
    response.setHeaders(new Map(Object.entries(headers)));
    if (!isNormalTarget(request.url ?? '')) {
      emptyAnswer(response, 400);
      return;
    }
    if (expectsContinue) response.writeContinue();
    const fail = (): void => {
      if (response.headersSent) response.destroy();
      else emptyAnswer(response, 500);
    };
    try {
      const result = options.handler(request, response);
      if (result instanceof Promise) result.catch(fail);
    } catch {
      fail();
    }
  };

  const server = createServer((request, response) => {
    answer(request, response, false);
  });

  // With no listener Node tells the sender to go on before the request reaches the listener above; the
  // path rule comes first here, so a request it refuses is not asked for its body.
  server.on('checkContinue', (request: IncomingMessage, response: ServerResponse) => {
    answer(request, response, true);
  });

  // With no listener Node writes this refusal itself, with no header of the service.
  server.on('checkExpectation', (_request: IncomingMessage, response: ServerResponse) => {
    response.setHeaders(new Map(Object.entries(headers)));
    emptyAnswer(response, 417);
  });

  // A request Node's parser cannot read never reaches the handler above, and Node's own answer to it
  // carries no header; this answer is the same status with the base headers and the server's policy.
  server.on('clientError', (error: Error & { code?: string }, socket: Socket) => {
    if (error.code === 'ECONNRESET' || !socket.writable) {
      socket.destroy();
      return;
    }
    const { status, reason } = clientErrorStatus(error);
    const fields: OutgoingHttpHeaders = {
      ...headers,
      'Content-Length': '0',
      Connection: 'close',
    };
    const head = Object.entries(fields)
      .map(([name, value]) => `${name}: ${String(value)}\r\n`)
      .join('');
    socket.end(`HTTP/1.1 ${status} ${reason}\r\n${head}\r\n`);
  });

  server.listen(options.port, options.host);
  return server;
}
