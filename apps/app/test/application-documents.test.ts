/**
 * The order of a staff upload's guards (docs/slices/P1-13.md, decision 19; hardening review H1, P1-13.1):
 * the application, its reach, whether it is one's own and its version are checked before `acceptUpload`
 * stores a byte. The database is a stand-in connection whose answers are set per test; `acceptUpload`,
 * `addDocument` and `deleteAsset` are stand-ins, so that what is asked of them, and in which order, is read.
 */
import { addDocument } from '@platform/apply/staff/documents';
import { StaffError } from '@platform/apply/staff/errors';
import type { Actor } from '@platform/core/access/authorize';
import { withContext } from '@platform/db/context';
import { deleteAsset } from '@platform/media/assets';
import type { MediaStores } from '@platform/media/store';
import { acceptUpload } from '@platform/media/upload';
import type pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { actOnDocument, type DocumentAction } from '../src/components/applications/actions.ts';

/** A connection whose answers to the application's row are set per test; every other statement gets none. */
const standIn = vi.hoisted(() => {
  const state: {
    /** The application's row as the reach lets it be seen, or nothing when it is out of reach or unknown. */
    row: { own: boolean; version: number } | undefined;
    /** Each statement asked, in order, and each call of the stand-ins, as one list. */
    asked: string[];
  } = { row: undefined, asked: [] };
  const client = {
    query: (text: unknown): Promise<{ rows: unknown[]; rowCount: number }> => {
      const statement = typeof text === 'string' ? text : '';
      state.asked.push('query');
      if (state.row !== undefined && statement.includes('as own from application')) {
        return Promise.resolve({ rows: [{ own: state.row.own }], rowCount: 1 });
      }
      if (state.row !== undefined && statement.includes('select a.version from application')) {
        return Promise.resolve({ rows: [{ version: state.row.version }], rowCount: 1 });
      }
      if (statement.includes('count(*)::integer as n from document')) {
        return Promise.resolve({ rows: [{ n: 0 }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
    release: (): void => undefined,
  };
  const pool = { connect: (): Promise<typeof client> => Promise.resolve(client) };
  return { state, client, pool };
});

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});

vi.mock('@platform/media/upload', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, acceptUpload: vi.fn() };
});

vi.mock('@platform/media/assets', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, deleteAsset: vi.fn() };
});

vi.mock('@platform/apply/staff/documents', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, addDocument: vi.fn() };
});

const PERSON = '5eed0001-0000-4000-8000-0000000000d1';
const APPLICATION = '5eed0002-0000-4000-8000-0000000000d1';
const ASSET = '5eed0003-0000-4000-8000-0000000000d1';

/** A Director of the organisation, with a second factor. */
const ACTOR: Actor = {
  person: PERSON,
  secondFactor: true,
  assignments: [
    {
      role: 'director',
      staff: true,
      scope: { type: 'org' },
      grants: [{ permission: 'applications.decide', conditions: [], reach: 'scope' }],
    },
  ],
};

function adding(expected: number): DocumentAction {
  return {
    kind: 'add',
    file: new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'letter.pdf'),
    name: 'Letter of reference',
    expected,
  };
}

async function act(action: DocumentAction): Promise<unknown> {
  return actOnDocument(standIn.pool as unknown as pg.Pool, ACTOR, {
    application: APPLICATION,
    action,
    stores: {} as MediaStores,
    where: { requestId: 'example-request-id', page: 'applications.documents' },
  }).then(
    () => undefined,
    (error: unknown) => error,
  );
}

beforeEach(() => {
  standIn.state.row = undefined;
  standIn.state.asked = [];
  vi.mocked(withContext).mockImplementation(((
    _pool: unknown,
    _context: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => work(standIn.client)) as unknown as typeof withContext);
  vi.mocked(acceptUpload).mockImplementation(() => {
    standIn.state.asked.push('acceptUpload');
    return Promise.resolve({ id: ASSET } as Awaited<ReturnType<typeof acceptUpload>>);
  });
  vi.mocked(addDocument).mockResolvedValue({ id: '5eed0004-0000-4000-8000-0000000000d1' });
  vi.mocked(deleteAsset).mockResolvedValue(undefined as never);
});

describe('a staff upload', () => {
  test.each([
    ['an application out of reach or unknown', undefined, 'not_found'],
    ["one's own application", { own: true, version: 2 }, 'own'],
    ['a stale version', { own: false, version: 3 }, 'stale'],
  ] as const)('is refused for %s before anything is stored', async (_, row, reason) => {
    standIn.state.row = row;
    const error = await act(adding(2));
    expect(error).toBeInstanceOf(StaffError);
    expect((error as StaffError).reason).toBe(reason);
    expect(acceptUpload).not.toHaveBeenCalled();
    expect(addDocument).not.toHaveBeenCalled();
    expect(deleteAsset).not.toHaveBeenCalled();
  });

  test('is stored once the application and its version are checked, then named by its row', async () => {
    standIn.state.row = { own: false, version: 2 };
    expect(await act(adding(2))).toBeUndefined();
    const stored = standIn.state.asked.indexOf('acceptUpload');
    expect(stored).toBeGreaterThan(0);
    // The application's row was read, and locked, before the bytes were stored.
    expect(standIn.state.asked.slice(0, stored)).toContain('query');
    expect(addDocument).toHaveBeenCalledWith(standIn.client, {
      application: APPLICATION,
      asset: ASSET,
      name: 'Letter of reference',
      expected: 2,
    });
  });
});
