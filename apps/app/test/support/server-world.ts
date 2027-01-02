/**
 * The server as the tests of `/settings/server` draw it (docs/slices/P1-23.md, section 5): the frame of
 * season-settings-world.ts, and a stand-in of the database that answers the statements of the figures
 * (packages/db/src/reports/system.ts), of the failed work (src/components/server/failed.ts) and of the chat
 * (packages/season/src/chat/store.ts), and takes what a request changed. Every name, address and number is invented.
 */
import type { AppServices } from '../../src/middleware.ts';

import { NOW, settingsLocals, SEASON_ID } from './season-settings-world.ts';
import type { Someone } from './shell-world.ts';

export const ADMIN: Someone = { persona: 'system admin', given: 'Ana', family: 'Exemplu' };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
export { DAY, HOUR };

export interface Probe {
  kind: 'uptime' | 'certificate';
  target: string;
  probes: number;
  ok: number;
  latest_ok: boolean;
  latest_value: string | null;
  latest_at: Date;
}

export interface JobRow {
  kind: string;
  pending: number;
  running: number;
  done: number;
  dead: number;
  lateSeconds: number | null;
}

/** What the server is, and what a request left in it. */
export interface Server {
  probes: Probe[];
  backup:
    | {
        latest_at: Date;
        latest_ok: boolean;
        good_at: Date | null;
        good_bytes: string | null;
        good_copy: string | null;
      }
    | undefined;
  /** The emails made since a moment, by day, family and state. */
  mail: { day: string; family: string; state: string; total: number }[];
  jobs: JobRow[];
  failed: { kind: string; count: number; latest: Date; code: string | null }[];
  rosters: object[];
  resets: object[];
  people: { person: string; given_name: string; family_name: string }[];
  /** The kinds of failed work that were put back among what waits. */
  retried: unknown[];
  cadence: unknown[];
  recorded: { action: unknown; entity: unknown; id: unknown }[];
  /** The subjects of the reads that were recorded. */
  read: unknown[];
}

const uptime = (target: string, over: Partial<Probe> = {}): Probe => ({
  kind: 'uptime',
  target,
  probes: 288,
  ok: 288,
  latest_ok: true,
  latest_value: '84',
  latest_at: ago(2 * 60_000),
  ...over,
});
const certificate = (target: string, over: Partial<Probe> = {}): Probe => ({
  kind: 'certificate',
  target,
  probes: 288,
  ok: 288,
  latest_ok: true,
  latest_value: '49',
  latest_at: ago(2 * 60_000),
  ...over,
});
export const PROBES = { uptime, certificate };

export const roster = (over: object = {}): object => ({
  season: SEASON_ID,
  slug: 'summer-camps-2027',
  name: { en: 'Summer Camps 2027', ro: 'Tabere de vară 2027', es: 'Campamentos de verano 2027' },
  writable_until: '2028-08-13',
  people: 63,
  conversations: 21,
  closed: 1,
  gated: 2,
  supervised: 9,
  tried_at: ago(60_000),
  sent_at: ago(60_000),
  failure: null,
  ...over,
});

/** A server nothing is wrong with. */
export const server = (over: Partial<Server> = {}): Server => ({
  probes: [
    uptime('app.example.org'),
    uptime('example.org'),
    certificate('app.example.org'),
    certificate('example.org', { latest_value: '61' }),
  ],
  backup: {
    latest_at: ago(5.8 * HOUR),
    latest_ok: true,
    good_at: ago(5.8 * HOUR),
    good_bytes: '2140000000',
    good_copy: '20270614T031000Z',
  },
  mail: [
    { day: '2027-06-10', family: 'application', state: 'sent', total: 180 },
    { day: '2027-06-11', family: 'campaign', state: 'sent', total: 206 },
    { day: '2027-06-12', family: 'trip', state: 'sent', total: 26 },
  ],
  jobs: [
    { kind: 'campaign-delivery', pending: 0, running: 0, done: 1440, dead: 0, lateSeconds: null },
    { kind: 'fx-rates', pending: 0, running: 0, done: 1, dead: 0, lateSeconds: null },
    { kind: 'system-probe', pending: 0, running: 0, done: 288, dead: 0, lateSeconds: null },
  ],
  failed: [],
  rosters: [roster()],
  resets: [],
  people: [],
  retried: [],
  cadence: [],
  recorded: [],
  read: [],
  ...over,
});

