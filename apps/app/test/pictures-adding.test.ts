// The pictures that go up one by one (src/components/showcase/adding.ts), and what the upload answers the script with
// (src/pages/admin/gallery/upload.ts): docs/slices/P1-22.md, 3.8, "several files at once, each with its own state".
import { describe, expect, test, vi } from 'vitest';

import { type Came, cameOf, type Going, inTurn } from '../src/components/showcase/adding.ts';

describe('what an answer of the upload means', () => {
  test.each<[string, number, unknown, Came]>([
    [
      'its address',
      201,
      { at: '/website/pictures/x' },
      { state: 'added', at: '/website/pictures/x' },
    ],
    ['no address', 201, {}, { state: 'failed' }],
    ['a file that is no picture', 422, { error: 'type' }, { state: 'type' }],
    ['a kind the server does not take', 415, undefined, { state: 'type' }],
    ['one too large', 413, undefined, { state: 'large' }],
    ['the limit of uploads', 429, undefined, { state: 'many' }],
    ['a failure of the store', 422, { error: 'failed' }, { state: 'failed' }],
    ['a page in place of an answer', 200, undefined, { state: 'failed' }],
  ])('%s', (_what, status, body, came) => {
    expect(cameOf(status, body)).toEqual(came);
  });
});

describe('several files', () => {
  const answers: Readonly<Record<string, Came>> = {
    field: { state: 'added', at: '/website/pictures/field' },
    letter: { state: 'type' },
    river: { state: 'added', at: '/website/pictures/river' },
    full: { state: 'many' },
  };
  const send = vi.fn((file: string): Promise<Came> => {
    const came = answers[file];
    return came === undefined ? Promise.reject(new TypeError('offline')) : Promise.resolve(came);
  });

  test('go up one after the other, and one that is refused stops no other', async () => {
    send.mockClear();
    const told: [number, Going][] = [];
    const added = await inTurn(['field', 'letter', 'lost', 'river'], send, (index, state) => {
      told.push([index, state]);
    });
    expect(added).toEqual(['/website/pictures/field', '/website/pictures/river']);
    expect(told).toEqual([
      [0, 'going'],
      [0, 'added'],
      [1, 'going'],
      [1, 'type'],
      [2, 'going'],
      [2, 'failed'],
      [3, 'going'],
      [3, 'added'],
    ]);
  });

  test('those put behind them while they go up have their turn too', async () => {
    const files = ['field'];
    const told: [number, Going][] = [];
    const added = await inTurn(
      files,
      (file) => {
        if (file === 'field') files.push('letter', 'river');
        return send(file);
      },
      (index, state) => {
        if (state !== 'going') told.push([index, state]);
      },
    );
    expect(added).toEqual(['/website/pictures/field', '/website/pictures/river']);
    expect(told).toEqual([
      [0, 'added'],
      [1, 'type'],
      [2, 'added'],
    ]);
  });

  test('once the limit is reached the others are not sent, and each says so', async () => {
    send.mockClear();
    const last = new Map<number, Going>();
    await inTurn(['field', 'full', 'river', 'letter'], send, (index, state) => {
      last.set(index, state);
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect([...last.values()]).toEqual(['added', 'many', 'many', 'many']);
  });
});
