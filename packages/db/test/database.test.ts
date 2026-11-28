import { describe, expect, test } from 'vitest';

import { type Client } from '../src/client.ts';
import { createDatabase } from '../src/database.ts';

// docs/slices/P0-03b.md, P-69. The local cluster was created with the built-in locale, so a database made
// there has it whether the statement names it or not; the statement itself is read here, on any machine.

function recording(): { client: Client; sent: string[] } {
  const sent: string[] = [];
  const client = {
    query: (text: string) => {
      sent.push(text);
      return Promise.resolve({ rows: [], rowCount: 0 });
    },
    escapeIdentifier: (name: string) => `"${name.replaceAll('"', '""')}"`,
  };
  return { client: client as unknown as Client, sent };
}

describe('createDatabase', () => {
  test('names the encoding, the built-in locale and the template in its one statement', async () => {
    const { client, sent } = recording();

    await createDatabase(client, 'platform', 'migrator');

    expect(sent).toEqual([
      `create database "platform" owner "migrator" encoding 'UTF8' locale_provider builtin builtin_locale 'C.UTF-8' locale 'C' template template0`,
    ]);
  });

  test('writes the two names as identifiers', async () => {
    const { client, sent } = recording();

    await createDatabase(client, 'odd"name; drop', 'own"er');

    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('create database "odd""name; drop" owner "own""er" ');
  });
});
