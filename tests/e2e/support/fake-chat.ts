/**
 * The stand-in of the chat service for the browser harness (docs/slices/P2-14.md, "The wire"). It honours
 * the platform's side of the contract and nothing of the chat itself: no message, no key, no conversation
 * that can be written in.
 *
 * - `PUT /provisioning/v1/seasons/{season}`: keeps a season's roster whole (204).
 * - `POST /provisioning/v1/resets`: keeps a reset request and answers `{ effectiveAt }`, 24 hours after it
 *   was asked; the same request twice is one.
 * - `GET /provisioning/v1/unread`: answers the totals a test set (`POST /test/unread`).
 *   Each of the three refuses a call without `Authorization: Bearer <secret>` with 401.
 * - `GET /`: the page `app`'s frame opens. Its script (`/client.js`) reads the ticket from the fragment and
 *   posts it to `POST /session`, which redeems it at `app`'s hook with the credential and answers the
 *   person's name and conversations as the kept rosters say; the page writes them out. Its policy lets only
 *   `app` frame it.
 * - `GET /test/state`: what it was sent, for a test to read; `POST /test/unread` sets the totals.
 *
 * Started by `startFakeChat`, or as a script: `node support/fake-chat.ts`, which listens at
 * `CHAT_STAND_IN.origin` (or `FAKE_CHAT_PORT`) for `APP_ORIGIN` (or `FAKE_CHAT_APP_ORIGIN`). It exists for
 * tests only.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';

import { APP_ORIGIN, CHAT_STAND_IN } from './servers.ts';

export interface FakeChatOptions {
  port: number;
  secret: string;
  /** The origin of `app`: the one that may frame the page, and where a ticket is redeemed. */
  appOrigin: string;
}

interface Member {
  person: string;
  part: string;
}

interface Conversation {
  key: string;
  kind: string;
  name: string | null;
  open: boolean;
  members: Member[];
}

interface Person {
  person: string;
  name: string;
  gate: string;
  supervised: boolean;
}

interface SeasonRoster {
  season: string;
  name: { en: string };
  people: Person[];
  conversations: Conversation[];
}

/** What the stand-in was sent, and the totals it answers. */
export interface FakeChatState {
  rosters: Record<string, SeasonRoster>;
  resets: { request: string; person: string; requestedBy: string; requestedAt: string }[];
  unread: { person: string; unread: number }[];
  /** The people a ticket was redeemed for, in order. */
  sessions: string[];
}

const BODY_MAX = 1_048_576;

const CLIENT_SCRIPT = `(function () {
  'use strict';
  var out = document.getElementById('chat');
  function line(text, tag) {
    var element = document.createElement(tag || 'p');
    element.textContent = text;
    out.appendChild(element);
  }
  var fragment = new URLSearchParams(location.hash.slice(1));
  var ticket = fragment.get('ticket');
  history.replaceState(null, '', location.pathname);
  if (!ticket) { line('No ticket.'); return; }
  fetch('/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ticket: ticket })
  }).then(function (answer) {
    return answer.json().then(function (body) { return { status: answer.status, body: body }; });
  }).then(function (result) {
    out.textContent = '';
    if (result.status !== 200) { line('The ticket was refused (' + result.status + ').'); return; }
    line('Signed in as ' + result.body.name, 'h1');
    result.body.seasons.forEach(function (season) {
      line(season.name, 'h2');
      if (season.gate !== 'open') { line('Waiting for a guardian\\u2019s consent.'); return; }
      season.conversations.forEach(function (conversation) {
        line((conversation.name || 'Leaders') + ' \\u00b7 ' + conversation.members + ' members \\u00b7 ' +
          (conversation.open ? 'open' : 'closed'));
      });
    });
  });
})();
`;

const PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chat stand-in</title><script src="/client.js" defer></script></head>
<body><main id="chat"><p>Opening the chat…</p></main></body>
</html>
`;

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const bytes = chunk as Buffer;
    total += bytes.length;
    if (total > BODY_MAX) throw new Error('body too large');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(response: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    response.writeHead(status).end();
    return;
  }
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

/** Starts the stand-in; resolves once it listens. */
export async function startFakeChat(
  options: FakeChatOptions,
): Promise<{ state: FakeChatState; close: () => Promise<void> }> {
  const state: FakeChatState = { rosters: {}, resets: [], unread: [], sessions: [] };
  const authorized = (request: IncomingMessage): boolean =>
    request.headers.authorization === `Bearer ${options.secret}`;
  const policy = `default-src 'self'; frame-ancestors ${options.appOrigin}; base-uri 'none'`;

  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://stand-in');
      const method = request.method ?? 'GET';
      const season = /^\/provisioning\/v1\/seasons\/([0-9a-f-]{36})$/.exec(url.pathname);
      if (url.pathname.startsWith('/provisioning/') && !authorized(request)) {
        send(response, 401, { error: 'credential' });
      } else if (season !== null && method === 'PUT') {
        const roster = JSON.parse(await bodyOf(request)) as SeasonRoster;
        state.rosters[season[1] ?? ''] = roster;
        send(response, 204);
      } else if (url.pathname === '/provisioning/v1/resets' && method === 'POST') {
        const reset = JSON.parse(await bodyOf(request)) as FakeChatState['resets'][number];
        if (!state.resets.some((kept) => kept.request === reset.request)) state.resets.push(reset);
        const effectiveAt = new Date(Date.parse(reset.requestedAt) + 24 * 3600 * 1000);
        send(response, 200, { effectiveAt: effectiveAt.toISOString() });
      } else if (url.pathname === '/provisioning/v1/unread' && method === 'GET') {
        send(response, 200, { totals: state.unread });
      } else if (url.pathname === '/' && method === 'GET') {
        response
          .writeHead(200, {
            'content-type': 'text/html; charset=utf-8',
            'content-security-policy': policy,
            'cache-control': 'no-store',
          })
          .end(PAGE);
      } else if (url.pathname === '/client.js' && method === 'GET') {
        response
          .writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' })
          .end(CLIENT_SCRIPT);
      } else if (url.pathname === '/session' && method === 'POST') {
        const { ticket } = JSON.parse(await bodyOf(request)) as { ticket?: unknown };
        const answer = await fetch(`${options.appOrigin}/hooks/chat/ticket`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${options.secret}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ ticket }),
        });
        if (answer.status !== 200) {
          send(response, answer.status, { error: 'refused' });
          return;
        }
        const { person } = (await answer.json()) as { person: string };
        state.sessions.push(person);
        const seasons = Object.values(state.rosters).flatMap((roster) => {
          const own = roster.people.find((entry) => entry.person === person);
          if (own === undefined) return [];
          return [
            {
              name: roster.name.en,
              gate: own.gate,
              conversations: roster.conversations
                .filter((conversation) =>
                  conversation.members.some((member) => member.person === person),
                )
                .map((conversation) => ({
                  name: conversation.name,
                  open: conversation.open,
                  members: conversation.members.length,
                })),
            },
          ];
        });
        const name =
          Object.values(state.rosters)
            .flatMap((roster) => roster.people)
            .find((entry) => entry.person === person)?.name ?? person;
        send(response, 200, { person, name, seasons });
      } else if (url.pathname === '/test/state' && method === 'GET') {
        send(response, 200, state);
      } else if (url.pathname === '/test/unread' && method === 'POST') {
        state.unread = (
          JSON.parse(await bodyOf(request)) as { totals: FakeChatState['unread'] }
        ).totals;
        send(response, 204);
      } else {
        send(response, 404, { error: 'not found' });
      }
    })().catch(() => {
      if (!response.headersSent) send(response, 400, { error: 'form' });
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(options.port, '127.0.0.1', resolve);
  });
  return {
    state,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const chat = await startFakeChat({
    port: Number(process.env['FAKE_CHAT_PORT'] ?? new URL(CHAT_STAND_IN.origin).port),
    secret: CHAT_STAND_IN.secret,
    appOrigin: process.env['FAKE_CHAT_APP_ORIGIN'] ?? APP_ORIGIN,
  });
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void chat.close();
    });
  }
}
