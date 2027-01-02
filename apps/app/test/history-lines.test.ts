// The lines of the history (docs/slices/P1-22.md, section 3.9 and repair 11): records of the same act that follow each
// other are one line with a count; the sentence names the person behind them where the reader may see them, says "their
// own" for what is the actor's, and names nobody otherwise; the reason stands with the record it was given for.
//
// Every name is invented.
import { describe, expect, test } from 'vitest';

import type { GivenReason, Named } from '@platform/apply/staff/history';
import type { RecordActor } from '@platform/db/reports/audit';
import { type Locale, translator } from '@platform/i18n';

import { changeTold, readTold } from '../src/components/audit/acts.ts';
import { type Day, type Line, linesOf } from '../src/components/audit/lines.ts';
import type { Entry, Found } from '../src/components/audit/load.ts';
import { dayHeading, dayOf, lineText, whoText } from '../src/components/audit/words.ts';

const id = (n: number) => `5eed0302-0000-4000-8000-${String(n).padStart(12, '0')}`;

const ANA: RecordActor = { person: id(1), givenName: 'Ana', familyName: 'Example', system: null };
const DAN: RecordActor = { person: id(2), givenName: 'Dan', familyName: 'Example', system: null };
const system = (name: string): RecordActor => ({
  person: null,
  givenName: null,
  familyName: null,
  system: name,
});

const MIHAI: Named = { person: id(3), name: 'Mihai Example', application: id(13) };
const NADIA: Named = { person: id(4), name: 'Nadia Example', application: id(14) };
const SOFIA: Named = { person: id(5), name: 'Sofia Example', application: id(15) };
const NOAH: Named = { person: id(6), name: 'Noah Example', application: id(16) };

/** What the reader finds: every applicant by their application. */
const FOUND: Found = {
  people: new Map([MIHAI, NADIA, SOFIA, NOAH].map((each) => [each.application ?? '', each])),
  roles: new Map(),
  seasons: new Map([[id(90), { en: 'Summer Camps', ro: 'Tabere de vară' }]]),
  reasons: [],
  applications: new Map(),
};
/** What someone finds who may see none of them. */
const NOBODY: Found = { ...FOUND, people: new Map() };

const at = (time: string, day = '2026-12-02') => new Date(`${day}T${time}:00Z`);

function opened(
  who: RecordActor,
  time: string,
  subject: string,
  filter: Record<string, unknown>,
): Entry {
  return {
    ...who,
    id: time,
    at: at(time),
    told: readTold({ kind: 'read', subject, filter }),
    key: `read.${subject}`,
    entityId: undefined,
    fields: [],
    filter,
    rowCount: 1,
    private: subject.startsWith('application_'),
  };
}

/** The same record, so many seconds into its minute. */
const after = (entry: Entry, seconds: string): Entry => ({
  ...entry,
  at: new Date(entry.at.getTime() + Number(seconds) * 1000),
});

function changed(who: RecordActor, time: string, action: string, entityId: string): Entry {
  return {
    ...who,
    id: time,
    at: at(time),
    told: changeTold({ system: who.system, action, entityId, fields: [] }),
    key: action,
    entityId,
    fields: [],
    filter: undefined,
    rowCount: undefined,
    private: false,
  };
}

const days = (entries: readonly Entry[], found = FOUND, locale: Locale = 'en'): Day[] =>
  linesOf(entries, found, locale, dayOf);

/** Each line as it is read: the sentence without its full stop, the lines under it, how many times. */
function told(entries: readonly Entry[], found = FOUND, locale: Locale = 'en'): string[] {
  const t = translator(locale);
  return days(entries, found, locale).flatMap(({ lines }) =>
    lines.map((line: Line) => {
      const { sentence, under, times } = lineText(t, locale, line);
      const said = sentence.map(({ text }) => text).join('');
      expect(said).toMatch(/[^.]\.$/);
      return [said.slice(0, -1), ...under, ...(times === undefined ? [] : [times])].join(' | ');
    }),
  );
}

const application = (who: Named) => ({ id: who.application });

