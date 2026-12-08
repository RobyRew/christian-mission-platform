/**
 * How a staff page reads a form and redirects after a post (docs/slices/P1-01.md, rulings 25 and 26).
 */
import { describe, expect, test } from 'vitest';

import { FORM_MAX_BYTES, FormRefusal, isOwnPath, readForm, seeOther } from '../src/staff.ts';

const FORM = 'application/x-www-form-urlencoded';

/** A request whose headers say what the test says, with a body sent in the chunks given. */
function posted(headers: Record<string, string>, chunks: readonly Uint8Array[]): Request {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  // A request made by the platform's fetch may drop a Content-Length it did not compute, so the test
  // gives the reader exactly the headers and the stream it names.
  return { headers: new Headers(headers), body } as unknown as Request;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

async function refusalOf(request: Request, maxBytes?: number): Promise<number | undefined> {
  try {
    await readForm(request, maxBytes);
    return undefined;
  } catch (error) {
    if (error instanceof FormRefusal) return error.status;
    throw error;
  }
}

describe('readForm (ruling 25)', () => {
  test('reads the fields of a form', async () => {
    const text = 'action=save&expected=3&name=Summer+mission+%C8%98coal%C4%83';
    const fields = await readForm(
      posted({ 'content-type': FORM, 'content-length': String(bytes(text).byteLength) }, [
        bytes(text),
      ]),
    );
    expect(fields.get('action')).toBe('save');
    expect(fields.get('expected')).toBe('3');
    expect(fields.get('name')).toBe('Summer mission Școală');
  });

  test('takes a type with parameters, in any case', async () => {
    const text = 'a=1';
    const fields = await readForm(
      posted(
        {
          'content-type': 'Application/X-WWW-Form-Urlencoded; charset=UTF-8',
          'content-length': '3',
        },
        [bytes(text)],
      ),
    );
    expect(fields.get('a')).toBe('1');
  });

  test.each([['multipart/form-data; boundary=x'], ['text/plain'], ['application/json']])(
    'refuses a body of type %s with 415',
    async (type) => {
      expect(
        await refusalOf(posted({ 'content-type': type, 'content-length': '3' }, [bytes('a=1')])),
      ).toBe(415);
    },
  );

  test('refuses a body without a type with 415', async () => {
    expect(await refusalOf(posted({ 'content-length': '3' }, [bytes('a=1')]))).toBe(415);
  });

  test('refuses a body without Content-Length with 413, before reading it', async () => {
    expect(await refusalOf(posted({ 'content-type': FORM }, [bytes('a=1')]))).toBe(413);
  });

  test.each([['-1'], ['1e3'], ['abc'], ['3.0']])(
    'refuses a Content-Length written %j with 413',
    async (length) => {
      expect(
        await refusalOf(posted({ 'content-type': FORM, 'content-length': length }, [bytes('a=1')])),
      ).toBe(413);
    },
  );

  test('refuses a Content-Length above the limit with 413', async () => {
    expect(
      await refusalOf(
        posted({ 'content-type': FORM, 'content-length': String(FORM_MAX_BYTES + 1) }, [
          bytes('a=1'),
        ]),
      ),
    ).toBe(413);
  });

  test('takes a body of exactly the limit', async () => {
    const text = `a=${'x'.repeat(14)}`;
    const fields = await readForm(
      posted({ 'content-type': FORM, 'content-length': '16' }, [bytes(text)]),
      16,
    );
    expect(fields.get('a')).toHaveLength(14);
  });

  test('stops reading at the limit when the body is longer than its header says', async () => {
    const chunk = bytes(`a=${'x'.repeat(30)}`);
    expect(
      await refusalOf(posted({ 'content-type': FORM, 'content-length': '10' }, [chunk, chunk]), 16),
    ).toBe(413);
  });

  test('refuses a body that is not UTF-8 with 400', async () => {
    const malformed = new Uint8Array([0x61, 0x3d, 0xc3, 0x28]);
    expect(
      await refusalOf(posted({ 'content-type': FORM, 'content-length': '4' }, [malformed])),
    ).toBe(400);
  });
});

describe('the redirect after a post (ruling 26)', () => {
  test.each([['/admin/seasons'], ['/admin/seasons/x?done=save'], ['/']])(
    '%s is a path of this service',
    (path) => {
      expect(isOwnPath(path)).toBe(true);
    },
  );

  test.each([
    ['//evil.example/'],
    ['/\\evil.example/'],
    ['https://evil.example/'],
    ['admin/seasons'],
    [''],
    ['/admin\n/seasons'],
    ['/admin\u007f'],
  ])('%j is not', (path) => {
    expect(isOwnPath(path)).toBe(false);
  });

  test('seeOther answers 303 to the path, stored by no one', () => {
    const answer = seeOther('/admin/seasons?done=save');
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe('/admin/seasons?done=save');
    expect(answer.headers.get('cache-control')).toBe('no-store');
  });

  test('seeOther refuses a path of another host', () => {
    expect(() => seeOther('//evil.example/')).toThrow();
  });
});
