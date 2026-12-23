/**
 * Tests of the compose check (docs/slices/P0-07.md, acceptance 1 and the job `compose` of the ci.yml piece).
 *
 * One sound rendered config is built here, in the form `docker compose config --format json` writes, and
 * each planted fault changes exactly one thing of it. The names in it are invented and end in example.org.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { DONATE_PATH } from '../../packages/core/src/donate.ts';
import { IDENTITY_PATHS } from '../../packages/core/src/identity.ts';

import {
  checkConfig,
  checkSource,
  checkWebSettings,
  main,
  postgresImageOf,
  settingsReadIn,
} from './check.ts';
import type { ComposeFacts, Fault } from './check.ts';

const MIB = 1024 * 1024;
const CI_IMAGE = `postgres:19@sha256:${'a'.repeat(64)}`;
const OTHER_IMAGE = `postgres:19@sha256:${'b'.repeat(64)}`;
const DEPLOYMENT = 'mission-platform-example';

const FACTS: ComposeFacts = {
  ciPostgresImage: CI_IMAGE,
  identityPaths: Object.values(IDENTITY_PATHS),
};

/** A rendered service; the keys the tests change are named so that they read as properties. */
interface Service {
  [key: string]: unknown;
  image?: unknown;
  mem_limit?: unknown;
  healthcheck?: unknown;
  ports?: unknown;
  restart?: unknown;
  read_only?: unknown;
  cap_drop?: unknown;
  init?: unknown;
  networks?: unknown;
  network_mode?: unknown;
  labels?: unknown;
}
interface Config {
  name: string;
  services: Record<string, Service>;
  networks: Record<string, unknown>;
}

function bytes(mib: number): string {
  return String(mib * MIB);
}

/** The hardening every service but `db` carries. */
function hardened(): Service {
  return {
    read_only: true,
    cap_drop: ['ALL'],
    init: true,
    security_opt: ['no-new-privileges:true'],
  };
}

function routerLabels(
  service: 'web' | 'app',
  host: string,
  limitedRule: string,
): Record<string, string> {
  const router = `${DEPLOYMENT}-${service}`;
  return {
    'traefik.enable': 'true',
    'traefik.docker.network': 'edge',
    [`traefik.http.routers.${router}.rule`]: `Host(\`${host}\`)`,
    [`traefik.http.routers.${router}.entrypoints`]: 'websecure',
    [`traefik.http.routers.${router}.tls.certresolver`]: 'example-resolver',
    [`traefik.http.routers.${router}-limited.rule`]: limitedRule,
    [`traefik.http.routers.${router}-http.rule`]: `Host(\`${host}\`)`,
    [`traefik.http.routers.${router}-http.entrypoints`]: 'web',
    [`traefik.http.services.${router}.loadbalancer.server.port`]: '8080',
  };
}

/** A one-shot service of the ops image behind a profile, run by hand. */
function profiledOps(profile: string, command: string): Service {
  return {
    ...hardened(),
    profiles: [profile],
    image: `ghcr.io/example/platform/ops@sha256:${'0'.repeat(64)}`,
    mem_limit: bytes(128),
    pids_limit: 32,
    networks: { internal: null },
    command: [command],
    restart: 'no',
  };
}

/**
 * The twelve services of the stack, the profiled ones included, as CI renders them with their
 * profiles. The lasting limits are 192 + 160 + 192 + 240 = 784 MiB, under 800 MiB; `db` carries no cap_drop
 * and no init, which the rules ask of every service but `db`.
 */
function soundConfig(): Config {
  return {
    name: DEPLOYMENT,
    services: {
      db: {
        image: CI_IMAGE,
        mem_limit: bytes(192),
        pids_limit: 128,
        networks: { internal: null },
        restart: 'unless-stopped',
        read_only: true,
        security_opt: ['no-new-privileges:true'],
      },
      bootstrap: {
        ...hardened(),
        image: `ghcr.io/example/platform/ops@sha256:${'0'.repeat(64)}`,
        mem_limit: bytes(128),
        pids_limit: 32,
        networks: { internal: null },
        restart: 'no',
      },
      migrate: {
        ...hardened(),
        image: `ghcr.io/example/platform/ops@sha256:${'0'.repeat(64)}`,
        mem_limit: bytes(128),
        pids_limit: 32,
        networks: { internal: null },
        restart: 'no',
      },
      web: {
        ...hardened(),
        image: `ghcr.io/example/platform/web@sha256:${'0'.repeat(64)}`,
        mem_limit: bytes(160),
        pids_limit: 64,
        networks: { internal: null, edge: null },
        restart: 'unless-stopped',
        labels: routerLabels('web', 'example.org', 'Host(`example.org`) && Method(`POST`)'),
      },
      app: {
        ...hardened(),
        image: `ghcr.io/example/platform/app@sha256:${'0'.repeat(64)}`,
        mem_limit: bytes(192),
        pids_limit: 64,
        networks: { internal: null, edge: null },
        restart: 'unless-stopped',
        labels: routerLabels(
          'app',
          'app.example.org',
          `Host(\`app.example.org\`) && (Path(\`${IDENTITY_PATHS.signIn}\`) || Path(\`${IDENTITY_PATHS.callback}\`) || Method(\`POST\`))`,
        ),
      },
      worker: {
        ...hardened(),
        image: `ghcr.io/example/platform/worker@sha256:${'0'.repeat(64)}`,
        mem_limit: bytes(240),
        pids_limit: 128,
        networks: { internal: null },
        restart: 'unless-stopped',
      },
      seed: profiledOps('seed', 'seed'),
      verify: profiledOps('verify', 'verify'),
      'first-admin': profiledOps('first-admin', 'first-admin'),
      backup: profiledOps('backup', 'backup'),
      restore: profiledOps('restore', 'restore'),
      'idp-provision': {
        ...hardened(),
        profiles: ['idp'],
        image: `ghcr.io/example/platform/idp-provision@sha256:${'0'.repeat(64)}`,
        mem_limit: bytes(128),
        pids_limit: 32,
        networks: { edge: null },
        restart: 'no',
      },
    },
    networks: {
      internal: { name: `${DEPLOYMENT}-internal`, internal: true },
      edge: { name: 'edge', external: true },
    },
  };
}

