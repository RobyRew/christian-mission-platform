/**
 * The fields of one block as the page editor's form posts them, and back (docs/slices/P1-04.md, rulings 31
 * and 32). Each field is named by its dotted path in the block (`items.2.label.ro`); a text in three
 * languages by its path and the language.
 *
 * A list is drawn with its items and, while it holds fewer than its most, one empty item more: filled in,
 * that item is added; left blank, it is not. Each item that is stored carries the buttons that move it and take
 * it out (../makers/Arrange.astro), which save the block with that done. What a
 * post cannot change is taken from the draft as read, not from the post: a picture's asset, which only the
 * upload sets, and an item's key. A posted field the block's form does not draw, or a value out of its form
 * (a figure that is no whole number, a tone or an action the block does not take), is a fault `format`
 * beside the field; a picture marked decorative with an alternative text written is a fault `both`
 * (P1-01 ruling 46): neither reaches the store. A one-line text drawn in text areas (the sentence of a hero
 * and of a donate block, ruling 50) has each line break turned into a space, with the season editor's
 * `oneLine` (P1-01 ruling 47). When a step happens is a choice and what it asks for (./when.ts): the choice
 * says which of the fields posted with it is read.
 *
 * A field posted twice is read by its first value (`URLSearchParams.get`), as `postedValues` of
 * ../staff/form.ts draws it again (ruling 47).
 */
import { type Block, ITEM_KEY, RULE_TONES } from '@platform/content/blocks';
import { hourOf } from '@platform/home/day';
import { newKey } from '@platform/forms/definition';

import { arrangeOf, type Arranged, moved, placeAfter } from '../makers/arrange.ts';
import { oneLine } from '../staff/form.ts';
import type { Values } from '../staff/form.ts';
import { LANGUAGES } from '../staff/words.ts';

import { BLOCK_FIELDS, type FieldSpec, type ListSpec, pathOf } from './fields.ts';
import { whenOf, whenText } from './when.ts';

/** The values of a block's form, by the names of its fields. */
export type { Values };

/** The fields every post of a block's form carries beside the block's own. */
const FORM_FIELDS: ReadonlySet<string> = new Set([
  'action',
  'expected',
  'block',
  'arrange',
  'base',
  'keep',
]);

/** The posted value of a box that is ticked. */
const TICKED = 'yes';

const ACTION_KINDS: readonly string[] = ['apply', 'donate', 'link'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A stored value's property, or `undefined` when the value is no object. */
function child(value: unknown, name: string): unknown {
  return isRecord(value) ? value[name] : undefined;
}

/** A stored text as its field, or an empty text for anything else. */
function textValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A stored text in the three languages as its three fields: a language it lacks is an empty text. */
function translatedValues(value: unknown, path: string, into: Record<string, string>): void {
  for (const language of LANGUAGES) {
    const text = child(value, language);
    into[pathOf(path, language)] = typeof text === 'string' ? text : '';
  }
}

/** An hour as its field takes it, "09:30" for "9.30", or nothing for what is no hour of a day. */
function clockOf(hour: string | undefined): string {
  const match = /^(\d{1,2})[:.](\d{2})$/.exec(hour?.trim() ?? '');
  const [hours, minutes] = [match?.[1] ?? '', match?.[2] ?? ''];
  return match === null || Number(hours) > 23 || Number(minutes) > 59
    ? ''
    : `${hours.padStart(2, '0')}:${minutes}`;
}

/** The hour a text begins with and its words, or the whole text where it begins with none. */
function apart(text: string): { hour: string; words: string } {
  const { hour, words } = hourOf(text);
  const clock = clockOf(hour);
  return clock === '' ? { hour: '', words: text } : { hour: clock, words };
}

/** A text that may begin with an hour, as its fields: the hour of the first language that has one, and the words. */
function hourValues(value: unknown, path: string, into: Record<string, string>): void {
  const texts = LANGUAGES.map(
    (language) => [language, apart(textValue(child(value, language)))] as const,
  );
  into[pathOf(path, 'hour')] = texts.find(([, { hour }]) => hour !== '')?.[1].hour ?? '';
  for (const [language, { words }] of texts) into[pathOf(path, language)] = words;
}

/** The number of items a list is drawn with: the stored ones, and one empty item while it has room. */
export function slotsOf(spec: ListSpec, stored: readonly unknown[]): number {
  return stored.length < spec.count.max ? stored.length + 1 : stored.length;
}

/** The stored items of a list, or none. */
export function itemsOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? (value as readonly unknown[]) : [];
}