describe('a sentence', () => {
  test('names who acted and whose thing it was, in the three languages', () => {
    const entries = [opened(ANA, '09:12', 'application', application(MIHAI))];
    expect(told(entries)).toEqual(["Ana Example opened Mihai Example's application"]);
    expect(told(entries, FOUND, 'ro')).toEqual([
      'Ana Example a deschis înscrierea persoanei Mihai Example',
    ]);
    expect(told(entries, FOUND, 'es')).toEqual(['Ana Example abrió la solicitud de Mihai Example']);
  });

  test('marks the names in it, and nothing else', () => {
    const [day] = days([opened(ANA, '09:12', 'application', application(MIHAI))]);
    const [line] = day?.lines ?? [];
    if (line === undefined) throw new Error('no line');
    const marked = (locale: Locale): string[] =>
      lineText(translator(locale), locale, line).sentence.flatMap(({ text, name }) =>
        name ? [text] : [],
      );
    for (const locale of ['en', 'ro', 'es'] as const) {
      expect(marked(locale)).toEqual(['Ana Example', 'Mihai Example']);
    }
  });

  test('names nobody whom the reader may not see', () => {
    expect(told([opened(ANA, '09:12', 'application', application(MIHAI))], NOBODY)).toEqual([
      'Ana Example opened an application',
    ]);
  });

  test("says their own for what is the actor's", () => {
    const own: Named = { person: ANA.person ?? '', name: 'Ana Example', application: id(11) };
    const found = { ...FOUND, people: new Map([[id(11), own]]) };
    expect(told([opened(ANA, '09:12', 'application', { id: id(11) })], found)).toEqual([
      'Ana Example opened their own application',
    ]);
    // A person's own record is known by its identifier, so without a name.
    expect(told([opened(ANA, '09:12', 'person', { id: ANA.person })], NOBODY)).toEqual([
      'Ana Example opened their own record',
    ]);
    // Only a person writes and sends an application of their own.
    expect(told([changed(ANA, '09:12', 'application.submit', id(11))], NOBODY)).toEqual([
      'Ana Example sent their own application',
    ]);
  });

  test('tells who acted without a person: by what is known of them, or as the platform', () => {
    const t = translator('en');
    expect(whoText(t, system('guardian-consent'))).toBe('A parent or guardian');
    expect(whoText(t, system('retention'))).toBe('The platform');
    expect(whoText(t, system('constructor'))).toBe('The platform');
    expect(whoText(t, { ...ANA, givenName: null, familyName: null })).toBe(
      'A person no longer on record',
    );
  });

  test('is an answer when a parent or guardian gives the consent by their link', () => {
    const consent = (who: RecordActor) => [
      changed(who, '09:12', 'application.guardian_consent', MIHAI.application ?? ''),
    ];
    // Theirs names the asking, which leads to the same applicant.
    expect(told(consent(system('guardian-consent')))).toEqual([
      'A parent or guardian answered the request for consent for Mihai Example',
    ]);
    expect(told(consent(ANA))).toEqual([
      "Ana Example recorded the consent of Mihai Example's parent or guardian",
    ]);
  });

  test('has the season and the role of what was changed under it', () => {
    expect(told([changed(DAN, '09:12', 'season.update', id(90))], FOUND, 'ro')).toEqual([
      'Dan Example a modificat un sezon | Tabere de vară',
    ]);
    const roles = new Map([
      [
        id(70),
        { ...MIHAI, role: 'treasurer', roleName: undefined, reason: 'He keeps the accounts' },
      ],
    ]);
    const found = { ...FOUND, roles, people: new Map([[id(70), MIHAI]]) };
    const entries = [changed(ANA, '09:12', 'role_assignment.grant', id(70))];
    expect(told(entries, found)).toEqual(['Ana Example gave a role to Mihai Example | Treasurer']);
    expect(days(entries, found)[0]?.lines[0]?.reasons).toEqual([
      { text: 'He keeps the accounts', whom: undefined },
    ]);
  });
});

