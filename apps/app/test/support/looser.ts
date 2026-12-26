/**
 * A function of the database with one rule taken out, for the walk of rules-p1-24.integration.test.ts: each question it
 * asks of a lock of docs/slices/P1-24.md, 2.2, is answered with yes while `run` works, and no door of whoever asks is
 * closed to it; the function stands again as it was afterwards. The locks themselves are asked as they are.
 */
import { withClient } from '@platform/db/client';

/** The functions of 0089 and 0090 that say whether a team, or a season's teams, are open. */
const LOCKS = [
  'team_open_to',
  'own_team_open',
  'team_is_out',
  'team_secret_read',
  'season_is_out',
  'task_staff_reads',
] as const;

/** Where the call whose opening bracket stands before `from` ends: after the bracket that closes it. */
function endOfCall(body: string, from: number): number {
  let at = from;
  for (let open = 1; open > 0 && at < body.length; at += 1) {
    if (body[at] === '(') open += 1;
    if (body[at] === ')') open -= 1;
  }
  return at;
}

function withoutLocks(definition: string, name: string): string {
  const start = definition.indexOf('AS $function$');
  let body = definition.slice(start);
  // The doors of whoever asks, read as rows: one that is closed is no row then.
  if (name !== 'own_team_doors') {
    body = body.replaceAll(
      'public.own_team_doors()',
      '(select * from public.own_team_doors() where false)',
    );
  }
  for (const lock of LOCKS) {
    if (lock === name) continue;
    const call = new RegExp(`(?:public\\.)?\\b${lock}\\s*\\(`);
    for (let found = call.exec(body); found !== null; found = call.exec(body)) {
      const end = endOfCall(body, found.index + found[0].length);
      body = `${body.slice(0, found.index)}true${body.slice(end)}`;
    }
  }
  return definition.slice(0, start) + body;
}

/** Runs `run` while the function `name` of the database at `url` asks none of the locks. */
export async function askingLess<T>(url: string, name: string, run: () => Promise<T>): Promise<T> {
  const statement = (text: string, values: unknown[] = []): Promise<{ said: string }[]> =>
    withClient(
      url,
      async (client) => (await client.query(text, values)).rows as { said: string }[],
    );
  const definitions = await statement(
    `select pg_get_functiondef(oid) as said from pg_proc
      where proname = $1 and pronamespace = 'public'::regnamespace`,
    [name],
  );
  const [definition] = definitions;
  if (definition === undefined || definitions.length > 1) {
    throw new Error(`The database has ${String(definitions.length)} functions called ${name}`);
  }
  const less = withoutLocks(definition.said, name);
  if (less === definition.said) throw new Error(`${name} asks no lock`);
  await statement(less);
  try {
    return await run();
  } finally {
    await statement(definition.said);
  }
}
