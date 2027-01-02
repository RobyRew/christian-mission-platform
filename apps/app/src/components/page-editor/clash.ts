/**
 * What differs between a part as it was typed and as somebody else saved it meanwhile (docs/slices/P1-22.md, 3.8): the
 * fields whose words are another, each by its name, for ./Clash.astro.
 */
import type { Block, BlockType } from '@platform/content/blocks';
import type { Translate } from '@platform/i18n';

import { BLOCK_FIELDS } from './fields.ts';
import { blockValues, type Values } from './form.ts';
import { faultField } from './words.ts';

export interface Differing {
  label: string;
  yours: string;
  theirs: string;
}

/** What a person never sees of a part: what its lists and pictures are put together by. */
const UNSEEN = /(?:^|\.)(?:held|key)$/;
/** The most fields both sides show: a part written anew differs in all of them. */
export const DIFFERING_MAX = 8;

const plain = (text: string): string => text.replace(/\r\n?/g, '\n').trim();

/** The fields of a part that differ, in the order of its form, with their words. */
export function differingFields(
  t: Translate,
  type: BlockType,
  yours: Values,
  theirs: Block,
): Differing[] {
  const other = blockValues(theirs);
  const own = new Set(BLOCK_FIELDS[type].map((spec) => spec.name));
  const names = new Set([...Object.keys(other), ...Object.keys(yours)]);
  const found: Differing[] = [];
  for (const name of names) {
    if (!own.has(name.split('.')[0] ?? '') || UNSEEN.test(name)) continue;
    const [mine, others] = [plain(yours[name] ?? ''), plain(other[name] ?? '')];
    if (mine === others) continue;
    const picture = name.endsWith('.asset');
    found.push({
      label: faultField(t, type, picture ? name.slice(0, -'.asset'.length) : name).words,
      yours: picture ? t(mine === '' ? 'website.clash.noPicture' : 'website.clash.picture') : mine,
      theirs: picture
        ? t(others === '' ? 'website.clash.noPicture' : 'website.clash.picture')
        : others,
    });
  }
  return found.slice(0, DIFFERING_MAX);
}