function service(config: Config, name: string): Service {
  const found = config.services[name];
  if (found === undefined) throw new Error(`no service ${name} in the test config`);
  return found;
}

function codes(faults: readonly Fault[]): string[] {
  return faults.map((fault) => fault.code);
}

describe('checkConfig, acceptance 1', () => {
  test('acceptance 1: the sound config of the six services gives no fault', () => {
    expect(checkConfig(soundConfig(), FACTS)).toEqual([]);
  });

  test('acceptance 1: mem_limit given as numbers reads as given as strings of digits', () => {
    const config = soundConfig();
    for (const entry of Object.values(config.services)) {
      entry.mem_limit = Number(entry.mem_limit);
    }
    expect(checkConfig(config, FACTS)).toEqual([]);
  });

  test('acceptance 1: a planted health check is a healthcheck fault on its service', () => {
    const config = soundConfig();
    service(config, 'web').healthcheck = {
      test: ['CMD', 'node', '-e', '0'],
      interval: '30s',
    };
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['healthcheck']);
    expect(faults[0]?.where).toContain('web');
  });

  test('acceptance 1: a health check with disable true counts as none', () => {
    const config = soundConfig();
    service(config, 'web').healthcheck = { disable: true };
    expect(checkConfig(config, FACTS)).toEqual([]);
  });

  test('acceptance 1: a planted published port is a ports fault on its service', () => {
    const config = soundConfig();
    service(config, 'app').ports = [
      { mode: 'ingress', target: 8080, published: '8080', protocol: 'tcp' },
    ];
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['ports']);
    expect(faults[0]?.where).toContain('app');
  });

  test('acceptance 1: a service without mem_limit is a memory_limit fault', () => {
    const config = soundConfig();
    delete service(config, 'migrate').mem_limit;
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['memory_limit']);
    expect(faults[0]?.where).toContain('migrate');
  });

  test('acceptance 1: a lasting service with restart always is a restart fault', () => {
    const config = soundConfig();
    service(config, 'app').restart = 'always';
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['restart']);
    expect(faults[0]?.where).toContain('app');
  });

  test('acceptance 1: a platform service without read_only true is a hardening fault', () => {
    const config = soundConfig();
    service(config, 'web').read_only = false;
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['hardening']);
    expect(faults[0]?.where).toContain('web');
  });

  test('acceptance 1: a platform service whose cap_drop lacks ALL is a hardening fault', () => {
    const config = soundConfig();
    service(config, 'worker').cap_drop = ['NET_RAW'];
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['hardening']);
    expect(faults[0]?.where).toContain('worker');
  });

  test('acceptance 1: a one-shot platform service without init is a hardening fault', () => {
    const config = soundConfig();
    delete service(config, 'migrate').init;
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['hardening']);
    expect(faults[0]?.where).toContain('migrate');
  });

  test('acceptance 1: db also on edge is a db_network fault', () => {
    const config = soundConfig();
    service(config, 'db').networks = { internal: null, edge: null };
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['db_network']);
    expect(faults[0]?.where).toContain('db');
  });

  // No network at all puts db on the default network, which is not `internal`.
  test.each([
    ['no networks key', undefined],
    ['an empty map', {}],
    ['an empty list', []],
  ])('acceptance 1: db with %s for its networks is a db_network fault', (_what, networks) => {
    const config = soundConfig();
    const db = service(config, 'db');
    if (networks === undefined) delete db.networks;
    else db.networks = networks;
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'db_network', where: 'db' }]);
  });

  test('acceptance 1: lasting limits of exactly 800 MiB give no fault', () => {
    const config = soundConfig();
    // The spec's own limits: 192 + 160 + 192 + 256 = 800 MiB.
    service(config, 'worker').mem_limit = bytes(256);
    expect(checkConfig(config, FACTS)).toEqual([]);
  });

  test('acceptance 1: lasting limits over 800 MiB are a limit_sum fault', () => {
    const config = soundConfig();
    service(config, 'worker').mem_limit = bytes(257);
    expect(codes(checkConfig(config, FACTS))).toEqual(['limit_sum']);
  });

  test('acceptance 1: lasting limits over 800 MiB given as a number are a limit_sum fault', () => {
    const config = soundConfig();
    service(config, 'worker').mem_limit = 257 * MIB;
    expect(codes(checkConfig(config, FACTS))).toEqual(['limit_sum']);
  });

  // Decision 8 as a compose file may write a limit: a unit suffix reads in powers of 1024, as Docker reads it.
  test.each([
    ['m', (mib: number): string => `${mib}m`],
    ['k', (mib: number): string => `${mib * 1024}k`],
    ['MB', (mib: number): string => `${mib}MB`],
  ])('decision 8: lasting limits written with the unit %s read in mebibytes', (_unit, written) => {
    const config = soundConfig();
    const limits: Record<string, number> = { db: 192, web: 160, app: 192, worker: 256 };
    for (const [name, mib] of Object.entries(limits))
      service(config, name).mem_limit = written(mib);
    expect(checkConfig(config, FACTS)).toEqual([]);
    service(config, 'worker').mem_limit = written(257);
    expect(codes(checkConfig(config, FACTS))).toEqual(['limit_sum']);
  });

  // Decision 8: Docker reads a limit of zero as no limit at all.
  test.each(['0', '0m', 0])('decision 8: a mem_limit of %s is a memory_limit fault', (limit) => {
    const config = soundConfig();
    service(config, 'migrate').mem_limit = limit;
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'memory_limit', where: 'migrate' }]);
  });

  test('acceptance 1: the one-shot limits do not count in the sum of the lasting services', () => {
    const config = soundConfig();
    service(config, 'worker').mem_limit = bytes(256);
    service(config, 'bootstrap').mem_limit = bytes(512);
    service(config, 'migrate').mem_limit = bytes(512);
    expect(checkConfig(config, FACTS)).toEqual([]);
  });

  test('acceptance 1: a PostgreSQL image of another digest than CI is a db_image fault', () => {
    const config = soundConfig();
    service(config, 'db').image = OTHER_IMAGE;
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['db_image']);
    expect(faults[0]?.where).toContain('db');
  });

  test('acceptance 1: a router rule naming a path identity.ts does not is a label_path fault', () => {
    const config = soundConfig();
    const labels = service(config, 'app').labels as Record<string, string>;
    labels[`traefik.http.routers.${DEPLOYMENT}-app-limited.rule`] =
      'Host(`app.example.org`) && (Path(`/auth/elsewhere`) || Method(`POST`))';
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['label_path']);
    expect(faults[0]?.where).toContain('app');
  });

  test('acceptance 1: a config without the worker is a shape fault', () => {
    const config = soundConfig();
    delete config.services['worker'];
    expect(codes(checkConfig(config, FACTS))).toEqual(['shape']);
  });

  // Ruling 10: a render leaves out a service whose profile is not enabled, so the check asks for all nine.
  test.each(['seed', 'verify', 'idp-provision', 'first-admin', 'backup', 'restore'])(
    'ruling 10: a render without the profiled service %s is a shape fault',
    (name) => {
      const config = soundConfig();
      config.services = Object.fromEntries(
        Object.entries(config.services).filter(([key]) => key !== name),
      );
      const faults = checkConfig(config, FACTS);
      expect(codes(faults)).toEqual(['shape']);
      expect(faults[0]?.where).toBe(name);
    },
  );

  test('ruling 10: a health check planted on seed is a healthcheck fault', () => {
    const config = soundConfig();
    service(config, 'seed').healthcheck = { test: ['CMD', 'true'] };
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'healthcheck', where: 'seed' }]);
  });

  test('ruling 10: a port planted on verify is a ports fault', () => {
    const config = soundConfig();
    service(config, 'verify').ports = [{ target: 8080, published: '8080', protocol: 'tcp' }];
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'ports', where: 'verify' }]);
  });

  test('ruling 10: idp-provision without mem_limit is a memory_limit fault', () => {
    const config = soundConfig();
    delete service(config, 'idp-provision').mem_limit;
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'memory_limit', where: 'idp-provision' }]);
  });

  test('ruling 10: idp-provision without read_only is a hardening fault', () => {
    const config = soundConfig();
    delete service(config, 'idp-provision').read_only;
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'hardening', where: 'idp-provision' }]);
  });

  test('ruling 10: seed without init is a hardening fault', () => {
    const config = soundConfig();
    service(config, 'seed').init = false;
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'hardening', where: 'seed' }]);
  });

  // Ruling 12: a rule is read however it is quoted, its label key in any case; a pattern or the prefix `/`
  // names more than exact paths.
  function setLimitedRule(config: Config, rule: string, key?: string): void {
    const app = service(config, 'app');
    const limited = `traefik.http.routers.${DEPLOYMENT}-app-limited.rule`;
    app.labels = {
      ...Object.fromEntries(
        Object.entries(app.labels as Record<string, string>).filter(([name]) => name !== limited),
      ),
      [key ?? limited]: rule,
    };
  }

  test('ruling 12: a path written in double quotes that identity.ts does not name is a label_path fault', () => {
    const config = soundConfig();
    setLimitedRule(
      config,
      'Host("app.example.org") && (Path("/auth/elsewhere") || Method("POST"))',
    );
    const faults = checkConfig(config, FACTS);
    expect(codes(faults)).toEqual(['label_path']);
    expect(faults[0]?.where).toContain('app');
  });

  test('ruling 12: identity paths written in double quotes give no fault', () => {
    const config = soundConfig();
    setLimitedRule(
      config,
      `Host("app.example.org") && (Path("${IDENTITY_PATHS.signIn}") || Path("${IDENTITY_PATHS.callback}"))`,
    );
    expect(checkConfig(config, FACTS)).toEqual([]);
  });

  test('ruling 12: a rule under a label key in other letter case is read', () => {
    const config = soundConfig();
    setLimitedRule(
      config,
      'Host(`app.example.org`) && Path(`/auth/elsewhere`)',
      `Traefik.HTTP.Routers.${DEPLOYMENT}-app-limited.Rule`,
    );
    expect(codes(checkConfig(config, FACTS))).toEqual(['label_path']);
  });

  test.each([
    ['a pattern that matches anything', 'Host(`app.example.org`) && PathRegexp(`^/.*`)'],
    [
      'a pattern of an identity path',
      `Host(\`app.example.org\`) && PathRegexp(\`^${IDENTITY_PATHS.signIn}$\`)`,
    ],
    ['a pattern in double quotes', 'Host("app.example.org") && PathRegexp("^/auth/.*")'],
    // Unanchored, the text of an identity path matches every path that holds it.
    [
      'the text of an identity path',
      `Host(\`app.example.org\`) && PathRegexp(\`${IDENTITY_PATHS.signIn}\`)`,
    ],
    ['the text of the root path', 'Host(`app.example.org`) && PathRegexp(`/`)'],
  ])('ruling 12: PathRegexp with %s is a label_path fault', (_what, rule) => {
    const config = soundConfig();
    setLimitedRule(config, rule);
    expect(codes(checkConfig(config, FACTS))).toEqual(['label_path']);
  });

  // A rule that cannot be read cannot be compared, so it is refused even around an identity path.
  test.each([
    ['in single quotes', `Host(\`app.example.org\`) && Path('${IDENTITY_PATHS.signIn}')`],
    ['without quotes', `Host(\`app.example.org\`) && Path(${IDENTITY_PATHS.signIn})`],
    [
      'without its closing parenthesis',
      `Host(\`app.example.org\`) && Path(\`${IDENTITY_PATHS.signIn}\``,
    ],
    ['with no argument', 'Host(`app.example.org`) && Path()'],
  ])('ruling 12: a Path matcher %s is a label_path fault', (_what, rule) => {
    const config = soundConfig();
    setLimitedRule(config, rule);
    expect(codes(checkConfig(config, FACTS))).toEqual(['label_path']);
  });

  test('ruling 12: PathPrefix of / is a label_path fault although / is an identity path', () => {
    expect(Object.values(IDENTITY_PATHS)).toContain('/');
    const config = soundConfig();
    setLimitedRule(config, 'Host(`app.example.org`) && PathPrefix(`/`)');
    expect(codes(checkConfig(config, FACTS))).toEqual(['label_path']);
  });

  test('ruling 12: Path of / gives no fault', () => {
    const config = soundConfig();
    setLimitedRule(config, 'Host(`app.example.org`) && Path(`/`)');
    expect(checkConfig(config, FACTS)).toEqual([]);
  });

  test('ruling 12: a Path with several paths, one of them not an identity path, is a label_path fault', () => {
    const config = soundConfig();
    setLimitedRule(
      config,
      `Host(\`app.example.org\`) && Path(\`${IDENTITY_PATHS.signIn}\`, \`/auth/elsewhere\`)`,
    );
    expect(codes(checkConfig(config, FACTS))).toEqual(['label_path']);
  });

  // Ruling 8 of docs/slices/P1-10.md: the forms router of web leaves the donate action's path out of its
  // limit. That one rule, whole, on that one router, is the only place a path outside identity.ts may stand.
  const FORMS_KEY = `traefik.http.routers.${DEPLOYMENT}-web-forms.rule`;
  const FORMS_RULE = `Host(\`example.org\`) && Method(\`POST\`) && !Path(\`${DONATE_PATH}\`)`;

  function withRule(name: 'web' | 'app' | 'worker', key: string, rule: string): Config {
    const config = soundConfig();
    const found = service(config, name);
    found.labels = { ...(found.labels as Record<string, string> | undefined), [key]: rule };
    return config;
  }

  test('P1-10 ruling 8: the forms router of web that leaves the donate path out gives no fault', () => {
    expect(Object.values(IDENTITY_PATHS)).not.toContain(DONATE_PATH);
    expect(checkConfig(withRule('web', FORMS_KEY, FORMS_RULE), FACTS)).toEqual([]);
  });

  test.each([
    ['another path left out', 'Host(`example.org`) && Method(`POST`) && !Path(`/contact`)'],
    ['a longer path left out', 'Host(`example.org`) && Method(`POST`) && !Path(`/donate/else`)'],
    ['a second path left out in the same matcher', FORMS_RULE.replace(/\)$/, ', `/contact`)')],
    ['a second path left out after it', `${FORMS_RULE} && !Path(\`/contact\`)`],
    ['the prefix in place of the path', FORMS_RULE.replace('!Path', '!PathPrefix')],
    ['a pattern in place of the path', FORMS_RULE.replace('!Path', '!PathRegexp')],
    ['the path named and not left out', FORMS_RULE.replace('!Path', 'Path')],
    ['the path let in from any other method', FORMS_RULE.replace('&& !Path', '|| Path')],
    ['a rule put before it', `Path(\`/elsewhere\`) || ${FORMS_RULE}`],
  ])('P1-10 ruling 8: the forms router of web with %s is a label_path fault', (_what, rule) => {
    expect(rule).not.toBe(FORMS_RULE);
    expect(checkConfig(withRule('web', FORMS_KEY, rule), FACTS)).toEqual([
      { code: 'label_path', where: `web ${FORMS_KEY}` },
    ]);
  });

  test.each([
    ['another router of web', 'web', `traefik.http.routers.${DEPLOYMENT}-web-limited.rule`],
    ['a router of app', 'app', `traefik.http.routers.${DEPLOYMENT}-app-signin.rule`],
    ['a router of that name on app', 'app', FORMS_KEY],
  ] as const)('P1-10 ruling 8: that rule on %s is a label_path fault', (_what, name, key) => {
    expect(checkConfig(withRule(name, key, FORMS_RULE), FACTS)).toEqual([
      { code: 'label_path', where: `${name} ${key}` },
    ]);
  });

  test('P1-10 ruling 8: the forms router of infra/compose/server.yml leaves the donate path out, and the check takes its rule', () => {
    const text = readFileSync(
      join(import.meta.dirname, '..', '..', 'infra', 'compose', 'server.yml'),
      'utf8',
    );
    const rules = [...text.matchAll(/-web-forms\.rule=([^'\n]+)'/g)].map((match) =>
      (match[1] ?? '').replace('${WEB_HOST}', 'example.org'),
    );
    expect(rules).toEqual([FORMS_RULE]);
    expect(checkConfig(withRule('web', FORMS_KEY, rules[0] ?? ''), FACTS)).toEqual([]);
  });

  // Ruling 13: db has no way out by the network's own flag as well as by its name.
  test('ruling 13: db on a network the config does not flag internal is a db_network fault', () => {
    const config = soundConfig();
    config.networks['internal'] = { name: `${DEPLOYMENT}-internal`, internal: false };
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'db_network', where: 'db' }]);
  });

  test('ruling 13: db on a network whose entry carries no internal flag is a db_network fault', () => {
    const config = soundConfig();
    config.networks['internal'] = { name: `${DEPLOYMENT}-internal` };
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'db_network', where: 'db' }]);
  });

  test('ruling 13: db on a network the config holds no entry for is a db_network fault', () => {
    const config = soundConfig();
    delete config.networks['internal'];
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'db_network', where: 'db' }]);
  });

  test('ruling 13: a service on the host network is a ports fault', () => {
    const config = soundConfig();
    const worker = service(config, 'worker');
    delete worker.networks;
    worker.network_mode = 'host';
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'ports', where: 'worker' }]);
  });

  test("ruling 13: a service on another service's network is a ports fault", () => {
    const config = soundConfig();
    const seed = service(config, 'seed');
    delete seed.networks;
    seed.network_mode = 'service:web';
    expect(checkConfig(config, FACTS)).toEqual([{ code: 'ports', where: 'seed' }]);
  });

  test('acceptance 1: a value that is not an object with services is a shape fault', () => {
    expect(codes(checkConfig(null, FACTS))).toEqual(['shape']);
    expect(codes(checkConfig([], FACTS))).toEqual(['shape']);
    expect(codes(checkConfig({ name: DEPLOYMENT }, FACTS))).toEqual(['shape']);
  });
});