interface Asked {
  query: (
    statement: string | { text: string; values?: unknown[] },
    values?: unknown[],
  ) => Promise<{ rows: readonly object[]; rowCount: number }>;
}

/** The answer of the stand-in to a statement about the server; nothing for any other. */
function answerOf(state: Server, text: string, values: unknown[]): readonly object[] | undefined {
  if (text.includes('from probe_figures(')) return state.probes;
  if (text.includes('from backup_figures('))
    return state.backup === undefined ? [] : [state.backup];
  if (text.includes('from mail_figures(')) {
    const since = String(values[0]).slice(0, 10);
    return state.mail.filter((row) => row.day >= since);
  }
  if (text.includes('retry_jobs(')) {
    const kind = values[1];
    const again = state.failed.filter((work) => work.kind === kind);
    state.failed = state.failed.filter((work) => work.kind !== kind);
    if (again.length > 0) state.retried.push(kind);
    return [{ again: again.reduce((sum, work) => sum + work.count, 0) }];
  }
  if (/from job\s+group by kind/.test(text)) return state.jobs;
  if (text.includes('last_error as code, count')) return [];
  if (text.includes('group by failed.kind')) return state.failed;
  if (text.includes('from storage_figures(')) {
    return [
      { kind: 'image', visibility: 'public', files: 812, bytes: '4100000000' },
      { kind: 'pdf', visibility: 'private', files: 240, bytes: '2100000000' },
    ];
  }
  if (text.includes('from storage_people(')) {
    return [
      {
        person: 'p1',
        given_name: 'Mircea',
        family_name: 'Exemplu',
        files: 210,
        bytes: '1900000000',
      },
      { person: 'p2', given_name: 'Rut', family_name: 'Exemplu', files: 96, bytes: '700000000' },
    ];
  }
  if (text.includes('from account_figures(')) {
    return [
      { country: 'RO', accounts: 51 },
      { country: 'MD', accounts: 24 },
      { country: 'ES', accounts: 9 },
    ];
  }
  if (text.includes('from app_session')) return [{ sessions: 12 }];
  if (text.includes('from version_figures(')) {
    return [
      { server: '19.1', migrations: 104, latest: '0104_failed_work', applied_at: ago(9 * DAY) },
    ];
  }
  if (text.includes('from report_pref')) return [];
  if (text.includes('insert into report_pref')) {
    state.cadence.push(values[2]);
    return [];
  }
  if (text.includes('chat_roster_states(')) return state.rosters;
  if (text.includes('from chat_resets(')) return state.resets;
  if (text.includes('from chat_people(')) return state.people;
  if (text.includes('chat_in_roster(')) return [{ served: true }];
  if (text.includes('insert into chat_reset_request')) return [{ id: 'reset-example' }];
  if (text.includes('insert into audit_event')) {
    state.recorded.push({ action: values[0], entity: values[1], id: values[2] });
    return [];
  }
  if (text.includes('insert into data_access_event')) {
    state.read.push(values[1]);
    return [];
  }
  return undefined;
}

/** The locals of a request `who` makes while the server is as `state` has it; `chat` for a deployment with a service. */
export function serverLocals(who: Someone, state: Server, { chat = true } = {}): App.Locals {
  const locals = settingsLocals(who);
  const services = locals.services;
  return {
    ...locals,
    settings: { ...locals.settings, chatOrigin: chat ? 'https://chat.example.org' : undefined },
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
