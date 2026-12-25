// docs/slices/P1-19.md: the application on one page, drawn with the container API from invented data: the
// words of the page, the real inputs under every control, the faults, the code, what is edited, the page after
// sending and coming back. The script's own parts are in one-script.test.ts.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { LOCALES, type Locale, translator } from '@platform/i18n';

import StatusView from '../src/components/application/StatusView.astro';
import Applications from '../src/components/apply/one/Applications.astro';
import OneForm from '../src/components/apply/one/OneForm.astro';
import Sent from '../src/components/apply/one/Sent.astro';
import type { EnterDrawn, OnePage } from '../src/components/apply/one.ts';
import CodePage from '../src/components/door/CodePage.astro';
import { DOOR_PATH } from '../src/components/door/paths.ts';
import { loadSettings } from '../src/settings.ts';

import {
  all,
  besideField,
  type Element,
  entriesOf,
  type Form,
  formsOf,
  named,
  parse,
  ticked,
  valueIn,
  wordsOf,
} from './support/apply-page.ts';
import { onePage, QUESTIONS_OF_EVERY_KIND } from './support/one-page.ts';

const SETTINGS = loadSettings({
  APP_ORIGIN: 'https://app.example.org',
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  ORG_NAME: 'Example Mission',
});

type Component = Parameters<AstroContainer['renderToString']>[0];

async function draw(
  component: Component,
  props: Record<string, unknown>,
  address = '/apply/example-2027',
): Promise<Element> {
  const container = await AstroContainer.create();
  const markup = await container.renderToString(component, {
    props,
    request: new Request(new URL(address, 'https://app.example.org')),
    locals: { settings: SETTINGS } as unknown as App.Locals,
  });
  return parse(markup);
}

async function drawForm(
  more: Partial<OnePage> = {},
  locale: Locale = 'en',
): Promise<{ page: Element; form: Form }> {
  const page = await draw(OneForm, { page: onePage(locale, more), t: translator(locale) });
  const [form] = formsOf(page);
  if (form === undefined) throw new Error('The page draws no form');
  return { page, form };
}

const has = (element: Element, name: string): boolean => element.attributes.has(name);
const get = (element: Element, name: string): string => element.attributes.get(name) ?? '';
const withId = (page: Element, id: string): Element | undefined =>
  all(page, (each) => get(each, 'id') === id)[0];

/** What a test needs to be in the page. */
function there<T>(found: T | undefined): T {
  if (found === undefined) throw new Error('The page lacks what the test reads');
  return found;
}

/** Whether an element is out of the page as it opens, by its own attribute or by one around it. */
function isAway(element: Element): boolean {
  for (let each: Element | undefined = element; each !== undefined; each = each.parent) {
    const classes = get(each, 'class').split(' ');
    if (has(each, 'hidden') || has(each, 'data-closed')) return true;
    // The strip and the card of the season say the same: the sheet draws one of them.
    if (classes.some((name) => /^one-(?:sr|opened|unscripted|strip)$/.test(name))) return true;
    const { parent } = each;
    if (parent?.tag === 'details' && !has(parent, 'open') && each.tag !== 'summary') return true;
  }
  return false;
}

