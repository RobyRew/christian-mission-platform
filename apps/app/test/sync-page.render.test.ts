// /portal/sync, "On this device" (apps/app/src/pages/portal/sync.astro; docs/slices/P1-22.md, step 2, parcel 2H;
// docs/slices/P3-06.md): the sheet of what is not sent names each thing, says why it was refused, and offers the way to
// put it right or to take it back; what the server remembers and what the device holds stand in one sheet; the kept
// copy has no "Send now", no refusal and no history; and an expense is asked about before it is let go. The rows of the
// device are written by the service worker itself (support/sync-world.ts). Every name and shop is invented.
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { translator } from '@platform/i18n';

import { loadSyncPage } from '../src/components/sync/load.ts';
import { FIX_PATHS } from '../src/components/sync/paths.ts';
import styles from '../src/components/sync/sync.css?raw';
import SyncPageFile from '../src/pages/portal/sync.astro';
import { portalActor } from '../src/portal/actor.ts';
import { portalPerson } from '../src/portal/person.ts';
import { actorNamed, LEADER, personOf } from './support/shell-world.ts';
import {
  answered,
  drawSync,
  type Held,
  ME,
  remembered,
  syncPageOf,
  TASK,
} from './support/sync-world.ts';

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalPerson: vi.fn() };
});
vi.mock('../src/portal/actor.ts', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, portalActor: vi.fn() };
});
vi.mock('../src/components/sync/load.ts', () => ({ loadSyncPage: vi.fn() }));

const TEAM = '5ca1e000-0000-4000-8000-0000000000aa';
const EXPENSE: Held = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  label: 'Example Market, 312 MDL',
  path: `/portal/money/${TEAM}/offline`,
};
const TICK: Held = {
  id: 'aaaaaaaa-0000-4000-8000-000000000002',
  label: 'Buy bread',
  path: '/portal/tasks/offline',
};
const REFUSED = {
  write: remembered(3, {
    outcome: 'refused',
    reason: 'tasks.stale',
    label: 'Sarcină · Confirm the hall',
    link: null,
  }),
  path: `/portal/team/tasks/${TASK}`,
};

const draw = (options?: Parameters<typeof drawSync>[1]) => drawSync(SyncPageFile, options);
/** The page a device keeps, answered without a connection. */
const offline = async (writes: readonly Held[], locale = 'en'): Promise<string> =>
  answered((await draw({ address: '/portal/sync?copy', locale })).text, writes, { offline: true });

/** What is drawn: the page without the `template`s, which nobody sees. */
const seen = (html: string): string => html.replace(/<template[^]*?<\/template>/g, '');
/** The sheet, up to the first `template` after it: a row may hold a `dialog` of its own. */
const sheetOf = (html: string): string =>
  /<dialog class="sy-sheet"[^]*?(?=<template)/.exec(html)?.[0] ?? '';