/** A db image whose reference names a registry host; the check skips the db image line only. */
const DB_SOURCE_IMAGE = `registry.example.org/library/postgres:19@sha256:${'a'.repeat(64)}`;

/**
 * A part of a compose file as written, with only variables, label keys, the db image and comments where
 * a dotted name appears; a default that holds a dot and names no host (C.UTF-8) is read and passes.
 */
const SOUND_SOURCE = [
  '# The stack of docs/slices/P0-07.md; tools/compose/check.ts reads server.yml and server.env.example.',
  'services:',
  '  db:',
  `    image: ${DB_SOURCE_IMAGE}`,
  '    mem_limit: 192m',
  '    restart: unless-stopped',
  '    networks: [internal]',
  '  web:',
  '    image: ${WEB_IMAGE:?}',
  '    mem_limit: 160m',
  '    environment:',
  '      PLATFORM_DB_HOST: db',
  '      LC_ALL: ${LC_ALL:-C.UTF-8}',
  '      NODE_OPTIONS: --max-old-space-size=96',
  '      WEB_ORIGIN: ${WEB_ORIGIN:?}',
  '      FILES_PUBLIC_DIR: /var/lib/platform/files/public',
  '      SOCIAL_FACEBOOK_URL: ${SOCIAL_FACEBOOK_URL:-}',
  '    labels:',
  '      - traefik.enable=true',
  '      - traefik.docker.network=${EDGE_NETWORK}',
  '      - traefik.http.routers.${DEPLOYMENT}-web.rule=Host(`${WEB_HOST:?}`)',
  '      - traefik.http.routers.${DEPLOYMENT}-web.tls.certresolver=${TLS_RESOLVER:?}',
  '      - traefik.http.services.${DEPLOYMENT}-web.loadbalancer.server.port=8080',
  'networks:',
  '  internal:',
  '    internal: true',
  '    name: ${DEPLOYMENT:?}-internal',
  '',
].join('\n');