describe('records that follow each other', () => {
  test('are one line with their count when they are of the same act by the same person', () => {
    const entries = [
      opened(ANA, '09:14', 'application', application(MIHAI)),
      opened(ANA, '09:12', 'application', application(MIHAI)),
      opened(ANA, '09:10', 'application', application(MIHAI)),
    ];
    expect(told(entries)).toEqual(["Ana Example opened Mihai Example's application | 3 times"]);
    const [line] = days(entries)[0]?.lines ?? [];
    expect(line?.at).toEqual(at('09:14'));
    expect(line?.entries).toEqual(entries);
  });

  test('name the people under the sentence when there are several, three at most', () => {
    const entries = [MIHAI, NADIA, SOFIA, NOAH, MIHAI].map((who, n) =>
      opened(ANA, `09:0${String(9 - n)}`, 'application', application(who)),
    );
    expect(told(entries.slice(0, 2))).toEqual([
      'Ana Example opened an application | Mihai Example and Nadia Example | 2 times',
    ]);
    expect(told(entries)).toEqual([
      'Ana Example opened an application | Mihai Example, Nadia Example, Sofia Example and 1 more | 5 times',
    ]);
  });

  test('count the ones whose person the reader may not see', () => {
    const found = { ...FOUND, people: new Map([[MIHAI.application ?? '', MIHAI]]) };
    expect(
      told(
        [
          opened(ANA, '09:14', 'application', application(MIHAI)),
          opened(ANA, '09:12', 'application', application(NADIA)),
        ],
        found,
      ),
    ).toEqual(['Ana Example opened an application | Mihai Example and 1 more | 2 times']);
  });

  test('are apart by who acted, by the act, by the day, and by what stood between them', () => {
    const one = opened(ANA, '09:14', 'application', application(MIHAI));
    const other = opened(DAN, '09:13', 'application', application(MIHAI));
    const list = opened(ANA, '09:12', 'application', {});
    const again = opened(ANA, '09:11', 'application', application(MIHAI));
    expect(told([one, other, list, again])).toEqual([
      "Ana Example opened Mihai Example's application",
      "Dan Example opened Mihai Example's application",
      'Ana Example opened the list of applications',
      "Ana Example opened Mihai Example's application",
    ]);
    const before = { ...again, at: at('09:11', '2026-12-01') };
    expect(days([one, before]).map((each) => [each.day, each.lines.length])).toEqual([
      ['2026-12-02', 1],
      ['2026-12-01', 1],
    ]);
  });

  test('are told with the application whose page opened them, and are not counted', () => {
    // The page of an accepted applicant reads four things, a moment apart; the newest stands first.
    const page = (who: Named, minute: string, second: string) => [
      after(opened(ANA, minute, 'contribution', { application_id: who.application }), `${second}4`),
      after(
        opened(ANA, minute, 'team_member', { season_id: id(90), person_id: who.person }),
        `${second}3`,
      ),
      after(
        opened(ANA, minute, 'travel_details', { application_id: who.application }),
        `${second}2`,
      ),
      after(opened(ANA, minute, 'application', application(who)), `${second}1`),
    ];
    const one = page(MIHAI, '09:12', '0');
    const found = {
      ...FOUND,
      people: new Map([...FOUND.people, [MIHAI.person, MIHAI], [NADIA.person, NADIA]]),
    };
    expect(told(one, found)).toEqual([
      "Ana Example opened Mihai Example's application | Also opened: travel details, contribution and place in a team",
    ]);
    expect(told(one, found, 'ro')).toEqual([
      'Ana Example a deschis înscrierea persoanei Mihai Example | A deschis și: datele de călătorie, contribuția și locul în echipă',
    ]);
    // The fold keeps every record, in its order.
    expect(days(one, found)[0]?.lines[0]?.entries).toEqual(one);
    // Two people one after the other, then the first again: three openings, whatever each brought with it.
    expect(
      told(
        [...page(MIHAI, '09:12', '4'), ...page(NADIA, '09:12', '2'), ...page(MIHAI, '09:12', '0')],
        found,
      ),
    ).toEqual([
      'Ana Example opened an application | Mihai Example and Nadia Example | Also opened: travel details, contribution and place in a team | 3 times',
    ]);
  });

  test('are lines of their own when they are not of that page', () => {
    const head = opened(ANA, '09:12', 'application', application(MIHAI));
    const travel = (who: RecordActor, whose: Named, time = '09:12') =>
      opened(who, time, 'travel_details', { application_id: whose.application });
    // Of somebody else, by somebody else, and a while later.
    expect(told([travel(ANA, NADIA), head])).toHaveLength(2);
    expect(told([travel(DAN, MIHAI), head])).toHaveLength(2);
    expect(told([travel(ANA, MIHAI, '09:13'), head])).toHaveLength(2);
    expect(told([travel(ANA, MIHAI), head])).toHaveLength(1);
    // A place in a team is recorded by the person: whoever may not see them is not told that it is theirs.
    const place = opened(ANA, '09:12', 'team_member', { person_id: MIHAI.person });
    expect(told([place, head], NOBODY)).toEqual([
      "Ana Example opened a person's place in a team",
      'Ana Example opened an application',
    ]);
  });

  test('of private answers are lines of their own, on the same page too', () => {
    const health = { ...FOUND, people: new Map([...FOUND.people, [id(61), MIHAI]]) };
    expect(
      told(
        [
          opened(ANA, '09:12', 'application_medical', { id: id(61) }),
          opened(ANA, '09:12', 'application_note', { application_id: MIHAI.application }),
          opened(ANA, '09:12', 'application', application(MIHAI)),
        ],
        health,
      ),
    ).toHaveLength(3);
  });

  test('of the history itself are one act, whichever part of it was read', () => {
    expect(
      told([
        opened(ANA, '09:14', 'audit_people', { id: [MIHAI.person] }),
        opened(ANA, '09:14', 'c3_access_reason', { id: [id(80)] }),
        opened(ANA, '09:14', 'data_access_event', {}),
        opened(ANA, '09:13', 'audit_event', { person: DAN.person }),
      ]),
    ).toEqual(['Ana Example opened the history | 4 times']);
  });

  test('of a search are one line for all it looked among, without a number and without a name', () => {
    const search = (who: RecordActor, time: string, ...subjects: string[]): Entry[] =>
      subjects.map((subject) => opened(who, time, subject, { search: true }));
    const typed = ['expense', 'contact_message', 'team_member', 'application'];
    const entries = [...search(ANA, '09:14', ...typed), ...search(ANA, '09:13', ...typed)];
    expect(told(entries)).toEqual(['Ana Example searched the applications and the expenses']);
    expect(told(entries, FOUND, 'ro')).toEqual(['Ana Example a căutat în înscrieri și cheltuieli']);
    expect(told(entries, FOUND, 'es')).toEqual([
      'Ana Example buscó en las solicitudes y los gastos',
    ]);
    expect(days(entries)[0]?.lines[0]?.entries).toEqual(entries);
    expect(
      told([
        ...search(DAN, '09:15', 'expense'),
        ...search(ANA, '09:14', 'contribution', 'application'),
        opened(ANA, '09:12', 'application', application(MIHAI)),
      ]),
    ).toEqual([
      'Dan Example searched the expenses',
      'Ana Example searched the applications',
      "Ana Example opened Mihai Example's application",
    ]);
  });
});

