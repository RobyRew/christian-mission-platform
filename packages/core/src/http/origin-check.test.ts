import { describe, expect, test } from 'vitest';

import { checkOrigin } from './origin-check.ts';

const ORIGIN = 'https://app.example.org';

function request(
  method: string,
  headers: Record<string, string> = {},
): { method: string; headers: Headers } {
  return { method, headers: new Headers(headers) };
}

const CHANGING = ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

describe('checkOrigin for GET and HEAD', () => {
  test.each(['GET', 'HEAD'])('passes %s with no header at all', (method) => {
    expect(checkOrigin(request(method), ORIGIN)).toBe('pass');
  });

  test.each(['GET', 'HEAD'])('passes %s whatever the headers say', (method) => {
    const hostile = request(method, {
      Origin: 'https://evil.example.net',
      Host: 'evil.example.net',
      'X-Forwarded-Host': 'evil.example.net',
    });
    expect(checkOrigin(hostile, ORIGIN)).toBe('pass');
    expect(checkOrigin(request(method, { Origin: 'null' }), ORIGIN)).toBe('pass');
  });
});

describe.each(CHANGING)('checkOrigin for %s', (method) => {
  test('passes an exact origin with a matching Host', () => {
    expect(checkOrigin(request(method, { Origin: ORIGIN, Host: 'app.example.org' }), ORIGIN)).toBe(
      'pass',
    );
  });

  test('passes an exact origin with a matching X-Forwarded-Host, whatever Host says', () => {
    const headers = {
      Origin: ORIGIN,
      'X-Forwarded-Host': 'app.example.org',
      Host: '127.0.0.1:4401',
    };
    expect(checkOrigin(request(method, headers), ORIGIN)).toBe('pass');
  });

  test('fails with no Origin and no Referer', () => {
    expect(checkOrigin(request(method, { Host: 'app.example.org' }), ORIGIN)).toBe('no-origin');
    expect(checkOrigin(request(method), ORIGIN)).toBe('no-origin');
  });

  test('fails with Origin null', () => {
    expect(checkOrigin(request(method, { Origin: 'null', Host: 'app.example.org' }), ORIGIN)).toBe(
      'origin',
    );
  });

  test('fails with an Origin that does not parse', () => {
    for (const bad of ['not a url', '://', 'app.example.org', '']) {
      const result = checkOrigin(request(method, { Origin: bad, Host: 'app.example.org' }), ORIGIN);
      expect(result).not.toBe('pass');
    }
  });

  test('fails with another scheme, host or port', () => {
    const others = [
      'http://app.example.org',
      'https://evil.example.net',
      'https://app.example.org:8443',
      'https://other.example.org',
      'https://example.org',
      'https://app.example.org.evil.example.net',
      'https://sub.app.example.org',
    ];
    for (const other of others) {
      const result = checkOrigin(
        request(method, { Origin: other, Host: 'app.example.org' }),
        ORIGIN,
      );
      expect(result, other).toBe('origin');
    }
  });

  test('fails with an origin that has a path', () => {
    const headers = { Origin: `${ORIGIN}/page`, Host: 'app.example.org' };
    expect(checkOrigin(request(method, headers), ORIGIN)).toBe('origin');
  });

  test('passes on the origin of a Referer when Origin is absent', () => {
    const headers = { Referer: `${ORIGIN}/admin/people?x=1`, Host: 'app.example.org' };
    expect(checkOrigin(request(method, headers), ORIGIN)).toBe('pass');
  });

  test('fails on a Referer of another origin when Origin is absent', () => {
    for (const referer of [
      'https://evil.example.net/admin',
      'http://app.example.org/admin',
      'https://app.example.org:8443/admin',
      'https://app.example.org.evil.example.net/',
    ]) {
      const result = checkOrigin(
        request(method, { Referer: referer, Host: 'app.example.org' }),
        ORIGIN,
      );
      expect(result, referer).toBe('origin');
    }
  });

  test('fails on a Referer that does not parse when Origin is absent', () => {
    const result = checkOrigin(
      request(method, { Referer: 'not a url', Host: 'app.example.org' }),
      ORIGIN,
    );
    expect(result).toBe('origin');
  });

  test('does not fall back to a matching Referer when Origin is present and wrong', () => {
    const headers = {
      Origin: 'https://evil.example.net',
      Referer: `${ORIGIN}/admin`,
      Host: 'app.example.org',
    };
    expect(checkOrigin(request(method, headers), ORIGIN)).toBe('origin');
  });

  test('does not fall back to a matching Referer when Origin is null', () => {
    const headers = { Origin: 'null', Referer: `${ORIGIN}/admin`, Host: 'app.example.org' };
    expect(checkOrigin(request(method, headers), ORIGIN)).toBe('origin');
  });

  test('fails on the host when the origin matches but X-Forwarded-Host is another', () => {
    const headers = {
      Origin: ORIGIN,
      'X-Forwarded-Host': 'evil.example.net',
      Host: 'app.example.org',
    };
    expect(checkOrigin(request(method, headers), ORIGIN)).toBe('host');
  });

  test('fails on the host when the origin matches but Host is another and there is no X-Forwarded-Host', () => {
    const headers = { Origin: ORIGIN, Host: 'evil.example.net' };
    expect(checkOrigin(request(method, headers), ORIGIN)).toBe('host');
  });

  test('fails on the host when the host has another port', () => {
    const headers = { Origin: ORIGIN, Host: 'app.example.org:8443' };
    expect(checkOrigin(request(method, headers), ORIGIN)).toBe('host');
  });

  test('fails on the host when there is no Host and no X-Forwarded-Host', () => {
    expect(checkOrigin(request(method, { Origin: ORIGIN }), ORIGIN)).toBe('host');
  });

  test('fails on the host with two X-Forwarded-Host values, even when both match', () => {
    const twice = request(method, { Origin: ORIGIN, Host: 'app.example.org' });
    twice.headers.append('X-Forwarded-Host', 'app.example.org');
    twice.headers.append('X-Forwarded-Host', 'app.example.org');
    expect(checkOrigin(twice, ORIGIN)).toBe('host');
  });

  test('fails on the host with two X-Forwarded-Host values, one of them matching', () => {
    const mixed = request(method, { Origin: ORIGIN, Host: 'app.example.org' });
    mixed.headers.append('X-Forwarded-Host', 'app.example.org');
    mixed.headers.append('X-Forwarded-Host', 'evil.example.net');
    expect(checkOrigin(mixed, ORIGIN)).toBe('host');
  });
});

describe('checkOrigin for an origin with a port', () => {
  const local = 'http://127.0.0.1:4401';

  test('passes when the Host carries the same port', () => {
    expect(checkOrigin(request('POST', { Origin: local, Host: '127.0.0.1:4401' }), local)).toBe(
      'pass',
    );
  });

  test('fails on the origin for the same host with another port', () => {
    expect(
      checkOrigin(
        request('POST', { Origin: 'http://127.0.0.1:4402', Host: '127.0.0.1:4401' }),
        local,
      ),
    ).toBe('origin');
  });

  test('fails on the host when the Host has no port', () => {
    expect(checkOrigin(request('POST', { Origin: local, Host: '127.0.0.1' }), local)).toBe('host');
  });
});
