/**
 * Checks the platform's compose file (docs/slices/P0-07.md, the job `compose` of the ci.yml piece).
 *
 *   node tools/compose/check.ts <config.json> <compose file> <ci workflow>
 *
 * `config.json` is the output of `docker compose config --format json` on `infra/compose/server.yml` with
 * the example environment; the compose file is read as written, for names written in it; the workflow
 * gives the PostgreSQL image of CI. Exit 0 with no fault, 1 with faults (one line each: the code, a space,
 * where), 2 on a usage error or a file that cannot be read. A fault names a service, a label key or a
 * line, never a value of the environment (P-185).
 */

import { readFile } from 'node:fs/promises';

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
  | 'literal_name';

export interface Fault {
  code: FaultCode;
  /** The service, or the service and the label or line; never a value of the environment. */
  where: string;
}

export interface ComposeFacts {
  /** The PostgreSQL image of CI's service, by digest. */
  ciPostgresImage: string;
  /** The paths of `packages/core/src/identity.ts` that a router rule may name. */
  identityPaths: readonly string[];
}

/**
 * Every service of the file by name, the three profiled ones included: a render leaves out a service whose
 * profile is not enabled, and CI renders with all three (ruling 10).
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

/**
 * "a label rule names a path that `packages/core/src/identity.ts` does not" (ruling 12): the rule of any
 * router, its label key read in any letter case, its paths quoted with backticks or double quotes; a
 * `PathRegexp` or a `PathPrefix` of `/` is refused whatever it holds.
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

const USAGE = 'usage: node tools/compose/check.ts <config.json> <compose file> <ci workflow>\n';

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** Runs the checks on the three files; returns the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  const [configPath, composePath, workflowPath] = argv;
  if (
    argv.length !== 3 ||
    configPath === undefined ||
    composePath === undefined ||
    workflowPath === undefined
  ) {
    process.stderr.write(USAGE);
    return 2;
  }
  const [configText, composeText, workflowText] = await Promise.all([
    readText(configPath),
    readText(composePath),
    readText(workflowPath),
  ]);
  if (configText === undefined || composeText === undefined || workflowText === undefined) {
    const which =
      configText === undefined
        ? 'config'
        : composeText === undefined
          ? 'compose file'
          : 'ci workflow';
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
  const faults = [...checkConfig(config, facts), ...checkSource(composeText)];
  for (const fault of faults) process.stdout.write(`${fault.code} ${fault.where}\n`);
  return faults.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
