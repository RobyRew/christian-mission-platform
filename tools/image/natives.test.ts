import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { copyClosure } from './natives.ts';

/** A scratch directory that holds the tree of invented packages (`repo`) and the target (`target`). */
let scratch: string;
let repo: string;
let target: string;

interface Manifest {
  version?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/**
 * Installs an invented package into `<directory>/node_modules/<name>` with a manifest, a file at its root and
 * a file in a subdirectory. Returns the directory of the package.
 */
function install(directory: string, name: string, manifest: Manifest = {}): string {
  const packageDirectory = join(directory, 'node_modules', name);
  mkdirSync(join(packageDirectory, 'lib'), { recursive: true });
  writeFileSync(
    join(packageDirectory, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', ...manifest }),
  );
  writeFileSync(join(packageDirectory, 'index.js'), `module.exports = '${name}';\n`);
  writeFileSync(join(packageDirectory, 'lib', 'part.js'), `module.exports = '${name} part';\n`);
  return packageDirectory;
}

function copy(name: string): string[] {
  return copyClosure({ from: repo, name, target });
}

function copied(name: string): string {
  return join(target, 'node_modules', name);
}

function copiedVersion(name: string): unknown {
  const manifest = JSON.parse(readFileSync(join(copied(name), 'package.json'), 'utf8')) as {
    version: unknown;
  };
  return manifest.version;
}

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'natives-'));
  repo = join(scratch, 'repo');
  target = join(scratch, 'target');
  mkdirSync(repo);
  mkdirSync(target);
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