describe('checkSource, acceptance 1', () => {
  test('acceptance 1: variables, dotted label keys, the PostgreSQL image and a comment naming a file give no fault', () => {
    expect(checkSource(SOUND_SOURCE)).toEqual([]);
  });

  test('acceptance 1: a host written in a label rule is a literal_name fault', () => {
    const text = SOUND_SOURCE.replace('Host(`${WEB_HOST:?}`)', 'Host(`www.example.org`)');
    expect(text).not.toBe(SOUND_SOURCE);
    expect(codes(checkSource(text))).toEqual(['literal_name']);
  });

  test('acceptance 1: an address written as a value is a literal_name fault', () => {
    const text = SOUND_SOURCE.replace('PLATFORM_DB_HOST: db', 'PLATFORM_DB_HOST: 192.0.2.10');
    expect(text).not.toBe(SOUND_SOURCE);
    expect(codes(checkSource(text))).toEqual(['literal_name']);
  });

  // Review, compose item 6: each part of the sound source is a fault where its skip does not apply.
  test('review: the db image with a registry host is a literal_name fault under another service', () => {
    const text = SOUND_SOURCE.replace(`    image: ${DB_SOURCE_IMAGE}\n`, '').replace(
      'image: ${WEB_IMAGE:?}',
      `image: ${DB_SOURCE_IMAGE}`,
    );
    expect(text).not.toContain('${WEB_IMAGE');
    const faults = checkSource(text);
    expect(codes(faults)).toEqual(['literal_name']);
    expect(faults[0]?.where).toMatch(/^web line \d+$/);
  });

  test('review: the comment naming a file is a literal_name fault once it is not a comment', () => {
    const text = SOUND_SOURCE.replace('# The stack', 'x-note: The stack');
    expect(text).not.toBe(SOUND_SOURCE);
    expect(checkSource(text)).toEqual([{ code: 'literal_name', where: 'line 1' }]);
  });

  test('review: a label key written outside the labels is a literal_name fault', () => {
    const text = SOUND_SOURCE.replace(
      '      PLATFORM_DB_HOST: db',
      "      PLATFORM_DB_HOST: db\n      traefik.enable: 'true'",
    );
    expect(text).not.toBe(SOUND_SOURCE);
    expect(codes(checkSource(text))).toEqual(['literal_name']);
  });

  // Ruling 11: a default written in the file is text like any other.
  test.each([
    ['a host after :-', '${IDP_ENDPOINT:-https://idp.example.org}'],
    ['an address after :-', '${PLATFORM_DB_HOST:-192.0.2.10}'],
    ['a host after -', '${IDP_ENDPOINT-idp.example.org}'],
    ['a host in a nested default', '${IDP_ENDPOINT:-${IDP_FALLBACK:-idp.example.org}}'],
  ])('ruling 11: a default holding %s is a literal_name fault', (_what, variable) => {
    const text = SOUND_SOURCE.replace('${LC_ALL:-C.UTF-8}', variable);
    expect(text).not.toBe(SOUND_SOURCE);
    const faults = checkSource(text);
    expect(codes(faults)).toEqual(['literal_name']);
    expect(faults[0]?.where).toMatch(/^web line \d+$/);
  });

  test('ruling 11: a default holding a host in a label rule is a literal_name fault', () => {
    const text = SOUND_SOURCE.replace(
      'Host(`${WEB_HOST:?}`)',
      'Host(`${WEB_HOST:-www.example.org}`)',
    );
    expect(text).not.toBe(SOUND_SOURCE);
    expect(codes(checkSource(text))).toEqual(['literal_name']);
  });

  test.each([
    ['an empty default', '${LC_ALL:-}'],
    ['a default without a dot', '${PROXY_FORMS_PER_MINUTE:-10}'],
    ['an empty message after :?', '${LC_ALL:?}'],
    ['no default', '${LC_ALL}'],
  ])('ruling 11: %s gives no fault', (_what, variable) => {
    const text = SOUND_SOURCE.replace('${LC_ALL:-C.UTF-8}', variable);
    expect(text).not.toBe(SOUND_SOURCE);
    expect(checkSource(text)).toEqual([]);
  });

  // Ruling 14: outside the labels, a key is read as a value is.
  test('ruling 14: an extra_hosts entry whose key is a host is a literal_name fault', () => {
    const text = SOUND_SOURCE.replace(
      '    mem_limit: 160m',
      '    mem_limit: 160m\n    extra_hosts:\n      idp.example.org: host-gateway',
    );
    expect(text).not.toBe(SOUND_SOURCE);
    const faults = checkSource(text);
    expect(codes(faults)).toEqual(['literal_name']);
    expect(faults[0]?.where).toMatch(/^web line \d+$/);
  });

  // The labels block ends at the next key of its service's depth or less; past it a key is read again.
  test('ruling 14: a key that is a host in a service written after the labels is a literal_name fault', () => {
    const text = SOUND_SOURCE.replace(
      'networks:\n  internal:',
      '  worker:\n    extra_hosts:\n      idp.example.org: host-gateway\nnetworks:\n  internal:',
    );
    expect(text).not.toBe(SOUND_SOURCE);
    const line = text.split('\n').findIndex((entry) => entry.includes('idp.example.org')) + 1;
    expect(checkSource(text)).toEqual([{ code: 'literal_name', where: `worker line ${line}` }]);
  });

  test('ruling 14: the keys of infra/compose/server.yml as written give no fault', () => {
    const text = readFileSync(
      join(import.meta.dirname, '..', '..', 'infra', 'compose', 'server.yml'),
      'utf8',
    );
    expect(checkSource(text)).toEqual([]);
  });
});

