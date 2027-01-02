// The last rows of the history's file (docs/slices/P1-22.md, 3.9): a file that ends before the list does says so, and
// so does one that leaves out who opened private answers, in the language of whoever asks; neither counts as an entry.
import { beforeEach, expect, test, vi } from 'vitest';

import { translator } from '@platform/i18n';
import type { Sheet } from '@platform/sheet/sheet';
import { writeXlsx } from '@platform/sheet/xlsx';

import { makeHistoryFile } from '../src/components/audit/file.ts';
import { loadHistoryFile } from '../src/components/audit/load.ts';
import { historyDay, historyView, NOW } from './support/data-world.ts';
import { actorNamed } from './support/shell-world.ts';

vi.mock('../src/components/audit/load.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, loadHistoryFile: vi.fn() };
});
vi.mock('@platform/sheet/xlsx', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, writeXlsx: vi.fn(() => new Uint8Array()) };
});

const t = translator('ro');

beforeEach(() => {
  vi.mocked(writeXlsx).mockClear();
});

/** What stands after the one entry of a file, and how many entries the file says it has. */
async function after(said: { partly: boolean; more: boolean }): Promise<[unknown[], number]> {
  const { entries, found, filter } = historyView(historyDay().slice(0, 1));
  vi.mocked(loadHistoryFile).mockResolvedValue({ filter, pieces: [{ entries, found }], ...said });
  const url = new URL('https://app.example.org/settings/history/file');
  const asked = { url, locale: 'ro', t, now: NOW, most: 1 } as const;
  const { rows } = await makeHistoryFile({} as never, actorNamed('director'), asked);
  const sheet: Sheet | undefined = vi.mocked(writeXlsx).mock.lastCall?.[0];
  const texts = (sheet?.rows ?? []).slice(1).map((row) => row[3]);
  return [texts.map((cell) => (typeof cell === 'object' ? cell?.value : cell)), rows];
}

test('say what the file leaves out and where it was cut, and are no entries', async () => {
  const cut = t('history.file.cut', { count: '1' });
  expect(await after({ partly: false, more: false })).toEqual([[], 1]);
  expect(await after({ partly: true, more: false })).toEqual([[t('history.partly')], 1]);
  expect(await after({ partly: true, more: true })).toEqual([[t('history.partly'), cut], 1]);
});
