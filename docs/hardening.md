# Hardening owed

From 2026-12-12 the platform is built first and hardened after (docs/plan/09-decisions.md, P-254). This file
is the list of what each part still owes. A line leaves the list when the work is done and recorded in
PROGRESS.md. Order of the hardening: access and personal data, then money, then everything else.

What "hardening" means for a part:

- **Tests of its rules**, written by someone who has not read the code, from the part's specification and
  from the rules its builder named; each seen to fail with its rule taken out.
- **A review** against the specification, by a reader other than the builder.
- **The reading** of its Romanian and Spanish by a second reader (`npm run i18n:unread` lists what waits;
  `TEXTS_READ_GATE=1 npx vitest run --project unit packages/i18n` is the gate of the launch).
- **Browser specs** of its screens (WebKit and Chromium, a phone and a wide screen), accessibility included.

What every commit still passes, by machine: format, lint, the theme's lint, the dependency rules, contrast,
types, and every unit, integration and browser test that exists.

## By part

| Part                                                          | Owed                                                                                                                                                                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1-11 part 2 — the builder of a season's questions            | Its browser spec (the tests "in the browser" of docs/slices/P1-11.md, part 2) and the design pass of its pages.                                                                                                                           |
| P1-S2 — key dates page                                        | `tests/e2e/specs/calendar.spec.ts`: acceptance tests 12 to 17 of docs/slices/P1-S2.md.                                                                                                                                                    |
| P1-10 part 2 — the donate counter                             | The browser tests of the counter; a test of the pages that hand `from` on to their blocks.                                                                                                                                                |
| P1-07 part 3 — the support letter                             | Its browser test (acceptance test 25).                                                                                                                                                                                                    |
| P1-12 part 3 — applying                                       | The second reading of the texts changed after its review; its two lists of mutation checks; browser tests 33 to 38.                                                                                                                       |
| P1-13 part 1 — staff applications, the data and its functions | The blind tests of access (tests 6 to 27 of part 1, begun), the two reviews (access; the work), the mutation checks; the seed's five more invented applications; the second reading of `email.notice.c3_reason.*` and the export's words. |
| P1-13 part 2 — staff applications, the screens                | Everything: tests of the rules its builder names, review, readings, browser specs (acceptance tests of part 2).                                                                                                                           |
| P1-18 — the control panel and the language control            | Browser specs at 390, 820 and 1440 px; a review of the side bar against the permissions of every role; readings.                                                                                                                          |
