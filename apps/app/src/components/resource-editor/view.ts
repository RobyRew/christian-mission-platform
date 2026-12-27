/**
 * What the office's list shows, kept in its address (docs/slices/P1-23.md, section 4): the materials of the season in the
 * frame, or those of every year (`?all=1`) of one kind (`kind`) or not published yet (`published=no`). `?add=1` opens the
 * strip that takes a file, `?add=link` the one that takes a link, and `to` and `locale` name the material and the
 * language that is missing in it. A value out of form is read as absent.
 */
import { normalId } from '@platform/core/access/scopes';
import {
  isResourceKind,
  isResourceLocale,
  type ResourceKind,
  type ResourceLocale,
} from '@platform/resources/input';

export interface MaterialsView {
  all: boolean;
  kind: ResourceKind | undefined;
  published: boolean | undefined;
}

/** What the strip was opened for. */
export interface StripAsked {
  open: boolean;
  /** A link in place of a file. */
  link: boolean;
  /** The material that takes the file. */
  to: string | undefined;
  locale: ResourceLocale | undefined;
}

export function viewOf(parameters: URLSearchParams): MaterialsView {
  const all = parameters.get('all') === '1';
  const kind = parameters.get('kind');
  const published = parameters.get('published');
  return {
    all,
    kind: all && isResourceKind(kind) ? kind : undefined,
    published: all && (published === 'yes' || published === 'no') ? published === 'yes' : undefined,
  };
}

export function stripOf(parameters: URLSearchParams): StripAsked {
  const add = parameters.get('add');
  const locale = parameters.get('locale');
  return {
    open: add === '1' || add === 'link',
    link: add === 'link',
    to: normalId(parameters.get('to') ?? ''),
    locale: isResourceLocale(locale) ? locale : undefined,
  };
}

/** The view as the parameters of an address, and the season when the address named it. */
export function viewParameters(url: URL, view: MaterialsView): Record<string, string> {
  const season = url.searchParams.get('season') ?? '';
  return {
    ...(season === '' ? {} : { season }),
    ...(view.all ? { all: '1' } : {}),
    ...(view.kind === undefined ? {} : { kind: view.kind }),
    ...(view.published === undefined ? {} : { published: view.published ? 'yes' : 'no' }),
  };
}

/** The parameter a row's form posts under, so that its answer is the list again and not the material's page. */
export const FROM_LIST = { from: 'list' } as const;

export function fromList(url: URL): boolean {
  return url.searchParams.get('from') === FROM_LIST.from;
}