describe('the words of the page before anything is opened', () => {
  /** What is no sentence of the page: the options, and the labels of the fields. */
  const aside = (each: Element): boolean =>
    ['option', 'legend', 'label', 'script'].includes(each.tag) ||
    /\bone-(?:label|choice|code-shown)\b/.test(get(each, 'class'));
  const words = (element: Element): string[] =>
    element.children.flatMap((child) => {
      if (typeof child === 'string') {
        return isAway(element) ? [] : child.split(/\s+/).filter((word) => /[\p{L}\d]/u.test(word));
      }
      return aside(child) ? [] : words(child);
    });

  test.each(LOCALES)('%s: at most 150, options and labels not counted', async (locale) => {
    const { page } = await drawForm({}, locale);
    const count = words(page).length;
    expect(count).toBeGreaterThan(30);
    expect(count).toBeLessThanOrEqual(150);
  });

  test.each(LOCALES)('%s: at most ten fields have help, and none of it is open', async (locale) => {
    const { page } = await drawForm({}, locale);
    const buttons = all(page, (each) => has(each, 'data-info'));
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.length).toBeLessThanOrEqual(10);
    for (const button of buttons) {
      expect(button.tag).toBe('button');
      expect(get(button, 'type')).toBe('button');
      expect(get(button, 'aria-expanded')).toBe('false');
      expect(get(button, 'aria-label').length).toBeGreaterThan(5);
      const panel = withId(page, get(button, 'aria-controls'));
      expect(panel, get(button, 'aria-controls')).toBeDefined();
      expect(panel !== undefined && has(panel, 'data-closed')).toBe(true);
    }
  });

  test('a label is one to five words, but the questions and what is agreed to', async () => {
    for (const locale of LOCALES) {
      const { page } = await drawForm({}, locale);
      const labels = all(page, (each) => has(each, 'data-field')).filter(
        (each) => !/^(?:medical\.hasNeeds|consents\.)/.test(get(each, 'data-field')),
      );
      expect(labels.length).toBeGreaterThan(20);
      for (const field of labels) {
        // The group a field is of stands before its own label.
        const label = get(field, 'data-label').split(': ').at(-1) ?? '';
        expect(label.split(/\s+/).length, `${locale}: ${label}`).toBeLessThanOrEqual(5);
      }
    }
  });
});