const rowsOf = (html: string): string[] =>
  sheetOf(html).match(/<li class="pk-li[^]*?<\/li>/g) ?? [];
const text = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

beforeEach(() => {
  vi.mocked(portalPerson).mockResolvedValue(personOf(LEADER));
  vi.mocked(portalActor).mockResolvedValue(actorNamed(LEADER.persona));
  vi.mocked(loadSyncPage).mockResolvedValue(syncPageOf());
});

describe('without a connection', () => {
  test('each thing that waits stands by its name with one way out, and nothing says "Send now"', async () => {
    const html = await offline([EXPENSE, TICK]);
    const [expense, tick, ...others] = rowsOf(html);
    expect(others).toEqual([]);
    expect(text(expense ?? '')).toContain('Example Market, 312 MDL');
    expect(expense).toContain(`data-of="/portal/money/${TEAM}/new"`);
    expect(text(tick ?? '')).toContain('Buy bread');
    expect(tick).toContain('data-of="/portal/tasks"');
    for (const row of [expense, tick]) {
      expect(row).toContain('sy-row--waits');
      expect(row).toContain('Take it back');
      expect(row).not.toContain('sy-reason');
      expect(row).not.toContain('@@');
    }
    expect(sheetOf(html)).toContain('Waiting for a signal');
    expect(sheetOf(html)).not.toContain(translator('en')('sync.send'));
  });

  test('taking back posts the key of that write alone, and an expense is asked about first', async () => {
    const [expense = ''] = rowsOf(await offline([EXPENSE, TICK]));
    const fields = `name="action" value="sync.forget"`;
    expect(expense.split(fields)).toHaveLength(3);
    expect(expense.split(`name="entry" value="${EXPENSE.id}"`)).toHaveLength(3);
    expect(expense).not.toContain(TICK.id);
    // The post at once is that of a tick; the expense's stands in the sheet that asks.
    const [atOnce = '', asked = ''] = expense.split('sy-only--expense sy-ask');
    expect(atOnce).toMatch(/<form[^>]*class="sy-only sy-only--task sy-only--checklist"/);
    expect(text(asked)).toContain('Remove “Example Market, 312 MDL”?');
    expect(text(asked)).toContain('The expense and its photograph are kept nowhere else.');
    // The key of the write is in the ids, so that two rows never open the question of one.
    const [, opens = ''] = /popovertarget="([^"]+)"/.exec(asked) ?? [];
    expect(opens).toContain(EXPENSE.id);
    expect(asked).toContain(`popover="auto" id="${opens}"`);
    // Its button has no description of its own: the group it stands in is called by the name of the row.
    expect(asked).toMatch(new RegExp(`^"[^>]*role="group" aria-labelledby="write-${EXPENSE.id}"`));
  });

  test('the title says "waiting" while everything waits, and "not sent" beside a thing that was refused', () => {
    // Both are in the page; which of them is shown is known on the device alone.
    const refused = '.sy-row:not(.sy-row--waits)';
    expect(styles).toContain(
      `.sy-sheet:not(:has(${refused})) .sy-title-waits + .sy-title-unsent,\n` +
        `.sy-sheet:has(${refused}) .sy-title-waits {\n  display: none;`,
    );
  });

  test('the style sheet tells the kinds apart by the addresses the pages have', () => {
    expect(styles).toContain(`.sy-row[data-of^='${FIX_PATHS.expense}'] .sy-only:not(`);
    expect(styles).toContain(`.sy-row[data-of^='${FIX_PATHS.checklist}'] .sy-only:not(`);
    expect(styles).toContain(
      `.sy-row:not([data-of^='${FIX_PATHS.expense}'], [data-of^='${FIX_PATHS.checklist}'])`,
    );
  });

  test('a write the server refused says why; only an unreadable form leads to its page', async () => {
    const held = (over: Partial<Held>): Held => ({ ...TICK, state: 'held', ...over });
    const [form = '', forbidden = ''] = rowsOf(
      await offline([
        held({ reason: 'form' }),
        held({ reason: 'forbidden', id: 'aaaaaaaa-0000-4000-8000-000000000003' }),
      ]),
    );
    expect(text(form)).toContain('Not sent: the form could not be read.');
    expect(form).toContain('class="sy-fixable"');
    expect(form).toMatch(/<a[^>]*href="\/portal\/tasks"/);
    expect(text(forbidden)).toContain('Not sent: you can no longer do this.');
    // The style sheet hides the link of a row that holds no `sy-fixable`.
    expect(forbidden).not.toContain('sy-fixable');
    for (const row of [form, forbidden]) {
      expect(row).toContain('Remove');
      expect(row).not.toContain('sy-row--waits');
    }
  });

  test('a name with markup in it is text, in the row and in the question', async () => {
    const [row = ''] = rowsOf(await offline([{ ...EXPENSE, label: '<img src=x> & "more"' }]));
    expect(row).not.toContain('<img');
    expect(row).toContain('&lt;img src=x&gt;');
  });

  test('another person’s writes are a number and no name', async () => {
    const html = await offline([{ ...TICK, owner: 'eeeeeeee-0000-4000-8000-000000000009' }]);
    const [row = '', ...others] = rowsOf(html);
    expect(others).toEqual([]);
    expect(text(row)).toBe('1 more wait for another account that used this device.');
    expect(seen(html)).not.toContain('Buy bread');
  });

  test('with nothing to send the sheet holds no row, and the pages that work are named', async () => {
    const html = await offline([]);
    expect(rowsOf(html)).toEqual([]);
    expect(seen(html)).toContain('Nothing waits to be sent.');
    const list = /id="sync-kept"[^]*?<\/ul>/.exec(seen(html))?.[0] ?? '';
    for (const href of [
      '/portal/tasks',
      `/checklists/${syncPageOf().seasons[0]?.id ?? ''}`,
      `/portal/money/${syncPageOf().teams[0]?.id ?? ''}/new`,
      '/portal/resources/offline',
    ]) {
      expect(list).toContain(`href="${href}"`);
    }
  });

  test('the copy keeps no refusal and no history: neither is of the day it is read on', async () => {
    vi.mocked(loadSyncPage).mockResolvedValue(
      syncPageOf({ toFix: [REFUSED], history: [remembered(1)] }),
    );
    const { text: copy } = await draw({ address: '/portal/sync?copy' });
    expect(copy).not.toContain('Confirm the hall');
    expect(copy).not.toContain('Plan the games');
    expect(copy).not.toContain('The last 30 days');
  });
});

