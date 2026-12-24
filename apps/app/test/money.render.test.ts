// What the money pages draw for a leader (docs/slices/P3-01.md, P3-02.md and P3-04.md): the fields of an
// expense as real inputs, the marks of a receipt, the two ways to give its photograph, and a balance in
// words. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { translator } from '@platform/i18n';

import Ledger from '../src/components/finance/closing/Ledger.astro';
import OwnBalance from '../src/components/finance/closing/OwnBalance.astro';
import QueuePlace from '../src/components/finance/closing/QueuePlace.astro';
import ExpenseFields from '../src/components/finance/ExpenseFields.astro';
import Lines from '../src/components/finance/Lines.astro';
import { photoOf } from '../src/components/finance/receipts.ts';
import ReceiptStart from '../src/components/finance/ReceiptStart.astro';
import {
  amountField,
  captureForm,
  daysNow,
  doneText,
  expenseName,
  factsText,
  moneyLarge,
} from '../src/components/finance/words.ts';

const t = translator('en');
const FOOD = 'ca7e0000-0000-4000-8000-000000000001';
const FUEL = 'ca7e0000-0000-4000-8000-000000000002';
const category = (id: string, name: string) => ({
  id,
  key: null,
  name: { en: name },
  position: 1,
  archived: false,
  hidden: false,
  version: 1,
});

async function draw(
  component: Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToString']>[0],
  props: Record<string, unknown>,
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(component, {
    props: { locale: 'en', ...props },
    locals: { locale: 'en' } as unknown as App.Locals,
  });
}

