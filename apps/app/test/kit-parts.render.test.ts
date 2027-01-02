// The parts every screen shares (docs/slices/P1-22.md, 3.1 and 3.15; docs/panel.md, "A record and its decision"):
// the dated line, the tick, the field for a file, the drawing of a place, the row of a person, the list beside a
// record, the strip of a decision and the line of what was done. Drawn with the container API: what their markup
// says to a reader, by eye and by ear. Every name is invented.
import { readFileSync } from 'node:fs';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, test } from 'vitest';

import { LOCALES, translator } from '@platform/i18n';
import DatedLine from '@platform/ui/components/DatedLine.astro';
import FileField from '@platform/ui/components/FileField.astro';
import LineMark from '@platform/ui/components/LineMark.astro';
import LineStep from '@platform/ui/components/LineStep.astro';
import PlaceIcon from '@platform/ui/components/PlaceIcon.astro';
import Tick from '@platform/ui/components/Tick.astro';
import { PLACES } from '@platform/ui/places';

import Beside from '../src/components/panel/Beside.astro';
import DoneLine from '../src/components/panel/DoneLine.astro';
import PersonList from '../src/components/panel/PersonList.astro';
import PersonRow from '../src/components/panel/PersonRow.astro';
import PickBar from '../src/components/panel/PickBar.astro';
import { DONE_LINE, RECORD_HEADING } from '../src/components/panel/record.ts';
import Strip from '../src/components/panel/Strip.astro';

const t = translator('en');

