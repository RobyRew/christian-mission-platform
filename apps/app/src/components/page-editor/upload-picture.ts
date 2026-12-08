/**
 * Where an upload of the page editor writes its picture (docs/slices/P1-04.md, part 2, ruling 33): the
 * blocks of the draft as read, with the asset id written into one picture field of one block. The field is
 * named by the path of the picture object in the block as the editor posts it (`picture`,
 * `scenes.<i>.picture`, `people.<i>.picture`), and only a path `picturePaths` gives for the block as stored
 * is taken: an item the draft does not hold has no picture field.
 *
 * A picture the field already holds keeps its alternative text and its decorative mark, which a person
 * wrote and the editor shows beside the new picture to be changed there (as the season's hero keeps its
 * alternative text, docs/slices/P1-01.md, ruling 38). A field without a picture gets one with a blank
 * English alternative text, which a draft may hold (decision 5) and a publication refuses.
 */
import type { Block } from '@platform/content/blocks';

import { picturePaths } from './form.ts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value one step below `value`: an item of a list by its index, a field of an object by its name. */
function stepInto(value: unknown, step: string): unknown {
  if (Array.isArray(value)) {
    return /^[0-9]{1,3}$/.test(step) ? (value as unknown[])[Number(step)] : undefined;
  }
  return isRecord(value) && Object.hasOwn(value, step) ? value[step] : undefined;
}

/** Whether the draft's block `block` has the picture field `field` (`picturePaths`). */
export function hasPictureField(blocks: readonly Block[], block: string, field: string): boolean {
  const found = blocks.find((candidate) => candidate.key === block);
  return found !== undefined && picturePaths(found).includes(field);
}

/**
 * The blocks with `asset` written into the picture field `field` of the block `block`; `undefined` when
 * the draft holds no such block or the block no such picture field. Only that block is copied and changed.
 */
export function withPicture(
  blocks: readonly Block[],
  block: string,
  field: string,
  asset: string,
): unknown[] | undefined {
  const index = blocks.findIndex((candidate) => candidate.key === block);
  const found = blocks[index];
  if (found === undefined || !picturePaths(found).includes(field)) return undefined;

  const copy: unknown = structuredClone(found);
  const steps = field.split('.');
  const name = steps.pop();
  let parent: unknown = copy;
  for (const step of steps) parent = stepInto(parent, step);
  if (name === undefined || !isRecord(parent)) return undefined;

  const stored = parent[name];
  parent[name] =
    isRecord(stored) && typeof stored['asset'] === 'string'
      ? { ...stored, asset }
      : { asset, alt: { en: '' } };
  return blocks.map((candidate, place) => (place === index ? copy : candidate));
}
