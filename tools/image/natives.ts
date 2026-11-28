/**
 * Copies a package that cannot be bundled, and what it needs at run time, out of the installed tree into a
 * flat `node_modules` for a service's image (docs/slices/P1-03.md, decision 14; P-23, P-83).
 *
 *   node tools/image/natives.ts <package> <target>
 *
 * The container file's build stage has installed every package from the lockfile (`npm ci`) on the image's
 * own platform; this script takes `sharp` from that tree rather than installing it a second time, which
 * would fetch versions of its dependencies the lockfile does not pin. It copies the named package, the
 * packages its `dependencies` name, and those of its `optionalDependencies` that are installed (on a given
 * platform most of `sharp`'s prebuilt binaries are not), each followed through in the same way, to
 * `<target>/node_modules/<name>`. A package's own nested `node_modules` is not copied with it: what is in
 * there and needed is copied to the flat directory in its turn.
 *
 * The closure is worked out in full before anything is copied, so a script that stops leaves the target as
 * it was.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

interface Manifest {
  name?: unknown;
  version?: unknown;
  dependencies?: unknown;
  optionalDependencies?: unknown;
}

/** A package name as npm writes it, scoped or not; nothing that could climb out of `node_modules`. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;

export interface CopyClosureOptions {
  /** The root of the installed tree (the repository's root); no package is looked for above it. */
  from: string;
  /** The package to copy with its closure. It is looked for in `<from>/node_modules`. */
  name: string;
  /** The directory that receives `node_modules/<name>` for each package of the closure. */
  target: string;
}

function readManifest(directory: string): Manifest {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest;
}

/** The names of a manifest's dependency field, each checked to be a package name. */
function namesOf(field: unknown, owner: string): string[] {
  if (field === undefined || field === null) return [];
  if (typeof field !== 'object' || Array.isArray(field)) {
    throw new Error(`The manifest of ${owner} has a dependency field that is not an object`);
  }
  const names = Object.keys(field);
  for (const name of names) {
    if (!PACKAGE_NAME.test(name)) {
      throw new Error(`The manifest of ${owner} names a dependency that is not a package name`);
    }
  }
  return names;
}

function isInside(directory: string, root: string): boolean {
  const path = relative(root, directory);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !path.startsWith(sep));
}

/**
 * Where Node finds `name` for a package in `start`: `<start>/node_modules/<name>`, then the same in each
 * directory above, never above `root`. Gives the package's real directory, or nothing.
 */
function locate(name: string, start: string, root: string): string | undefined {
  let directory = start;
  for (;;) {
    const candidate = join(directory, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    if (directory === root) return undefined;
    const parent = dirname(directory);
    if (parent === directory || !isInside(parent, root)) return undefined;
    directory = parent;
  }
}

interface Found {
  name: string;
  directory: string;
  version: string;
}

function versionOf(manifest: Manifest): string {
  return typeof manifest.version === 'string' ? manifest.version : 'without a version';
}

/**
 * Copies the package `name` and its run-time closure from the tree at `from` to `<target>/node_modules`.
 * Returns the names copied, in the order they were found: the named package first, then breadth first,
 * each package's dependencies before its optional ones, in the order its manifest lists them.
 *
 * Throws, before anything is copied, for a dependency that is not installed (naming it), and for a name
 * found at two places in the closure, since the copy is flat and can hold one of them.
 */
export function copyClosure(options: CopyClosureOptions): string[] {
  const root = realpathSync(resolve(options.from));
  if (!PACKAGE_NAME.test(options.name)) {
    throw new Error('The package to copy is not named as a package');
  }

  const found = new Map<string, Found>();
  const order: Found[] = [];
  const queue: { name: string; start: string; optional: boolean; neededBy: string }[] = [
    { name: options.name, start: root, optional: false, neededBy: 'the command' },
  ];

  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const directory = locate(next.name, next.start, root);
    if (directory === undefined) {
      if (next.optional) continue;
      throw new Error(`${next.name}, needed by ${next.neededBy}, is not installed`);
    }

    const manifest = readManifest(directory);
    const earlier = found.get(next.name);
    if (earlier !== undefined) {
      if (earlier.directory === directory) continue;
      throw new Error(
        `${next.name} is installed twice in what is copied (${earlier.version} and ${versionOf(manifest)}); the copy is flat and holds one`,
      );
    }

    const entry = { name: next.name, directory, version: versionOf(manifest) };
    found.set(next.name, entry);
    order.push(entry);

    const optional = new Set(namesOf(manifest.optionalDependencies, next.name));
    for (const name of namesOf(manifest.dependencies, next.name)) {
      // npm lets an entry of optionalDependencies stand for one of the same name in dependencies.
      if (!optional.has(name)) {
        queue.push({ name, start: directory, optional: false, neededBy: next.name });
      }
    }
    for (const name of optional) {
      queue.push({ name, start: directory, optional: true, neededBy: next.name });
    }
  }

  const modules = join(resolve(options.target), 'node_modules');
  for (const { name, directory } of order) {
    const destination = join(modules, name);
    rmSync(destination, { recursive: true, force: true });
    mkdirSync(dirname(destination), { recursive: true });
    const nested = join(directory, 'node_modules');
    cpSync(directory, destination, {
      recursive: true,
      dereference: true,
      filter: (source) => source !== nested,
    });
  }
  return order.map(({ name }) => name);
}

if (import.meta.main) {
  const [name, target] = process.argv.slice(2);
  if (name === undefined || target === undefined) {
    process.stderr.write('Usage: node tools/image/natives.ts <package> <target>\n');
    process.exitCode = 2;
  } else {
    try {
      const copied = copyClosure({ from: resolve(import.meta.dirname, '..', '..'), name, target });
      process.stdout.write(`Copied into ${target}/node_modules: ${copied.join(', ')}\n`);
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
  }
}