/** The value of the radio button of `name` that is chosen. */
function chosen(markup: string, name: string): string | undefined {
  const inputs = markup.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`, 'g')) ?? [];
  const found = inputs.find((input) => /\schecked/.test(input));
  return found === undefined ? undefined : /value="([^"]*)"/.exec(found)?.[1];
}

const fields = (props: Record<string, unknown>) =>
  draw(ExpenseFields, {
    prefix: 'new',
    categories: [category(FOOD, 'Food'), category(FUEL, 'Transport and fuel')],
    values: {},
    faults: new Set(),
    ...props,
  });

describe('the fields of an expense', () => {
  test('an empty form has a currency, today, the advance and a fiscal receipt chosen, and no category', async () => {
    const markup = await fields({});
    expect(chosen(markup, 'currency')).toBe('MDL');
    expect(chosen(markup, 'spentOn')).toBe(daysNow().today);
    expect(chosen(markup, 'paidFrom')).toBe('advance');
    expect(chosen(markup, 'document')).toBe('fiscal_receipt');
    expect(chosen(markup, 'category')).toBeUndefined();
    expect(markup.match(/<input[^>]*name="category"[^>]*required/g)).toHaveLength(2);
  });

  test('a day of last month is "Another day" with its date; a page a device keeps asks the date alone', async () => {
    const other = await fields({ values: { spentOn: '2026-07-02' } });
    expect(chosen(other, 'spentOn')).toBe('other');
    expect(other).toMatch(/<input[^>]*name="spentOnOther"[^>]*value="2026-07-02"/);
    const kept = await fields({ plainDay: true });
    expect(kept).not.toContain('name="spentOnOther"');
    expect(kept).toMatch(/<input[^>]*name="spentOn"[^>]*type="date"/);
  });

  test('a refused post keeps the other day, and says what is wrong at the field', async () => {
    const markup = await fields({
      values: { spentOn: 'other', spentOnOther: '2026-07-02', document: 'none' },
      faults: new Set(['note']),
    });
    expect(chosen(markup, 'spentOn')).toBe('other');
    expect(chosen(markup, 'document')).toBe('none');
    expect(markup).toContain(t('finance.fault.note'));
    expect(markup).toContain(t('finance.hint.noDocument'));
  });

  test('a correcting entry keeps its currency and says its amount is a difference', async () => {
    const markup = await fields({ correction: 'EUR' });
    expect(markup).toMatch(/<input[^>]*type="hidden"[^>]*name="currency"[^>]*value="EUR"/);
    expect(markup).toContain(t('finance.hint.correction'));
  });

  test('a field a receipt filled carries its mark in words, and an unsure one asks to be checked', async () => {
    const { values, notes } = captureForm({
      fields: [
        { field: 'amount', value: '12.50', source: 'code', unsure: false },
        { field: 'merchant', value: 'Example Market', source: 'reader', unsure: true },
      ],
    });
    expect(values).toEqual({ amount: '12.50', merchant: 'Example Market' });
    const markup = await fields({ values, notes });
    expect(markup.split(t('finance.shot.filled'))).toHaveLength(2);
    expect(markup.split(t('finance.shot.check'))).toHaveLength(2);
  });
});

describe('the first step of a new expense', () => {
  test('posts a file or a code without a script, and leads to typing', async () => {
    const markup = await draw(ReceiptStart, { action: '/receipts', typeHref: '/new?typed=yes' });
    expect(markup).toMatch(/<form[^>]*action="\/receipts"[^>]*enctype="multipart\/form-data"/);
    expect(markup.match(/<input[^>]*name="photo"/g)).toHaveLength(2);
    expect(markup).toMatch(/<input[^>]*name="code"/);
    expect(markup).toMatch(/<button[^>]*type="submit"/);
    expect(markup).toContain('href="/new?typed=yes"');
  });

  test('says nothing of reading a code until the script knows the device can', async () => {
    const markup = await draw(ReceiptStart, { action: '/receipts', typeHref: '/new?typed=yes' });
    expect(markup).toMatch(/<span[^>]*\shidden[^>]*data-photo-reads/);
    expect(markup).toContain(t('finance.shot.text'));
    const link = (open: boolean) =>
      draw(ReceiptStart, { action: '/receipts', typeHref: '/new', linkOpen: open });
    expect(await link(true)).toMatch(/<details[^>]*\sopen/);
    expect(await link(false)).not.toMatch(/<details[^>]*\sopen/);
  });

  test('in the panel the team is asked, none chosen until the reader does', async () => {
    const teams = [
      { id: 'a', name: 'Example North' },
      { id: 'b', name: 'Example South' },
    ];
    const markup = await draw(ReceiptStart, { action: '/r', typeHref: '/n', teams, pot: true });
    expect(markup).toMatch(/<select[^>]*name="team"[^>]*required/);
    expect(markup).toMatch(/<option value="" selected/);
  });

  test('of two photographs of a post the first that holds a file is taken', () => {
    const form = new FormData();
    form.append('photo', new File([], ''));
    form.append('photo', new File(['x'], 'receipt.jpg'));
    expect(photoOf(form)?.name).toBe('receipt.jpg');
    const none = new FormData();
    none.append('photo', new File([], ''));
    expect(photoOf(none)).toBeUndefined();
  });
});

/** What a drawn part says, its tags taken out and its blanks folded. */
const said = (markup: string): string =>
  markup
    .replaceAll(/<[^>]*>/g, ' ')
    .replaceAll(/[\s\u00a0]+/g, ' ')
    .trim();

describe('a leader reads what they return or are owed in words', () => {
  const line = {
    currency: 'MDL',
    handed: 0,
    advance: 125_050,
    own: 0,
    other: 0,
    balance: -125_050,
  };
  const balance = (values: Record<string, unknown>) =>
    draw(OwnBalance, { balance: { currency: 'MDL', line, waiting: null, ...values } }).then(said);

  test('without a minus sign', async () => {
    const owed = await balance({ balance: -125_050 });
    expect(owed).toMatch(/^You are owed MDL 1,250\.50 /);
    expect(owed).not.toMatch(/[-−]/);
    expect(await balance({ balance: 5_000 })).toMatch(/^You return MDL 50\.00 /);
  });

  test('and while something waits only on the condition it has, with what is not counted yet', async () => {
    const both = await balance({ balance: 549_800, waiting: { cash: 800_000, expenses: 125_150 } });
    expect(both).toMatch(/^If confirmed and accepted, you return MDL 5,498\.00 /);
    expect(both).toContain('Handed, not yet confirmed MDL 8,000.00');
    expect(both).toContain('Spent, not yet accepted MDL 1,251.50');
    const cash = await balance({ balance: 674_950, waiting: { cash: 800_000, expenses: 0 } });
    expect(cash).toMatch(/^If confirmed, you return MDL 6,749\.50 /);
    expect(cash).not.toContain(t('finance.reconcile.notAccepted'));
    const spent = await balance({ balance: -250_200, waiting: { cash: 0, expenses: 125_150 } });
    expect(spent).toMatch(/^If accepted, you are owed MDL 2,502\.00 /);
    const other = await balance({ balance: -125_050, waiting: { cash: 0, expenses: 0 } });
    expect(other).toMatch(/^So far, you are owed MDL 1,250\.50 /);
  });
});

describe('a team’s ledger in the panel', () => {
  const line = {
    currency: 'MDL',
    handed: 0,
    advance: 125_050,
    own: 0,
    other: 0,
    balance: -125_050,
  };
  const ledger = (values: Record<string, unknown>) =>
    draw(Ledger, {
      ledger: {
        team: 'team',
        live: [line],
        pending: 0,
        waiting: [],
        reconciliation: null,
        ...values,
      },
      names: new Map(),
      caption: 'Cash and expenses',
    }).then(said);

  test('names who is owed only once nothing waits', async () => {
    expect(await ledger({})).toMatch(/Owed to the leader: MDL 1,250\.50 .*-MDL 1,250\.50/);

    const waits = await ledger({
      pending: 5,
      waiting: [{ currency: 'MDL', cash: 800_000, expenses: 125_150 }],
    });
    expect(waits).toContain('Handed, not yet confirmed: MDL 8,000.00');
    expect(waits).toContain('Spent, not yet accepted: MDL 1,251.50');
    expect(waits).toContain('If confirmed and accepted: MDL 5,498.00 to return');
    expect(waits).not.toMatch(/Owed to the leader|-MDL/);
  });

  test('has a line for a currency in which cash only waits', async () => {
    const waits = await ledger({
      live: [],
      pending: 1,
      waiting: [{ currency: 'EUR', cash: 10_000, expenses: 0 }],
    });
    expect(waits).toContain(
      'EUR Handed, not yet confirmed: €100.00 If confirmed: €100.00 to return',
    );
    expect(waits).not.toContain('No cash handed');
  });
});

test('the place in a queue stands between the ways to the one before it and the one after it', async () => {
  const nextHref = '/admin/money/review/second';
  const markup = await draw(QueuePlace, {
    place: { number: 1, total: 3, previousHref: '/admin/money/review/third' },
    nextHref,
    label: 'Review queue',
  });
  expect(markup).toMatch(/<nav[^>]*aria-label="Review queue"/);
  expect(said(markup)).toBe('Previous 1 of 3 Next');
  expect([...markup.matchAll(/href="([^"]*)"/g)].map((found) => found[1])).toEqual([
    '/admin/money/review/third',
    nextHref,
  ]);
  // One that has left the queue has no place in it, and only the way onwards.
  const left = await draw(QueuePlace, { nextHref, label: 'Review queue' });
  expect(said(left)).toBe('Next');
  expect(left).toContain(`href="${nextHref}"`);
});

describe('the lines and the words around an expense', () => {
  const lines = (props: Record<string, unknown>) =>
    draw(Lines, { url: new URL('https://app.example.org/portal/money'), ...props });
  const refusal = {
    kind: 'refused',
    code: 'invalid',
    fields: ['note', 'spentOn'],
    status: 422,
  };

  test('a refused form names its fields as links to where it asks them', async () => {
    const linked = await lines({ refusal, form: 'new' });
    expect(linked).toMatch(/<a href="#new-note"[^>]*>/);
    expect(linked).toMatch(/<a href="#new-day"[^>]*>/);
    const plain = await lines({ refusal });
    expect(plain).toContain(t('finance.field.note'));
    expect(plain).not.toContain('<a ');
    const form = await fields({ faults: new Set(['note', 'spentOn']) });
    expect(form).toContain('id="new-note"');
    expect(form).toContain('id="new-day"');
  });

  test('a decision names the expense it was about', () => {
    const said = doneText(t, 'review.queried', 'Example Market');
    expect(said).toBe(t('finance.done.reviewQueriedOf', { expense: 'Example Market' }));
    expect(doneText(t, 'review.queried')).toBe(t('finance.done.reviewQueried'));
    expect(doneText(t, 'expense.submit', 'Example Market')).toBe(t('finance.done.submit'));
  });

  test('an expense without a shop is called by its category', () => {
    const categories = [category(FUEL, 'Transport and fuel')];
    const name = (merchant: string | null, id: string) =>
      expenseName(t, 'en', categories, { merchant, category: id });
    expect(name('Example Market', FUEL)).toBe('Example Market');
    expect(name(null, FUEL)).toBe('Transport and fuel');
    expect(name(null, FOOD)).toBe(t('finance.expense.noMerchant'));
  });

  test('an amount has the decimal mark of the language, and a dot never starts a line', () => {
    expect(amountField('ro', '1250.50')).toBe('1250,50');
    expect(amountField('en', '1250.50')).toBe('1250.50');
    expect(amountField('es', '12.345')).toBe('12.345');
    const correction = { amountMinor: -5_050, currency: 'MDL' } as const;
    expect(moneyLarge('en', correction)).toBe('-\u2060MDL 50.50');
    expect(moneyLarge('ro', correction)).toBe('-\u206050,50 MDL');
    expect(factsText(['a', undefined, 'b'])).toBe('a\u00a0· b');
  });
});
