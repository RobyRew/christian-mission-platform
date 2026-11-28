import { type IncomingHttpHeaders, request } from 'node:http';

export interface RawAnswer {
  status: number;
  /** The `Location` header, when the answer is a redirect. */
  location: string | undefined;
  headers: IncomingHttpHeaders;
  /** The number of bytes of the body. */
  length: number;
}

/**
 * Sends a GET with the path exactly as written. A browser, and the request fixture of the test runner,
 * rewrite a path before they send it (`%2e%2e` becomes a step up, for one); a server also has to hold
 * against a client that does not.
 */
export function rawGet(origin: string, path: string): Promise<RawAnswer> {
  const { hostname, port } = new URL(origin);
  return new Promise((resolve, reject) => {
    const sent = request({ hostname, port, path, method: 'GET' }, (response) => {
      let length = 0;
      response.on('data', (chunk: Buffer) => {
        length += chunk.length;
      });
      response.on('end', () => {
        resolve({
          status: response.statusCode ?? 0,
          location: response.headers.location,
          headers: response.headers,
          length,
        });
      });
    });
    sent.on('error', reject);
    sent.end();
  });
}
