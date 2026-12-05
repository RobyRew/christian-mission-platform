/**
 * Starts the stand-in of the bot check for a browser test run; playwright.config.ts runs this file
 * (docs/slices/P1-09.md, decision 10 and "Directories this slice owns").
 *
 * It listens at `BOT_CHECK_ORIGIN`, which the fifth instance of the site is started with as
 * `TURNSTILE_ORIGIN`, and answers the two paths of the vendor the site uses:
 *
 * - `GET /turnstile/v0/api.js`: a script in place of the vendor's invisible widget. It speaks the part of
 *   the widget's interface a page uses (the element of class `cf-turnstile` with its `data-` attributes,
 *   `window.turnstile` with `render`, `reset`, `getResponse`, `execute`, `remove`, `ready` and
 *   `isExpired`, and the script's `render=explicit` and `onload` parameters). A moment after a widget is
 *   drawn it writes its token into the hidden field `cf-turnstile-response` inside the widget's element
 *   and calls the widget's callback with it. The token is `BOT_CHECK.passToken`, or the string a test put
 *   in `window[BOT_CHECK.tokenGlobal]` before the page's scripts ran.
 * - `POST /turnstile/v0/siteverify`: passes the token `BOT_CHECK.passToken` and refuses any other, in the
 *   vendor's form of answer. A request with another secret, or one that carries the visitor's address
 *   (`remoteip`, which the site never sends), is refused as well, so a test sees it. The token
 *   `BOT_CHECK.slowToken` is answered only after `BOT_CHECK.slowAnswerMs`, and refused.
 *
 * It exists for tests only and draws nothing a person sees.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { BOT_CHECK, BOT_CHECK_ORIGIN, WEB_HOME_ORIGIN } from './servers.ts';

/** The largest body the verification reads: the site posts a secret, a token and an id. */
const BODY_MAX = 16_384;

/** How long the script waits after drawing a widget before it gives the token, as a widget takes a moment. */
const TOKEN_DELAY_MS = 250;

/**
 * The widget's script. It is plain script for the browser, kept in a string so that this process serves it
 * as it is; it sets no `style` and adds no inline script, so the page's policy only has to allow its
 * origin. A callback named by `data-callback` is looked up when the token is given, and again every 50 ms
 * for up to 10 seconds, since the page's own script may define it after this one has run.
 */
const WIDGET_SCRIPT = `(function () {
  'use strict';
  var TOKEN_GLOBAL = ${JSON.stringify(BOT_CHECK.tokenGlobal)};
  var PASS_TOKEN = ${JSON.stringify(BOT_CHECK.passToken)};
  var FIELD_NAME = ${JSON.stringify(BOT_CHECK.responseField)};
  var DELAY_MS = ${String(TOKEN_DELAY_MS)};
  var current = document.currentScript;
  var params = current && current.src ? new URL(current.src).searchParams : new URLSearchParams();
  var widgets = new Map();
  var next = 0;

  function token() {
    var chosen = window[TOKEN_GLOBAL];
    return typeof chosen === 'string' ? chosen : PASS_TOKEN;
  }

  function setting(element, options, name) {
    if (options && options[name] !== undefined) return options[name];
    var value = element.getAttribute('data-' + name);
    return value === null ? undefined : value;
  }

  function named(value) {
    if (typeof value === 'function') return value;
    if (typeof value === 'string' && typeof window[value] === 'function') return window[value];
    return undefined;
  }

  function give(id) {
    var widget = widgets.get(id);
    if (widget === undefined) return;
    var value = token();
    widget.response = value;
    if (widget.field !== null) widget.field.value = value;
    var tries = 0;
    (function call() {
      if (widgets.get(id) !== widget || widget.response !== value) return;
      var callback = named(widget.callback);
      if (callback !== undefined) {
        callback(value);
        return;
      }
      tries += 1;
      if (typeof widget.callback === 'string' && tries < 200) setTimeout(call, 50);
    })();
  }

  function elementOf(target) {
    if (typeof target === 'string') return document.querySelector(target);
    return target instanceof HTMLElement ? target : null;
  }

  function idOf(target) {
    if (target === undefined || target === null) {
      var first = widgets.keys().next();
      return first.done ? undefined : first.value;
    }
    if (typeof target === 'string' && widgets.has(target)) return target;
    var element = elementOf(target);
    return element === null ? undefined : element.getAttribute('data-bot-check-widget') || undefined;
  }

  function render(target, options) {
    var element = elementOf(target);
    if (element === null) throw new Error('bot check stand-in: no element to draw the widget in');
    var drawn = element.getAttribute('data-bot-check-widget');
    if (drawn !== null && widgets.has(drawn)) return drawn;
    var id = 'bot-check-' + String(next);
    next += 1;
    element.setAttribute('data-bot-check-widget', id);
    var field = null;
    var wanted = setting(element, options, 'response-field');
    if (wanted !== false && wanted !== 'false') {
      field = document.createElement('input');
      field.type = 'hidden';
      field.name = setting(element, options, 'response-field-name') || FIELD_NAME;
      element.appendChild(field);
    }
    widgets.set(id, {
      element: element,
      field: field,
      callback: setting(element, options, 'callback'),
      response: undefined,
    });
    setTimeout(function () { give(id); }, DELAY_MS);
    return id;
  }

  function reset(target) {
    var id = idOf(target);
    var widget = id === undefined ? undefined : widgets.get(id);
    if (widget === undefined) return;
    widget.response = undefined;
    if (widget.field !== null) widget.field.value = '';
    setTimeout(function () { give(id); }, DELAY_MS);
  }

  function remove(target) {
    var id = idOf(target);
    var widget = id === undefined ? undefined : widgets.get(id);
    if (widget === undefined) return;
    if (widget.field !== null) widget.field.remove();
    widget.element.removeAttribute('data-bot-check-widget');
    widgets.delete(id);
  }

  function getResponse(target) {
    var id = idOf(target);
    var widget = id === undefined ? undefined : widgets.get(id);
    return widget === undefined ? undefined : widget.response;
  }

  function execute(target, options) {
    var id = idOf(target);
    if (id === undefined) {
      if (target !== undefined && target !== null) render(target, options);
      return;
    }
    setTimeout(function () { give(id); }, DELAY_MS);
  }

  function ready(callback) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { callback(); }, { once: true });
    } else {
      callback();
    }
  }

  window.turnstile = {
    render: render,
    reset: reset,
    remove: remove,
    getResponse: getResponse,
    execute: execute,
    ready: ready,
    isExpired: function () { return false; },
  };

  ready(function () {
    if (params.get('render') !== 'explicit') {
      document.querySelectorAll('.cf-turnstile').forEach(function (element) { render(element); });
    }
    var onload = named(params.get('onload'));
    if (onload !== undefined) onload();
  });
})();
`;