function storedValues(
  specs: readonly FieldSpec[],
  stored: unknown,
  parent: string,
  into: Record<string, string>,
): void {
  for (const spec of specs) {
    const path = pathOf(parent, spec.name);
    const value = child(stored, spec.name);
    switch (spec.kind) {
      case 'text':
        if (spec.hour) hourValues(value, path, into);
        else translatedValues(value, path, into);
        break;
      case 'plain':
        into[path] = typeof value === 'string' ? value : '';
        break;
      case 'number':
        into[path] = typeof value === 'number' ? String(value) : '';
        break;
      case 'tone':
        into[path] = typeof value === 'string' ? value : 'do';
        break;
      case 'contact':
        into[path] = textValue(value);
        break;
      case 'when': {
        const text = isRecord(value) ? value : undefined;
        const { when, day } = whenOf(text);
        into[pathOf(path, 'kind')] = when;
        into[pathOf(path, 'day')] = day;
        translatedValues(when === 'words' ? text : undefined, path, into);
        break;
      }
      case 'picture':
        if (value !== undefined) {
          into[pathOf(path, 'asset')] = textValue(child(value, 'asset'));
          translatedValues(child(value, 'alt'), pathOf(path, 'alt'), into);
          if (child(value, 'decorative') === true) into[pathOf(path, 'decorative')] = TICKED;
        }
        break;
      case 'link':
        translatedValues(child(value, 'label'), pathOf(path, 'label'), into);
        into[pathOf(path, 'href')] = textValue(child(value, 'href'));
        break;
      case 'action': {
        const kind = child(value, 'kind');
        into[pathOf(path, 'kind')] = typeof kind === 'string' ? kind : 'apply';
        translatedValues(child(value, 'label'), pathOf(path, 'label'), into);
        into[pathOf(path, 'href')] = textValue(child(value, 'href'));
        break;
      }
      case 'list':
        itemsOf(value).forEach((item, index) => {
          const own = pathOf(path, String(index));
          into[pathOf(own, 'held')] = TICKED;
          if (spec.keyed) into[pathOf(own, 'key')] = textValue(child(item, 'key'));
          storedValues(spec.fields, item, own, into);
        });
        break;
    }
  }
}

/**
 * The values a stored block's form is drawn with. Beside its fields: which picture stands in a field, which items are of
 * the list and the key of each, by which a part is put together again when it is kept over another's (./clash.ts).
 */
export function blockValues(block: Block): Values {
  const into: Record<string, string> = {};
  storedValues(BLOCK_FIELDS[block.type], block, '', into);
  return into;
}

/** How many items the lists of a block hold, those inside an item among them. */
export function itemsIn(block: Block): number {
  return Object.keys(blockValues(block)).filter((name) => name.endsWith('.held')).length;
}

/** A block read from a post: its value for the store, and the faults the page found before the store. */
export interface PostedBlock {
  value: Record<string, unknown>;
  faults: Map<string, string>;
  /**
   * The path of a field as the post named it, from its path in `value`: an item removed or left blank
   * moves the items after it up one place in `value`, and a fault of the store names that place.
   */
  postedPath: (field: string) => string;
  /** Where the item a button moved is now, or the list one was taken out of: a path in `value`. */
  arranged: string | undefined;
}

/** Reads a post of one block's form against the block as stored. */
export class BlockReader {
  private readonly form: URLSearchParams;
  private readonly read = new Set<string>();
  readonly faults = new Map<string, string>();
  /** The posted index of each item of a list in `value`, by the list's path in `value`. */
  private readonly places = new Map<string, number[]>();
  /** The pictures a part kept over another's may name (`Kept`); nothing for a post of the part as it was drawn. */
  private readonly pictures: ReadonlySet<string> | undefined;
  /** What the button of an item asked, and the path in `value` it ends at once its list is read. */
  private readonly arrange: Arranged | undefined;
  private arranged: string | undefined;

  /**
   * `pictures`: the part was kept over what somebody else saved meanwhile (./clash.ts), so its lists and its pictures are
   * those of the post and not those of the draft; only a picture named here is taken from it.
   */
  constructor(form: URLSearchParams, pictures?: ReadonlySet<string>) {
    this.form = form;
    this.pictures = pictures;
    const asked = arrangeOf(form);
    if (asked === null) this.faults.set('arrange', 'format');
    this.arrange = asked ?? undefined;
  }

  private text(name: string): string {
    this.read.add(name);
    return this.form.get(name) ?? '';
  }

  private translated(path: string): { en: string; ro: string; es: string } {
    return {
      en: this.text(pathOf(path, 'en')),
      ro: this.text(pathOf(path, 'ro')),
      es: this.text(pathOf(path, 'es')),
    };
  }

  /** The texts at `path`, each with the hour of their one field before its words; a text nobody wrote stays blank. */
  private timed(path: string): { en: string; ro: string; es: string } {
    const given = this.text(pathOf(path, 'hour')).trim();
    const clock = clockOf(given);
    if (given !== '' && clock === '') this.faults.set(pathOf(path, 'hour'), 'format');
    const join = (text: string): string => {
      const { hour, words } = apart(text);
      const first = clock === '' ? hour : clock;
      return words.trim() === '' || first === '' ? text : `${first} ${words.trim()}`;
    };
    const { en, ro, es } = this.translated(path);
    return { en: join(en), ro: join(ro), es: join(es) };
  }

