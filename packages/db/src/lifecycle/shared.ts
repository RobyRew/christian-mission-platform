/**
 * What the modules of the data lifecycle share (docs/slices/P4-02.md): reading the rows of a result, an
 * instant as ISO 8601, and an id taken from a request.
 */
import { normalId } from '@platform/core/access/scopes';

import { LifecycleError } from './errors.ts';

export function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

export function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

/** The id an input names, or the refusal `invalid`. */
export function idOf(value: unknown): string {
  const id = typeof value === 'string' ? normalId(value.trim()) : undefined;
  if (id === undefined) throw new LifecycleError('invalid');
  return id;
}

/** The id an optional input names: nothing for an empty one, else as `idOf`. */
export function optionalIdOf(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return idOf(value);
}
