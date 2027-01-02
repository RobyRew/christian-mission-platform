/**
 * The files of a deployment as they stand in the repository, held to each other (docs/slices/P1-20.md, 3): the
 * settings `app` and the worker read, `infra/compose/server.yml`, `server.env.example`, the tables of
 * docs/deployment.md and the major version of PostgreSQL in the image of `ops`. check.test.ts tests the check
 * itself on planted files; these tests read the real ones.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'vitest';

import { checkServiceSettings, SETTINGS_MODULES, settingsNamedIn, settingsOf } from './check.ts';

const ROOT = join(import.meta.dirname, '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const compose = read('infra/compose/server.yml');
const example = read('infra/compose/server.env.example');
const deployment = read('docs/deployment.md');

describe('the settings the code reads', () => {
  test.each(['app', 'worker'] as const)(
    'every one of %s is passed by the file and listed in the example',
    async (service) => {
      const names = await settingsOf(service, ROOT);
      expect(names.length).toBeGreaterThan(10);
      if (service === 'app') expect(names).toContain('C3_MASTER_KEY');
      expect(checkServiceSettings(service, names, compose, example)).toEqual([]);
    },
  );

  test('a setting taken out of the file, or of the example, is named', () => {
    const without = compose.replaceAll(/^ *FX_RATES_URL: .*\n/gm, '');
    expect(checkServiceSettings('worker', ['FX_RATES_URL'], without, example)).toEqual([
      { code: 'service_setting', where: 'worker FX_RATES_URL' },
    ]);
    const unlisted = example.replace(/^FX_RATES_URL=.*\n/m, '');
    expect(checkServiceSettings('worker', ['FX_RATES_URL'], compose, unlisted)).toEqual([
      { code: 'service_setting', where: 'server.env.example FX_RATES_URL' },
    ]);
    // Passed to the worker is not passed to app.
    expect(checkServiceSettings('app', ['FX_RATES_URL'], compose, example)).toEqual([
      { code: 'service_setting', where: 'app FX_RATES_URL' },
    ]);
  });

  test('the private key of web push goes to the worker and to no other service', () => {
    expect(compose.match(/^ *PUSH_VAPID_PRIVATE_KEY:/gm)).toHaveLength(1);
    expect(checkServiceSettings('app', ['PUSH_VAPID_PRIVATE_KEY'], compose, example)).toHaveLength(
      1,
    );
  });

  test('the key of the reading service goes to the worker and to no other service', () => {
    expect(compose.match(/^ *RECEIPT_READER_CLOUDFLARE_TOKEN:/gm)).toHaveLength(1);
    expect(
      checkServiceSettings('app', ['RECEIPT_READER_CLOUDFLARE_TOKEN'], compose, example),
    ).toHaveLength(1);
  });

  test('names are read from a schema on one line, a call and a list, and from no comment', () => {
    expect(
      settingsNamedIn(`
        /** Not 'COMMENT_NAME'. */
        // nor 'LINE_COMMENT'
        const NAMES = ['IN_LIST'];
        const a = z.object({ ON_ONE_LINE: z.string() });
          IN_SCHEMA: z.string(),
        const b = valueOf(env, 'IN_CALL');`),
    ).toEqual(['IN_CALL', 'IN_LIST', 'IN_SCHEMA', 'ON_ONE_LINE']);
  });

  test('every module of app, the worker and the packages that takes an environment has its line', () => {
    const listed = new Set(Object.values(SETTINGS_MODULES).flatMap(({ modules }) => modules));
    // These take an environment and pass it on, or name the type: they read no setting of their own.
    const passOn = new Set([
      'packages/core/src/settings.ts',
      'apps/app/src/stores.ts',
      'apps/app/src/components/chat/load.ts',
      'apps/app/src/components/finance/reader.ts',
      'apps/app/src/components/notifications/load.ts',
      'apps/app/src/components/server/disk.ts',
      'apps/worker/src/run.ts',
    ]);
    const found: string[] = [];
    for (const top of ['apps/app/src', 'apps/worker/src', 'packages']) {
      for (const entry of readdirSync(join(ROOT, top), { recursive: true, encoding: 'utf8' })) {
        const path = `${top}/${entry}`;
        if (!path.endsWith('.ts') || path.endsWith('.test.ts')) continue;
        if (!path.includes('/src/') || path.includes('node_modules')) continue;
        // The master key's reader: its two settings are named in app's own module too, and no source outside
        // the helpers names that file (packages/db/test/c3-sources.test.ts).
        if (path.startsWith('packages/db/src/c3/')) continue;
        if (/\bEnvironment\b/.test(read(path)) && /\benv\b/.test(read(path))) found.push(path);
      }
    }
    expect(found.filter((path) => !listed.has(path) && !passOn.has(path))).toEqual([]);
  });
});

describe('the two stores of files', () => {
  const PRIVATE = '/var/lib/platform/files/private';
  const PUBLIC = '/var/lib/platform/files/public';

  /** The mounts of a service as the file writes them, and the fixed values it is given. */
  function storesOf(service: string): { mounts: string[]; settings: string[] } {
    const [, block = ''] =
      new RegExp(`^  ${service}:\\n((?:(?: {4}.*)?\\n)*)`, 'm').exec(compose) ?? [];
    return {
      mounts: [...block.matchAll(/^ {6}- (files-(?:private|public):\S+)$/gm)].map(
        (match) => match[1] ?? '',
      ),
      settings: [...block.matchAll(/^ {6}(FILES_[A-Z]+_DIR: \S+)$/gm)].map(
        (match) => match[1] ?? '',
      ),
    };
  }

  // docs/slices/P1-21.md, "The worker's store": it draws the pictures people share into the public one.
  test('the worker has both to write in, with their directories', () => {
    expect(storesOf('worker')).toEqual({
      mounts: [`files-private:${PRIVATE}`, `files-public:${PUBLIC}`],
      settings: [`FILES_PRIVATE_DIR: ${PRIVATE}`, `FILES_PUBLIC_DIR: ${PUBLIC}`],
    });
  });

  test('web has the public one alone, to read', () => {
    expect(storesOf('web')).toEqual({
      mounts: [`files-public:${PUBLIC}:ro`],
      settings: [`FILES_PUBLIC_DIR: ${PUBLIC}`],
    });
  });
});

describe('what a deployment is told', () => {
  test('every variable of the example has its place in docs/deployment.md, and is read by the file', () => {
    const names = [...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1] ?? '');
    expect(names.length).toBeGreaterThan(80);
    expect(names.filter((name) => !deployment.includes(`\`${name}\``))).toEqual([]);
    expect(names.filter((name) => !new RegExp(`\\$\\{${name}\\b`).test(compose))).toEqual([]);
  });
});

describe('the programs of PostgreSQL in the image of ops', () => {
  test('are of the major version of the database', () => {
    const server = /^ *image: postgres:(\d+)@/m.exec(compose)?.[1];
    const file = read('infra/docker/service.Dockerfile');
    const client = /^ARG POSTGRES_IMAGE=postgres:(\d+)-alpine\d+\.\d+@sha256:[0-9a-f]{64}$/m.exec(
      file,
    )?.[1];
    expect(server).toBeDefined();
    expect(client).toBe(server);
    // The image of ops takes its programs from that image, and no other service does.
    expect(file).toContain('FROM ${POSTGRES_IMAGE} AS postgres-programs');
    expect(file).toContain('COPY --from=postgres-programs /programs /usr/local');
  });
});