async function draw(
  component: Parameters<Awaited<ReturnType<typeof AstroContainer.create>>['renderToString']>[0],
  props: Record<string, unknown>,
  slots: Record<string, string> = {},
): Promise<string> {
  const container = await AstroContainer.create();
  const markup = await container.renderToString(component, {
    props,
    slots,
    locals: { locale: 'en' } as unknown as App.Locals,
  });
  // Development's own marks are not the page's.
  return markup.replace(/ data-astro-[\w-]+(?:="[^"]*")?/g, '');
}

/** What a screen reader says of the markup, in the order it stands: no hidden drawing, no tag. */
function said(markup: string): string {
  return (
    markup
      .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
      .replace(/<svg\b[\s\S]*?<\/svg>/g, ' ')
      .replace(/<span class="mp-step-rail" aria-hidden="true">[\s\S]*?<\/span>\s*<div/g, '<div')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      // A tag was taken out as a space: the words of two elements side by side touch in the markup.
      .replace(/ ([:.,])/g, '$1')
      .trim()
  );
}

describe('the dated line', () => {
  const steps = [
    { name: 'Announced', when: '1 February', state: 'done' },
    { name: 'Registration', when: 'Until 31 May', note: '13 days left', state: 'now', today: 0.8 },
    { name: 'Preparation', when: 'Training 10 July', state: 'next' },
  ];

  test('is a named list whose steps say their name, their state, their day and today, in words', async () => {
    const markup = await draw(DatedLine, { label: 'Summer Camps 2027', t, steps });
    expect(markup).toContain('<ol role="list" aria-label="Summer Camps 2027">');
    expect(said(markup)).toBe(
      'Announced: Done. 1 February ' +
        'Registration: Now. Until 31 May 13 days left Today. ' +
        'Preparation: To come. Training 10 July',
    );
  });

  test('marks one step as the present one and leaves every drawing out of what is read', async () => {
    const markup = await draw(DatedLine, { label: 'Season', t, steps });
    expect(markup.match(/aria-current="step"/g)).toHaveLength(1);
    expect(markup).toMatch(/data-state="now" aria-current="step"/);
    expect(markup.match(/class="mp-step-rail" aria-hidden="true"/g)).toHaveLength(3);
    expect(markup.match(/class="mp-mark" data-state="\w+" aria-hidden="true"/g)).toHaveLength(3);
  });

  test('draws the sun where a step has today, with its word beside it, and nowhere else', async () => {
    const markup = await draw(DatedLine, { label: 'Season', t, steps });
    expect(markup.match(/class="mp-step-sun"/g)).toHaveLength(1);
    expect(markup).toMatch(
      /data-tenth="8">\s*<span class="mp-step-sun">\s*<span class="mp-step-sun-word">Today</,
    );
    // A line without days has none.
    const money = await draw(DatedLine, {
      label: 'Riverside',
      t,
      steps: steps.map(({ name, state }) => ({ name, state })),
    });
    expect(money).not.toContain('mp-step-sun');
    expect(money).not.toContain('data-tenth');
  });

  test('writes the word of a missing step that says nothing else', async () => {
    const bare = await draw(LineStep, { name: 'Travel', state: 'missing', t });
    expect(bare).toMatch(/<span class="mp-step-note">Missing</);
    // Drawn, the word is read there, and not a second time after the name.
    expect(said(bare)).toBe('Travel Missing');
    const holds = await draw(
      LineStep,
      { name: 'Contribution', when: 'by 15 June', state: 'missing', t },
      { default: '500.00 RON, not paid', end: '<button>Mark paid</button>' },
    );
    expect(holds).not.toContain('mp-step-note');
    expect(said(holds)).toBe('Contribution: Missing. by 15 June 500.00 RON, not paid Mark paid');
  });

  test('says the states in every language', async () => {
    for (const locale of LOCALES) {
      const words = translator(locale);
      const markup = await draw(DatedLine, { label: 'x', t: words, steps });
      expect(said(markup)).toContain(`Registration: ${words('line.now')}.`);
      expect(said(markup)).toContain(`${words('line.today')}.`);
    }
  });

  test('keeps the names of a small line for the ear, and the hour before the name for the eye only', async () => {
    const small = await draw(DatedLine, { label: 'Riverside', t, steps, small: true });
    expect(small).toContain('mp-line--small');
    expect(said(small)).toContain('Registration: Now.');
    const hours = await draw(DatedLine, {
      label: 'The day',
      t,
      hours: true,
      steps: [{ name: 'Songs', when: '11:30', state: 'next' }],
    });
    expect(hours).toContain('mp-line--down mp-line--hours');
    expect(said(hours)).toBe('Songs: To come. 11:30');
  });

  test('a missing step whose content is left out by a condition still has its word', async () => {
    const step = { t, name: 'Travel', state: 'missing' };
    const markup = await draw(LineStep, step, { default: '', end: ' ' });
    expect(markup).toMatch(/<span class="mp-step-note">Missing</);
    expect(markup).not.toMatch(/mp-step-holds|mp-step-end/);
    expect(await draw(LineStep, step, { default: '<p>Coach?</p>' })).toMatch(
      /<div class="mp-step-holds"><p>Coach\?<\/p><\/div>/,
    );
  });

  test('says "Now" at the sun of a day in hours, and once', async () => {
    const day = [
      { name: 'Games', when: '09:30', state: 'done' },
      { name: 'Workshop', when: '11:30', state: 'now', today: 0.4 },
      { name: 'Lunch', when: '13:00', state: 'next' },
    ];
    const markup = await draw(DatedLine, { label: 'The day', t, hours: true, steps: day });
    expect(markup).toMatch(/<span class="mp-step-sun-word">Now</);
    expect(said(markup)).toBe('Games: Done. 09:30 Workshop: Now. 11:30 Lunch: To come. 13:00');
    // Between two things nothing is on: the step before has not said it.
    const between = [{ name: 'Games', when: '09:30', state: 'done', today: 0.9 }, day[2]];
    expect(said(await draw(DatedLine, { label: 'x', t, hours: true, steps: between }))).toBe(
      'Games: Done. 09:30 Now. Lunch: To come. 13:00',
    );
  });

  test('a name leads where a press opens something', async () => {
    const markup = await draw(LineStep, { ...steps[1], href: '/admin/season', t });
    expect(markup).toMatch(/<a href="\/admin\/season">Registration<\/a>/);
  });

  test('a mark alone is drawing: its word stands beside it', async () => {
    expect(await draw(LineMark, { state: 'missing', small: true })).toMatch(
      /^<span class="mp-mark mp-mark--small" data-state="missing" aria-hidden="true"><\/span>/,
    );
  });
});

describe('one tick', () => {
  test('is a box in its own label, with its note read after it', async () => {
    const markup = await draw(Tick, {
      id: 'email',
      name: 'email',
      label: 'Email Nadia in Romanian',
      note: 'She reads it in her language.',
      checked: true,
      describedby: 'fault',
    });
    expect(markup).toMatch(/<label class="mp-tick-line" for="email">\s*<input type="checkbox"/);
    expect(markup).toMatch(/<input[^>]* id="email" name="email" checked/);
    expect(markup).toContain('aria-describedby="email-note fault"');
    expect(markup).toContain('<p class="mp-tick-note" id="email-note">');
  });

  test('alone in a row, it keeps its words for a screen reader', async () => {
    const markup = await draw(Tick, {
      id: 'pick-7',
      name: 'item',
      value: '7',
      label: 'Select Nadia Example',
      labelHidden: true,
    });
    expect(markup).toContain('mp-tick--alone');
    expect(markup).toContain('value="7"');
    expect(said(markup)).toBe('Select Nadia Example');
    expect(markup).not.toContain('aria-describedby');
  });

  test('a ticked box of any form is drawn as a tick, and only a radio button as a filled dot', () => {
    const sheet = readFileSync(
      new URL('../../../packages/ui/src/tokens.css', import.meta.url),
      'utf8',
    );
    const [, filled = ''] =
      /\n([^\n{]*):where\(:checked\) \{\n {2}box-shadow: inset/.exec(sheet) ?? [];
    expect(filled).toBe(":where(input[type='radio'])");
    const [tick = ''] =
      /:where\(input\[type='checkbox'\]\):where\(:checked\)::before \{[^}]*\}/.exec(sheet) ?? [];
    expect(tick).toContain('rotate(45deg)');
    // The tick lies over the box: in it, it gave the box another baseline and moved the words at the press.
    expect(tick).toContain('position: absolute');
    expect(sheet).not.toMatch(/:where\(:checked\) \{[^}]*display:/);
  });
});

describe('one field for a file', () => {
  const props = {
    id: 'receipt',
    name: 'file',
    words: 'Choose the receipt',
    drop: 'or drop it here',
    note: 'Up to 10 MB',
    held: 'lunch.jpg',
    accept: 'image/*',
    describedby: 'fault',
  };

  test('is named by the words of its tile, and described by what is there, what may be sent and the fault', async () => {
    const markup = await draw(FileField, props);
    expect(markup).toMatch(/<label class="mp-file-tile" for="receipt">/);
    expect(markup).toMatch(/<input type="file" id="receipt" name="file" accept="image\/\*"/);
    expect(markup).toContain('aria-labelledby="receipt-words"');
    expect(markup).toMatch(/id="receipt-words">\s*Choose the receipt\s*</);
    expect(markup).toContain('aria-describedby="receipt-held receipt-note fault receipt-chosen"');
    expect(markup).toMatch(/id="receipt-chosen" role="status"/);
  });

  test('leaves the script its marks and needs none: the field is in the markup, unhidden', async () => {
    const markup = await draw(FileField, props);
    expect(markup.replaceAll('aria-hidden', '')).not.toMatch(/\bhidden\b|data-live|disabled/);
    expect(markup).not.toContain('capture');
    expect(await draw(FileField, { ...props, capture: 'environment' })).toContain(
      'capture="environment"',
    );
  });
});

describe('the files a field takes', () => {
  test('are one, unless several are asked for', async () => {
    const props = { id: 'f', name: 'f', words: 'Choose' };
    // Astro writes `multiple={false}` as an attribute, which a browser reads as true.
    expect(await draw(FileField, props)).not.toContain('multiple');
    expect(await draw(FileField, { ...props, multiple: true })).toMatch(/<input[^>]* multiple\b/);
  });
});

describe('the drawing of a place', () => {
  test('is one for each place, and no two places share one', async () => {
    const drawn = new Map<string, string>();
    for (const place of PLACES) {
      const markup = await draw(PlaceIcon, { place });
      expect(markup, place).toMatch(/^<svg[^>]* class="rw-icon"[^>]*aria-hidden="true"/);
      const shape = markup.replace(/^<svg[^>]*>/, '').replace(/\s+/g, '');
      expect(shape.length, place).toBeGreaterThan(20);
      expect(drawn.get(shape), place).toBeUndefined();
      drawn.set(shape, place);
    }
  });

  test('takes the size its place gives it', async () => {
    expect(await draw(PlaceIcon, { place: 'money', size: 24 })).toMatch(
      /width="24" height="24" viewBox="0 0 24 24"/,
    );
  });
});

describe('the row of a person or a thing', () => {
  test('leads by its name, says the open one, and keeps its button out of the link', async () => {
    const markup = await draw(
      PersonRow,
      {
        name: 'Mihai Example',
        detail: '17, his parent has not agreed',
        end: 'Due Friday',
        weight: 'late',
        href: '/admin/applications/1?from=today',
        current: true,
      },
      { action: '<button>Remind</button>' },
    );
    expect(markup).toMatch(
      /<a class="pk-person-main" href="\/admin\/applications\/1\?from=today" aria-current="page">/,
    );
    expect(markup).toMatch(/<\/a>\s*<div class="pk-person-action">\s*<button>Remind/);
    expect(said(markup)).toBe('Mihai Example 17, his parent has not agreed Due Friday Remind');
    expect(markup).toContain('pk-person-end--late');
  });

  test('without an address it is read and leads nowhere', async () => {
    const markup = await draw(PersonRow, { name: '6 people', current: true });
    expect(markup).not.toMatch(/<a\b|aria-current/);
  });

  test('a list is named by its title, and the way to all of them says of what', async () => {
    const markup = await draw(
      PersonList,
      { title: 'Applications', id: 'applications', all: { href: '/admin/people', label: 'All 7' } },
      { default: '<li>Nadia Example</li>' },
    );
    expect(markup).toMatch(/<h2 class="pk-people-title" id="applications">\s*Applications/);
    expect(markup).toMatch(/<a class="pk-people-all"[^>]* aria-describedby="applications">/);
    expect(markup).toMatch(/<ul role="list" aria-labelledby="applications">/);
    expect(await draw(PersonList, { label: 'Teams' })).toMatch(
      /<ul role="list" aria-label="Teams">/,
    );
  });
});

describe('the bar of what is ticked', () => {
  const bar = (count: number, most?: number) =>
    draw(
      PickBar,
      { locale: 'en', count, clear: '/teams', most },
      { default: '<button>Move</button>' },
    );

  test('says how many one press takes as soon as more are ticked, and not before', async () => {
    const said = t('pick.most', { count: '100' });
    const fewer = await bar(100, 100);
    expect(fewer).toContain('data-most="100"');
    expect(fewer).toMatch(new RegExp(`data-pick-most hidden[^>]*>\\s*${said}`));
    const more = await bar(112, 100);
    expect(more).toContain('112 people');
    expect(more).toMatch(new RegExp(`data-pick-most>\\s*${said}`));
  });

  test('says nothing of it where the server takes whatever a page holds', async () => {
    const markup = await bar(3);
    expect(markup).not.toContain('data-most');
    expect(markup).not.toContain('data-pick-most');
  });
});

describe('the strip of a decision', () => {
  const answers = {
    accept: '<button>Accept</button>',
    wait: '<button>Waiting list</button>',
    refuse: '<button>Decline</button>',
    default: 'Email Nadia in Romanian',
  };

  test('puts refusing first, waiting next and accepting last, whatever order they are given in', async () => {
    const markup = await draw(Strip, { title: 'Answer', note: 'by 9 June' }, answers);
    expect(said(markup)).toBe(
      'Answer by 9 June Email Nadia in Romanian Decline Waiting list Accept',
    );
  });

  test('is the form its buttons send, named by the step that waits', async () => {
    const markup = await draw(
      Strip,
      { title: 'Answer', action: '/admin/applications/1/status', fields: [['expected', '4']] },
      answers,
    );
    expect(markup).toMatch(
      /^<form class="pk-strip" method="post" action="\/admin\/applications\/1\/status" aria-labelledby="strip-title">/,
    );
    expect(markup).toContain('<input type="hidden" name="expected" value="4">');
    expect(markup).toMatch(/id="strip-title">\s*Answer/);
  });

  test('has a first button that sends nothing, so that Enter in the tick does not refuse', async () => {
    const markup = await draw(
      Strip,
      { title: 'Answer', action: '/admin/applications/1/status' },
      answers,
    );
    const [first = ''] = /<button\b[^>]*>/.exec(markup) ?? [];
    // A browser presses the first submit button of a form at Enter; `dialog` outside a dialog submits nothing.
    expect(first).toContain('type="submit"');
    expect(first).toContain('formmethod="dialog"');
    expect(first).toContain('tabindex="-1"');
    expect(first).toContain('aria-hidden="true"');
    expect(markup.match(/formmethod="dialog"/g)).toHaveLength(1);
  });

  test('without an address it is a named group and posts nothing', async () => {
    const markup = await draw(Strip, { title: 'Still missing' }, { accept: '<a>Remind</a>' });
    expect(markup).toMatch(/^<div class="pk-strip" role="group" aria-labelledby="strip-title">/);
    expect(markup).not.toMatch(/method=|<button/);
  });
});

describe('the line of what was done', () => {
  test('says it in one line a heading can name, takes no focus, and offers the way back in a form', async () => {
    const markup = await draw(DoneLine, {
      done: 'Nadia is accepted.',
      then: 'Her email leaves in 30 seconds.',
      undo: { action: '/admin/undo', fields: [['application', '1']] },
    });
    expect(said(markup)).toBe('Nadia is accepted. Her email leaves in 30 seconds. Undo');
    expect(markup).toContain(`<p class="pk-done-words" id="${DONE_LINE}">`);
    expect(markup).toMatch(/<form method="post" action="\/admin\/undo" class="pk-done-undo">/);
    expect(markup).toContain('<input type="hidden" name="application" value="1">');
    expect(markup).toMatch(/<button type="submit"[^>]* aria-describedby="done-line">/);
    expect(markup).not.toMatch(/autofocus|tabindex/);
    expect(markup).not.toContain('data-left');
  });

  test('names the seconds that are left of the thirty where the page knows them', async () => {
    const markup = await draw(DoneLine, {
      done: 'Nadia is accepted.',
      undo: { action: '/admin/undo', left: 10 },
    });
    expect(markup).toMatch(/class="pk-done [^"]*pk-done--undo" data-left="10"/);
  });

  test('has no way back where there is none', async () => {
    const markup = await draw(DoneLine, { done: 'Done.', then: 'Nothing else waits here.' });
    expect(markup).not.toMatch(/<form|<button|pk-done--undo/);
  });
});

describe('a list beside its record', () => {
  const record = {
    name: 'Nadia Example',
    about: '19, from Moldova.',
    back: { href: '/admin', label: 'Today' },
    place: { at: 3, total: 12 },
    previous: '/admin/applications/a?from=today',
    next: '/admin/applications/b?from=today',
  };
  const slots = {
    list: '<p>rows</p>',
    default: '<p>the record</p>',
    done: '<p>done</p>',
    strip: '<p>strip</p>',
  };

  test('draws both: the list, named, then the record, named by its own heading', async () => {
    const markup = await draw(Beside, { listName: 'What waits', record }, slots);
    expect(markup).toMatch(/<section class="pk-beside-list" aria-label="What waits">\s*<p>rows/);
    expect(markup).toMatch(
      new RegExp(`<section class="pk-beside-sheet" aria-labelledby="${RECORD_HEADING}">`),
    );
    expect(markup).not.toMatch(/<script|\sstyle=/);
  });

  test('puts the reader on the name, and the line of what was done right after it', async () => {
    const markup = await draw(Beside, { listName: 'What waits', record }, slots);
    expect(markup).toMatch(
      new RegExp(
        `<h2 class="pk-record-name" id="${RECORD_HEADING}" tabindex="-1" autofocus aria-describedby="${DONE_LINE}">`,
      ),
    );
    const quiet = { list: slots.list, default: slots.default, strip: slots.strip };
    expect(await draw(Beside, { listName: 'What waits', record }, quiet)).not.toContain(
      'aria-describedby',
    );
  });

  test('names the way back, the place in the list and the two beside it', async () => {
    const markup = await draw(Beside, { listName: 'What waits', record }, slots);
    expect(markup).toMatch(/<a class="pk-record-back" href="\/admin">/);
    expect(said(markup)).toContain('Back: Today 3 of 12 Nadia Example');
    expect(markup).toMatch(
      /href="\/admin\/applications\/a\?from=today" rel="prev" aria-label="Previous"/,
    );
    expect(markup).toMatch(
      /href="\/admin\/applications\/b\?from=today" rel="next" aria-label="Next"/,
    );
    const last = await draw(
      Beside,
      { listName: 'What waits', record: { ...record, next: undefined } },
      slots,
    );
    expect(last).not.toContain('rel="next"');
    const alone = await draw(
      Beside,
      { listName: 'What waits', record: { name: 'Nadia Example', back: record.back } },
      slots,
    );
    expect(alone).not.toContain('<nav');
  });

  test('stands the line of what was done over the strip; without a strip, before the record', async () => {
    const both = await draw(Beside, { listName: 'x', record }, slots);
    expect(both).toMatch(/<div class="pk-foot">\s*<p>done<\/p>\s*<p>strip<\/p>/);
    expect(both.match(/<p>done<\/p>/g)).toHaveLength(1);
    const without = { list: slots.list, default: slots.default, done: slots.done };
    const markup = await draw(Beside, { listName: 'x', record }, without);
    expect(markup).not.toContain('pk-foot');
    expect(markup).toMatch(/<div class="pk-beside-body">\s*<p>done<\/p>\s*<p>the record<\/p>/);
  });

  test('draws the question that was asked over the page, the strip behind it, and puts the reader on it', async () => {
    const markup = await draw(
      Beside,
      { listName: 'What waits', record },
      { ...slots, question: '<section autofocus>Decline Nadia Example?</section>' },
    );
    expect(markup).toMatch(
      /<div class="pk-foot">\s*<p>done<\/p>\s*<p>strip<\/p>\s*<\/div>\s*<\/section>\s*<section autofocus>Decline Nadia Example\?<\/section>\s*<\/div>/,
    );
    // The first `autofocus` of a page gets the focus: the name has none beside a question.
    expect(markup.match(/autofocus/g)).toHaveLength(1);
    // Nor has it once the reader went back from it: the button it was asked from asks for the focus.
    const resumed = { ...record, resumed: true };
    expect(await draw(Beside, { listName: 'What waits', record: resumed }, slots)).not.toMatch(
      /<h2[^>]* autofocus/,
    );
    // Without a strip there is no foot either: a phone hides its tab bar for one.
    const bare = await draw(
      Beside,
      { listName: 'What waits', record },
      { ...slots, strip: '', question: '<section autofocus>Decline Nadia Example?</section>' },
    );
    expect(bare).not.toContain('pk-foot');
    expect(bare).toContain('Decline Nadia Example?');
  });

  // `Astro.slots.has` says yes to `{may && <Strip slot="strip" />}` also when the condition is not met. The container
  // hands an empty text over the same way.
  test('a slot left out by a condition leaves nothing behind: no foot, no question, no line', async () => {
    const none = { question: '', done: ' ', lead: '<!-- none -->', tools: '' };
    const undecided = await draw(Beside, { listName: 'x', record }, { ...slots, ...none });
    // Without a question the strip stands, and the name takes the focus with no line to read after it.
    expect(undecided).toMatch(/<div class="pk-foot">\s*<p>strip<\/p>\s*<\/div>/);
    expect(undecided).toMatch(/<h2[^>]* autofocus[^>]*>/);
    expect(undecided).not.toMatch(/aria-describedby|pk-beside-lead|pk-record-tools/);
    // Who may not decide has no strip: a phone hides its tab bar for the foot, so there is none.
    const reader = await draw(Beside, { listName: 'x', record }, { ...slots, ...none, strip: '' });
    expect(reader).not.toContain('pk-foot');
    // Nothing open and nothing done: no empty group takes the focus.
    const place = await draw(Beside, { listName: 'x' }, { default: '<p>season</p>', done: '' });
    expect(place).not.toMatch(/pk-beside-done|autofocus/);
  });

  test('with nothing open, what was done stands first and the reader is put there', async () => {
    const markup = await draw(
      Beside,
      { listName: 'What waits', sheetName: 'Summer Camps 2027' },
      { list: '<p>rows</p>', lead: '<p>line</p>', default: '<p>season</p>', done: '<p>done</p>' },
    );
    expect(markup).toMatch(
      new RegExp(
        `<div class="pk-beside-done" role="group" aria-label="What waits" aria-describedby="${DONE_LINE}" tabindex="-1" autofocus>\\s*<p>done</p>\\s*</div>\\s*<div class="pk-beside-lead">`,
      ),
    );
    expect(markup.match(/<p>done<\/p>/g)).toHaveLength(1);
  });

  test('with nothing open, the sheet holds what the place shows, under its own name', async () => {
    const markup = await draw(
      Beside,
      { listName: 'What waits', sheetName: 'Summer Camps 2027' },
      { list: '<p>rows</p>', lead: '<p>line</p>', default: '<p>season</p>' },
    );
    expect(markup).toMatch(/<section class="pk-beside-sheet" aria-label="Summer Camps 2027">/);
    expect(markup).not.toMatch(/pk-beside--open|pk-record|autofocus/);
    expect(markup).toMatch(/<div class="pk-beside-lead">\s*<p>line<\/p>/);
  });
});

describe('the sheets of the parts', () => {
  const sheets = ['record.css', 'person-row.css'].map((name) => ({
    name,
    text: readFileSync(new URL(`../src/components/panel/${name}`, import.meta.url), 'utf8'),
  }));
  const line = readFileSync(
    new URL('../../../packages/ui/src/components/dated-line.css', import.meta.url),
    'utf8',
  );

  test('count their widths in rem, so that larger text leads to the layout of a smaller screen', () => {
    for (const { name, text } of [...sheets, { name: 'dated-line.css', text: line }]) {
      const widths = text.match(/\((?:min|max)-(?:width|height): [^)]+\)/g) ?? [];
      expect(widths.length, name).toBeGreaterThan(0);
      for (const width of widths) expect(width, name).toMatch(/: [\d.]+rem\)$/);
    }
  });

  test('take the tab bar away where a strip stands, so that there are never two bars', () => {
    const [record] = sheets;
    expect(record?.text).toMatch(/\.pn:has\(\.pk-foot\) \.pn-tabbar \{\s*display: none;/);
  });

  test('take the way back away after 30 seconds', () => {
    const [record] = sheets;
    expect(record?.text).toMatch(/animation: pk-done-over 0s linear 30s forwards;/);
    // Sooner on a page opened again: a rule for each step of five the page may name.
    for (const left of [5, 10, 15, 20, 25]) {
      const seconds = String(left);
      expect(record?.text).toMatch(
        new RegExp(
          `\\[data-left='${seconds}'\\] :is\\(\\.pk-done-then, \\.pk-done-undo\\) \\{\\s*animation-delay: ${seconds}s;`,
        ),
      );
    }
  });

  test('let the whole sheet scroll at a desk, so that the keys move it from the name that has the focus', () => {
    const [record] = sheets;
    const desk = record?.text.split('@media (min-width: 80rem) {')[1] ?? '';
    // The name stands in the sheet and not in its body: a body that scrolled by itself was out of its reach.
    expect(desk).toMatch(/\.pk-beside-sheet \{[^}]*position: sticky;[^}]*overflow: hidden auto;/);
    expect(desk).toMatch(/\.pk-record-head \{\s*position: sticky;/);
    expect(desk).not.toMatch(/\.pk-beside-body \{[^}]*overflow/);
  });

  test('draw every way before the sun in ink, also after a step that is held up', () => {
    const rule =
      /\.mp-step-way\[data-tenth\]::before,([^{]*)\{\s*background: var\(--mp-line-behind\)/;
    expect(rule.exec(line)?.[1]).toContain(
      '.mp-step:has(~ .mp-step .mp-step-sun) .mp-step-way:not([data-tenth])::before',
    );
  });
});