/** Answers `status` with `body` as JSON. */
function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

/** The body of `request` as text, or `undefined` when it is longer than `BODY_MAX` bytes. */
function readBody(request: IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_MAX) over = true;
      if (!over) chunks.push(chunk);
    });
    request.on('end', () => {
      resolve(over ? undefined : Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', reject);
  });
}

/**
 * The text fields of a verification request: the vendor takes a form body or a JSON object. A field that
 * is not text is left out; a body of another type, or JSON that is not an object, gives `undefined`.
 */
function fieldsOf(body: string, type: string): Map<string, string> | undefined {
  if (type.startsWith('application/x-www-form-urlencoded')) {
    return new Map(new URLSearchParams(body));
  }
  if (!type.startsWith('application/json')) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const fields = new Map<string, string>();
  for (const [name, value] of Object.entries(parsed)) {
    if (typeof value === 'string') fields.set(name, value);
  }
  return fields;
}

/** Waits `ms` milliseconds. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** A refusal in the vendor's form of answer, with its error codes. */
function refusal(...codes: string[]): Record<string, unknown> {
  return { success: false, 'error-codes': codes, messages: [] };
}

/** Answers a verification request: see the comment at the top of this file. */
async function verify(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const body = await readBody(request);
  if (body === undefined) {
    json(response, 413, refusal('bad-request'));
    return;
  }
  const fields = fieldsOf(body, (request.headers['content-type'] ?? '').toLowerCase());
  if (fields === undefined) {
    json(response, 400, refusal('bad-request'));
    return;
  }
  const secret = fields.get('secret');
  const token = fields.get('response');
  if (secret === undefined || secret === '') {
    json(response, 200, refusal('missing-input-secret'));
    return;
  }
  if (secret !== BOT_CHECK.secret) {
    json(response, 200, refusal('invalid-input-secret'));
    return;
  }
  // The site sends no address of the visitor (decision 10); a request with one is refused, not ignored.
  if (fields.has('remoteip')) {
    json(response, 200, refusal('bad-request'));
    return;
  }
  if (token === undefined || token === '') {
    json(response, 200, refusal('missing-input-response'));
    return;
  }
  if (token === BOT_CHECK.slowToken) {
    await pause(BOT_CHECK.slowAnswerMs);
    if (!response.destroyed) json(response, 200, refusal('invalid-input-response'));
    return;
  }
  if (token !== BOT_CHECK.passToken) {
    json(response, 200, refusal('invalid-input-response'));
    return;
  }
  // With a test secret the site compares neither `action` nor `hostname` (decision 10); both are given
  // as the vendor gives them, the action empty and the host the fifth instance's.
  json(response, 200, {
    success: true,
    'error-codes': [],
    challenge_ts: new Date().toISOString(),
    hostname: new URL(WEB_HOME_ORIGIN).hostname,
    action: '',
    cdata: '',
  });
}

const server = createServer((request, response) => {
  const path = new URL(request.url ?? '/', BOT_CHECK_ORIGIN).pathname;
  if (path === '/turnstile/v0/api.js') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }
    response.writeHead(200, {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'no-store',
      // A page may load the script with `crossorigin`; the vendor's script is served to any origin too.
      'access-control-allow-origin': '*',
    });
    response.end(request.method === 'HEAD' ? undefined : WIDGET_SCRIPT);
    return;
  }
  if (path === '/turnstile/v0/siteverify') {
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST' }).end();
      return;
    }
    verify(request, response).catch(() => {
      if (!response.headersSent) json(response, 500, refusal('internal-error'));
      else response.end();
    });
    return;
  }
  response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
});

const { hostname, port } = new URL(BOT_CHECK_ORIGIN);
server.listen(Number(port), hostname);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close();
    // A slow verification may still be open; the process ends without waiting for it.
    server.closeAllConnections();
  });
}
