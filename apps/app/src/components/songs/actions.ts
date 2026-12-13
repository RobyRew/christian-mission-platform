/**
 * The actions of a song's page (docs/slices/P2-05.md; POR-03): each a form of its own that posts `action` and
 * `expected` (the resource's version as the page drew it). `parseSongAction` takes the fields the action names
 * and refuses a value out of its form before any connection is taken; the store then acts
 * (`@platform/resources/song`).
 *
 * `audio.remove` deletes a file for good, so its first post changes nothing and answers with the question; the
 * page draws a form that posts it again with `confirm=yes` (P-97). The lyrics and the video link are written in
 * one transaction of the person (`asStaff`); the recording changes a file, whose functions begin their own
 * transactions, and runs on a connection outside one.
 */
import type { Actor } from '@platform/core/access/authorize';
import { isResourceLocale, type ResourceLocale } from '@platform/resources/input';
import { removeLyrics, setAudio, setLyrics, setVideo } from '@platform/resources/song';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { FieldFaults, UnknownAction, versionOf } from '../staff/form.ts';
import { outsideTransaction, PERMISSION } from '../resource-editor/change.ts';

/** The fields each action posts, beyond `action` and `expected`. */
const ACTION_FIELDS = {
  'lyrics.set': ['locale', 'lyrics', 'chords'],
  'lyrics.remove': ['locale'],
  'video.set': ['video'],
  'audio.remove': ['confirm'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

export type SongAction = keyof typeof ACTION_FIELDS;

function isSongAction(value: string | null): value is SongAction {
  return value !== null && Object.hasOwn(ACTION_FIELDS, value);
}

export type ParsedSongAction =
  | {
      action: 'lyrics.set';
      expected: number;
      locale: ResourceLocale;
      lyrics: string;
      chords: string;
    }
  | { action: 'lyrics.remove'; expected: number; locale: ResourceLocale }
  | { action: 'video.set'; expected: number; video: string }
  | { action: 'audio.remove'; expected: number; confirmed: boolean };

/** The language a form names; `format` for another value. */
function localeOf(form: URLSearchParams): ResourceLocale {
  const locale = form.get('locale');
  if (!isResourceLocale(locale)) throw new FieldFaults(new Map([['locale', 'format']]));
  return locale;
}

/**
 * The action a form of a song's page posts. Throws `UnknownAction` for a post that names none, and
 * `FieldFaults` for a field its action does not take or a value out of its form.
 */
export function parseSongAction(form: URLSearchParams): ParsedSongAction {
  const action = form.get('action');
  if (!isSongAction(action)) throw new UnknownAction();
  const allowed = new Set<string>(['action', 'expected', ...ACTION_FIELDS[action]]);
  const others = [...form.keys()].filter((name) => !allowed.has(name));
  if (others.length > 0) throw new FieldFaults(new Map(others.map((name) => [name, 'format'])));
  const expected = versionOf(form) ?? 0;
  switch (action) {
    case 'lyrics.set':
      return {
        action,
        expected,
        locale: localeOf(form),
        lyrics: form.get('lyrics') ?? '',
        chords: form.get('chords') ?? '',
      };
    case 'lyrics.remove':
      return { action, expected, locale: localeOf(form) };
    case 'video.set':
      return { action, expected, video: form.get('video') ?? '' };
    case 'audio.remove': {
      const confirm = form.get('confirm') ?? '';
      if (confirm !== '' && confirm !== 'yes') {
        throw new FieldFaults(new Map([['confirm', 'format']]));
      }
      return { action, expected, confirmed: confirm === 'yes' };
    }
  }
}

/** What an action did, or the question to ask before it acts. */
export type SongOutcome = { done: SongAction } | { confirm: 'audio.remove' };

/** Runs one action of a song's page, for the resource `id`. */
export async function performSongAction(
  pool: pg.Pool,
  options: { actor: Actor; id: string; action: ParsedSongAction },
): Promise<SongOutcome> {
  const { actor, id, action } = options;
  const { expected } = action;
  switch (action.action) {
    case 'lyrics.set': {
      const { locale, lyrics, chords } = action;
      await asStaff(pool, actor, PERMISSION, (client) =>
        setLyrics(client, { id, expected, input: { locale, lyrics, chords } }),
      );
      break;
    }
    case 'lyrics.remove': {
      const { locale } = action;
      await asStaff(pool, actor, PERMISSION, (client) =>
        removeLyrics(client, { id, expected, locale }),
      );
      break;
    }
    case 'video.set': {
      const { video } = action;
      await asStaff(pool, actor, PERMISSION, (client) => setVideo(client, { id, expected, video }));
      break;
    }
    case 'audio.remove':
      if (!action.confirmed) return { confirm: 'audio.remove' };
      await outsideTransaction(pool, actor, (outside) =>
        setAudio({ ...outside, id, expected, asset: null }),
      );
      break;
  }
  return { done: action.action };
}