describe('real inputs under every control', () => {
  test('every field has a name a screen reader says, and its fault described', async () => {
    const { page, form } = await drawForm({ minor: true });
    const typed = form.controls.filter(
      ({ type }) => !['hidden', 'submit', 'button', 'radio', 'checkbox'].includes(type),
    );
    expect(typed.length).toBeGreaterThan(20);
    for (const { element, name } of typed) {
      const id = get(element, 'id');
      const inside = ((): boolean => {
        for (let each = element.parent; each !== undefined; each = each.parent) {
          if (each.tag === 'label') return true;
        }
        return false;
      })();
      const labelled =
        inside ||
        has(element, 'aria-label') ||
        all(page, (each) => each.tag === 'label' && get(each, 'for') === id).length === 1;
      expect(labelled, name).toBe(true);
      for (const described of get(element, 'aria-describedby').split(' ').filter(Boolean)) {
        expect(withId(page, described), `${name}: ${described}`).toBeDefined();
      }
    }
  });

  test('a chip is a label over a checkbox or a radio, in a fieldset named by its legend', async () => {
    const { page, form } = await drawForm();
    for (const [name, type] of [
      ['languages', 'checkbox'],
      ['helpDuring', 'checkbox'],
      ['experienceKinds', 'checkbox'],
      ['tshirtSize', 'radio'],
      ['tshirtFit', 'radio'],
      ['emergency.relationship', 'radio'],
      ['medical.hasNeeds', 'radio'],
      ['hasDependents', 'radio'],
      ['tripsBefore', 'radio'],
      ['consents.photo', 'radio'],
    ] as const) {
      const controls = named(form, name);
      expect(controls.length, name).toBeGreaterThan(1);
      let group: Element | undefined;
      for (const control of controls) {
        expect(control.type, name).toBe(type);
        expect(control.element.parent?.tag, name).toBe('label');
        group = control.element.parent;
        while (group !== undefined && group.tag !== 'fieldset') group = group.parent;
      }
      const legend = withId(page, get(there(group), 'aria-labelledby'));
      expect(legend?.parent?.tag, name).toBe('legend');
    }
    // Nothing is chosen for the person: a photograph and the news least of all.
    expect(ticked(form, 'consents.photo')).toEqual([]);
    expect(ticked(form, 'consents.newsletter')).toEqual([]);
  });

  test('the fields a browser fills by itself carry their tokens, and another person’s carry none', async () => {
    const { form } = await drawForm({ minor: true });
    const token = (name: string): string | undefined =>
      named(form, name)[0]?.element.attributes.get('autocomplete');
    expect(
      Object.fromEntries(
        [
          'givenName',
          'familyName',
          'email',
          'phone',
          'birthDate.day',
          'birthDate.month',
          'birthDate.year',
          'country',
          'city',
        ].map((name) => [name, token(name)]),
      ),
    ).toEqual({
      givenName: 'given-name',
      familyName: 'family-name',
      email: 'email',
      phone: 'tel',
      'birthDate.day': 'bday-day',
      'birthDate.month': 'bday-month',
      'birthDate.year': 'bday-year',
      country: 'country',
      city: 'address-level2',
    });
    for (const name of ['pastor.name', 'pastor.reach', 'guardian.reach', 'emergency.phone']) {
      expect(token(name), name).toBe('off');
    }
  });

  test('every pair of yes and no is drawn No first', async () => {
    const { form } = await drawForm();
    for (const name of ['medical.hasNeeds', 'hasDependents', 'consents.photo']) {
      expect(
        named(form, name).map(({ value }) => value),
        name,
      ).toEqual(['no', 'yes']);
    }
  });

  test('a phone opens on the code of the language, where that names a country', async () => {
    const chosen = async (locale: Locale, values?: OnePage['values']): Promise<string> => {
      const { form } = await drawForm(values === undefined ? {} : { values }, locale);
      return valueIn(form, 'phoneCountry') ?? '';
    };
    expect(await chosen('ro')).toBe('RO');
    expect(await chosen('es')).toBe('ES');
    expect(await chosen('en')).toBe('');
    // What was posted stands, an empty choice too.
    expect(await chosen('ro', new Map([['phoneCountry', ['']]]))).toBe('');
    expect(await chosen('ro', new Map([['phoneCountry', ['DE']]]))).toBe('DE');
  });

  test('the sizes of a child name the ages they are for', async () => {
    const { form } = await drawForm();
    const sizes = named(form, 'dependents.0.tshirtSize').map(({ value, element }) => [
      value,
      get(there(element.parent), 'data-from'),
      get(there(element.parent), 'data-to'),
    ]);
    expect(sizes.filter(([, from]) => from === '2').map(([value]) => value)).toEqual([
      '2-4',
      '5-6',
      '7-8',
      '9-11',
      '12-14',
    ]);
    expect(sizes.filter(([, from, to]) => from === '15' && to === '17')).toHaveLength(7);
  });

  test('an age is a number with a button on either side of it', async () => {
    const { form } = await drawForm();
    const [age] = named(form, 'dependents.0.age');
    expect(age?.type).toBe('number');
    const buttons = all(there(age?.element.parent), (each) => each.tag === 'button');
    expect(buttons.map((each) => get(each, 'data-step'))).toEqual(['-1', '1']);
    for (const each of buttons) {
      expect(get(each, 'type')).toBe('button');
      expect(get(each, 'aria-label')).not.toBe('');
    }
  });
});

