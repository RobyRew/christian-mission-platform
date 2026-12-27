/**
 * The addresses and the words of the office's list (docs/slices/P1-23.md, section 4 and picture 34), the same for every
 * part of it: what a row says under its title, where its forms post, and the line of what was just done.
 */
import type { Actor } from '@platform/core/access/authorize';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';
import type { ResourceKind, ResourceLocale } from '@platform/resources/input';
import { sizeLabel } from '@platform/resources/listing';

import type { Kept } from '../panel/question.ts';
import { withQuery } from '../staff/paths.ts';
import { textIn } from '../staff/words.ts';
import { targetOf } from './add.ts';
import { draftsOnly, type Material, type OfficeMaterials, ofThatSeason } from './office.ts';
import { NEW_RESOURCE_PATH, resourcePath, RESOURCES_PATH, SETLISTS_PATH } from './paths.ts';
import { type MaterialsHome, materialsHome } from './reach.ts';
import { FROM_LIST, type MaterialsView, viewParameters } from './view.ts';

/** The id of the strip, which "Add" and a missing language lead to. */
export const STRIP_ID = 'material-new';

/** Where everything on the list leads and posts, with the view and the season it is drawn in. */
export interface ListAddresses {
  home: MaterialsHome;
  /** The list, with `more` in its address. */
  list: (more?: Readonly<Record<string, string>>) => string;
  /** The list in another view. */
  view: (view: Partial<MaterialsView>) => string;
  /** The page of a material. */
  of: (id: string) => string;
  /** The strip, for a new material or for what is missing. */
  add: (more?: Readonly<Record<string, string>>) => string;
  addNew: string;
  /** A post of one material that is answered with the list. */
  post: (id: string) => string;
  /** A post that moves a material among its kind. */
  move: string;
  setlist: string;
}

export function addressesOf(actor: Actor, url: URL, view: MaterialsView): ListAddresses {
  const home = materialsHome(actor);
  const kept = viewParameters(url, view);
  const list = (more: Readonly<Record<string, string>> = {}): string =>
    withQuery(home.list, url, { ...kept, ...more });
  const add = (more: Readonly<Record<string, string>> = {}): string =>
    `${list({ add: '1', ...more })}#${STRIP_ID}`;
  const post = (path: string): string => withQuery(path, url, { ...kept, ...FROM_LIST });
  return {
    home,
    list,
    view: (other) =>
      withQuery(
        home.list,
        url,
        viewParameters(url, { all: false, kind: undefined, published: undefined, ...other }),
      ),
    of: (id) => withQuery(home.of(id), url),
    add,
    addNew: withQuery(NEW_RESOURCE_PATH, url, kept),
    post: (id) => post(resourcePath(id)),
    move: withQuery(RESOURCES_PATH, url, kept),
    setlist: withQuery(SETLISTS_PATH, url, kept),
  };
}

/** The kinds that stand together under "Documents". */
export const DOCUMENTS: readonly ResourceKind[] = ['planning', 'support_letter'];

/** The name of a list of one kind. */
export const KIND_WORDS: Readonly<Record<ResourceKind, MessageKey>> = {
  lesson: 'resources.public.kind.lesson',
  song: 'resources.public.kind.song',
  planning: 'materials.documents',
  game: 'resources.public.kind.game',
  support_letter: 'resources.public.kind.support_letter',
};

/** The first line of a text, which a row cuts where it ends. */
const firstLine = (text: string): string => text.split(/\r?\n/, 1)[0]?.trim() ?? '';

/**
 * The line under a title: why nobody sees it yet, else who alone does, else the first line of what it is about, else its
 * file. None for a song with its words and no description. With `season`, for a song of that season's list, it says
 * before the rest that the season does not read it: the people of a season are given no song of another one
 * (`portalSetlist`), so without the line the office would see a song in the list that nobody there does.
 */
export function rowLine(
  t: Translate,
  locale: Locale,
  material: Material,
  season?: string,
): string | undefined {
  if (material.publishedAt === null) {
    if (material.languages.length === 0) {
      return t(material.kind === 'song' ? 'materials.row.noWords' : 'materials.row.noFile');
    }
    if (draftsOnly(material)) return t('materials.row.draft');
    return t('resources.admin.state.unpublished');
  }
  if (season !== undefined && !ofThatSeason(material, season)) return t('materials.row.elsewhere');
  if (material.access === 'leaders') return t('materials.row.leaders');
  if (material.access === 'missionaries') return t('materials.row.missionaries');
  const about =
    material.description === null ? '' : firstLine(textIn(material.description, locale));
  if (about !== '') return about;
  const [item] = material.items;
  if (item === undefined) return undefined;
  return item.file === null
    ? t('materials.row.link')
    : t('resources.admin.item.pdf', { size: sizeLabel(item.file.byteSize, locale) });
}

/** The languages of a text, joined as the page's language joins them. */
export function languagesIn(
  t: Translate,
  locale: Locale,
  languages: readonly ResourceLocale[],
): string {
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(
    languages.map((language) => t(`resources.public.language.${language}`)),
  );
}