/**
 * A settings module of `web` in the form of apps/web/src/settings.ts: the schema's keys written in upper
 * snake case at the start of a line, and a setting read beside the schema as `env['NAME']`. A comment, a
 * string and an interface's keys name no setting.
 */
const SOUND_SETTINGS = [
  "import { z } from 'zod';",
  '',
  'const schema = z',
  '  .object({',
  '    // The origin of the site. NOT_A_SETTING: a comment names no setting.',
  '    WEB_ORIGIN: z.string().refine(isOrigin),',
  '    SOCIAL_FACEBOOK_URL: socialAddress(SOCIAL_HOSTS.facebook),',
  '  })',
  '  .superRefine((settings, context) => {',
  "    for (const [given] of [['WEB_ORIGIN', 'SOCIAL_FACEBOOK_URL']] as const) void given;",
  '  });',
  '',
  'export interface WebSettings {',
  '  origin: string;',
  '}',
  '',
  'function readOptionalPublicDir(env: Environment): string | undefined {',
  "  const value = env['FILES_PUBLIC_DIR'];",
  '  return value;',
  '}',
  '',
].join('\n');

/** The environment example: each variable the sound source's web environment reads, and another. */
const SOUND_ENV_EXAMPLE = [
  '# The example environment. SOCIAL_INSTAGRAM_URL= in a comment lists nothing.',
  'DEPLOYMENT=mission-platform-example',
  'WEB_ORIGIN=https://example.org',
  '# The footer link; empty, none.',
  'SOCIAL_FACEBOOK_URL=',
  '',
].join('\n');