describe('a reason', () => {
  const reason = (application: string, from: string, text: string): GivenReason => ({
    id: id(80),
    person: ANA.person ?? '',
    application,
    reason: text,
    at: at(from),
    until: new Date(at(from).getTime() + 1_800_000),
  });
  const CALLED = reason(MIHAI.application ?? '', '09:00', 'His parent called about an allergy');
  const HEALTH = id(61);
  const reasonsIn = (entry: Entry, found: Found) =>
    days([entry], { ...found, reasons: [CALLED] })[0]?.lines[0]?.reasons;

  test('stands under what it was given for, while it was alive, by who gave it', () => {
    const known = { ...FOUND, applications: new Map([[HEALTH, MIHAI.application ?? '']]) };
    const shown = [{ text: CALLED.reason, whom: undefined }];
    expect(reasonsIn(opened(ANA, '09:12', 'application_medical', { id: HEALTH }), known)).toEqual(
      shown,
    );
    expect(
      reasonsIn(
        opened(ANA, '09:12', 'application_guardian', { application_id: MIHAI.application }),
        FOUND,
      ),
    ).toEqual(shown);
    // Another applicant's answers, another reader, and after its half hour.
    const other = { ...FOUND, applications: new Map([[HEALTH, NADIA.application ?? '']]) };
    expect(reasonsIn(opened(ANA, '09:12', 'application_medical', { id: HEALTH }), other)).toEqual(
      [],
    );
    expect(reasonsIn(opened(DAN, '09:12', 'application_medical', { id: HEALTH }), known)).toEqual(
      [],
    );
    expect(reasonsIn(opened(ANA, '09:31', 'application_medical', { id: HEALTH }), known)).toEqual(
      [],
    );
    // What needs none has none.
    expect(reasonsIn(opened(ANA, '09:12', 'application', application(MIHAI)), known)).toEqual([]);
  });

  test('says whom it was given for where the record does not say whose answers were opened', () => {
    const entry = opened(ANA, '09:12', 'application_medical', { id: HEALTH });
    expect(reasonsIn(entry, FOUND)).toEqual([{ text: CALLED.reason, whom: 'Mihai Example' }]);
    expect(told([entry], { ...FOUND, reasons: [CALLED] })).toEqual([
      "Ana Example opened an applicant's health answers",
    ]);
    expect(reasonsIn(entry, NOBODY)).toEqual([{ text: CALLED.reason, whom: undefined }]);
  });
});

describe('a day', () => {
  const now = new Date('2026-12-02T10:00:00Z');

  test('is today, yesterday, or its weekday and date', () => {
    expect(dayHeading('en', '2026-12-02', now)).toBe('Today');
    expect(dayHeading('ro', '2026-12-01', now)).toBe('Ieri, 1 decembrie');
    expect(dayHeading('es', '2026-11-30', now)).toBe('Lunes, 30 de noviembre');
    expect(dayHeading('en', '2025-12-02', now)).toMatch(/^Tuesday.*2025$/);
  });

  test("is the organisation's, not the clock's of the server", () => {
    // Half an hour before midnight in Greenwich is the next day in the organisation's zone.
    expect(dayOf(new Date('2026-12-02T23:30:00Z'))).toBe('2026-12-03');
  });
});
