/**
 * Checks the platform's compose file (docs/slices/P0-07.md, the job `compose` of the ci.yml piece).
 *
 *   node tools/compose/check.ts <config.json> <compose file> <ci workflow> [<web settings> <env example>]
 *
 * Called with the first three alone, as CI calls it, it also reads the modules `app` and the worker take
 * their settings from (`SETTINGS_MODULES`; docs/slices/P1-20.md) and names each setting the file does not
 * pass them.
 *
 * `config.json` is the output of `docker compose config --format json` on `infra/compose/server.yml` with
 * the example environment; the compose file is read as written, for names written in it; the workflow
 * gives the PostgreSQL image of CI. The module of web's settings and the example environment default to
 * `apps/web/src/settings.ts` and `infra/compose/server.env.example` of this repository (ruling 28 of
 * docs/slices/P1-15.md). Exit 0 with no fault, 1 with faults (one line each: the code, a space, where), 2
 * on a usage error or a file that cannot be read. A fault names a service, a label key, a setting or a
 * line, never a value of the environment (P-185).
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { DONATE_PATH } from '../../packages/core/src/donate.ts';
import { IDENTITY_PATHS } from '../../packages/core/src/identity.ts';

export type FaultCode =
  | 'shape'
  | 'healthcheck'
  | 'ports'
  | 'memory_limit'
  | 'restart'
  | 'hardening'
  | 'db_network'
  | 'limit_sum'
  | 'db_image'
  | 'label_path'
  | 'literal_name'
  | 'web_setting'
  | 'service_setting';

export interface Fault {
  code: FaultCode;
  /** The service, or the service and the label or line; never a value of the environment. */
  where: string;
}

export interface ComposeFacts {
  /** The PostgreSQL image of CI's service, by digest. */
  ciPostgresImage: string;
  /**
   * The paths of `packages/core/src/identity.ts` that a router rule may name. The one rule that names
   * another path is web's forms router's (`leavesDonateOut`).
   */
  identityPaths: readonly string[];
}

/**
 * Every service of the file by name, the profiled ones included: a render leaves out a service whose
 * profile is not enabled, and CI renders with every one (ruling 10).
 */
const REQUIRED_SERVICES = [
  'db',
  'bootstrap',
  'migrate',
  'web',
  'app',
  'worker',
  'seed',
  'verify',
  'first-admin',
  'backup',
  'restore',
  'idp-provision',
] as const;
const LASTING_SERVICES = ['db', 'web', 'app', 'worker'] as const;
const LIMIT_SUM_MAX = 800 * 1024 * 1024;

type Service = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A memory limit in bytes: the rendered form is digits, as a string or a number; a unit suffix is read too. */
function bytesOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const match = /^(\d+)([kmg]?)b?$/i.exec(value.trim());
  if (match?.[1] === undefined) return undefined;
  const scale = { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[(match[2] ?? '').toLowerCase()] ?? 1;
  const bytes = Number(match[1]) * scale;
  return bytes > 0 ? bytes : undefined;
}

/** "no `healthcheck` anywhere": a rendered health check with `disable: true` counts as none. */
function checkHealthcheck(name: string, service: Service): Fault[] {
  const check = service['healthcheck'];
  if (check === undefined || check === null) return [];
  if (isRecord(check) && check['disable'] === true) return [];
  return [{ code: 'healthcheck', where: name }];
}

/**
 * "no `ports` anywhere": nothing publishes a port on the host (decision 11). A `network_mode` of any kind
 * (the host's network, another service's or container's) is refused alike: on the host's network every
 * port the service listens on is reachable, and on another's it leaves the networks the file declares
 * (ruling 13).
 */
function checkPorts(name: string, service: Service): Fault[] {
  const mode = service['network_mode'];
  if (mode !== undefined && mode !== null) return [{ code: 'ports', where: name }];
  const ports = service['ports'];
  if (ports === undefined || ports === null) return [];
  if (Array.isArray(ports) && ports.length === 0) return [];
  return [{ code: 'ports', where: name }];
}