describe('what applies to someone alone', () => {
  test('the guardian’s fields are out of the page and of the post until the person is a minor', async () => {
    const adult = await drawForm();
    const section = there(withId(adult.page, 'section-guardian'));
    expect(has(section, 'hidden')).toBe(true);
    expect(all(section, (each) => each.tag === 'fieldset' && has(each, 'disabled'))).toHaveLength(
      1,
    );

    const minor = await drawForm({ minor: true });
    const shown = there(withId(minor.page, 'section-guardian'));
    expect(has(shown, 'hidden')).toBe(false);
    expect(all(shown, (each) => has(each, 'disabled'))).toEqual([]);
  });

  test('a filled child stands open, and the next is offered by its own summary', async () => {
    const { page } = await drawForm({
      values: new Map([
        ['hasDependents', ['yes']],
        ['dependents.1.name', ['Ema Example']],
      ]),
    });
    const rows = all(page, (each) => has(each, 'data-child'));
    expect(rows).toHaveLength(6);
    expect(rows.slice(1).map((row) => has(row, 'open'))).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  test('a sealed group that was given is one line and its empty fields', async () => {
    const { page, form } = await drawForm({
      who: 'pass',
      asksCode: false,
      email: { value: 'ana@example.org', fixed: true },
      editing: { version: 3, path: '/apply/example-2027' },
      given: { pastor: true, guardian: false },
    });
    const t = translator('en');
    const given = all(page, (each) => get(each, 'class') === 'one-given');
    expect(given).toHaveLength(1);
    expect(has(there(given[0]), 'open')).toBe(false);
    expect(wordsOf(there(given[0]))).toContain(t('applyOne.given'));
    expect(valueIn(form, 'pastor.name')).toBe('');
    // The address is drawn and not asked, and the edit carries the version it was drawn from.
    expect(named(form, 'email')).toEqual([]);
    expect(wordsOf(page)).toContain('ana@example.org');
    expect(valueIn(form, 'expected')).toBe('3');
    expect(named(form, 'code')).toEqual([]);
  });
});

describe('a refusal', () => {
  test('is a list of links that takes the focus, and stands beside each field', async () => {
    const { page, form } = await drawForm({
      minor: true,
      errors: [
        { field: 'email', code: 'not_an_email' },
        { field: 'birthDate', code: 'not_a_date' },
        { field: 'phoneCountry', code: 'required' },
        { field: 'pastor.reach', code: 'required' },
        { field: 'dependents', code: 'too_few' },
        { field: 'dependents.1.age', code: 'required' },
        { field: 'consents.privacy', code: 'required' },
        { field: 'serveWith', code: 'markup' },
      ],
      values: new Map([['givenName', ['<b>Ana</b>']]]),
    });
    const t = translator('en');
    const summary = there(all(page, (each) => has(each, 'data-summary'))[0]);
    expect(has(summary, 'hidden')).toBe(false);
    expect(all(summary, (each) => has(each, 'autofocus'))).toHaveLength(1);
    const links = all(summary, (each) => each.tag === 'a');
    expect(links).toHaveLength(8);
    for (const link of links) {
      const target = withId(page, get(link, 'href').slice(1));
      expect(['input', 'select', 'textarea'], get(link, 'href')).toContain(target?.tag);
      expect(get(there(target), 'aria-invalid')).toBe('true');
      expect(wordsOf(link)).not.toBe('');
    }
    expect(besideField(page, form, 'email')).toContain(t('apply.error.not_an_email'));
    expect(besideField(page, form, 'birthDate.year')).toContain(t('applyOne.fault.date'));
    expect(besideField(page, form, 'phone')).toContain(t('applyOne.fault.code'));
    expect(besideField(page, form, 'hasDependents')).toContain(t('applyOne.fault.children'));
    expect(besideField(page, form, 'consents.privacy')).toContain(t('applyOne.fault.tick'));
    // A fault inside a part that is closed opens it.
    const row = there(all(page, (each) => get(each, 'data-child') === '2')[0]);
    expect(all(page, (each) => /\bone-more\b/.test(get(each, 'class')))[0]).toSatisfy(
      (more: Element) => has(more, 'open'),
    );
    expect(get(there(row.parent?.parent?.parent), 'class')).toContain('one-held');
    // What was typed is drawn as text.
    expect(valueIn(form, 'givenName')).toBe('<b>Ana</b>');
    expect(all(page, (each) => each.tag === 'b')).toEqual([]);
  });

  test('every notice has its sentence, in every language', async () => {
    for (const locale of LOCALES) {
      for (const notice of ['foreign', 'limit', 'held', 'not-editable', 'failed'] as const) {
        const { page } = await drawForm({ notice }, locale);
        const [alert] = all(page, (each) => has(each, 'data-notice'));
        expect(wordsOf(there(alert))).toContain(translator(locale)(`applyOne.notice.${notice}`));
        expect(has(there(alert), 'autofocus')).toBe(true);
      }
    }
  });
});

// docs/slices/P1-22.md, P-297: what the season promises, once each, and the refusal of a birth date.
describe('what the season promises', () => {
  const PROMISED = {
    ...onePage('en').season,
    statedAge: 16,
    answersOn: '2027-06-10',
    contributionDueOn: '2027-06-30',
    travelDueOn: '2027-07-01',
  };

  test.each(LOCALES)('%s: the card beside the form says each once', async (locale) => {
    const { page } = await drawForm({ season: PROMISED }, locale);
    const t = translator(locale);
    // The card and the strip of a phone say the same; the sheet draws one of them.
    const [facts] = all(page, (each) => get(each, 'class') === 'one-season-body');
    const said = wordsOf(there(facts)).replace(/\s+/g, ' ');
    const days = { en: '10 June 2027', ro: '10 iunie 2027', es: '10 de junio de 2027' };
    for (const text of [
      t('home.facts.who'),
      t('applyOne.season.answer'),
      t('applyOne.season.travel'),
      days[locale],
    ]) {
      expect(said.split(text).length - 1, text).toBe(1);
    }
    expect(said).toContain(
      { en: 'From 16 years', ro: 'De la 16 ani', es: 'A partir de 16 años' }[locale],
    );
    // The contribution's day stands with its amount.
    expect(said).toMatch(/€120.{1,40}30/);
  });

  test('a season that promises nothing draws none of it', async () => {
    const { page } = await drawForm();
    const t = translator('en');
    const said = wordsOf(page);
    for (const text of [
      t('home.facts.who'),
      t('applyOne.season.answer'),
      t('applyOne.season.travel'),
    ]) {
      expect(said).not.toContain(text);
    }
  });

  test('a contribution’s day is said for a season whose amounts are not set', async () => {
    const { page } = await drawForm({ season: { ...PROMISED, costs: [] } });
    expect(wordsOf(page)).toContain('30 June 2027');
  });

  test('a birth date the season does not take is refused with the stated age and no other word of it', async () => {
    const sentence = {
      en: 'This mission is for people of 16 years and over.',
      ro: 'Misiunea este pentru cei de la 16 ani în sus.',
      es: 'Esta misión es para personas de 16 años en adelante.',
    };
    for (const locale of LOCALES) {
      const { page, form } = await drawForm(
        { season: PROMISED, errors: [{ field: 'birthDate', code: 'too_young' }] },
        locale,
      );
      const plain = (text: string): string => text.replace(/\s+/g, ' ');
      expect(plain(besideField(page, form, 'birthDate.year')), locale).toContain(sentence[locale]);
      // Nothing is missing, so the sentence heads the summary too, over the one link to the field.
      const summary = there(all(page, (each) => has(each, 'data-summary'))[0]);
      const heading = all(summary, (each) => each.tag === 'h2').map(wordsOf);
      expect(heading.map(plain), locale).toEqual([sentence[locale]]);
      expect(all(summary, (each) => each.tag === 'a')).toHaveLength(1);
      // The script says the same sentence, and drops what the device kept.
      const drawn = there(all(page, (each) => has(each, 'data-one-form'))[0]);
      const words = JSON.parse(get(drawn, 'data-words')) as { faults: Record<string, string> };
      expect(plain(words.faults['apply.error.too_young'] ?? ''), locale).toBe(sentence[locale]);
      expect(has(drawn, 'data-refused')).toBe(true);
    }
  });

  test('a form nobody was refused in says nothing to the script, and a minor of the stated age meets no remark', async () => {
    const { page } = await drawForm({ season: PROMISED, minor: true });
    const drawn = there(all(page, (each) => has(each, 'data-one-form'))[0]);
    expect(has(drawn, 'data-refused')).toBe(false);
    expect(wordsOf(page)).not.toMatch(/below|and over/i);
  });

  test('the page after sending says the day of the answer in the line of the answer', async () => {
    const page = await draw(Sent, {
      t: translator('en'),
      name: 'Ana',
      season: 'Example Camp 2027',
      answersBy: '10 June 2027',
      guardian: false,
      calendar: undefined,
      href: '/apply/example-2027',
      account: { state: 'none' },
      token: 'example-token',
      leaves: false,
    });
    const lines = all(page, (each) => each.tag === 'li').map(wordsOf);
    expect(lines.at(-1)).toBe('We email you our answer by 10 June 2027.');
    expect(lines).not.toContain(translator('en')('applyOne.sent.answer'));
  });
});

describe('the code', () => {
  test('is one field of six digits, posted with the answers it stands above', async () => {
    const { page, form } = await drawForm({
      email: { value: 'ana@example.org', fixed: false },
      values: new Map([['givenName', ['Ana']]]),
      code: { email: 'ana@example.org', minutes: 15, again: 30, fault: 'wrong' },
    });
    const [code] = named(form, 'code');
    expect(code?.disabled).toBe(false);
    expect(get(there(code?.element), 'autocomplete')).toBe('one-time-code');
    expect(get(there(code?.element), 'inputmode')).toBe('numeric');
    expect(besideField(page, form, 'code')).toContain('ana@example.org');
    expect(besideField(page, form, 'code')).toContain(translator('en')('applyOne.code.wrong'));
    const posted = entriesOf(form, 'send', { code: '123456' });
    expect(posted).toContainEqual(['givenName', 'Ana']);
    expect(posted).toContainEqual(['email', 'ana@example.org']);
    expect(named(form, 'action').map(({ value }) => value)).toEqual(['send', 'code-again']);
  });

  test('is out of the page and of the post before one went out', async () => {
    const { page, form } = await drawForm();
    expect(named(form, 'code')[0]?.disabled).toBe(true);
    const [box] = all(page, (each) => has(each, 'data-codebox'));
    expect(has(there(box), 'hidden')).toBe(true);
    // The first button of the form, which the return key presses, sends as the last one does.
    expect(named(form, 'action')[0]?.value).toBe('send');
  });
});

describe('the season’s own questions', () => {
  test('are drawn by their kinds, a sensitive one named for the script, a label as text', async () => {
    const { page, form } = await drawForm({
      questions: {
        definition: QUESTIONS_OF_EVERY_KIND,
        answers: { play: ['piano'], swim: true },
        files: { letter: { name: 'example.pdf', href: '/apply/example-2027/file/example' } },
      },
      errors: [{ field: 'q.swim', code: 'required' }],
    });
    expect(ticked(form, 'q.play')).toEqual(['piano']);
    expect(ticked(form, 'q.swim')).toEqual(['yes']);
    expect(named(form, 'q.cook')).toHaveLength(5);
    expect(named(form, 'q.letter.file')[0]?.type).toBe('file');
    expect(wordsOf(page)).toContain('Piano <b>');
    const [questions] = all(page, (each) => has(each, 'data-questions'));
    expect(get(there(questions), 'data-sealed')).toBe('q.sleep');
    expect(besideField(page, form, 'q.swim')).not.toBe('');
    expect(all(page, (each) => each.tag === 'a').map((each) => get(each, 'href'))).toContain(
      '/apply/example-2027/file/example',
    );
  });
});

describe('after sending, and coming back', () => {
  test('the page after sending says what happens next in three lines and offers the account', async () => {
    const page = await draw(Sent, {
      t: translator('en'),
      name: 'Ana',
      season: 'Example Camp 2027',
      guardian: true,
      calendar: '/apply/example-2027/dates.ics',
      href: '/apply/example-2027',
      account: { state: 'open', href: '/auth/sign-in' },
      token: 'example-token',
      leaves: true,
    });
    const t = translator('en');
    // In the order it happens: the answers may be changed until the answer comes.
    expect(all(page, (each) => each.tag === 'li').map(wordsOf)).toEqual([
      t('applyOne.sent.guardian'),
      t('applyOne.sent.edit'),
      t('applyOne.sent.answer'),
    ]);
    const links = all(page, (each) => each.tag === 'a').map((each) => get(each, 'href'));
    // Its page has the name the emails and the site give the way back.
    expect(wordsOf(there(all(page, (each) => each.tag === 'a')[0]))).toBe(
      t('applicationPage.title'),
    );
    expect(links).toEqual([
      '/apply/example-2027',
      '/apply/example-2027/dates.ics',
      '/auth/sign-in',
    ]);
    expect(formsOf(page).flatMap((form) => named(form, 'action'))).toMatchObject([
      { value: 'leave-device' },
    ]);
    const [title] = all(page, (each) => each.tag === 'h1');
    expect(has(there(title), 'autofocus')).toBe(true);
  });

  const enter = (more: Partial<Extract<EnterDrawn, { view: 'enter' }>>): Promise<Element> =>
    draw(CodePage, {
      drawn: {
        view: 'enter',
        locale: 'en',
        status: 200,
        email: '',
        code: undefined,
        errors: [],
        notice: undefined,
        token: 'example-token',
        botCheck: undefined,
        ...more,
      },
    });

  test('coming back asks for the address, then for its code', async () => {
    const [first] = formsOf(await enter({}));
    expect(named(there(first), 'email')[0]?.type).toBe('email');
    expect(named(there(first), 'action')[0]?.value).toBe('code');
    expect(named(there(first), 'code')[0]?.disabled).toBe(true);

    const [second] = formsOf(
      await enter({ email: 'ana@example.org', code: { minutes: 15, again: 30, fault: undefined } }),
    );
    expect(valueIn(there(second), 'email')).toBe('ana@example.org');
    expect(named(there(second), 'action').map(({ value }) => value)).toEqual(['enter', 'code']);
    expect(named(there(second), 'code')[0]?.disabled).toBe(false);
  });

  // docs/slices/P1-12.md, ruling 50: the way back keeps the season it was asked for, under one name.
  test('the form leads to the application of its season, and another address is asked for in the same place', async () => {
    const t = translator('ro');
    const form = await draw(
      OneForm,
      { page: onePage('ro'), t },
      '/apply/example-2027?lang=ro&ref=example',
    );
    const back = all(form, (each) => each.tag === 'a').filter((each) =>
      wordsOf(each).includes(t('applyOne.enter.title')),
    );
    expect(back.map((each) => get(each, 'href'))).toEqual([
      '/applications?season=example-2027&lang=ro',
    ]);

    const asked = await draw(
      CodePage,
      {
        drawn: {
          view: 'enter',
          locale: 'ro',
          status: 200,
          email: 'ana@example.org',
          code: { minutes: 15, again: 30, fault: undefined },
          errors: [],
          notice: undefined,
          token: 'example-token',
          botCheck: undefined,
        },
      },
      '/applications?season=example-2027&lang=ro',
    );
    const another = all(asked, (each) => has(each, 'data-code-change'));
    expect(another.map((each) => get(each, 'href'))).toEqual([
      '/applications?season=example-2027&lang=ro',
    ]);
  });

  test('the page of an application leads to the list of several, else to the portal of who has one', async () => {
    const t = translator('en');
    const way = async (several: boolean, signedIn: boolean): Promise<string[]> => {
      const url = new URL('https://app.example.org/apply/example-2027');
      const page = await draw(StatusView, {
        context: {
          request: {
            locale: 'en',
            t,
            session: signedIn ? { sub: 'example-account', handle: 'ana.example' } : undefined,
            pass: signedIn ? undefined : 'example-person',
            email: 'ana@example.org',
          },
          services: {
            secrets: { form: Buffer.alloc(32, 1) },
          },
          season: {
            id: '5e0a7c31-94b2-4d0e-8f61-7a2b9c4d5e61',
            slug: 'example-2027',
            name: { en: 'Example Camp 2027' },
            place: null,
            state: 'registration_open',
            timeZone: 'UTC',
            registrationOpensOn: null,
            registrationClosesOn: null,
            trainingDay: null,
            startsOn: null,
            endsOn: null,
            evaluationDay: null,
            answersOn: null,
            contributionDueOn: null,
            travelDueOn: null,
            statedAge: null,
            accepts: true,
          },
          url,
        },
        page: {
          several,
          steps: [],
          definition: { questions: [] },
          own: {
            id: '1b7e2f90-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
            season: '5e0a7c31-94b2-4d0e-8f61-7a2b9c4d5e61',
            status: 'submitted',
            version: 3,
            step: null,
            minor: false,
            core: {},
            extra: {},
            dependents: [],
            parts: { pastor: null, guardian: null },
            submittedAt: '2027-02-01T10:00:00.000Z',
            medical: null,
            sensitive: {},
            guardian: {
              request: null,
              canAsk: false,
              limit: null,
              consentGiven: false,
              refused: false,
            },
          },
        },
        account: { state: 'none' },
      });
      return all(page, (each) => each.tag === 'a')
        .map((each) => get(each, 'href'))
        .filter((href) => href.startsWith('/applications') || href === DOOR_PATH);
    };
    // By name: the bare address leads somebody signed in to Today (src/door.ts, `startInstead`).
    expect(await way(true, true)).toEqual(['/applications?list=all']);
    expect(await way(false, true)).toEqual([DOOR_PATH]);
    expect(await way(true, false)).toEqual(['/applications?list=all']);
    expect(await way(false, false)).toEqual([]);
  });

  test('the list leads to each application, ties an account and leaves the device', async () => {
    const page = await draw(Applications, {
      t: translator('en'),
      drawn: {
        view: 'list',
        locale: 'en',
        status: 200,
        applications: [
          { season: 'Example Camp 2027', status: 'submitted', path: '/apply/example-2027' },
        ],
        pass: true,
        elsewhere: false,
        account: { state: 'tie', handle: 'ana.example' },
        refusedTie: false,
        token: 'example-token',
      },
    });
    expect(all(page, (each) => each.tag === 'a').map((each) => get(each, 'href'))).toEqual([
      '/apply/example-2027',
    ]);
    const forms = formsOf(page);
    expect(forms.flatMap((form) => named(form, 'action')).map(({ value }) => value)).toEqual([
      'tie-account',
      'leave-device',
    ]);
    for (const form of forms) expect(valueIn(form, 'token')).toBe('example-token');
    expect(wordsOf(page)).toContain('@ana.example');
  });

  test('beside a pass someone signed in without an application is offered the tie, and not told they have none', async () => {
    const t = translator('en');
    const page = await draw(Applications, {
      t,
      drawn: {
        view: 'list',
        locale: 'en',
        status: 200,
        applications: [],
        pass: true,
        elsewhere: false,
        account: { state: 'tie', handle: 'ana.example' },
        refusedTie: false,
        token: 'example-token',
      },
    });
    const [first] = all(page, (each) => each.tag === 'section');
    expect(wordsOf(there(first))).toContain(t('applyOne.account.tieText'));
    expect(wordsOf(page)).not.toContain(t('applicationPage.own.empty'));
  });

  test('someone signed in with another address than the one they applied with reads how to reach it', async () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const said = async (elsewhere: boolean): Promise<string> =>
        wordsOf(
          await draw(Applications, {
            t,
            drawn: {
              view: 'list',
              locale,
              status: 200,
              applications: [],
              pass: false,
              elsewhere,
              account: { state: 'none' },
              refusedTie: false,
              token: 'example-token',
            },
          }),
        );
      expect(await said(true)).toContain(t('applicationPage.own.elsewhere'));
      expect(await said(false)).not.toContain(t('applicationPage.own.elsewhere'));
    }
  });
});
