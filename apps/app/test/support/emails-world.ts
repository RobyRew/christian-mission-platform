/**
 * The automatic emails as the tests of `/settings/emails` and `/season/emails` draw them (docs/slices/P1-23.md, section
 * 5): the settings of the season of season-settings-world.ts, and a stand-in of the table `email_template` which answers
 * the statements of the store (packages/email/src/templates/store.ts) from its rows, and takes what is queued and what
 * is recorded. Every name, text and address is invented.
 */
import type { AppServices } from '../../src/middleware.ts';

import {
  FRAME_SEASON,
  NOW,
  SEASON_ID,
  settingsLocals,
  type SettingsWorld,
} from './season-settings-world.ts';
import type { Someone } from './shell-world.ts';

/** One row of `email_template`. */
export interface WordsRow {
  key: string;
  season_id: string | null;
  subject: unknown;
  preheader: unknown;
  heading: unknown;
  paragraphs: unknown;
  action: unknown;
  updated_at: Date;
}

export interface Queued {
  kind: unknown;
  recipient: unknown;
  locale: unknown;
  subject: unknown;
  text: string;
}

/** What the database holds of the emails, and what a request left in it. */
export interface Held {
  rows: WordsRow[];
  /** The confirmed address of whoever asks; null for an account without one. */
  address: string | null;
  queued: Queued[];
  /** The villages, teams and leaders that are still a secret, by the season they are of; `null` reads them all. */
  secrets: { season: string; kind: 'place' | 'team' | 'leader'; name: string }[];
  recorded: { action: unknown; entity: unknown; season: unknown }[];
  /** Run after a read of the table: somebody else's save between two statements of the page. */
  afterRead?: (() => void) | undefined;
}

export const held = (over: Partial<Held> = {}): Held => ({
  rows: [],
  address: 'mircea@example.org',
  queued: [],
  secrets: [],
  recorded: [],
  ...over,
});

/** When the words of `wordsRow` were saved. */
export const SAVED = new Date('2027-05-20T08:15:00.000Z');

/** The words somebody wrote for the acceptance, without a Romanian second paragraph. */
export function wordsRow(over: Partial<WordsRow> = {}): WordsRow {
  return {
    key: 'application.accepted',
    season_id: null,
    subject: null,
    preheader: null,
    heading: {
      en: '{givenName}, you have a place',
      ro: '{givenName}, ai un loc',
      es: '{givenName}, tienes una plaza',
    },
    paragraphs: [
      {
        en: 'We are glad you come with us to {season}.',
        ro: 'Ne bucurăm că vii cu noi la {season}.',
        es: 'Nos alegra que vengas con nosotros a {season}.',
      },
      {
        en: 'Open your page and tell us how you travel.',
        es: 'Abre tu página y dinos cómo viajas.',
      },
    ],
    action: { en: 'Open my page', ro: 'Deschide pagina mea', es: 'Abrir mi página' },
    updated_at: SAVED,
    ...over,
  };
}

interface Asked {
  query: (
    statement: string | { text: string; values?: unknown[] },
    values?: unknown[],
  ) => Promise<{ rows: readonly object[]; rowCount: number }>;
}

const sameAt = (row: WordsRow, at: unknown): boolean => row.updated_at.toISOString() === at;

/** The answer of the stand-in to a statement about the emails; nothing for any other. */
function answerOf(state: Held, text: string, values: unknown[]): readonly object[] | undefined {
  if (/from email_template\s+where key/.test(text) && /^\s*select/.test(text)) {
    const rows = state.rows.filter(
      (row) => row.key === values[0] && (row.season_id === null || row.season_id === values[1]),
    );
    const after = state.afterRead;
    state.afterRead = undefined;
    after?.();
    return rows.map((row) => ({ ...row }));
  }
  if (text.includes('from email_template order by')) return state.rows.map((row) => ({ ...row }));
  if (/select id::text as id, name from season\s+where id = any/.test(text)) {
    const asked = values[0] as string[];
    return asked.includes(SEASON_ID) ? [{ id: SEASON_ID, name: FRAME_SEASON.name }] : [];
  }
  if (text.includes('from secret_names(')) {
    return state.secrets
      .filter(({ season }) => values[0] === null || season === values[0])
      .map(({ kind, name }) => ({ kind, name, written: [name] }));
  }
  if (/^\s*delete from email_template/.test(text)) {
    const gone = state.rows.filter(
      (row) => row.key === values[0] && row.season_id === values[1] && sameAt(row, values[2]),
    );
    state.rows = state.rows.filter((row) => !gone.includes(row));
    return gone;
  }
  if (/^\s*(insert into|update) email_template/.test(text)) {
    const [subject, preheader, heading, paragraphs, action] = values
      .slice(0, 5)
      .map((value): unknown => (typeof value === 'string' ? JSON.parse(value) : null));
    const [key, season] = [String(values[6]), (values[7] ?? null) as string | null];
    const before = state.rows.find((row) => row.key === key && row.season_id === season);
    const isNew = /^\s*insert/.test(text);
    if (isNew ? before !== undefined : before === undefined || !sameAt(before, values[8]))
      return [];
    const row = {
      key,
      season_id: season,
      subject,
      preheader,
      heading,
      paragraphs,
      action,
      updated_at: NOW,
    };
    state.rows = [...state.rows.filter((each) => each !== before), row];
    return [{ ...row }];
  }
  if (text.includes('from person p join person_contact c')) {
    return state.address === null ? [] : [{ email: state.address, given_name: 'Mircea' }];
  }
  if (text.includes('insert into email_outbox')) {
    const [, , kind, recipient, locale, , subject, plain] = values;
    state.queued.push({ kind, recipient, locale, subject, text: String(plain) });
    return [];
  }
  if (text.includes('insert into audit_event')) {
    state.recorded.push({ action: values[0], entity: values[1], season: values[2] });
    return [];
  }
  return undefined;
}

/** The locals of a request `who` makes while the emails are as `state` holds them. */
export function emailsLocals(who: Someone, state: Held, world: SettingsWorld = {}): App.Locals {
  const locals = settingsLocals(who, world);
  const services = locals.services;
  return {
    ...locals,
    services: () => {
      const { pool, ...others } = services();
      const plain = pool as unknown as Asked;
      const query: Asked['query'] = async (statement, given = []) => {
        const text = typeof statement === 'string' ? statement : statement.text;
        const values = typeof statement === 'string' ? given : (statement.values ?? []);
        const rows = answerOf(state, text, values);
        return rows === undefined ? await plain.query(statement) : { rows, rowCount: rows.length };
      };
      const connect = (): Promise<Asked & { release: () => void }> =>
        Promise.resolve({ query, release: () => undefined });
      return { ...others, pool: { query, connect } } as unknown as AppServices;
    },
  };
}