/** "a service has ... no `mem_limit`" (decision 8). */
function checkMemoryLimit(name: string, service: Service): Fault[] {
  return bytesOf(service['mem_limit']) === undefined ? [{ code: 'memory_limit', where: name }] : [];
}

/** "a lasting service lacks `restart: unless-stopped`". */
function checkRestart(name: string, service: Service): Fault[] {
  if (!(LASTING_SERVICES as readonly string[]).includes(name)) return [];
  return service['restart'] === 'unless-stopped' ? [] : [{ code: 'restart', where: name }];
}

/** "a platform image service lacks `read_only`, `cap_drop: [ALL]` or `init`": every service but db. */
function checkHardening(name: string, service: Service): Fault[] {
  if (name === 'db') return [];
  const capDrop = service['cap_drop'];
  const dropsAll = Array.isArray(capDrop) && capDrop.includes('ALL');
  const hardened = service['read_only'] === true && dropsAll && service['init'] === true;
  return hardened ? [] : [{ code: 'hardening', where: name }];
}

/**
 * "`db` is on a network other than `internal`": no network at all puts it on the default one. The name
 * alone gives no isolation, so the config's own entry for the network must carry `internal: true`; a
 * network the config holds no entry for counts as one without the flag (ruling 13).
 */
function checkDbNetwork(db: Service, declared: unknown): Fault[] {
  const networks = db['networks'];
  const names: unknown[] = isRecord(networks)
    ? Object.keys(networks)
    : Array.isArray(networks)
      ? networks
      : [];
  const flagged = (network: unknown): boolean => {
    if (typeof network !== 'string' || !isRecord(declared)) return false;
    const entry = declared[network];
    return isRecord(entry) && entry['internal'] === true;
  };
  const onlyInternal =
    names.length > 0 && names.every((network) => network === 'internal' && flagged(network));
  return onlyInternal ? [] : [{ code: 'db_network', where: 'db' }];
}

/** "the sum of the lasting services' limits passes 800 MiB"; a missing limit is its own fault. */
function checkLimitSum(services: Record<string, unknown>): Fault[] {
  let sum = 0;
  for (const name of LASTING_SERVICES) {
    const service = services[name];
    if (isRecord(service)) sum += bytesOf(service['mem_limit']) ?? 0;
  }
  return sum > LIMIT_SUM_MAX ? [{ code: 'limit_sum', where: LASTING_SERVICES.join(' ') }] : [];
}

/** "the `db` image differs from the PostgreSQL image of `ci.yml`" (decision 2). */
function checkDbImage(db: Service, ciPostgresImage: string): Fault[] {
  return db['image'] === ciPostgresImage ? [] : [{ code: 'db_image', where: 'db' }];
}

/**
 * The arguments of a matcher whose opening parenthesis ends just before `from`: strings quoted with
 * backticks or double quotes (with backslash escapes), separated by commas, up to the closing parenthesis.
 * Anything else gives undefined, since a rule that cannot be read cannot be compared.
 */
function matcherArguments(rule: string, from: number): string[] | undefined {
  const values: string[] = [];
  let index = from;
  const skipBlanks = (): void => {
    while (/\s/.test(rule[index] ?? '')) index += 1;
  };
  for (;;) {
    skipBlanks();
    const quote = rule[index];
    if (quote !== '`' && quote !== '"') return undefined;
    index += 1;
    let value = '';
    for (;;) {
      const char = rule[index];
      if (char === undefined) return undefined;
      index += 1;
      if (char === quote) break;
      if (quote === '"' && char === '\\') {
        const next = rule[index];
        if (next === undefined) return undefined;
        value += next;
        index += 1;
      } else {
        value += char;
      }
    }
    values.push(value);
    skipBlanks();
    const separator = rule[index];
    index += 1;
    if (separator === ')') return values;
    if (separator !== ',') return undefined;
  }
}