/** The sound settings with one more setting in the schema, which nothing passes to web. */
const SETTINGS_WITH_ONE_LEFT_OUT = SOUND_SETTINGS.replace(
  '    SOCIAL_FACEBOOK_URL:',
  '    SOCIAL_EXAMPLE_URL: z.string().optional(),\n    SOCIAL_FACEBOOK_URL:',
);

describe('checkWebSettings, ruling 28 of docs/slices/P1-15.md', () => {
  test('ruling 28: the settings web reads, each passed to web and its variable listed, give no fault', () => {
    expect(settingsReadIn(SOUND_SETTINGS)).toEqual([
      'FILES_PUBLIC_DIR',
      'SOCIAL_FACEBOOK_URL',
      'WEB_ORIGIN',
    ]);
    expect(checkWebSettings(SOUND_SETTINGS, SOUND_SOURCE, SOUND_ENV_EXAMPLE)).toEqual([]);
  });

  test('ruling 28: a setting of the schema not passed to web is a web_setting fault naming it', () => {
    expect(SETTINGS_WITH_ONE_LEFT_OUT).not.toBe(SOUND_SETTINGS);
    expect(checkWebSettings(SETTINGS_WITH_ONE_LEFT_OUT, SOUND_SOURCE, SOUND_ENV_EXAMPLE)).toEqual([
      { code: 'web_setting', where: 'web SOCIAL_EXAMPLE_URL' },
    ]);
  });

  test("ruling 28: a setting read as env['NAME'] beside the schema and not passed is a web_setting fault", () => {
    const source = SOUND_SOURCE.replace(
      '      FILES_PUBLIC_DIR: /var/lib/platform/files/public\n',
      '',
    );
    expect(source).not.toBe(SOUND_SOURCE);
    expect(checkWebSettings(SOUND_SETTINGS, source, SOUND_ENV_EXAMPLE)).toEqual([
      { code: 'web_setting', where: 'web FILES_PUBLIC_DIR' },
    ]);
  });

  test('ruling 28: a setting passed to another service only is a web_setting fault', () => {
    const source = SOUND_SOURCE.replace(
      '      SOCIAL_FACEBOOK_URL: ${SOCIAL_FACEBOOK_URL:-}\n',
      '',
    ).replace(
      'networks:\n  internal:',
      '  app:\n    environment:\n      SOCIAL_FACEBOOK_URL: ${SOCIAL_FACEBOOK_URL:-}\nnetworks:\n  internal:',
    );
    expect(source).toContain('  app:\n');
    expect(checkWebSettings(SOUND_SETTINGS, source, SOUND_ENV_EXAMPLE)).toEqual([
      { code: 'web_setting', where: 'web SOCIAL_FACEBOOK_URL' },
    ]);
  });

  test('ruling 28: a setting passed in a comment only is a web_setting fault', () => {
    const source = SOUND_SOURCE.replace(
      '      SOCIAL_FACEBOOK_URL: ${SOCIAL_FACEBOOK_URL:-}',
      '      # SOCIAL_FACEBOOK_URL: ${SOCIAL_FACEBOOK_URL:-}',
    );
    expect(source).not.toBe(SOUND_SOURCE);
    expect(checkWebSettings(SOUND_SETTINGS, source, SOUND_ENV_EXAMPLE)).toEqual([
      { code: 'web_setting', where: 'web SOCIAL_FACEBOOK_URL' },
    ]);
  });

  test('ruling 28: a variable web reads that the example does not list is a web_setting fault', () => {
    const example = SOUND_ENV_EXAMPLE.replace('SOCIAL_FACEBOOK_URL=\n', '');
    expect(example).not.toBe(SOUND_ENV_EXAMPLE);
    expect(checkWebSettings(SOUND_SETTINGS, SOUND_SOURCE, example)).toEqual([
      { code: 'web_setting', where: 'server.env.example SOCIAL_FACEBOOK_URL' },
    ]);
  });

  test('ruling 28: a variable listed in a comment of the example only is a web_setting fault', () => {
    const example = SOUND_ENV_EXAMPLE.replace('SOCIAL_FACEBOOK_URL=\n', '# SOCIAL_FACEBOOK_URL=\n');
    expect(example).not.toBe(SOUND_ENV_EXAMPLE);
    expect(checkWebSettings(SOUND_SETTINGS, SOUND_SOURCE, example)).toEqual([
      { code: 'web_setting', where: 'server.env.example SOCIAL_FACEBOOK_URL' },
    ]);
  });

  test('ruling 28: a setting passed from a variable of another name needs that variable listed', () => {
    const source = SOUND_SOURCE.replace(
      '${SOCIAL_FACEBOOK_URL:-}',
      '${FACEBOOK_PAGE:-${SOCIAL_FACEBOOK_URL:-}}',
    );
    expect(source).not.toBe(SOUND_SOURCE);
    expect(checkWebSettings(SOUND_SETTINGS, source, SOUND_ENV_EXAMPLE)).toEqual([
      { code: 'web_setting', where: 'server.env.example FACEBOOK_PAGE' },
    ]);
  });

  test('ruling 28: the list form of an environment is read as the map form is', () => {
    const source = SOUND_SOURCE.replace(
      /^ {6}([A-Z_]+): (.*)$/gm,
      (_line, name: string, value: string) => `      - ${name}=${value}`,
    );
    expect(source).toContain('      - WEB_ORIGIN=${WEB_ORIGIN:?}');
    expect(checkWebSettings(SOUND_SETTINGS, source, SOUND_ENV_EXAMPLE)).toEqual([]);
    const without = source.replace('      - WEB_ORIGIN=${WEB_ORIGIN:?}\n', '');
    expect(without).not.toBe(source);
    expect(checkWebSettings(SOUND_SETTINGS, without, SOUND_ENV_EXAMPLE)).toEqual([
      { code: 'web_setting', where: 'web WEB_ORIGIN' },
    ]);
  });

  test('ruling 28: settingsReadIn reads the settings of apps/web/src/settings.ts, the social ones included', () => {
    const text = readFileSync(
      join(import.meta.dirname, '..', '..', 'apps', 'web', 'src', 'settings.ts'),
      'utf8',
    );
    const names = settingsReadIn(text);
    for (const name of [
      'WEB_ORIGIN',
      'APP_ORIGIN',
      'ORG_NAME',
      'DATABASE_WEB_URL',
      'FILES_PUBLIC_DIR',
      'SOCIAL_INSTAGRAM_URL',
      'SOCIAL_FACEBOOK_URL',
    ]) {
      expect(names).toContain(name);
    }
    expect(names.every((name) => /^[A-Z][A-Z0-9_]*$/.test(name))).toBe(true);
  });

  test('ruling 28: apps/web/src/settings.ts, infra/compose/server.yml and server.env.example as written give no fault', () => {
    const root = join(import.meta.dirname, '..', '..');
    const read = (...parts: string[]): string => readFileSync(join(root, ...parts), 'utf8');
    expect(
      checkWebSettings(
        read('apps', 'web', 'src', 'settings.ts'),
        read('infra', 'compose', 'server.yml'),
        read('infra', 'compose', 'server.env.example'),
      ),
    ).toEqual([]);
  });
});

