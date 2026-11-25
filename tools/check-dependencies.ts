/**
 * Compares the dependencies declared in every package.json of the workspace with the rows of
 * docs/dependencies.md, so that no dependency arrives without a written reason
 * (docs/plan/04-security-privacy.md §2, supply chain).
 *
 * Run with `npm run check:deps`. Exits 1 when a declared dependency has no row or a row has no dependency.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

interface Manifest {
  name?: string;
  workspaces?: string[];
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

export interface LedgerComparison {
  /** Declared in a package.json, absent from the ledger. */
  missing: string[];
  /** Listed in the ledger, declared nowhere. */
  stale: string[];
}

function readManifest(directory: string): Manifest {
  return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as Manifest;
}

/** Resolves the root manifest's `workspaces` entries: a literal directory, or `<directory>/*`. */
export function workspaceDirectories(root: string): string[] {
  const directories: string[] = [];
  for (const pattern of readManifest(root).workspaces ?? []) {
    if (pattern.endsWith('/*')) {
      const parent = join(root, pattern.slice(0, -2));
      if (!existsSync(parent)) continue;
      for (const entry of readdirSync(parent, { withFileTypes: true })) {
        const directory = join(parent, entry.name);
        if (entry.isDirectory() && existsSync(join(directory, 'package.json'))) {
          directories.push(directory);
        }
      }
    } else if (existsSync(join(root, pattern, 'package.json'))) {
      directories.push(join(root, pattern));
    }
  }
  return directories.sort();
}

/** Names of every dependency declared in the root or a workspace, without the workspace's own packages. */
export function declaredDependencies(root: string): Set<string> {
  const manifests = [root, ...workspaceDirectories(root)].map(readManifest);
  const internal = new Set(manifests.map((manifest) => manifest.name));
  const declared = new Set<string>();
  for (const manifest of manifests) {
    for (const field of DEPENDENCY_FIELDS) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (!internal.has(name)) declared.add(name);
      }
    }
  }
  return declared;
}

/** Reads the package names from the ledger: table rows whose first cell is a name in backticks. */
export function ledgerEntries(markdown: string): Set<string> {
  const entries = new Set<string>();
  for (const line of markdown.split('\n')) {
    const match = /^\|\s*`([^`]+)`\s*\|/.exec(line);
    if (match?.[1] !== undefined) entries.add(match[1]);
  }
  return entries;
}

export function compareWithLedger(
  declared: ReadonlySet<string>,
  ledger: ReadonlySet<string>,
): LedgerComparison {
  return {
    missing: [...declared].filter((name) => !ledger.has(name)).sort(),
    stale: [...ledger].filter((name) => !declared.has(name)).sort(),
  };
}

export function checkDependencies(root: string): LedgerComparison {
  const ledger = readFileSync(join(root, 'docs', 'dependencies.md'), 'utf8');
  return compareWithLedger(declaredDependencies(root), ledgerEntries(ledger));
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..');
  const { missing, stale } = checkDependencies(root);
  for (const name of missing) {
    process.stderr.write(`docs/dependencies.md has no row for the declared dependency ${name}\n`);
  }
  for (const name of stale) {
    process.stderr.write(`docs/dependencies.md lists ${name}, which no package.json declares\n`);
  }
  if (missing.length > 0 || stale.length > 0) process.exitCode = 1;
}