/** Whether one path matcher of a rule names something other than exact paths of identity.ts. */
function namesOtherPaths(
  matcher: string,
  paths: readonly string[] | undefined,
  identityPaths: readonly string[],
): boolean {
  // A pattern names whatever it matches, which no list of exact paths bounds.
  if (matcher === 'pathregexp') return true;
  if (paths === undefined || paths.length === 0) return true;
  // The prefix `/` names every path, although `/` itself is an identity path.
  if (matcher === 'pathprefix' && paths.includes('/')) return true;
  return paths.some((path) => !identityPaths.includes(path));
}

/** What follows the host in the rule of web's forms router: every post but the donate action's. */
const FORMS_RULE_REST = ` && Method(\`POST\`) && !Path(\`${DONATE_PATH}\`)`;

/**
 * Whether a label is the rule of web's forms router as ruling 8 of docs/slices/P1-10.md has it: one host,
 * the posts, and the donate action's path left out, since the proxy's limit would hold back a visitor the
 * site always passes on. The rule is compared whole, so one more path, another matcher or another router
 * is read as any rule is.
 */
function leavesDonateOut(service: string, key: string, rule: string): boolean {
  return (
    service === 'web' &&
    /^traefik\.http\.routers\.[^.]+-web-forms\.rule$/i.test(key) &&
    /^Host\(`[^`]+`\)/.exec(rule)?.[0].concat(FORMS_RULE_REST) === rule
  );
}

/**
 * "a label rule names a path that `packages/core/src/identity.ts` does not" (ruling 12): the rule of any
 * router, its label key read in any letter case, its paths quoted with backticks or double quotes; a
 * `PathRegexp` or a `PathPrefix` of `/` is refused whatever it holds. One rule is let through as it
 * stands: web's forms router's, which leaves the donate action's path out.
 */
function checkLabelPaths(
  name: string,
  service: Service,
  identityPaths: readonly string[],
): Fault[] {
  const labels = service['labels'];
  if (!isRecord(labels)) return [];
  const faults: Fault[] = [];
  for (const [key, value] of Object.entries(labels)) {
    if (!/^traefik\.http\.routers\.[^.]+\.rule$/i.test(key) || typeof value !== 'string') continue;
    if (leavesDonateOut(name, key, value)) continue;
    for (const match of value.matchAll(/\b(PathRegexp|PathPrefix|Path)\s*\(/gi)) {
      const matcher = (match[1] ?? '').toLowerCase();
      const paths = matcherArguments(value, match.index + match[0].length);
      if (namesOtherPaths(matcher, paths, identityPaths)) {
        faults.push({ code: 'label_path', where: `${name} ${key}` });
        break;
      }
    }
  }
  return faults;
}

/** Checks the rendered compose configuration against the rules of the ci.yml piece. */
export function checkConfig(config: unknown, facts: ComposeFacts): Fault[] {
  if (!isRecord(config) || !isRecord(config['services']))
    return [{ code: 'shape', where: 'services' }];
  const services = config['services'];
  const faults: Fault[] = [];
  for (const name of REQUIRED_SERVICES) {
    if (!isRecord(services[name])) faults.push({ code: 'shape', where: name });
  }
  for (const [name, service] of Object.entries(services)) {
    if (!isRecord(service)) continue;
    faults.push(
      ...checkHealthcheck(name, service),
      ...checkPorts(name, service),
      ...checkMemoryLimit(name, service),
      ...checkRestart(name, service),
      ...checkHardening(name, service),
      ...checkLabelPaths(name, service, facts.identityPaths),
    );
  }
  const db = services['db'];
  if (isRecord(db)) {
    faults.push(
      ...checkDbNetwork(db, config['networks']),
      ...checkDbImage(db, facts.ciPostgresImage),
    );
  }
  faults.push(...checkLimitSum(services));
  return faults;
}

/** The text of a line before its comment: a `#` at the start or after a blank, outside quotes. */
function withoutComment(line: string): string {
  let quote: string | undefined;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote !== undefined) {
      if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '#' && (index === 0 || /\s/.test(line[index - 1] ?? ''))) {
      return line.slice(0, index);
    }
  }
  return line;
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/**
 * A dotted name that reads as a host or an address. Names are runs of letters, digits and hyphens joined
 * by dots, not preceded by such a character or a dot. A run is a host when its last label is two or more
 * letters (example.org); an address when it is four labels of digits (127.0.0.1). Other dotted numbers
 * (1.5, 0.75) and names whose last label holds a digit or a hyphen (C.UTF-8) are neither.
 */
function namesHost(text: string): boolean {
  for (const match of text.matchAll(/(?<![A-Za-z0-9.-])[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g)) {
    const labels = match[0].split('.');
    const last = labels.at(-1) ?? '';
    if (/^[A-Za-z]{2,}$/.test(last)) return true;
    if (labels.length === 4 && labels.every((label) => /^\d+$/.test(label))) return true;
  }
  return false;
}

/**
 * The text of a line with each variable replaced by the text written inside it after its operator: the
 * default after `:-` or `-`, the message after `:?` or `?`, the value after `:+` or `+`. A variable's own
 * name is not text, so `${NAME}` and `${NAME:?}` leave nothing (ruling 11). Nested variables are read
 * from the innermost out; a `${...}` that is not a variable is left as text.
 */
function withVariablesRead(text: string): string {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = current.replace(/\$\{([^{}]*)\}/g, (whole: string, inner: string) => {
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(inner)) return '';
      const operator = /^[A-Za-z_][A-Za-z0-9_]*:?[-?+]/.exec(inner);
      return operator === null ? whole.slice(2, -1) : inner.slice(operator[0].length);
    });
  } while (current !== previous);
  return current;
}