function workflow(firstImage: string | null, secondImage: string | null): string {
  const job = (name: string, image: string | null): string[] => [
    `  ${name}:`,
    '    runs-on: ubuntu-24.04',
    ...(image === null
      ? []
      : [
          '    services:',
          '      postgres:',
          `        image: ${image}`,
          '        ports:',
          '          - 5432:5432',
        ]),
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - run: npm ci',
  ];
  return [
    'name: CI',
    'on: [push]',
    'jobs:',
    ...job('check', firstImage),
    ...job('browser', secondImage),
    '',
  ].join('\n');
}

/**
 * The environment of a service of infra/compose/server.yml, each name with its value as written. The file is
 * read by its own layout: a service at two spaces, its `environment:` at four, a name at six.
 */
function environmentOf(service: string): Map<string, string> {
  const text = readFileSync(
    join(import.meta.dirname, '..', '..', 'infra', 'compose', 'server.yml'),
    'utf8',
  );
  const written = new Map<string, string>();
  let within = '';
  let block = '';
  for (const line of text.split('\n')) {
    within = /^ {2}([a-z-]+):\s*$/.exec(line)?.[1] ?? within;
    block = /^ {4}([a-z_]+):/.exec(line)?.[1] ?? block;
    const entry = /^ {6}([A-Z][A-Z0-9_]*): (.*)$/.exec(line);
    if (within !== service || block !== 'environment' || entry === null) continue;
    written.set(entry[1] ?? '', entry[2] ?? '');
  }
  return written;
}

