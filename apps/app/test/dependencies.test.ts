import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

// docs/slices/P0-02c.md, part 2, acceptance test 45 (decision 30): the session helper is pinned by its git
// tag v0.4.1 for `apps/app` and `tests/e2e`, in their manifests and in the root lockfile, and no local
// package file is ever named for it.

const HELPER = '@robyrew/astro-logto';
const PINNED = 'github:RobyRew/astro-logto#v0.4.1';
/** How npm writes a package installed from the helper's repository: the commit the tag named. */
const RESOLVED = /^git\+ssh:\/\/git@github\.com\/RobyRew\/astro-logto\.git#[0-9a-f]{40}$/;

interface LockedPackage {
  version?: string;
  resolved?: string;
  link?: boolean;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

interface Lockfile {
  packages: Record<string, LockedPackage>;
}

function readText(path: string): string {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

const LOCKFILE_TEXT = readText('../../../package-lock.json');
const LOCKFILE = JSON.parse(LOCKFILE_TEXT) as Lockfile;

/** Every version range a package of the lockfile asks of the helper. */
function rangesOfHelper(entry: LockedPackage): string[] {
  return [
    entry.dependencies,
    entry.devDependencies,
    entry.optionalDependencies,
    entry.peerDependencies,
  ].flatMap((ranges) => (ranges?.[HELPER] === undefined ? [] : [ranges[HELPER]]));
}

describe('45. the session helper in the root lockfile', () => {
  test('45. is asked for by apps/app and tests/e2e at the git tag v0.4.1, in their manifests and in the lockfile', () => {
    const app = JSON.parse(readText('../package.json')) as LockedPackage;
    const e2e = JSON.parse(readText('../../../tests/e2e/package.json')) as LockedPackage;
    expect(app.dependencies?.[HELPER]).toBe(PINNED);
    expect(e2e.devDependencies?.[HELPER]).toBe(PINNED);

    expect(LOCKFILE.packages['apps/app']?.dependencies?.[HELPER]).toBe(PINNED);
    expect(LOCKFILE.packages['tests/e2e']?.devDependencies?.[HELPER]).toBe(PINNED);
  });

  test('45. is installed, wherever npm placed it, as version 0.4.1 from the helper repository', () => {
    const installed = Object.entries(LOCKFILE.packages).filter(([path]) =>
      path.endsWith(`node_modules/${HELPER}`),
    );
    expect(installed.length).toBeGreaterThan(0);
    for (const [path, entry] of installed) {
      expect(entry.link, path).toBeUndefined();
      expect(entry.version, path).toBe('0.4.1');
      expect(entry.resolved ?? '', path).toMatch(RESOLVED);
    }
    // Each workspace that asks for it finds an installed copy: its own, or the one at the root.
    for (const workspace of ['apps/app', 'tests/e2e']) {
      const reached = installed.some(
        ([path]) =>
          path === `node_modules/${HELPER}` || path === `${workspace}/node_modules/${HELPER}`,
      );
      expect(reached, workspace).toBe(true);
    }
  });

  test('45. names no local package file for it, and no other range than the tag', () => {
    for (const [path, entry] of Object.entries(LOCKFILE.packages)) {
      for (const range of rangesOfHelper(entry)) {
        expect(range, path).toBe(PINNED);
      }
      if (path.endsWith(`node_modules/${HELPER}`)) {
        expect(entry.resolved ?? '', path).not.toMatch(/^file:|\.tgz$/);
      }
    }
    // No line of the lockfile that names the helper names a file, a tarball or a path on a disk.
    const lines = LOCKFILE_TEXT.split('\n').filter((line) => line.includes('astro-logto'));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toMatch(/file:|\.tgz|\.\.\/|link:/);
    }
  });
});