describe('with a connection', () => {
  test('what the server refused stands by its name with why, and leads to where it is put right', async () => {
    vi.mocked(loadSyncPage).mockResolvedValue(syncPageOf({ toFix: [REFUSED] }));
    const { text: html, status } = await draw({ locale: 'ro' });
    expect(status).toBe(200);
    const [row = '', ...others] = rowsOf(html);
    expect(others).toEqual([]);
    expect(text(row)).toContain('Confirm the hall Sarcină, 23 dec.');
    expect(row).not.toContain('·');
    expect(text(row)).toContain(translator('ro')('sync.refused.stale'));
    expect(row).toMatch(new RegExp(`<a[^>]*href="/portal/team/tasks/${TASK}\\?lang=ro"`));
    expect(sheetOf(html)).toContain('Netrimise');
    expect(sheetOf(html)).not.toContain('Așteaptă semnal');
  });

  test('what the device still holds is written into the same sheet, with one "Send now"', async () => {
    vi.mocked(loadSyncPage).mockResolvedValue(syncPageOf({ toFix: [REFUSED] }));
    const html = await answered((await draw()).text, [EXPENSE], { offline: false });
    const rows = rowsOf(html).map(text);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('Confirm the hall');
    expect(rows[1]).toContain('Example Market, 312 MDL');
    expect(rows[2]).toBe('Send now');
    expect(sheetOf(html)).toContain(`data-owner="${ME}"`);
  });

  test('the last 30 days are folded: what was sent leads to its thing, what was not says why', async () => {
    vi.mocked(loadSyncPage).mockResolvedValue(
      syncPageOf({
        history: [
          remembered(2),
          remembered(1, {
            kind: 'checklist',
            outcome: 'refused',
            reason: 'checklists.not_on_list',
            label: 'A torch',
            link: null,
          }),
        ],
      }),
    );
    const { text: html } = await draw();
    const past = /<details class="sy-past"[^]*?<\/details>/.exec(html)?.[0] ?? '';
    expect(past).not.toMatch(/<details[^>]*\sopen/);
    expect(past).toContain(`href="/portal/team/tasks/${TASK}"`);
    expect(text(past)).toContain('A torch Not sent. That item is no longer on the list.');
    // A settled refusal is nothing to do.
    expect(rowsOf(html)).toEqual([]);
  });

  test('the sheet is a named dialog the browser shuts without a script', async () => {
    const { text: html } = await draw();
    const sheet = sheetOf(html);
    expect(sheet).toMatch(/^<dialog[^>]*\sopen[^>]*aria-labelledby="sync-device"/);
    expect(sheet).toMatch(/<h2[^>]*id="sync-device"/);
    expect(sheet).toMatch(/<form method="dialog">\s*<button type="submit"/);
  });

  test('every page a device keeps is named once, for the worker that reads them', async () => {
    const { text: html } = await draw();
    const kept = [...html.matchAll(/data-keep="([^"]+)"/g)].map(([, path]) => path);
    expect(kept).toEqual([
      '/portal/sync',
      '/portal/tasks/offline',
      `/checklists/${syncPageOf().seasons[0]?.id ?? ''}`,
      `/portal/money/${syncPageOf().teams[0]?.id ?? ''}/offline`,
    ]);
  });

  test('the worker’s two posts lead back to the page, and any other is refused', async () => {
    const post = (action: string) => draw({ form: { action } });
    for (const action of ['sync.send', 'sync.forget']) {
      expect((await post(action)).seeOther).toBe('/portal/sync');
    }
    const other = await post('sync.other');
    expect(other.seeOther).toBeUndefined();
    expect(other.status).toBe(400);
    expect(text(other.text)).toContain(translator('en')('sync.refused.form'));
  });
});