// docs/slices/P1-14.md, decision 24: without one of the two origins the notices stay off, and the line the worker
// logs does not say which one is missing. `checkWebSettings` reads the settings of web alone.
describe('the settings of the staff notices in infra/compose/server.yml', () => {
  test.each([
    ['ORG_NAME', '${ORG_NAME:?}'],
    ['APP_ORIGIN', '${APP_ORIGIN:?}'],
    ['WEB_ORIGIN', '${WEB_ORIGIN:?}'],
    ['MAIL_REPLY_TO', '${MAIL_REPLY_TO:-}'],
  ])('the worker is passed %s', (name, value) => {
    expect(environmentOf('worker').get(name)).toBe(value);
  });
});

describe('postgresImageOf, acceptance 1', () => {
  test('acceptance 1: two jobs naming one PostgreSQL image give that image', () => {
    expect(postgresImageOf(workflow(CI_IMAGE, CI_IMAGE))).toBe(CI_IMAGE);
  });

  test('acceptance 1: two jobs naming two different images give null', () => {
    expect(postgresImageOf(workflow(CI_IMAGE, OTHER_IMAGE))).toBeNull();
  });

  test('acceptance 1: a workflow naming no PostgreSQL image gives null', () => {
    expect(postgresImageOf(workflow(null, null))).toBeNull();
  });

  test('acceptance 1: an image that is not PostgreSQL in another job does not count', () => {
    const other = `ghcr.io/example/tool@sha256:${'c'.repeat(64)}`;
    expect(postgresImageOf(workflow(CI_IMAGE, other))).toBe(CI_IMAGE);
  });
});

describe('main, acceptance 1 and 2', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'compose-check-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  /** The five files; `written` replaces the text of one of them as it is written to disk. */
  function files(
    config: unknown,
    written: {
      config?: string;
      compose?: string;
      ci?: string;
      settings?: string;
      example?: string;
    } = {},
  ): string[] {
    const configFile = join(root, 'compose.json');
    const composeFile = join(root, 'server.yml');
    const ciFile = join(root, 'ci.yml');
    const settingsFile = join(root, 'settings.ts');
    const exampleFile = join(root, 'server.env.example');
    writeFileSync(configFile, written.config ?? JSON.stringify(config));
    writeFileSync(composeFile, written.compose ?? SOUND_SOURCE);
    writeFileSync(ciFile, written.ci ?? workflow(CI_IMAGE, CI_IMAGE));
    writeFileSync(settingsFile, written.settings ?? SOUND_SETTINGS);
    writeFileSync(exampleFile, written.example ?? SOUND_ENV_EXAMPLE);
    return [configFile, composeFile, ciFile, settingsFile, exampleFile];
  }

  function captureOutput(): () => string {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    return () => spy.mock.calls.map((call) => String(call[0])).join('');
  }

  test('acceptance 1: main exits 2 and prints no fault when the config is not JSON', async () => {
    const output = captureOutput();
    expect(await main(files(soundConfig(), { config: '{ "services": ' }))).toBe(2);
    expect(output()).toBe('');
  });

  test.each([
    ['two different PostgreSQL images', workflow(CI_IMAGE, OTHER_IMAGE)],
    ['no PostgreSQL image', workflow(null, null)],
  ])(
    'acceptance 1: main exits 2 and prints no fault when the workflow names %s',
    async (_what, ci) => {
      const output = captureOutput();
      expect(await main(files(soundConfig(), { ci }))).toBe(2);
      expect(output()).toBe('');
    },
  );

  test('acceptance 1: main exits 1 on a host written in the compose file and prints its literal_name line', async () => {
    const output = captureOutput();
    const compose = SOUND_SOURCE.replace('Host(`${WEB_HOST:?}`)', 'Host(`www.example.org`)');
    expect(compose).not.toBe(SOUND_SOURCE);
    const line = compose.split('\n').findIndex((entry) => entry.includes('www.example.org')) + 1;
    expect(await main(files(soundConfig(), { compose }))).toBe(1);
    expect(output()).toBe(`literal_name web line ${line}\n`);
  });

  test('ruling 28: main exits 1 on a setting web reads that is not passed to it and prints its line', async () => {
    const output = captureOutput();
    expect(await main(files(soundConfig(), { settings: SETTINGS_WITH_ONE_LEFT_OUT }))).toBe(1);
    expect(output()).toBe('web_setting web SOCIAL_EXAMPLE_URL\n');
  });

  test('ruling 28: main exits 2 with four arguments: the settings and the example go together', async () => {
    captureOutput();
    expect(await main(files(soundConfig()).slice(0, 4))).toBe(2);
  });

  test('ruling 28: main exits 2 when the settings module cannot be read', async () => {
    captureOutput();
    const [configFile, composeFile, ciFile, , exampleFile] = files(soundConfig());
    expect(
      await main([
        configFile ?? '',
        composeFile ?? '',
        ciFile ?? '',
        join(root, 'absent.ts'),
        exampleFile ?? '',
      ]),
    ).toBe(2);
  });

  test('acceptance 1: main exits 2 with no argument', async () => {
    captureOutput();
    expect(await main([])).toBe(2);
  });

  test('acceptance 1: main exits 2 when a file cannot be read', async () => {
    captureOutput();
    const [, composeFile, ciFile] = files(soundConfig());
    expect(await main([join(root, 'absent.json'), composeFile ?? '', ciFile ?? ''])).toBe(2);
  });

  test('acceptance 2: main exits 0 on the sound config, file and workflow', async () => {
    captureOutput();
    expect(await main(files(soundConfig()))).toBe(0);
  });

  test('acceptance 1: main exits 1 on a planted fault and prints one line of code and where', async () => {
    const output = captureOutput();
    const config = soundConfig();
    service(config, 'web').healthcheck = { test: ['CMD', 'true'] };
    expect(await main(files(config))).toBe(1);
    const lines = output()
      .split('\n')
      .filter((line) => line !== '');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^healthcheck \S/);
    expect(lines[0]).toContain('web');
  });
});
