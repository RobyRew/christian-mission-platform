// Rules of P2-10 (docs/hardening.md, "The rules their builders named") for the pages of the app: how a posted
// datetime-local is read, what the clone form refuses before the store is called, and who reaches the clone
// route and its tab. Every id is invented.
import { actorOf, PERSONAS, PLACES, TARGET_A } from '@platform/core/access/harness';
import { describe, expect, test } from 'vitest';

import { momentOf } from '../src/components/page-editor/actions.ts';
import { cloneInputOf } from '../src/components/season-editor/clone.ts';
import { FieldFaults } from '../src/components/staff/form.ts';
import { guard, type Loaders } from '../src/guard.ts';
import { sees } from '../src/panel/nav.ts';
import { ROUTES } from '../src/routes.ts';

describe('momentOf', () => {
  test('reads a posted datetime-local as UTC', () => {
    const at = momentOf('2031-06-15T09:30');
    expect(at?.toISOString()).toBe('2031-06-15T09:30:00.000Z');
  });

  test('refuses a day the calendar lacks and an hour 24, and reads the day before them', () => {
    expect(momentOf('2031-04-31T10:00')).toBeNull();
    expect(momentOf('2031-02-29T10:00')).toBeNull();
    expect(momentOf('2031-06-15T24:00')).toBeNull();
    expect(momentOf('2031-06-15')).toBeNull();
    // The controls: the last day of April, a leap day and the last hour of a day.
    expect(momentOf('2031-04-30T10:00')?.toISOString()).toBe('2031-04-30T10:00:00.000Z');
    expect(momentOf('2032-02-29T10:00')?.toISOString()).toBe('2032-02-29T10:00:00.000Z');
    expect(momentOf('2031-06-15T23:59')?.toISOString()).toBe('2031-06-15T23:59:00.000Z');
  });
});

function faultsOf(form: Record<string, string>): ReadonlyMap<string, string> | null {
  try {
    cloneInputOf(new URLSearchParams(form), 'source-id');
    return null;
  } catch (error) {
    if (error instanceof FieldFaults) return error.faults;
    throw error;
  }
}

const GOOD = { 'name.en': 'Example 2032', slug: 'example-2032', years: '1' };

describe('cloneInputOf', () => {
  test('refuses a blank English name, a malformed address and years outside 0 to 10', () => {
    expect(faultsOf({ ...GOOD, 'name.en': '   ' })?.get('name.en')).toBe('blank');
    expect(faultsOf({ ...GOOD, slug: 'Not An Address' })?.get('slug')).toBe('format');
    expect(faultsOf({ ...GOOD, slug: '' })?.get('slug')).toBe('blank');
    expect(faultsOf({ ...GOOD, years: '11' })?.get('years')).toBe('format');
    expect(faultsOf({ ...GOOD, years: '-1' })?.get('years')).toBe('format');
    expect(faultsOf({ ...GOOD, years: '1.5' })?.get('years')).toBe('format');
    expect(faultsOf({ ...GOOD, years: '' })?.get('years')).toBe('format');
  });

  test('reads a form with a name, an address and years in 0 to 10 into an input', () => {
    expect(faultsOf(GOOD)).toBeNull();
    expect(cloneInputOf(new URLSearchParams({ ...GOOD, years: '0' }), 's').years).toBe(0);
    expect(cloneInputOf(new URLSearchParams({ ...GOOD, years: '10' }), 's').years).toBe(10);
  });
});

function persona(name: string): (typeof PERSONAS)[number] {
  const found = PERSONAS.find((each) => each.name === name);
  if (found === undefined) throw new Error(`No persona named ${name}.`);
  return found;
}

function loadersOf(name: string): Loaders {
  const who = persona(name);
  const actor = actorOf(who);
  return {
    pass: () => Promise.resolve(undefined),
    session: () =>
      Promise.resolve({
        sub: `sub-${name}`,
        signedInAt: 0,
        handle: 'example',
        verifiedEmail: undefined,
      }),
    person: () => Promise.resolve(who.person),
    actor: () => Promise.resolve(actor === undefined ? undefined : { ...actor }),
    secondFactor: () => Promise.resolve(who.secondFactor),
  };
}

async function statusOf(name: string, method: string): Promise<number | 'pass'> {
  const outcome = await guard({
    entry: ROUTES['/admin/seasons/[season]/clone'],
    method,
    params: { season: PLACES.seasonA },
    url: new URL(`https://app.example.org/admin/seasons/${PLACES.seasonA}/clone`),
    origin: 'pass',
    loaders: loadersOf(name),
  });
  if (outcome.pass) return 'pass';
  return 'status' in outcome ? outcome.status : 302;
}

describe('the clone route and its tab', () => {
  const CLONE = '/admin/seasons/[season]/clone';

  test('answers a Coordinator of one season with 403 on GET and POST and a holder for the organisation with a pass', async () => {
    for (const method of ['GET', 'POST']) {
      expect(await statusOf('coordinator of season A', method)).toBe(403);
      expect(await statusOf('director', method)).toBe('pass');
    }
  });

  test('offers the tab to a holder for the organisation only', () => {
    const params = { season: TARGET_A.season ?? '' };
    const season = actorOf(persona('coordinator of season A'));
    const director = actorOf(persona('director'));
    if (season === undefined || director === undefined) throw new Error('no actor');
    expect(sees(season, CLONE, params)).toBe(false);
    expect(sees(director, CLONE, params)).toBe(true);
    // The control: the season's own page stays open to the Coordinator of the season.
    expect(sees(season, '/admin/seasons/[season]', params)).toBe(true);
  });
});