  /** Whether the box `name` is ticked; a value other than the box's own is a fault `format`. */
  private ticked(name: string): boolean {
    const value = this.text(name);
    if (value !== '' && value !== TICKED) this.faults.set(name, 'format');
    return value === TICKED;
  }

  /** Whether every text a slot posted is blank: the empty item of a list, left as it was drawn. */
  private blankSlot(specs: readonly FieldSpec[], path: string): boolean {
    return specs.every((spec) => {
      const own = pathOf(path, spec.name);
      switch (spec.kind) {
        case 'text':
          return LANGUAGES.every((language) => this.peek(pathOf(own, language)) === '');
        case 'plain':
        case 'number':
        case 'contact':
          return this.peek(own) === '';
        case 'when':
          return ['', 'none'].includes(this.peek(pathOf(own, 'kind')));
        case 'list':
          return this.blankSlot(spec.fields, pathOf(own, '0'));
        default:
          return true;
      }
    });
  }

  private peek(name: string): string {
    return (this.form.get(name) ?? '').trim();
  }

  /** How many items of the list `path` the post names, up to the most a list may hold. */
  private itemsNamed(path: string, most: number): number {
    let count = 0;
    for (const name of this.form.keys()) {
      if (!name.startsWith(`${path}.`)) continue;
      const index = /^[0-9]{1,3}/.exec(name.slice(path.length + 1))?.[0];
      if (index !== undefined) count = Math.max(count, Number(index) + 1);
    }
    return Math.min(count, most);
  }

  /** Whether the item at `path` was one of the list when its form was drawn, and not the empty one after the last. */
  private isKept(path: string): boolean {
    return this.peek(pathOf(path, 'held')) === TICKED;
  }

  /** The value of `specs` at `posted` in the post, built over `stored`, its place in the value `built`. */
  private fields(
    specs: readonly FieldSpec[],
    stored: unknown,
    posted: string,
    built: string,
  ): Record<string, unknown> {
    const value: Record<string, unknown> = {};
    for (const spec of specs) {
      const own = pathOf(posted, spec.name);
      const kept = child(stored, spec.name);
      switch (spec.kind) {
        case 'text': {
          const text = spec.hour ? this.timed(own) : this.translated(own);
          // A one-line text is drawn in text areas (ruling 50): its line breaks become spaces before the
          // check, and any other control character is left for the library to refuse.
          value[spec.name] = spec.oneLine
            ? { en: oneLine(text.en), ro: oneLine(text.ro), es: oneLine(text.es) }
            : text;
          break;
        }
        case 'plain':
          value[spec.name] = this.text(own);
          break;
        case 'number': {
          const written = this.text(own).trim();
          if (/^[0-9]{1,10}$/.test(written)) value[spec.name] = Number(written);
          else this.faults.set(own, 'format');
          break;
        }
        case 'tone': {
          const tone = this.text(own);
          if ((RULE_TONES as readonly string[]).includes(tone)) value[spec.name] = tone;
          else this.faults.set(own, 'format');
          break;
        }
        case 'when': {
          const chosen = whenText(
            this.text(pathOf(own, 'kind')),
            this.text(pathOf(own, 'day')).trim(),
            this.translated(own),
          );
          if ('fault' in chosen) this.faults.set(pathOf(own, chosen.at), chosen.fault);
          else if (chosen.text !== undefined) value[spec.name] = chosen.text;
          break;
        }
        case 'contact': {
          // Its form is the library's to check; the list of the page offers the form's own subjects.
          const route = this.text(own);
          if (route !== '') value[spec.name] = route;
          break;
        }
        case 'picture': {
          // A picture has fields only once the upload has stored one; its asset is the draft's. A part that is kept over
          // another's names its own, which it is taken by only where the page has had that picture.
          const named = this.text(pathOf(own, 'asset')).toLowerCase();
          const asset =
            this.pictures === undefined
              ? child(kept, 'asset')
              : this.pictures.has(named)
                ? named
                : undefined;
          if (typeof asset !== 'string' && this.pictures === undefined) break;
          const alt = this.translated(pathOf(own, 'alt'));
          const decorative = this.ticked(pathOf(own, 'decorative'));
          const removed = this.ticked(pathOf(own, 'remove'));
          if (asset === undefined) break;
          const described = LANGUAGES.some((language) => alt[language].trim() !== '');
          if (decorative && described) this.faults.set(pathOf(own, 'decorative'), 'both');
          if (removed) break;
          value[spec.name] = decorative
            ? { asset, alt: { en: '', ro: '', es: '' }, decorative: true }
            : { asset, alt };
          break;
        }
        case 'link':
          value[spec.name] = {
            label: this.translated(pathOf(own, 'label')),
            href: this.text(pathOf(own, 'href')),
          };
          break;
        case 'action': {
          const kind = this.text(pathOf(own, 'kind'));
          const label = this.translated(pathOf(own, 'label'));
          const href = this.text(pathOf(own, 'href'));
          if (!ACTION_KINDS.includes(kind)) this.faults.set(pathOf(own, 'kind'), 'format');
          value[spec.name] = kind === 'link' ? { kind, label, href } : { kind };
          break;
        }
        case 'list':
          value[spec.name] = this.list(spec, itemsOf(kept), own, pathOf(built, spec.name));
          break;
      }
    }
    return value;
  }