/**
 * The value of a label item (its leading `- ` and quote removed): the text after the label key, which
 * ends at the first `=` (list form) or `:` followed by a blank (map form) outside a variable.
 */
function labelValue(item: string): string {
  let depth = 0;
  for (let index = 0; index < item.length; index += 1) {
    const char = item[index];
    if (char === '$' && item[index + 1] === '{') {
      depth += 1;
      index += 1;
    } else if (char === '}' && depth > 0) {
      depth -= 1;
    } else if (depth === 0 && char === '=') {
      return item.slice(index + 1);
    } else if (depth === 0 && char === ':' && /^\s?$/.test(item[index + 1] ?? '')) {
      return item.slice(index + 1);
    }
  }
  return item;
}

/**
 * Finds a host or an address written in the compose file. Skipped: comments, the names of variables
 * (`${NAME}`; a default written inside one is read, ruling 11), label keys (the text of a label before its
 * `=`, or before its `:` in map form) and the db service's image reference, which is written by digest.
 * Outside the labels a key is read as a value is (ruling 14): an `extra_hosts` entry names its host there.
 */
export function checkSource(text: string): Fault[] {
  const faults: Fault[] = [];
  let top = '';
  let serviceIndent: number | undefined;
  let service = '';
  let labelsIndent: number | undefined;
  const lines = text.split('\n');
  for (const [index, raw] of lines.entries()) {
    const line = withoutComment(raw);
    if (line.trim() === '') continue;
    const indent = indentOf(line);
    const key = /^\s*([A-Za-z0-9_.-]+):(?:\s|$)/.exec(line)?.[1];

    if (labelsIndent !== undefined && indent <= labelsIndent) labelsIndent = undefined;
    if (indent === 0 && key !== undefined) {
      top = key;
      serviceIndent = undefined;
      service = '';
    } else if (top === 'services' && key !== undefined) {
      serviceIndent ??= indent;
      if (indent === serviceIndent) service = key;
    }

    let rest = line;
    if (labelsIndent !== undefined) {
      rest = labelValue(line.trimStart().replace(/^-\s*/, '').replace(/^["']/, ''));
    } else if (key === 'labels') {
      labelsIndent = indent;
      continue;
    } else if (key === 'image' && service === 'db') {
      continue;
    }

    if (namesHost(withVariablesRead(rest))) {
      const where = service === '' ? `line ${index + 1}` : `${service} line ${index + 1}`;
      faults.push({ code: 'literal_name', where });
    }
  }
  return faults;
}

/** A name of a setting or a variable as the environment holds it. */
const VARIABLE_NAME = '[A-Za-z_][A-Za-z0-9_]*';

/**
 * The settings a module of web's settings reads, sorted: the keys of its schema, written in upper snake
 * case at the start of a line (`WEB_ORIGIN: z.string()`), and the names it reads from the environment
 * beside the schema (`env['FILES_PUBLIC_DIR']`). The reading is lexical and follows the form of
 * `apps/web/src/settings.ts`: a key written after other text on its line is not read, and a comment's
 * line starts with `//` or `*`, so it names none.
 */
export function settingsReadIn(source: string): string[] {
  const names = new Set<string>();
  for (const match of source.matchAll(/^[ \t]*([A-Z][A-Z0-9_]*)[ \t]*:/gm)) {
    if (match[1] !== undefined) names.add(match[1]);
  }
  for (const match of source.matchAll(/\benv\[\s*(['"])([A-Z][A-Z0-9_]*)\1\s*\]/g)) {
    if (match[2] !== undefined) names.add(match[2]);
  }
  return [...names].sort();
}

/** The variables a value of the compose file reads: `${NAME...}`, nested ones included, and `$NAME`. */
function variablesIn(value: string): string[] {
  const names: string[] = [];
  for (const match of value.matchAll(new RegExp(`(?<!\\$)\\$\\{?(${VARIABLE_NAME})`, 'g'))) {
    if (match[1] !== undefined) names.push(match[1]);
  }
  return names;
}

/**
 * The environment of the service `named` as written in the compose file: each name passed, with the
 * variables its value reads. Both block forms are read: the map (`NAME: value`, `NAME:`) and the list
 * (`- NAME=value`, `- NAME`, quoted or not). A name without a value is passed from the environment of
 * the deployment, so it reads the variable of its own name. An inline form (`environment: [...]` or
 * `{...}`) is not read, and passes nothing.
 */
function environmentIn(composeText: string, named: string): Map<string, string[]> {
  const passed = new Map<string, string[]>();
  let top = '';
  let serviceIndent: number | undefined;
  let service = '';
  let environmentIndent: number | undefined;
  for (const raw of composeText.split('\n')) {
    const line = withoutComment(raw);
    if (line.trim() === '') continue;
    const indent = indentOf(line);
    const key = /^\s*([A-Za-z0-9_.-]+):(?:\s|$)/.exec(line)?.[1];

    if (environmentIndent !== undefined && indent > environmentIndent) {
      const item = line.trim();
      const listed = new RegExp(`^-\\s*(["']?)(${VARIABLE_NAME})(?:=(.*?))?\\1\\s*$`).exec(item);
      const mapped = new RegExp(`^(["']?)(${VARIABLE_NAME})\\1:(?:\\s+(.*))?$`).exec(item);
      const name = listed?.[2] ?? mapped?.[2];
      const value = listed === null ? mapped?.[3] : listed[3];
      if (name !== undefined) {
        const empty = value === undefined || value.trim() === '';
        passed.set(name, empty ? [name] : variablesIn(value));
      }
      continue;
    }
    environmentIndent = undefined;

    if (indent === 0 && key !== undefined) {
      top = key;
      serviceIndent = undefined;
      service = '';
    } else if (top === 'services' && key !== undefined) {
      serviceIndent ??= indent;
      if (indent === serviceIndent) service = key;
      else if (service === named && key === 'environment' && /:\s*$/.test(line)) {
        environmentIndent = indent;
      }
    }
  }
  return passed;
}

/** The variables an environment file lists, each on a line of its own as `NAME=` (a comment lists none). */
function listedIn(envExample: string): Set<string> {
  const names = new Set<string>();
  for (const line of envExample.split('\n')) {
    const name = new RegExp(`^\\s*(?:export\\s+)?(${VARIABLE_NAME})=`).exec(line)?.[1];
    if (name !== undefined) names.add(name);
  }
  return names;
}

/**
 * "every setting `web` reads is passed to it and listed in `server.env.example`" (ruling 28 of
 * docs/slices/P1-15.md): a setting the module of web's settings reads that web's environment in the
 * compose file does not pass is a fault named `web <setting>`; a variable such a setting's value reads
 * that the example environment does not list is a fault named `server.env.example <variable>`. A setting
 * passed as a fixed value (`FILES_PUBLIC_DIR`, the mount point) reads no variable, so nothing is listed
 * for it. A setting left out reaches web as unset, which the schema takes as absent, so a deployment's
 * value would be ignored without a word.
 */
export function checkWebSettings(
  settingsSource: string,
  composeText: string,
  envExample: string,
): Fault[] {
  const passed = environmentIn(composeText, 'web');
  const listed = listedIn(envExample);
  const faults: Fault[] = [];
  const unlisted = new Set<string>();
  for (const setting of settingsReadIn(settingsSource)) {
    const variables = passed.get(setting);
    if (variables === undefined) {
      faults.push({ code: 'web_setting', where: `web ${setting}` });
      continue;
    }
    for (const variable of variables) {
      if (!listed.has(variable)) unlisted.add(variable);
    }
  }
  for (const variable of [...unlisted].sort()) {
    faults.push({ code: 'web_setting', where: `server.env.example ${variable}` });
  }
  return faults;
}

/** The two services whose settings are read in several modules. */
export type SettingsService = 'app' | 'worker';

/**
 * Where `app` and the worker read their settings, as paths from the repository's root, and the names a module
 * they share gives to one of them alone. A new module that reads the environment gets a line here
 * (server-files.test.ts finds one that has none).
 */
export const SETTINGS_MODULES: Readonly<
  Record<SettingsService, { modules: readonly string[]; names: readonly string[] }>
> = {
  app: {
    modules: [
      'apps/app/src/settings.ts',
      'apps/app/src/site-domain.ts',
      'packages/media/src/settings.ts',
      'packages/season/src/chat/settings.ts',
      'packages/season/src/finance/reader.ts',
    ],
    // The two settings of the master key are named in app's own module as well. Of web push `app` reads the public key alone; the private one must not reach it.
    names: ['LOG_LEVEL', 'PUSH_VAPID_PUBLIC_KEY'],
  },
  worker: {
    modules: [
      'apps/worker/src/config.ts',
      'apps/worker/src/mail/config.ts',
      'packages/email/src/settings.ts',
      'packages/email/src/notify/settings.ts',
      'packages/media/src/settings.ts',
      'packages/season/src/chat/settings.ts',
      'packages/season/src/finance/reader.ts',
      'packages/season/src/finance/reader-service.ts',
      'packages/season/src/finance/source.ts',
    ],
    names: [],
  },
};

/** An upper-case name of two words or more, as every setting of the platform is named. */
const SETTING_NAME = '[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+';

/**
 * The settings a module of settings names: the keys of a schema wherever they stand on a line, and every
 * name written in quotes (`valueOf(env, 'CHAT_ORIGIN')`, a list of names, the fault of a missing one). The
 * reading is lexical and wide: a module of settings holds no other text in that form.
 */
export function settingsNamedIn(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const names = new Set<string>();
  for (const pattern of [`(?:^|[{,])[ \\t]*(${SETTING_NAME})[ \\t]*:`, `'(${SETTING_NAME})'`]) {
    for (const match of code.matchAll(new RegExp(pattern, 'gm'))) {
      if (match[1] !== undefined) names.add(match[1]);
    }
  }
  return [...names].sort();
}

/**
 * "every setting `app` and the worker read is passed to them and listed in `server.env.example`": as
 * `checkWebSettings`, for the settings `names`. A setting left out of the file reaches the service as unset,
 * and the part that needs it is off without a word: web push, the exchange rates and the chat were.
 */
export function checkServiceSettings(
  service: SettingsService,
  names: readonly string[],
  composeText: string,
  envExample: string,
): Fault[] {
  const passed = environmentIn(composeText, service);
  const listed = listedIn(envExample);
  const missing = names.filter((name) => !passed.has(name)).map((name) => `${service} ${name}`);
  const unlisted = names
    .flatMap((name) => passed.get(name) ?? [])
    .filter((variable) => !listed.has(variable))
    .map((variable) => `server.env.example ${variable}`);
  return [...missing, ...new Set(unlisted)].map((where) => ({ code: 'service_setting', where }));
}

/** The names `SETTINGS_MODULES` gives a service, read from the files of the repository `root`. */
export async function settingsOf(service: SettingsService, root: string): Promise<string[]> {
  const { modules, names } = SETTINGS_MODULES[service];
  const found = new Set(names);
  for (const path of modules) {
    for (const name of settingsNamedIn(await readFile(join(root, path), 'utf8'))) found.add(name);
  }
  return [...found].sort();
}

/**
 * The PostgreSQL image of CI's service: the value of every `image:` of the workflow that names
 * `postgres`. Both jobs name the same one; none, or two different ones, give null.
 */
export function postgresImageOf(ciWorkflow: string): string | null {
  const images = new Set<string>();
  for (const line of ciWorkflow.split('\n')) {
    const value = /^\s*image:\s*(\S+)/.exec(withoutComment(line))?.[1]?.replace(/^["']|["']$/g, '');
    if (value !== undefined && /^postgres[:@]/.test(value)) images.add(value);
  }
  const [only] = images;
  return images.size === 1 && only !== undefined ? only : null;
}

const USAGE =
  'usage: node tools/compose/check.ts <config.json> <compose file> <ci workflow> [<web settings> <env example>]\n';

/** The repository's root, from which the two default files are read. */
const REPOSITORY = join(import.meta.dirname, '..', '..');
const DEFAULT_WEB_SETTINGS = join(REPOSITORY, 'apps', 'web', 'src', 'settings.ts');
const DEFAULT_ENV_EXAMPLE = join(REPOSITORY, 'infra', 'compose', 'server.env.example');

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** Runs the checks on the five files; returns the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  const [
    configPath,
    composePath,
    workflowPath,
    settingsPath = DEFAULT_WEB_SETTINGS,
    examplePath = DEFAULT_ENV_EXAMPLE,
  ] = argv;
  if (
    (argv.length !== 3 && argv.length !== 5) ||
    configPath === undefined ||
    composePath === undefined ||
    workflowPath === undefined
  ) {
    process.stderr.write(USAGE);
    return 2;
  }
  const [configText, composeText, workflowText, settingsText, exampleText] = await Promise.all([
    readText(configPath),
    readText(composePath),
    readText(workflowPath),
    readText(settingsPath),
    readText(examplePath),
  ]);
  if (
    configText === undefined ||
    composeText === undefined ||
    workflowText === undefined ||
    settingsText === undefined ||
    exampleText === undefined
  ) {
    const which =
      configText === undefined
        ? 'config'
        : composeText === undefined
          ? 'compose file'
          : workflowText === undefined
            ? 'ci workflow'
            : settingsText === undefined
              ? 'web settings'
              : 'env example';
    process.stderr.write(`compose check: cannot read the ${which}\n`);
    return 2;
  }
  let config: unknown;
  try {
    config = JSON.parse(configText);
  } catch {
    process.stderr.write('compose check: the config is not JSON\n');
    return 2;
  }
  const ciPostgresImage = postgresImageOf(workflowText);
  if (ciPostgresImage === null) {
    process.stderr.write('compose check: the ci workflow names no single postgres image\n');
    return 2;
  }
  const facts: ComposeFacts = { ciPostgresImage, identityPaths: Object.values(IDENTITY_PATHS) };
  const faults = [
    ...checkConfig(config, facts),
    ...checkSource(composeText),
    ...checkWebSettings(settingsText, composeText, exampleText),
  ];
  if (argv.length === 3) {
    for (const service of ['app', 'worker'] as const) {
      const names = await settingsOf(service, REPOSITORY);
      faults.push(...checkServiceSettings(service, names, composeText, exampleText));
    }
  }
  for (const fault of faults) process.stdout.write(`${fault.code} ${fault.where}\n`);
  return faults.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