describe('copyClosure', () => {
  test('copies the named package with every file of it under node_modules/<name> of the target', () => {
    install(repo, 'lonely');

    const names = copy('lonely');

    expect(names).toEqual(['lonely']);
    expect(readFileSync(join(copied('lonely'), 'index.js'), 'utf8')).toBe(
      "module.exports = 'lonely';\n",
    );
    expect(readFileSync(join(copied('lonely'), 'lib', 'part.js'), 'utf8')).toBe(
      "module.exports = 'lonely part';\n",
    );
    expect(existsSync(join(copied('lonely'), 'package.json'))).toBe(true);
    expect(lstatSync(join(copied('lonely'), 'index.js')).isFile()).toBe(true);
    expect(lstatSync(copied('lonely')).isSymbolicLink()).toBe(false);
  });

  test('copies the dependencies and the installed optional dependencies, followed through, and nothing else', () => {
    install(repo, 'main', {
      dependencies: { 'dep-one': '^1.0.0' },
      optionalDependencies: { 'opt-present': '^1.0.0', 'opt-absent': '^1.0.0' },
      devDependencies: { 'dev-only': '^1.0.0' },
    });
    install(repo, 'dep-one', { dependencies: { 'dep-two': '^1.0.0' } });
    install(repo, 'dep-two');
    install(repo, 'opt-present', { optionalDependencies: { 'opt-deeper': '^1.0.0' } });
    install(repo, 'opt-deeper');
    install(repo, 'dev-only');
    install(repo, 'unrelated');

    const names = copy('main');

    expect([...names].sort()).toEqual(['dep-one', 'dep-two', 'main', 'opt-deeper', 'opt-present']);
    expect(names[0]).toBe('main');
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(existsSync(join(copied(name), 'package.json'))).toBe(true);
    for (const name of ['dev-only', 'unrelated', 'opt-absent']) {
      expect(existsSync(copied(name))).toBe(false);
    }
  });

  test('copies a package that two others need once', () => {
    install(repo, 'main', { dependencies: { left: '*', right: '*' } });
    install(repo, 'left', { dependencies: { shared: '*' } });
    install(repo, 'right', { dependencies: { shared: '*' } });
    install(repo, 'shared');

    const names = copy('main');

    expect([...names].sort()).toEqual(['left', 'main', 'right', 'shared']);
  });

  test('ends on a cycle between packages and copies each once', () => {
    install(repo, 'ping', { dependencies: { pong: '*' } });
    install(repo, 'pong', { dependencies: { ping: '*' } });

    const names = copy('ping');

    expect([...names].sort()).toEqual(['ping', 'pong']);
  });

  test('does not carry the node_modules a package holds into its copy, and copies what it holds as packages of their own', () => {
    const main = install(repo, 'main', { dependencies: { inner: '*' } });
    install(main, 'inner', { version: '2.0.0' });

    const names = copy('main');

    expect([...names].sort()).toEqual(['inner', 'main']);
    expect(existsSync(join(copied('main'), 'node_modules'))).toBe(false);
    expect(copiedVersion('inner')).toBe('2.0.0');
    expect(readFileSync(join(copied('inner'), 'index.js'), 'utf8')).toBe(
      "module.exports = 'inner';\n",
    );
  });

  test('takes a nested copy before a hoisted one', () => {
    const main = install(repo, 'main', { dependencies: { versioned: '*' } });
    install(repo, 'versioned', { version: '1.0.0' });
    install(main, 'versioned', { version: '2.0.0' });

    const names = copy('main');

    expect([...names].sort()).toEqual(['main', 'versioned']);
    expect(copiedVersion('versioned')).toBe('2.0.0');
  });

  test('takes a hoisted copy when the package that needs it holds none of its own', () => {
    install(repo, 'main', { dependencies: { versioned: '*' } });
    install(repo, 'versioned', { version: '1.0.0' });

    copy('main');

    expect(copiedVersion('versioned')).toBe('1.0.0');
  });

  test('looks for a dependency in each directory above the package, up to the root', () => {
    const outer = install(repo, 'outer', { dependencies: { deep: '*' } });
    const middle = install(outer, 'middle', { dependencies: { needed: '*' } });
    install(outer, 'deep', { dependencies: { needed: '*' } });
    install(repo, 'needed', { version: '3.0.0' });
    expect(existsSync(join(middle, 'package.json'))).toBe(true);

    const names = copy('outer');

    expect([...names].sort()).toEqual(['deep', 'needed', 'outer']);
    expect(copiedVersion('needed')).toBe('3.0.0');
  });

  test('stops with the name of a dependency that is not installed', () => {
    install(repo, 'main', { dependencies: { 'gone-missing': '^1.0.0' } });

    expect(() => copy('main')).toThrow(/gone-missing/);
  });

  test('stops with the name of a dependency that is missing deeper in the tree', () => {
    install(repo, 'main', { dependencies: { middle: '*' } });
    install(repo, 'middle', { dependencies: { 'far-missing': '*' } });

    expect(() => copy('main')).toThrow(/far-missing/);
  });

  test('stops with the name of the package asked for when it is not installed', () => {
    expect(() => copy('never-installed')).toThrow(/never-installed/);
  });

  test('does not look above the root it was given', () => {
    install(scratch, 'outside-root');
    install(repo, 'main', { dependencies: { 'outside-root': '*' } });

    expect(() => copy('main')).toThrow(/outside-root/);
  });

  test('passes over an optional dependency that is not installed', () => {
    install(repo, 'main', {
      optionalDependencies: { 'platform-binary-a': '*', 'platform-binary-b': '*' },
    });
    install(repo, 'platform-binary-b');

    const names = copy('main');

    expect([...names].sort()).toEqual(['main', 'platform-binary-b']);
    expect(existsSync(copied('platform-binary-a'))).toBe(false);
  });

  test('stops with the name of a package that two versions of are needed', () => {
    install(repo, 'main', { dependencies: { left: '*', right: '*' } });
    const left = install(repo, 'left', { dependencies: { twice: '*' } });
    install(repo, 'right', { dependencies: { twice: '*' } });
    install(repo, 'twice', { version: '1.0.0' });
    install(left, 'twice', { version: '2.0.0' });

    expect(() => copy('main')).toThrow(/twice/);
  });

  test('stops when an optional dependency needs another version of a package already taken', () => {
    install(repo, 'main', { dependencies: { plain: '*' }, optionalDependencies: { extra: '*' } });
    install(repo, 'plain', { dependencies: { clash: '*' } });
    install(repo, 'clash', { version: '1.0.0' });
    const extra = install(repo, 'extra', { dependencies: { clash: '*' } });
    install(extra, 'clash', { version: '2.0.0' });

    expect(() => copy('main')).toThrow(/clash/);
  });

  test('copies scoped packages under node_modules/@scope/<name>', () => {
    install(repo, '@scope/main', { dependencies: { '@scope/inner': '*', '@other/lib': '*' } });
    install(repo, '@scope/inner');
    install(repo, '@other/lib', { optionalDependencies: { '@other/native-arm64': '*' } });
    install(repo, '@other/native-arm64');

    const names = copy('@scope/main');

    expect([...names].sort()).toEqual([
      '@other/lib',
      '@other/native-arm64',
      '@scope/inner',
      '@scope/main',
    ]);
    for (const name of names) {
      expect(readFileSync(join(target, 'node_modules', name, 'index.js'), 'utf8')).toBe(
        `module.exports = '${name}';\n`,
      );
    }
    expect(dirname(copied('@scope/main'))).toBe(join(target, 'node_modules', '@scope'));
  });

  test('leaves the installed tree as it was', () => {
    install(repo, 'main', { dependencies: { inner: '*' } });
    install(repo, 'inner');

    copy('main');

    expect(readFileSync(join(repo, 'node_modules', 'main', 'index.js'), 'utf8')).toBe(
      "module.exports = 'main';\n",
    );
    expect(existsSync(join(repo, 'node_modules', 'inner', 'package.json'))).toBe(true);
  });
});