  private list(
    spec: ListSpec,
    stored: readonly unknown[],
    posted: string,
    built: string,
  ): Record<string, unknown>[] {
    const items: Record<string, unknown>[] = [];
    const places: number[] = [];
    const named = this.pictures === undefined ? 0 : this.itemsNamed(posted, spec.count.max);
    const slots = this.pictures === undefined ? slotsOf(spec, stored) : named;
    for (let index = 0; index < slots; index += 1) {
      const own = pathOf(posted, String(index));
      const isStored = this.pictures === undefined ? index < stored.length : this.isKept(own);
      const asked = isStored && this.arrange?.path === own ? this.arrange.does : undefined;
      const removed = asked === 'remove';
      // What tells an item of the list from the empty one after the last; read, so that it is no stray field.
      this.text(pathOf(own, 'held'));
      if (removed) this.arranged = built;
      const blank = !isStored && this.blankSlot(spec.fields, own);
      // Every field of every slot is read, so that a field of a removed or blank item is no stray field;
      // the faults of such an item are dropped with it.
      const before = new Set(this.faults.keys());
      const item = this.fields(
        spec.fields,
        stored[index],
        own,
        pathOf(built, String(items.length)),
      );
      if (removed || blank) {
        for (const name of [...this.faults.keys()]) {
          if (!before.has(name)) this.faults.delete(name);
        }
        continue;
      }
      if (spec.keyed) {
        const given = this.text(pathOf(own, 'key'));
        const key = this.pictures === undefined ? child(stored[index], 'key') : given;
        item['key'] = typeof key === 'string' && ITEM_KEY.test(key) ? key : newKey('i');
      }
      places.push(index);
      items.push(item);
    }
    const at = places.findIndex((index) => this.arrange?.path === pathOf(posted, String(index)));
    const does = this.arrange?.does;
    if (at < 0 || does === undefined || does === 'remove') {
      this.places.set(built, places);
      return items;
    }
    const to = placeAfter(at, items.length, does);
    this.arranged = pathOf(built, String(to));
    this.places.set(built, moved(places, at, to));
    return moved(items, at, to);
  }

  /** The block posted for `stored`: its key and type are the stored block's. */
  block(stored: Block): PostedBlock {
    const value = {
      ...this.fields(BLOCK_FIELDS[stored.type], stored, '', ''),
      key: stored.key,
      type: stored.type,
    };
    for (const name of this.form.keys()) {
      if (!FORM_FIELDS.has(name) && !this.read.has(name)) this.faults.set(name, 'format');
    }
    if (this.arrange !== undefined && this.arranged === undefined) {
      this.faults.set('arrange', 'format');
    }
    return {
      value,
      faults: this.faults,
      postedPath: (field) => this.postedPath(field),
      arranged: this.arranged,
    };
  }

  private postedPath(field: string): string {
    const steps = field === '' ? [] : field.split('.');
    const built: string[] = [];
    const posted: string[] = [];
    for (const step of steps) {
      const places = this.places.get(built.join('.'));
      const place =
        places !== undefined && /^[0-9]+$/.test(step) ? places[Number(step)] : undefined;
      built.push(step);
      posted.push(place === undefined ? step : String(place));
    }
    return posted.join('.');
  }
}

/**
 * The path of each picture field of a stored block, in the order of its fields: the field an upload names
 * (ruling 33). Only items the draft holds have one: an item not yet saved takes no upload.
 */
export function picturePaths(block: Block): string[] {
  const paths: string[] = [];
  const visit = (specs: readonly FieldSpec[], stored: unknown, parent: string): void => {
    for (const spec of specs) {
      const path = pathOf(parent, spec.name);
      if (spec.kind === 'picture') paths.push(path);
      if (spec.kind === 'list') {
        itemsOf(child(stored, spec.name)).forEach((item, index) => {
          visit(spec.fields, item, pathOf(path, String(index)));
        });
      }
    }
  };
  visit(BLOCK_FIELDS[block.type], block, '');
  return paths;
}