export function counted(t: Translate, locale: Locale, base: string, count: number): string {
  return t(plural(locale, base, count), { count: new Intl.NumberFormat(locale).format(count) });
}

/** What phones keep of the season: how large it is, and how many of each. None while nothing is kept. */
export function keptOf(
  t: Translate,
  locale: Locale,
  materials: readonly Material[],
): { size: string; of: string } | undefined {
  const kept = materials.filter((each) => each.offline && each.publishedAt !== null);
  if (kept.length === 0) return undefined;
  const bytes = kept.reduce((sum, each) => sum + each.bytes, 0);
  const groups: readonly [name: string, kinds: readonly ResourceKind[]][] = [
    ['song', ['song']],
    ['lesson', ['lesson']],
    ['document', DOCUMENTS],
    ['game', ['game']],
  ];
  const counts = groups.flatMap(([name, kinds]) => {
    const count = kept.filter((each) => kinds.includes(each.kind)).length;
    return count === 0 ? [] : [counted(t, locale, `materials.count.${name}`, count)];
  });
  return { size: t('materials.size', { size: sizeLabel(bytes, locale) }), of: counts.join(', ') };
}

/** What was just done on the list, and how it is taken back. */
export interface ListDone {
  done: string;
  then?: string;
  undo?: { action: string; fields: Kept[] };
}

/**
 * The line of `?done=`, for the material `row` names: what was done with it, and Undo as the post that puts it back. The
 * address stays in the browser after somebody else took the act back, so the line is written only while it still holds.
 * Nothing that Undo posts here reaches a person or removes anything, so a late press does what the same button on the row
 * would; one that comes after another change is refused by the version it carries.
 */
export function doneOf(
  t: Translate,
  locale: Locale,
  url: URL,
  office: OfficeMaterials,
  to: ListAddresses,
): ListDone | undefined {
  const done = url.searchParams.get('done');
  if (done === 'delete') return { done: t('resources.admin.done.delete') };
  const material = office.everything.find((each) => each.id === url.searchParams.get('row'));
  if (done === null || material === undefined) return undefined;
  const title = textIn(material.title, locale);
  const expected = ['expected', String(material.version)] as const;
  const was = Number(url.searchParams.get('was') ?? '');
  const setlist = (action: string, more: Kept[] = []): { action: string; fields: Kept[] } => ({
    action: to.setlist,
    fields: [
      ['action', action],
      ['season', office.season?.id ?? ''],
      ['resource', material.id],
      ...more,
    ],
  });
  const place = office.setlist.find((entry) => entry.resource === material.id)?.position;
  const wasAt = Number.isInteger(was) && was > 0;
  switch (done) {
    case 'add':
      return {
        done: t('materials.done.add', { title }),
        ...(material.publishedAt === null ? { then: t('materials.done.unseen') } : {}),
      };
    case 'move':
      return { done: t('materials.done.move', { title }) };
    case 'publish':
      if (material.publishedAt === null) return undefined;
      return {
        done: t('materials.done.publish', { title }),
        undo: { action: to.post(material.id), fields: [['action', 'unpublish'], expected] },
      };
    case 'unpublish':
      if (material.publishedAt !== null) return undefined;
      return { done: t('materials.done.unpublish', { title }) };
    case 'access':
      return {
        done: t(material.offline ? 'materials.done.keep' : 'materials.done.unkeep', { title }),
        undo: { action: to.post(material.id), fields: keepFields(material) },
      };
    case 'setlist.place':
    case 'setlist.move':
      if (place === undefined) return undefined;
      return {
        done: t('materials.done.place', { title, count: String(place) }),
        ...(wasAt && was !== place ? { undo: setlist('place', [['position', String(was)]]) } : {}),
      };
    case 'setlist.add':
      if (place === undefined) return undefined;
      return {
        done: t('materials.done.in', { title }),
        undo: setlist('remove', url.searchParams.get('also') === 'season' ? [['tag', 'yes']] : []),
      };
    case 'setlist.remove':
      if (place !== undefined) return undefined;
      return {
        done: t('materials.done.out', { title }),
        undo: setlist('add', wasAt ? [['position', String(was)]] : []),
      };
    default:
      return undefined;
  }
}

/** The fields that turn round whether phones keep a material, its readers left as they are. */
export function keepFields(material: Pick<Material, 'access' | 'offline' | 'version'>): Kept[] {
  return [
    ['action', 'access'],
    ['expected', String(material.version)],
    ['level', material.access],
    ...(material.offline ? [] : [['offline', 'yes'] as const]),
  ];
}

/** The choice of the strip that adds a language to a material, and the languages it has no file or link in. */
export function takerOption(material: Material): { value: string; missing: ResourceLocale[] } {
  const held = new Set(material.items.map((item) => item.locale));
  return {
    value: targetOf(material),
    missing: (['en', 'ro', 'es'] as const).filter((locale) => !held.has(locale)),
  };
}
