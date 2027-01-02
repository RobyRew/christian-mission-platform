# Building a screen of the office

There is one app and one frame (docs/slices/P1-23.md, sections 1 and 3): every page behind the sign-in is drawn in
`apps/app/src/layouts/One.astro`, whoever opened it. This page is what a builder of a new screen of the office, the
pages under `/admin`, needs: the frame, where the menu comes from, the kit, and one whole example; docs/portal.md has
what is particular to a person's own pages. The look is docs/slices/P1-23.md, section 5: tokens of `packages/ui` only;
no script but the frame's own, those of the parts in "Completing, ticking and taking by the hand" and the one of the page
editor ("Asking before it is done").

## 1. The pieces

| Piece      | File                                         | What it does                                                                                                                                                                                                                                                                           |
| ---------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The frame  | `layouts/One.astro`, `components/shell/`     | The menu on the sand and the work on one sheet: the side bar with the season's card, the phone's bar with Menu and Receipt, the way back, the one `h1` with the views of the place and the actions, "Also here". `Panel.astro` hands its properties to it, and so does `Portal.astro`. |
| Its sheets | `layouts/one.css`, `panel.css`, `portal.css` | The frame (`sh-`), the page and the kit (`pn-`, `pk-`), and a person's own pages (`pt-`, `pe-`).                                                                                                                                                                                       |
| The places | `apps/app/src/shell/places.ts`               | The places with their names, drawings, groups, and the pages under each at today's addresses. A link of the frame comes from here and from nowhere else: when a place gets its short address, or two pages become one, this list changes.                                              |
| Its reader | `apps/app/src/shell/frame.ts`                | `shellOf` puts together what the frame draws for the person: the places by group, the season's card, the numbers, the bar of a phone (`barOf`), the views, "New" (`make.ts`), the sea of the season (`course.ts`).                                                                     |
| The pages  | `apps/app/src/panel/nav.ts`                  | `PANEL_PAGES`, the manifest of every page route under `/admin`, and the readers of the menu (`placesOf`), the views (`tabsUnderTitle`), "Also here", Settings and the way back. Who sees an item is asked of the route's guard (`sees`).                                               |
| The kit    | `apps/app/src/components/panel/`             | Card, Section, Table (Row, Cell), List (ListRow), Toolbar, Tabs, Stat, Badge, Empty, Notice, FormGroup, FormRow, SaveBar, SeasonPick, Help, Action; and `ChoiceChips` of `packages/ui/src/components/`.                                                                                |

## 2. A new page, step by step

1. **The route.** Its entry in `src/routes.ts` (the lead's file), with `page: true`.
2. **The manifest.** Its entry in `PANEL_PAGES` of `src/panel/nav.ts`, under the same pattern:
   - `label`: a message key, its name among the tabs, in "Also here" and in the way back.
   - `parent`: the pattern above it, where the way back leads. Every page but `/admin` has one.
   - Where a person reaches it from, one of:
     - An entry in the pages of a place in `src/shell/places.ts`. With `view`, its name among the views, it stands on
       the line of the title, where four are drawn at most; without, in the quiet row "Also here", where a page waits
       until it is merged into another. The first page of a place that opens to a person is the place's for them.
       With `at`, the links lead to a short address that is not the pattern's (a season's tasks, `/calendar/tasks`): the
       guard of the pattern still says who sees them, and a season that does not stand anyway is said as `?season=`.
       With `stead`, it is the place's page for whoever has none of those before it, and nobody else has a link to it.
     - `section`: a section of Settings (`SECTIONS`), in which every page is a tab. `usedBy` names the place that
       leads to it for whoever has no Settings. A season's own settings are the place Season settings. `apart` names a
       page of a part that is no section for whoever opens nothing else there: it stands in that place's "Also here".
     - `set`: a page of one record, drawn as a tab under its title (`page`, `application`).
     - `button: true`: a button of its parent opens it (an export, a new expense). "Also here" says it only to a
       person who may open it and not its parent.
     - `menu: true`: it is opened from the page of the person's own settings, and leads back to it.
   - `follows: true`: the page shows one season, which its address names as `?season=`. Every link of the frame to it
     carries the season chosen there. A page whose path has `[season]` follows without it.
   - `icon` (an `IconName` of `@robyrew/ui/icons`): where a page shows a drawing beside its name. A button that opens
     the page takes its icon from here (`panelPageOf(PATH)?.icon`), so that a phone, which draws the icon alone,
     shows the one the row shows.

   `apps/app/test/panel-nav.test.ts` fails for a page route without an entry, an entry without a route, a missing
   parent, a loop, a label that is not an English message key, and a page of the app, the office's or a person's own,
   that a role may open and the menu does not lead to.

3. **The page.** It reads what it draws through a loader of its own (`load.ts`, under `asStaff` of
   `src/staff.ts`), acts through its actions (`actions.ts`), and draws with the layout and the kit. It
   draws no `h1`, no way back and no tab of its record: the layout does.
4. **The words.** Every text a person reads is a message key with English, Romanian (tu) and Spanish (tú) in
   `packages/i18n/src/messages/{en,ro,es}.ts`.

The menu has three groups, in this order for everybody: Today and Messages, which are the person's; in the season's
card My trip, Calendar, People, Teams, Money, Materials and, last after a line, Season settings; under "The
organisation" All people, Website and Settings. A place leads to the first of its pages the person may open, and is not
there when they may open none. On a phone a person of the office with five places or fewer has all of them in the bar at
the foot; with more, four of them and Menu, which opens the same side bar as a sheet (`barOf`).

Nothing decides who sees a link but the route's guard: the places, the views, "Also here", the sections of Settings, the
rows of Today and a record's tabs leave out every page whose `GET` the person's roles do not open. A page never
hides or shows a navigation link itself.

## 3. The layout

```astro
<Panel
  title={title}
  locale={locale}
  names={{ '/admin/seasons/[season]': seasonName }}
  back={undefined}
>
  <Fragment slot="actions">…the page's buttons and links (Action)…</Fragment>
  …the page…
</Panel>
```

| Property        | Type                      | Meaning                                                                                                                                                                                                                                                      |
| --------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`         | `string`                  | The page's title, drawn as its one `h1`, unless the page is a view of a place, whose name is the `h1` then (`headingOf`); and the document's title before the organisation's name. On a failure, `t('error.server.title')`.                                  |
| `locale`        | `Locale`                  | The page's language (`staffRequest(Astro).locale`): the address's `?lang=`, then the one the person saved, then the browser's.                                                                                                                               |
| `names`         | `Record<pattern, string>` | The names of the records above the page, by the pattern of their page: a season's name under `'/admin/seasons/[season]'`. The way back is called by them; others have the manifest's labels.                                                                 |
| `back`          | `string` (optional)       | An address for the way back, for a page that is a step of another page's flow; without it the way back leads to the nearest page above that the person sees. A view of a place has none; a page of Settings leads back to its sections.                      |
| `documentTitle` | `string` (optional)       | The document's title when it is not the heading: a heading may name a person, the title of a tab does not.                                                                                                                                                   |
| `titleLang`     | `string` (optional)       | The language of the heading when it is a record's own name in another language than the page's.                                                                                                                                                              |
| `place`         | pattern (optional)        | The page of the manifest this one stands at, when its own address is an action's: a refused post drawn again at `/admin/applications/[application]/notes` gives `'/people/[application]'`, and gets that page's tabs and way back.                           |
| `help`          | `string` (optional)       | A sentence about the page, behind the "i" at the title's end. It takes the place of a paragraph before the work.                                                                                                                                             |
| slot `actions`  | markup (optional)         | The page's actions: at the end of the title's line at a desk. On a phone the main one keeps its words and another with an icon shows its icon alone, unless it is `labelled`; where the title leaves no room for them they stand under it, beside the views. |

The layout reads the pattern (`Astro.routePattern`), the parameters, the session and the actor itself.

**The season.** It is chosen once, in the frame, and carried in every address (`apps/app/src/panel/season.ts`). The
season drawn is the one the page's address names, in its path, by the record it opens or as `?season=` (an id or a
slug); without one, the one on the website, else the next to start. Its card has its name, its state in one line and
its sea, in the colour of its year (`shell/course.ts`) with the sun as far along as the season is; an archived one is
grey and says "Archived". The name opens the menu of the seasons, each with what waits in it, and New season for
whoever may make one; whoever has one season and may not make another has no menu. A phone has the card in Menu and
under the title of Today, and under any other title the name alone, while another season than the one that stands
anyway is drawn. A page that shows one season reads it from its own address as before and draws `SeasonPick` with it,
which says nothing while the frame says the same. A page draws no season's name beside its title. Before the first
season "New season" stands in its place, for whoever may make one.

A page of the organisation is of no season, and the frame writes the chosen one into its address. `withQuery`
(`components/staff/paths.ts`) keeps it in every link such a page draws to another page of the office, so an address
written with it needs no season of its own; a form sent by address (`get`) names it in a hidden field (`seasonCarried`).
A page that reads `?season=` itself, as what it shows or as a filter that may be taken off, stands in `OWN_SEASON` of
that file, and its links say their season themselves.

**The person** stands at the foot of the side bar, and as their picture alone at the upper end of a phone's page. Both
open the page of their own settings, whose address is one constant (`ME_PATH` of `shell/places.ts`); there is no menu
behind them. It holds each of its sections, the stand-in and the keys of one letter among them for the office, and the
sign-out (docs/portal.md, section 3).

**"New"** at the end of Today's title is a menu of what the person may make (`shell/make.ts`): an entry has the page it
is made on, and the page whose guard says who may make it when that is another. It is the page's main action, in the
orange; where Today has another one (writing to everyone on a mission day, the first season, the answer of an open
record) it stands in ink (`today/office.css`).

**A menu of the frame is a popover** (`popover="auto"`, `popovertarget`): the browser closes it on Escape, with the
focus back on its button, and on a press outside, without a script. A `details` element stays open until it is pressed
again, so none is a menu here. Menu, the seasons, New, and on a phone the views and "Also here", are the frame's
(`components/shell/ids.ts`). At a desk the side bar, the views and "Also here" are drawn in their place, from the same
elements.

**The number beside Today** is what the person can act on in the season of the frame and in the organisation
(`apps/app/src/panel/waiting.ts`): the things Today draws by name, asked by the same statements (`panel/queue/`). A new
kind of thing that waits is an entry of `ENTRIES` in `panel/queue/queue.ts`, with its count, its rows, the permission of
the page that answers it and how many people its rows name. Each kind is read under that permission, and is left out
where the person may not open that page. The numbers are counted once a request (`queue/remembered.ts`): the page of
Today reads them with its rows and the frame takes them from there. An archived season asks for nothing. Names on Today
are one record, "the names on Today", for each opening of the page. There is no bell: what the person has not read, in the
notices and in the chat, is the number beside Messages, and beside each of the two among its views.

**The search** (`apps/app/src/components/search/`) is a field under the organisation's name, in the side bar and in
Menu; "/" and Cmd K or Ctrl K open it. It is a form posted to `/admin/search`: the words are in the body, never in an
address, a log or a record. Its script, the one the frame carries, asks the same page for `?part=1` while a person
types. A new kind of thing to find is a reader of its own beside the list it belongs to (`find.ts` in the package),
with the reach and the record of that list; `components/search/find.ts` asks it only for whoever may open the kind's
page. That record says `search: true` and names nobody it found; History tells it as "Ana Example searched the
applications." once its subject has `sought` in `components/audit/acts.ts`. A line that leads to a page of no season keeps
the season of the frame (`hits.ts`, `keeping`).
A page is found by the manifest. When a page takes another name or moves, its old name goes into `OLD_NAMES`
(`components/search/pages.ts`) under the page that answers to it now, so that whoever types it still arrives. What a
person opened last is noted by the layout (`opened.ts`): give the page of a new kind of record its line there.
The things to do stand in it too (`components/search/commands.ts`): a new one is an entry of `COMMANDS` with the page
that does it, and `asks` where reading that page is less than doing it. It is offered to whoever passes that guard, and
found by its name and by its `….words` in the three languages; the search itself does nothing. `ofSeason` marks one
that changes the season in the frame and nothing else: it is left out while an archived season is there.

## 4. The kit

Every component is in `apps/app/src/components/panel/`. Import each by its file:
`import Card from '../../components/panel/Card.astro';`

| Component      | Properties                                                                                                                                                                                                                                                                                                                                                                              | Use                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Card`         | `title?`, `id?` (the heading's id; with `title` the card is a region named by it), `level?` (2, or 3 inside a Section), `description?`, `class?`; slots: default, `actions`.                                                                                                                                                                                                            | One form, one record's facts, one part of a page.                                                                                                                                                                                                                                                                                                                                                   |
| `Section`      | `title`, `id`, `description?`, `level?`, `class?`; slots: default, `actions`.                                                                                                                                                                                                                                                                                                           | A titled group of cards, a list, a table or tiles.                                                                                                                                                                                                                                                                                                                                                  |
| `Table`        | `caption`, `captionHidden?`, `columns` (`{ label, numeric?, hidden? }[]`), `class?`; slot: `Row`s.                                                                                                                                                                                                                                                                                      | A list of records. Its header stays at the top on a wide screen; below 768 px it is one surface of rows, and a row whose name is a link is opened by a tap anywhere on it.                                                                                                                                                                                                                          |
| `Row`          | `class?`; slot: `Cell`s.                                                                                                                                                                                                                                                                                                                                                                | One record of a Table.                                                                                                                                                                                                                                                                                                                                                                              |
| `Cell`         | `label` (the column's name, at the start of the cell's line on a phone), `head?` (the row's header), `id?`, `numeric?`, `actions?` (the row's buttons, without a name), `phone?`: `line` (name and value on one line, the default), `sub` (joined under the row's name: "Moldova, Example City"), `end` (at the end of the name's line: an amount, a state), `hide`; `class?`.          | One value of a record. An empty value or a dash is not drawn on a phone. A list a person scans gives most of its cells `sub`, `end` or `hide`. A Badge in the `head` cell stands after the name where there is room.                                                                                                                                                                                |
| `List`         | `label?`, `id?`, `level?` (2 or 3 makes the label a heading), `footer?`, `class?`; slot: `ListRow`s.                                                                                                                                                                                                                                                                                    | An inset grouped list, as a phone's settings: links to other pages, or rows of facts.                                                                                                                                                                                                                                                                                                               |
| `ListRow`      | `label`, `href?` (the row is a link with a chevron), `description?`, `detail?` (a value at the end, or under the name when it does not fit there whole), `icon?`, `badge?` (a count, or with `tone?` a word of state), `unread?` (a dot and bold words), `current?`, `lang?`; slots: default, controls at the end of a row without `href`; `end`, controls beside a row that is a link. | One row of a List; 44 points high at least.                                                                                                                                                                                                                                                                                                                                                         |
| `Toolbar`      | `locale`, `id?` (the sheet's id, unique on the page), `filtersLabel?`; slots: `filters`, `actions`.                                                                                                                                                                                                                                                                                     | The filters and actions of a list. On a phone a button opens the filters in a sheet from the bottom (a popover: no script).                                                                                                                                                                                                                                                                         |
| `Tabs`         | `label`, `tabs` (`{ href, label, current, later? }[]`), `id?` (the list's, for a second long set on a page).                                                                                                                                                                                                                                                                            | A row of tabs, the ones marked `later` of more than five in a list behind "More"; on a phone more than five are one button with the current page's name, which opens the list in a sheet (a popover: Escape and a tap outside close it). The layout draws a record's tabs from the manifest; use it only for tabs that are not pages of the manifest.                                               |
| `Stat`         | `label`, `value?` (a text, or a list with a line for each currency), `detail?` (lines), `parts?` (`{ label, value }[]`), `hint?`, `href?`, `icon?`.                                                                                                                                                                                                                                     | A tile with a number; a link into the panel with `href`. On a phone every tile is the name over the number, no icon; two counts stand side by side, an amount takes the row.                                                                                                                                                                                                                        |
| `Badge`        | `tone?` (`neutral`, `ok`, `warn`, `danger`, `info`), `class?`; slot: the word.                                                                                                                                                                                                                                                                                                          | A short word of state. The word says the state; the tone only adds a dot and a border. Its words wrap inside it, but in the columns of a wide table.                                                                                                                                                                                                                                                |
| `Empty`        | `title`, `text?`, `icon?`; slot: the action that fills it.                                                                                                                                                                                                                                                                                                                              | What is not there yet and what to do next; also the sentence of a failed read (`error.server.text`, icon `alert`).                                                                                                                                                                                                                                                                                  |
| `Notice`       | `tone?` (`done`, `refused`, `info`), `role?` (`status`, `alert`); slot: the sentences.                                                                                                                                                                                                                                                                                                  | A line the page writes itself. The line of `?done=` and `?error=` is `components/staff/StatusLine.astro`, drawn in the same look.                                                                                                                                                                                                                                                                   |
| `FormGroup`    | `title?`, `id?`, `description?`; slots: default (the rows), `actions`.                                                                                                                                                                                                                                                                                                                  | A grouped form: rows on one surface with hairlines between them, its buttons under the last row.                                                                                                                                                                                                                                                                                                    |
| `FormRow`      | `label`, `for` (the control's id), `hint?`, `hintId?`, `note?`, `noteId?`, `fault?`, `faultId?`; slot: the control.                                                                                                                                                                                                                                                                     | One field: the label over the control, and beside it in a group of 36rem. `hint` helps whoever asks, behind the "i" at the label's end, open when there is a fault; `note` is always drawn, for the few lines everybody must read: a rule that protects a person (a consent, a child's name, a private note), a limit, what is final once saved. The control names all three in `aria-describedby`. |
| `FilePick`     | `locale`, `id`, `name`, `words?` (the act, 18 characters at most; "Choose a file" without it), `kinds?` (what may be chosen, where the file's name will stand), `icon?`, `accept?`, `required?`, `asked?` (`aria-required` alone), `invalid?`, `describedby?`, `form?`.                                                                                                                 | One file of a form: a button in the page's words, the name and the size of what is chosen, and the same button to take another. The browser's own field stays under it for the keyboard and a screen reader, and is drawn where no script runs. Not for a receipt (`finance/PhotoPick.astro`), nor for a tile that files are let go on (`FileField`).                                               |
| `Help`         | `about` (what it helps with), `open?`.                                                                                                                                                                                                                                                                                                                                                  | The "i" itself, for a place no other component covers: inside an element of the class `pk-helped` that also holds the text, a paragraph of the class `pk-help-text`.                                                                                                                                                                                                                                |
| `SaveBar`      | `note?` (a short line, such as when it was last saved), `class?`; slot: the main button and at most one quiet way out.                                                                                                                                                                                                                                                                  | The last child of a long form: above the tab bar on a phone, at the foot of the window on a wide screen.                                                                                                                                                                                                                                                                                            |
| `SeasonPick`   | `seasons` (`{ id, name }[]`, the name written or in the three languages), `season` (the one shown, or its id), `url`, `locale?`, `parameter?` (`season`), `id?` (the list's, for a second one on a page).                                                                                                                                                                               | The season of a page, one tap in place of a menu and a "Show" button; the rest of the address is kept. One season is its name alone. It draws nothing where the frame's button shows the same season and offers every one the page does.                                                                                                                                                            |
| `ChoiceChips`  | `name`, `legend`, `options` (`{ value, label, href?, icon?, checked? }[]`), `type?` (`link`, `radio`, `checkbox`), `legendHidden?`, `required?`, `describedby?`, `invalid?`, `form?`. From `@platform/ui/components/ChoiceChips.astro`.                                                                                                                                                 | Two to seven choices in sight: links that filter a list (they scroll sideways on a phone), or the inputs of a form (they wrap).                                                                                                                                                                                                                                                                     |
| `Question`     | `title`, `lines?`, `does` (the verb, on its button), `kind?` (`primary`, `danger`), `icon?`, `keeps?`, `back?` (an address, when nothing was typed), `action`, `fields?` (the first press, `keptFields`), `enctype?`, `locale`, `id?`, `level?`; slots: default (a box, a name to type), `about` (over the lines).                                                                      | The question before an act that reaches people or cannot be taken back: "Asking before it is done" below.                                                                                                                                                                                                                                                                                           |
| `QuestionFold` | `opens` (the words of the button that opens it), `id`, and what `Question` takes but `back` and `keeps`.                                                                                                                                                                                                                                                                                | The same question for a row of a list, opened from its button                                                                                                                                                                                                                                                                                                                                       |
| `Action`       | `kind?` (`primary`, `secondary`, `quiet`, `danger`), `href?` (a link), `type?`, `icon?`, `labelled?` (keeps its words in a phone's top row), `name?`, `value?`, `form?`, `describedby?`; slot: its words.                                                                                                                                                                               | A button or a link drawn as one. A screen has one `primary`.                                                                                                                                                                                                                                                                                                                                        |

An instant is written in the season's or the organisation's time zone, never in UTC and never with the zone's name on
every line (`components/staff/words.ts`): `When.astro` (`at`, `zone?`) where it stands alone ("Today, 09:20", the
whole of it in its title), `whenText(locale, at, zone?)` for the same words as a text, `utcText(locale, at,
zone?)` inside a sentence ("Saved 2 Dec, 09:20"), which never says "today", since the sentences of the three
languages put "on", "pe" or "el" before it, and `fullText` for the whole.

A day is counted the same way: `dayIn(at, zone)` for a season, `organisationDay(at)` for what belongs to no season
(`@platform/core/season/time`), and `(now() at time zone s.time_zone)::date` in a query, in place of `current_date`.

A day is written in one order in every language, the day before the month (`siteDateLocale` of
`@platform/i18n/dates`, which `@platform/content/dates` gives too), on the pages, in the files and in the emails; a `dayText` of a page formats with it too.

Every `select` of a page is drawn by the panel's sheet, with one chevron and 44 points; a page draws none of its own.
`Translated` keeps English in sight and folds Romanian and Spanish under one line that says which is missing.

What is pressed is 44 points high under a finger, or it is a link inside a sentence. `layouts/panel.css` holds the floor of
every button ("Under a finger"), so a sheet may draw one lower for a mouse. A link that stands alone takes the class
`pk-reach`: its room grows around the words and its line keeps its place. Where two stand closer than 44 points, their sheet
opens the rows (`components/finance/money.css`).

A part of a record that reads what the rest of the page does not need is a component with its loader beside it, which
takes everything as properties, so that it can stand on another page. `components/season-pictures/` is one ("Pictures
to share", docs/slices/P1-21.md): closed it is a row that reads two counts and links to `?open=pictures#pictures`;
open it lists photographs, and that read is recorded, since they show people. Its links and the redirects of its posts
take their address from one function (`partPath` of its `paths.ts`). It answers `?done=` and `?error=` itself, with the
prefix `pictures.`, and its images come through routes of the panel, whose policy loads its own origin alone.

### Completing, ticking and taking by the hand

Three parts are quicker ways to use what a page has already (docs/slices/P1-23.md, sections 8 and 9). Each stands over
the page's own field, boxes and buttons, which post as they are where no script runs; the script adds nothing to what
is sent, and nothing that a button of the page does not do. All of them are drawn together by
`test/support/parts/Parts.astro`, which `tests/e2e/specs/complete.spec.ts` opens in a browser.

- `Complete` goes round one `<select>` or one text field: `locale`, `source?` (a route that answers in JSON; without it
  the choices of the select), `add?` (`{ name, text?, typed? }`, the last row, which posts what was typed under that
  name; `typed` is what a refused post had there, and the field holds it again), `icon?`, `placeholder?`, `inline?` (for
  a sheet), `label?`. A choice may carry `data-detail` and `data-initials`.
- A route behind it is `pages/admin/complete/<what>.ts` with an entry of its own in `routes.ts`, under the guard of the
  list it is of. It hands its reading to `answered` (`complete-answers.ts`), which takes the words from the body, reads
  nothing for one letter, and counts with the searches of the person. An answer is a line the person could have
  scrolled to; it carries no number and no address. There are two: `people` (`?of=application` for the application's
  id) and `places`, both with `?season=` for the page's season: build the address with
  `withQuery(path, Astro.url, { season })`, which keeps the language too. Without `?season=` the answers are of the
  season that stands. An answer that could not be read whole is a 500, and the field says that none came.
- `PickBar` stands at the foot of a list, inside the element marked `data-pick` whose rows are marked `data-pick-row`:
  `locale`, `count` (how many the server drew ticked), `clear` (the page with nothing ticked), `counts?` (the message
  that counts, `search.people`), `most?` (how many one press takes: with more ticked the bar says so, the buttons
  that would send them rest, and a team they are dragged over says the same and takes nobody); slot: what can be done. A
  thing in it marked `data-pick-key="m"` answers to that key.
  On a phone it is fixed at the window's foot, and the page keeps its height free under the last row (`--pk-bar`), so a
  list adds no room of its own.
- `DragArea` goes round rows and their targets: `locale`, `field?` (the name a card without a box is posted under). A
  row is `data-drag="id"` with `data-name`, `data-from` for the team it is in, and a `Grip` or `data-drag-anywhere`. A
  target is a `Target` (`form`, `field`, `value`, `name`, `team?`, `has?`, `of?`, `left?`, `note?`, `refuses?`,
  `fresh?`), or an element with `data-drop` that holds a button marked `data-drop-go`; letting go presses that button.
  Whoever cannot be moved has a box that is `disabled`, and is taken by nobody.
- `Face` is the round picture of a person, a team or a thing: `initials` or `icon`, `team?`, `small?`. The colour of a
  team is its place among the teams of its season (`teamsInOrder`, `teamColour`), and no page chooses one. There are
  twelve; from the thirteenth team on a colour comes again with a second mark, an open square and a ring around the
  initials. Whatever draws a team's square takes `--pk-team-mark`, which holds the colour with its mark.

### A record and its decision

The parts of a place whose rows open a record (docs/slices/P1-22.md, 3.1). A page puts them together and draws none of
its own: no second dated line, strip, "Undo" line or box to tick.

| Component                           | Properties                                                                                                                                                                                                    | Use                                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Beside`                            | `listName`, `record?` (`name`, `lang?`, `about?`, `back`, `place?`, `previous?`, `next?`), `sheetName?`; slots: `list`, `lead`, `tools`, default, `done`, `strip`, `question`.                                | The one child of `Panel`: a list and the record opened from it. From 80 rem side by side; below, the record is a page of its own. Without `record` the sheet holds what the place shows until a row is pressed. |
| `Strip`                             | `title`, `note?`, `action?`, `fields?`, `id?`; slots: default (the tick, or what is missing), `refuse`, `wait`, `accept`.                                                                                     | The step that waits and the buttons that answer it, at the foot. The strip puts them in order. Nobody who may not decide gets one.                                                                              |
| `DoneLine`                          | `done`, `then?`, `undo?` (`action`, `fields?`, `left?`), `tone?` (`done`, `told`); slot: one other way on.                                                                                                    | What was just done, with "Undo" for 30 seconds. One a page: over the strip, under the name where there is none, and at the top when no record is open.                                                          |
| `PersonList`, `PersonRow`           | The list: `title?` with `id`, or `label`; `level?`, `all?`. The row: `name`, `detail?`, `end?`, `weight?` (`plain`, `figure`, `late`), `href?`, `current?`, `lang?`, `id?`; slots `tick`, `action`.           | Rows of people or things under the name of their kind. A row leads and the record decides: it has a button only where it says all there is to know (Remind, Mark paid).                                         |
| `DatedLine`, `LineStep`, `LineMark` | The line: `label`, `t`, `steps?`, `direction?` (`auto`, `down`), `hours?`, `small?`. A step: `name`, `state`, `when?`, `note?`, `href?`, `today?`, `hours?`; slots default, `end`. A mark: `state`, `small?`. | The course of a season, of a person's way to the camp, of a team's money, of a day. Its grammar: docs/plan/05-design.md §2.                                                                                     |
| `Tick`                              | `id`, `name`, `label`, `value?`, `checked?`, `labelHidden?`, `note?`, `describedby?`, `required?`, `invalid?`, `form?`.                                                                                       | One box to tick with its words, in one target.                                                                                                                                                                  |
| `FileField`                         | `id`, `name`, `words`, `drop?`, `accept?`, `capture?`, `note?`, `held?`, `quiet?`, `multiple?`, `required?`, `invalid?`, `describedby?`, `form?`.                                                             | One field for a file, in the page's words instead of the browser's button.                                                                                                                                      |
| `PlaceIcon`                         | `place`, `size?`.                                                                                                                                                                                             | The one drawing of a place, in every menu and wherever a page speaks of it.                                                                                                                                     |

`Beside`, `Strip`, `DoneLine`, `PersonList` and `PersonRow` stand in `components/panel`; the last four rows are of
`@platform/ui/components`, for the portal and the site too, and take every word from the page (`t` is its
translator). The comment at the head of each file shows it in use.

```astro
<Panel title={t('…today')} documentTitle={t('…application')} locale={locale}>
  <Beside listName={t('…whatWaits')} record={{ name, about, back, place, previous, next }}>
    <Fragment slot="list">
      <PersonList title={t('…applications')} id="applications" all={{ href, label }}>
        {rows.map((row) => (
          <PersonRow {...row} current={row.id === open} />
        ))}
      </PersonList>
    </Fragment>
    <DatedLine label={t('…way')} t={t} direction="down">
      …
    </DatedLine>
    {done !== undefined && (
      <DoneLine slot="done" done={done.said} then={done.next} undo={done.undo} />
    )}
    <Strip slot="strip" title={t('…answer')} note={until} action={statusPath} fields={kept}>
      <Tick id="email" name="email" label={t('…email')} checked />
      <Action slot="refuse" kind="danger" name="to" value="declined">
        {t('…decline')}
      </Action>
      <Action slot="wait" name="to" value="waitlisted">
        {t('…waitingList')}
      </Action>
      <Action slot="accept" kind="primary" name="to" value="accepted">
        {t('…accept')}
      </Action>
    </Strip>
  </Beside>
</Panel>
```

- A row's link is the record's own address and says which list it came from (`?from=today`). The page loads that list
  and the record, and the record keeps its guard, its reason and its recorded read; `Beside` reads nothing. A person
  does so: `applications/Detail.astro` draws its parts into `RecordPage`, or into `today/RecordBeside` when the address
  says it was opened from Today, and the pages that take its posts draw it again in the same one. Beside it stand the
  people of the season in five folds (`people/PeopleBeside.astro`, one reading recorded as such), or what waits: the
  list of Today holds the first three of a kind and the open one, wherever its place is (`readBeside`).
- A person has one record: `/people/<application>` for their application of a season, `/everyone/<person>` for whoever is
  not in the season of the frame, which leads on to the first when they are. The addresses of before lead on after their
  own guard; the posts stay where they were. It is one page: the line of steps (`applications/course.ts` says what each
  step holds and for whom), what they wrote, then Private and History, closed.
- Private: a button for each part the reader has a way to. It is a link with `?open=<part>`, which reads that part alone,
  under its own permission and with its own line in the record of reads; the next one closes it. The page says nothing of
  a part before, not even whether it holds anything. Only whoever must give a reason gets the form of the reason. A new
  private part gets a `PrivatePart` of its own (`applications/words.ts`) and its reading there or in `applications/around.ts`.
- What is rare stands behind the three dots (`people/Dots.astro`), each row for whoever the guard of its own route lets
  through; what changes the account opens a sheet over the record (`?access=merge`, `people/access.ts`).
- `Panel`'s `title` stays the place's name. The record's name is a heading under it, takes the focus when the page
  opens and is described by the line of `done`, so a screen reader says what was done right after the name.
- The strip follows the step: "Answer" with three buttons, then "Still missing" with "Remind". The order is refusing,
  waiting, accepting, and the last is the page's one orange button.
- "Undo" goes after 30 seconds without a script, sooner on a page that names its `left`. The page that takes the press has to refuse a late one, and keeps
  "Reopen".
- When the last one is answered and no record is open, the line of `done` stands first on the page and the reader is put
  there: under the tabs on a phone, at the top of the sheet at a desk.
- A page may write a slot by a condition (`{may && <Strip slot="strip" … />}`): `Beside`, `Strip`, `PersonRow` and
  `LineStep` draw nothing around a slot that turned out empty. `Astro.slots.has` alone says yes to such a slot;
  `slotMarkup` of `@platform/ui/slot` reads what is in it.
- An act that asks first: the page draws the `Question` of the server in the slot `question`. It lies over the record as
  a sheet and takes the focus.
- Enter in the strip's tick or field answers nothing. A browser would press the first button of the form, the refusal.
- At a desk the sheet scrolls by itself, its head and its strip stay, and the list keeps still from one record to the
  next. The row that is open is brought into sight in a browser that knows `scroll-initial-target`; Safari and Firefox
  begin a long list at its top.
- `late` is amber and always has its word ("Due Friday", "3 days late"). Red is a refusal or a fault.
- An `Action` with an icon in the slot `tools` is the drawing on a round ground, and its words are its name.

### Asking before it is done

What can be undone and tells nobody is one press. What sends an email, tells people in the portal, changes several
records at once or cannot be taken back is asked about first, by the server, as the second step of the same form:

1. The first press posts the form as it always did. The page finds no answer in it (`answerOf(form)` of
   `components/panel/question.ts` gives `ask`), checks it as the act would, refuses what the act would refuse, changes
   nothing and draws the page again with a `Question` over it, with status 200.
2. The button of the question posts the same fields (`keptFields(form, drawn)` gives them, but the ones the question
   draws itself) with `confirm=yes`, and the page does it.
3. The way back posts them with `confirm=no`, and the page draws its form as it was typed. Where nothing was typed it
   is a link to the page (`back`).

The title names the act and its object ("Decline Elena Example?"). The lines say who gets an email and how many, who
does not, and what cannot be taken back; the words they share are `panel.question.*`. A box to leave the email out
stands in the question, beside the number, as it was left in the form before it; a form that had no other use for it
leaves it to the question (a season's state). The button repeats the verb of the first press. The number is read by
the reader the sending uses, or beside it in the same module, so the two do not drift. What the act takes away for
good is said even when the act itself can be undone (a place in a team, when an accepted person is withdrawn or
reopened). A sentence names at most five people (`whoText`); more are their number, and their names fold under it
with what holds for each.

The question carries what it was asked about: the version of the record, or a stamp of what it counted. The act
compares it under its lock, so a second press, or a page drawn before a change, is refused as `stale` (409), changes
nothing and sends nothing.

The question is a sheet over the page it was asked from: in the middle at a desk, from the bottom on a phone, the page
behind it dimmed. The server draws it open. The one script of the kit opens the same sheet as a modal one, so that the
page behind it is out of reach, and makes Escape the quiet button; without it the browser keeps the page behind out of
reach where it knows `interactivity`, and the quiet button goes back. The slot `about` stands over the lines: the email
as it goes.

The title takes the focus, not the button: a second Enter answers nothing. Nor does Enter in a field or on a box: a
form whose first button acts begins with one that sends nothing (`formmethod="dialog"`, out of sight and of reach). A
button that is switched off does not do it, as the browser passes over it to the next. `QuestionFold` is for the removal
of one thing in a row of a list. Its button opens the sheet (a popover, no script), which is in the page from the start,
so opening it posts nothing.

Words typed by hand that name a village, a team or a leader still a secret are asked about too, and never refused
(docs/slices/P1-24.md, rule 6). The server compares them (`findSecrets` of `@platform/season/teams/secret`), folded for
accents and case, whole words only. A form that saves draws `SecretQuestion` (`words`: the names found and who would
read them; `action`, `fields`, `locale`), with "Save anyway" and "Change it"; words that said the same to the same
readers before ask nothing. A form that asks already before it sends adds `secretLines` to its own lines, so that one
question asks both, and its way back is "Change it". A form added for texts that others read does one of the two.

`components/season-editor/WebsiteAsk.astro` is the button that shows a season on the website or takes it off, with its
sheet, for any line that names a season: `<WebsiteAsk season={season} shown={shown} locale={locale} />`, where `shown`
is the season the website shows now. Its route does nothing without the answer, nor when another season than the one the
sheet named would give way by then (`instead`).

A message by email asks at `?ask=send` of its draft (`ASK_SEND` and `asksSend` of `components/campaigns/paths.ts`), and its
sheet takes the moment too: now, or another day. The answer carries the number of people the question named.

The page editor asks before typed text is left (`components/page-editor/Leaving.astro`): save it, let go of it, or keep
writing. Only a script knows that something was typed, so the sheet waits in a template and the script beside it opens
it; without one the page says that each block is saved before another is opened. That script also asks the server for a
sign of life before it sends what was typed: with no answer the page stays, and says so beside Save. It is the editor's
alone, for a page of several forms where saving one draws the others again.

### The second step over a form

An act whose route asks a fresh sign-in (`recent` in the manifest) refuses the post of an older one. A form of `HELD_FORMS`
(`apps/app/src/held-form.ts`) is not lost with it: the middleware seals its fields on the server for 15 minutes, for this
account, this browser and this address, and answers with the same page, the form as it was typed and the sheet "Confirm
it is you" over it. The step comes back to the form, where the fields are given once. Nothing is done by itself: the
person presses the button again. The worker removes what ended (`0087_held_form.sql`).

For another form, name the pattern of its route and its fields in `HELD_FORMS`: every page that asks a recent sign-in of
its own post is there, and a route without a page keeps the bare refusal. A form that is a tick or a button alone names
no field: nothing is kept for it, and its page draws the second item below and nothing else. A field that holds a
password, a code, a token or a file has no place there. The page then

1. reads `const held = await heldForm(Astro)` and draws its fields from `held?.fields`;
2. draws `<SecondStep back={…} locale={locale} />` once, where `back` is its own address with the part of the form
   (`#grant`);
3. draws `<StepDone locale={locale} />` in the form: after the step it says that nothing is saved yet. Both are in
   `components/step-up/` and draw nothing on any other request.

### An answer that can be taken back

The email of a change of status waits 30 seconds in the queue, and whoever made the change can take it back for as long
(`undoable` and `undoStatus` of `packages/apply/src/staff/decide.ts`, `0085_answer_undone.sql`): the application is as
it was, its email is withdrawn, and the history and the record of changes each take a line. The database refuses it once
the 30 seconds are over, once the email has begun to leave or was tried once, for anybody else, and when anything
changed the application since. Two quick presses, of an answer or of "Undo", lead where the first one does and change
nothing more (`pressedTwice`). The page that opens after the change names it in its address (`?changed=`,
`components/applications/answered.ts`) and draws one `DoneLine`, which posts to `/admin/applications/[application]/undo`
and whose `left` is how many of the 30 seconds remain. A list whose change it offers to take back draws the same line
with the same address.

### Remind

One email that names only what a person still misses, once a day (`docs/slices/P1-22.md`, section 6, item 2). The parts
are in `components/applications`, the store in `packages/apply/src/staff/remind.ts`, the post at
`/admin/applications/remind`. It is for whoever holds `campaigns.send` at the person's place. The store also sends one
of a contribution alone under `contributions.set`: the contributions ask and send it
(`components/finance/contributions/remind.ts`), and Today does for the rows of that kind.

- A row or a strip of one person: `<Remind application={id} from={here} describedby={…} locale={locale} />`, and
  `parent` for "Send again" beside a parent's consent. It is a link to the same page with the question over it, so that
  page has `<RemindDone locale={locale} />` and `<RemindAsk locale={locale} />` under its title.
- Ticked rows: the list's form has an `Action` with `formaction={remindAddress(view, url)}` and each row's `item`. The
  question is drawn over the table of applications, which keeps the ticks when it is gone back from.
- `lastReminders(client, ids)` gives a screen the day of the last reminder of each person and what it named, for "Asked
  on 3 June" beside a parent's consent. A reminder of the contribution alone is not given to whoever may not read
  contributions, and an earlier one that named something else is given in its place.
- Who is left out is said by name and with the reason. A person who switched reminders off gets none. Neither does
  somebody accepted in the last 35 seconds: that answer can be taken back, and its own email has not left.

### The list of people

`/people` is one screen, `components/applications/TableScreen.astro`; a post it answers draws it again
(`docs/slices/P1-22.md`, 3.4). What `components/applications/people.ts` reads for it, each under its own permission: the
applications and their groups (`applications.read`), the teams (`teams.read`) and the contributions. What the person may
not read is not drawn, not counted and not kept in the address (`toldOf`).

- A season without a column chosen is drawn as rows (`People.astro`); columns, or every season, as a table
  (`Table.astro`). An address without a season is the one in the frame; `season=all` is every season, and
  `tableAddress` writes it.
- `Sheet.astro` is a sheet over the list: to narrow it, to export it, to change several. A button opens it as a popover;
  the server draws it open for an address that asks (`narrow=1`, `export=1`) and for a post that was refused. With `tick`
  (`ticksOf`) the export's sheet is for those alone, through a fresh sign-in too.
- A search looks under the filters first, then among everyone of the season, and only then in the other years
  (`readScreen`). "Is not in this season" is said to whoever reads all of it (`whole`).
- The main button reminds as many as one post takes, whoever was never reminded first (`toRemind`).
- In an archived season nothing but the export is offered for the ticked rows.
- The teams beside the ticked rows are `components/teams/MoveTo.astro`, drawn once that file is there (`move-to.ts` says
  what it gets). It stands in the columns the rows keep for it from 80 rem, and is a sheet on anything narrower.

### All people

`/everyone` is everybody over the years (`components/people/directory/`, docs/slices/P1-23.md, section 7). The database
gives it in pages of 50 with the number of each chip (`everyone_list`, 0102), under `applications.read` for the
organisation, and records each read as the directory's.

- The chip, the filters and the page stand in the address. The words of a search do too, sealed for whoever typed them
  (`find.ts`), because a name enters no address: the search is posted to `/admin/people`, which answers with the address
  of the list. For a colleague the same address is the list without the search.
- Whoever only left an email is a row with the address masked, for a reader who keeps the subscribers too. It has no page.
- Who holds a role is told to a reader who gives roles (`roles.assign`), as the lists of the roles are; for another the
  chip "With a role" is not drawn. Whoever was erased is in no list, and a merged record has no box.
- A mark is a year somebody came, a ring an application that waits. The last team is named once it is out; before that
  the row says "Placed" and the face has no colour.
- The ticked rows post to `/everyone/invite`, `/everyone/write` or `/everyone/export`. Each asks for its own permission
  for the organisation, and for reading the list too, since its answer draws it. A page gets its rows from
  `postedRows` (1 to 50, each once).
- "Invite to a season" is offered while a season takes applications (`seasonToInvite`). Its question says to how many it
  goes and names whoever is left out, with why. `season_invitation` holds one a person and a season, so a second press
  writes to nobody twice; an address somebody left and the person whose it is count as one. For somebody under 18 the
  email goes to the parent; the server alone opens that address.
- "Write" begins a draft to the ticked people and sends nothing. "Export" is a sheet whose file asks for a recent sign-in.

### Messages

`/messages` is one address behind the session alone (`docs/slices/P1-23.md`, sections 4 and 10). The page asks
`inboxActor` (`components/messages/who.ts`) for what the guard of `/admin/inbox` asks, the roles with the second step:
whoever passes gets the inbox, everybody else "For me", and no message is read for them. `/messages/<id>` has the inbox's
guard. The forms of a message post to `/admin/inbox/<id>`, whose GET leads on to `/messages/<id>`.

- A page of the place (Chat, Sent, Surveys) stands under it by its line in `shell/places.ts`. Its button for a message
  to many people is `components/messages/NewMessage.astro`, drawn for whoever may write one.
- The list and the open message are drawn by `components/inbox/InboxScreen.astro`, side by side from 80 rem and one at a
  time on anything narrower. No message opens by itself, because opening one is a read that is recorded.
- What waits for an answer stands first, under its own heading (`toAnswer` of `packages/contact/src/inbox.ts`): open, no
  spam, and nothing sent since it came. Today counts and names the same (`panel/queue/messages.ts`), and opens a message
  in its sheet with the same parts (`?from=today`).
- An answer ends with the name of whoever sends it and the organisation's (`signatureOf` in `components/inbox/actions.ts`),
  which is one of the eight paragraphs an email takes. Every form carries the version it was drawn from: one that is
  stale changes nothing, keeps the typed text and shows the newer answer.
- An offer of a place fills in the sheet that adds it (`Offer.astro`, `AddPlace.astro`); a place that is there already
  is said, not added again.
- "For me" (`components/notifications/ForMeScreen.astro`) marks what it showed as read when it was opened, except for a
  page the browser fetched ahead (`forMe.ts`). A row about a team says so without its name.

A survey (`/messages/surveys`, `docs/slices/P1-22.md`, 3.7) is one page that follows its state
(`components/surveys/SurveyScreen.astro`): a draft is changed and sent, one that takes answers counts them and names who
is missing, a closed one is its results. The list stands beside it as in the inbox.

- `components/surveys/screen.ts` reads both pages. The forms post to `/admin/surveys` and `/admin/surveys/<id>`, which
  draw the same page when a post is refused, and lead on at a `GET` (`lead.ts`). The line of `?done=` is drawn only when
  the survey is in a state its act leads to (`doneLines`).
- What the address asks for lies in one sheet over the page (`view.ts`): `?change=words|who|day`, `?question=`, `?add=`,
  `?see=`, `?asked=all`, `?answer=`. A draft is saved one part at a time (`survey.save` with `part`).
- Who was asked and what they said are recorded as reads, so the list opens no survey by itself, and what was said to one
  that still takes answers is read with `?said=yes` alone (`load.ts`).
- The questions are the season's, one set for all its surveys (`asking.ts`). Their draft is published when a survey is
  sent, in the same transaction; the question before it carries the version that was seen, and another one is refused.
- A team that is a secret is said of a person or of a line of the results without its name (`teamText`, `teamLineText`).

A message to many is written at `/messages/new`, gone on with at `/messages/new/<id>` while it is a draft, and read at
`/messages/sent/<id>` once it left or waits for its day; `/messages/sent` lists them all (`docs/slices/P1-22.md`, 3.7).

- The form (`components/campaigns/ComposeScreen.astro`) has one choice of to whom, `WHOM` of `written.ts`, which stands
  for an audience of the store, and one of how. An email posts to `/admin/campaigns`, a message in the app to the
  `announcements` of its season, by the `formaction` of its button. The addresses under `/admin` draw the same page when a
  post is refused, and lead on at a `GET` (`lead.ts`).
- Every button of a draft carries the whole form and saves it first (`DRAFT_ACTIONS` of `actions.ts`): "Another reader",
  "Send to me first" and "Send" too. A message in the app has no draft: its question carries what was typed.
- The text of the reader's language is shown with a real reader's name, which is a recorded read. Whoever has no text in
  their language gets the first the message is written in (`fallbackOf`).
- In the app a message is for the whole season or for some of its teams (`announcement.teams`, migration 0099). The
  database gives one of a team to whoever is on it and has opened it, and to nobody before.
- Whoever sends in regions alone chooses one of theirs (`within` of `ComposePage`), and Sent says the region of such a
  message in the place of "Whole season".
- Sent says to how many of how many, whose address sent it back and who was left out and why (`campaign_results`).
  Opening a message reads those names, so the list opens none by itself. An address is said to whoever reads the
  applications there (of a subscriber: who keeps the subscribers), and of a message to teams the names of those who have
  it and of those it waits for only to whoever reads the teams, because they say who has opened theirs. The others read
  the numbers.
- The subscribers are at `/messages/subscribers`, with no way to write to them: the field on the site promises that
  nothing else is sent.

### Money

`/money` is one place with three views, Overview, Expenses and Contributions (`docs/slices/P1-23.md`, section 4), behind
`money.view` in any place: the database gives the seasons and the teams the reader reaches. The addresses of before keep
their guards and their posts, and lead on when they are read (`components/finance/lead.ts`).

- The overview and the money of a team are one screen, `components/finance/MoneyScreen.astro`. What it is drawn with is
  read in `screen.ts` and `season.ts`, also when a refused post draws it again with its status and what was typed.
- The bar has four parts, in the order money moves: accepted, to review, with the leaders, not handed out
  (`budgetParts` of `overview.ts`). A sum without a rate is counted in none of them and is written beside them. An
  expense that is a draft is no part of it: its money is still counted with the leader (`readCarried` of `summary.ts`).
- Each team has one line of what happens next and by whom (`nextOf` of `next.ts`): what the reader has to do comes before
  what somebody else has to, and nobody is asked to confirm a sum before the season's last day.
- "Edit the plan" (`?edit=plan`) puts fields in the table and has one Save, which is one transaction (`savePlan` of
  `packages/season/src/finance/budget.ts`). Teams that together get more than the season has are saved with a reason. A
  sum somebody else set meanwhile refuses the whole save: what was typed stays, and "Now" under the field says the other.
- Whoever sets the plan and sees no money of the season has the plan alone at `/admin/money/budget`
  (`PlanScreen.astro`), without what is spent and without a link to a page of Money that is closed to them.
- `/money/teams/<team>` opens beside the table from 80 rem and is a page of its own on anything narrower. `?do=` opens one
  of its questions: `hand`, `void`, `return`, `close`. While cash is not confirmed or an expense is not decided, the line
  of the balance says only what it would be. Whoever confirmed the sum gets neither the review nor the close.
- A team that gives cash back is closed with who received it and on which day (`0097_cash_returned.sql`). The people
  offered are those who hand cash out in the season, without the leaders of the team and without anybody its cash was
  handed to; the database asks the same of the one who is written down.
- `/money/expenses` is one screen, `components/finance/expenses/ExpensesScreen.astro`: the list by team with the open
  expense beside it from 80 rem, one at a time on anything narrower. `screen.ts` reads it for every address that draws
  it, `board.ts` has the chips, the teams and the round that Later and the next one follow. With `?from=today` what waits
  on Today stands beside it, and the round is that one.
- A decision is posted to `/admin/money/review/<expense>`, what an author does to `/admin/money/expenses/<expense>`. Each
  answer carries the version it was drawn from; one that came second says who was faster and changes nothing.
- Whoever reviews and sees no money, a stand-in who was given `expenses.review` alone or a role made for it, has the same
  screen at `/admin/money/review`, read by the review. `components/finance/reach.ts` says by which permission somebody
  reads the expenses and at which address they have them; a link to an expense that such a reader may follow is
  written with its `expensesHome`.
- `?export=1` opens the one sheet of the export over the list. Without the receipts it leads to the file, with them it asks
  for a pack, which stands in the sheet once it is asked.
- `/money/contributions` is behind `applications.read_contribution` (`components/finance/contributions`); its posts stay
  at `/admin/contributions`, under `contributions.set`. A role of the role editor may hold that in one region, so what a
  row offers is asked of the row (`changesOf` of `load.ts`), never of the season. What was paid is written down on the
  day it is marked paid (`0098_contribution_paid.sql`), and `Undo` stands for 30 seconds on the page the press came from.
- `/money/kinds` has the kinds of expense, those the season does without under them, and `/money/rates` the exchange rates
  (`components/finance/kinds`, `components/finance/rates`), both lists of the next part. A day of rates is one form with one
  reason: what was changed corrects the rate it stood for, what was left is left (`performRateAction`). A rate has no Undo,
  since its correction is the way back.

### A list of the settings

What the organisation keeps a list of is drawn with `components/lists`: `/settings/places`, `/settings/churches` (the
regions over the churches), `/settings/contact`, `/money/kinds`, `/money/rates`. Each posts to the address its page had
under `/admin`, whose GET leads on with what it said (`leadOn` of `posts.ts`), and a refused post draws the same list.

- `Block` is a titled group with "Add", which opens the fields of a new one in place, and in `end` what else closes its
  line, such as the month before and the month after of the rates. `Row` is a line with its name, what
  stands under it and its value; it opens on what it holds, one of its `group` at a time, and with `still` it does not
  open. `valueSays` is what a screen reader hears before a value that does not say what it is.
- `Edit` is the form of a row: its fields, in `acts` the quiet buttons of the row (`Act`, which post their act in `do`),
  and Save once something changed. An act saves nothing that was typed beside it, moving a row apart.
- A key, a place in an order or whatever else the machine can say is not asked (`keyOf` of `key.ts`).
- What was put away stands behind one line (`Fold`). An archiving, a removal and a merge are made at once and have their
  Undo in the line over the list, as long as the record is as the act left it.
- A form refused for a field keeps the version it was read at (`versionIn`), so that sending it again writes over nothing
  somebody else saved. A fault no field asks for is said over the list (`beyondFields`). The page begins at the first
  field to correct.

### Access

`/settings/access` is who is always in the office and what each holds, the people of the seasons under them, and who
stands in for somebody now; `/season/roles`, in the settings of a season, is that season's own. Both draw
`AccessScreen.astro` (`components/roles`) from one reader (`load.ts`) and the same rows (`rows.ts`), behind
`roles.assign`. The posts stay at `/admin/roles` and `/admin/seasons/[season]/roles`, whose GETs lead on but for a form
that comes back from the second step (`page.ts`).

- A sheet has an address: `?give=1` ("Give access", with `?role=` chosen already) and `?open=<id>` for one role or one
  invitation; `?all=1` adds what is over. Without a script each is a page, and the person is chosen among who holds
  something already or named by their address.
- "How long" and "Region" are asked of the roles they are a question for (`asksOf` of `actions.ts`, by the places the
  reader may give the role in). A role that is asked how long is given for good to nobody by leaving the question out
  (`placeOf`). A role the reader gives for the season in hand alone is asked nothing, and its row names the season.
- A System Admin who waits for a second step is not counted as one (`lone` of `rows.ts`): they could help nobody back in.
- The line under a role and the table of what each role may do, `/settings/access/roles`, are made from the roles as the
  tables hold them (`lines.ts`): a permission that is added needs its area there and its name in
  `roles.permission.*`, and no sentence is written by hand. A column leads to the editor of its role,
  `/admin/roles/definitions/[role]`, for whoever holds `roles.define`.
- The leaders in the list come from the teams (`leadersOf` of `packages/season/src/teams/leads.ts`): made in Teams, read
  with `teams.read` alone, and named by nobody while the teams are a secret (docs/slices/P1-24.md, 2.3).
- Who stands in for a role of a season is ended on Access by the address of that season, as the role is held there. A
  person's own are at `/admin/delegations` (`components/delegations`). One whose giver is suspended says on both that it
  is paused, and not why; it can still be ended (docs/slices/P2-11.md, choice 3).

### The automatic emails

`/settings/emails` lists every email the platform sends by itself, by the moment it is sent (`moments.ts` of
`components/email-templates`), and `/season/emails` those a season may have words of its own for. The addresses under
`/admin` lead on after their own guard and keep the posts.

- A key added to the catalogue is put in `MOMENT_KEYS`, or in `UNLISTED` with the reason; `test/email-moments.test.ts`
  compares the two with the catalogue. An email whose words are fixed opens on the letter alone.
- The letter beside the form (`letter.ts`) is made from the words of the form with invented people, once by the server
  and again by the script of the page (`editor.ts`) as somebody types. A chip puts its hole where the caret was last.
- "Send me one" sends the words as they stand in the form, saved or not, to the confirmed address of whoever pressed it.
  Its kind is `template.test`, so it is counted apart from the emails to people. One person is sent ten at once and one
  more every three hours (`TEST_LIMIT` of `send.ts`), fewer than the twenty a day an address takes, after which an email
  is never sent; the next is refused with 429 and keeps what was typed.
- What an email may name is decided in `packages/email/src/templates`, for a save and for a test alike.
- Words that name a village, a team or a leader that is still a secret are asked about before they are saved
  (`SecretQuestion.astro`): of the season for its own words, of every season within reach for the organisation's.
- An email of an archived season opens on its letter alone, and a post that would change its words is refused with 409
  (`performPost` of `actions.ts`).

### The server

`/settings/server` is behind `system.manage` (`components/server`). Its posts stay at `/admin/system` and `/admin/chat`,
whose GETs lead on. Whoever may restore access to the chat and does not keep the server, as a Director, has no Server in
Settings: that part is the page "Chat access" at `/admin/chat`, in "Also here" of Messages.

- `verdictOf` (`verdict.ts`) makes the headline and the faults from the figures and nothing else. The headline is the
  first fault, in the order of what is lost while nobody looks. A part that could not be measured is named under it, and
  "All is well" is said only when there is neither.
- The space is that of the disk the folder of the uploads stands on (`disk.ts`), as an ordinary user sees it.
- Failed work is named for a week, unless a later job of the same kind and payload took its place (`failed.ts`). "Try
  again" puts it back in the queue with `retry_jobs` (`0104_failed_work.sql`), the oldest thousand at once, and is
  recorded as `job.retry`.

### Personal data

`/settings/data` (`components/lifecycle`) has what people asked for about their data, the seasons whose data is due to go,
and how long everything is kept, the last two for whoever holds `seasons.delete_data`. The posts stay at the addresses the
pages had under `/admin`, whose GETs lead on; whoever deletes data and does not see the requests has those two parts at
`/admin/lifecycle`.

- `listRequests` gives the open requests by the day they are due, one month after each came, counted by the days of the
  organisation's zone. A copy that is made and an erasure that is carried out close the requests they answer
  (`0105_history.sql`, `erasure_answers`); a correction is marked done by whoever made it. Who was erased stands with the
  seasons that are due, for whoever holds `seasons.delete_data`.
- A correction says what is wrong in the person's own words (`data_request.words`, `0106_correction.sql`), which the
  office reads in its row. They are emptied as the request is closed, and no address, log or record has them.
- A post refused for an old sign-in is drawn as the same page with the question over it, so an address of before leads on
  only when `locals.held` asks nothing.

### History

`/settings/history` (`components/audit`) is one list of the changes and the reads, given in pieces by `history_trail`.

- `acts.ts` gives an action or a subject its verb and its thing, `things.ts` puts it among what the filter offers. A new
  one goes into both: `test/history-acts.test.ts` and `test/history-things.test.ts` name what is missing.
- A name, a reason and the rows about one person are read under the permission of the thing itself (`load.ts`). A read of
  private answers names whose they were only to whoever opens them without a reason, and never to that person: what is
  recorded by the application asks `application_opens_sensitive` too (`closing`). About a person (`?about=`, from "Who
  opened this") such reads are left out, and the page and the file say so (`partly`), whether there were any or not.
- `history_trail` finds the reads about a person by their own index (`data_access_event_things`) before it puts them in
  order.
- `/settings/history/file` gives what the page gives, 5,000 rows at most, to whoever holds `audit.read` and
  `exports.people`, with a recent sign-in, and is recorded as an export.

### Arrivals and Figures

Both are views of People (`docs/slices/P1-23.md`, section 4); `/admin/travel`, `/admin/statistics` and
`/admin/statistics/seasons` lead on to them after their own guard.

- `/people/arrivals` groups the travel details of the accepted by day and hour (`components/trip/arrivals.ts`). Who
  fetches a person (`0091_arrivals_figures.sql`, `packages/apply/src/trip/fetch.ts`) is an account of the season's staff
  or teams, or a name in words. One who withdrew, was suspended or left since is nobody, and the person stands among
  those without a driver again. The person's own change of their travel makes an open sheet stale and is told on the
  row until a driver is named again, the same or another. They read the name, and nothing else, in My trip;
  somebody of a team has no name there while the teams are a secret, as a leader mostly fetches their own.
  `?fetch=<application>` opens the sheet that asks, `?remind=travel` the reminder for whoever has said nothing, which
  asks before it sends and is for whoever holds `campaigns.send` for the organisation, the season or a region.
- `/people/figures` reads each part in a transaction of its own (`components/reports/figures.ts`), so that one that
  cannot be read is told in its place and the others are drawn. The weeks count from the day registration opened, and
  last season is compared as it stood on the same day after its own. The choice of the weekly email is posted to
  `/admin/statistics`.

### The settings of a season

`/season` and the sections beside it (`components/season-editor/`, docs/slices/P1-23.md, section 5). `SettingsFrame` draws
the season's sea, its name and the list of the sections (`SectionList`), which on a phone stands at the end of the first
one. The season that stands is said in no address, another as `?season=`. `/admin/seasons` and the pages under it lead on
after their own guard and keep the posts, so a refusal or a question is drawn at the address of the post.

- `/season` is the dates, the ages and the price in one form. The server draws every date as a field, in the order of the
  calendar, which is all of it without a script. `dates-line.ts` draws the season's line across from them, by the count of
  `line.ts`: a place on it is written through the style of its element, since the policy of the pages refuses a `style`
  attribute (`style-src-attr 'none'`, `apps/app/astro.config.ts`). `changes.ts` counts what differs from the stored value
  (`data-was`), and Undo puts it back.
- One save has them all: `saveSettings` (`settings.ts`) writes the season, its ages, the prices and the switch in one
  transaction, or nothing. A day that does not fit (`days.ts`) is said under its field, on the line and beside Save.
- The lowest age stands in the form of whoever may change the season and nowhere else, not in the text of a refusal
  either (`packages/season/test/lowest-age-sources.test.ts` names the files that may speak of it).
- `/season/teams` is who may know a team, and when (`KnowsScreen`, `chooseWhoKnows` of
  `packages/season/src/teams/opening.ts`), for `teams.manage` or `seasons.manage`: the page asks for either itself, since
  a guard takes one permission. Telling the participants as soon as they are placed is asked about first, with how many
  would know at that moment. Back to a secret is closed once somebody of the season was told, with the reason beside it.
- `/season/website` has the name, the place, the contacts, the words of each state and the pictures; `/season/form`,
  `/season/state` and `/season/thanks` draw what stood at their old addresses. The emails and who runs the season are
  pages of other places the list leads to.

### The calendar

`/calendar` is one address for two pages: the season's calendar for whoever keeps the events
(`components/events/screen.ts` asks what the guard of `/admin/events` asks), their own for everybody else
(`docs/portal.md`). `/admin/events` and its pages lead on to it after their own guard and keep the posts.

- What is open is said by the address: `?month=` the month, `?day=` the sheet of a day with its programme, `?event=` one
  event, `?add=event` a new one, `?ask=` a question before something is done. The page draws the month of a desk and the
  days of a phone, and the style sheet shows one of the two.
- A date of the season is changed in Season settings; a task and the arrivals lead to their own pages. An event or an hour
  of the programme is let go on another day with `panel/drag.ts` (`DragDays.astro`), and the day field of its sheet does
  the same without dragging.
- The programme of a day (`0101_day_programme.sql`, `packages/season/src/events/programme.ts`) is written for all the
  teams, for some of them, or taken from another day. A Team Leader changes the day of their own team at
  `/calendar/programme`, once that team is out for its members: a row of the team's own stands in the place of the
  others'. It is not reminded of and stands in no calendar link.
- Who keeps the events of one season or one region changes those alone (`event_in_reach`), and their form offers no other
  answer (`choicesOf` in `components/events/load.ts`). What their own calendar shows them besides, a public event or one
  of a season they go with, is drawn beside it and opens to be read (`EventLook.astro`), as an event of an archived
  season does for everybody: `inOpenSeason` (`packages/season/src/events/season.ts`) refuses a change of it. Somebody who
  leads a team of a season they do not keep changes its day on the leader's page, like any leader.
- What names a team or a village still a secret is asked about before it is saved (`components/panel/secret-words.ts`),
  when others than the office and that team read it.

### The teams

`/teams` and `/teams/[team]` draw the teams of the season in hand (`components/teams/office.ts`); the addresses under
`/admin/seasons/[season]/teams`, and `/tshirts` beside them, lead on there after their own guard and keep the posts.
Whoever reads one team alone is led on to their own.

- A move is one post, `/admin/seasons/[season]/teams/move`, for one person or many, from the teams and from the list of
  people (`components/teams/moving.ts`). `team_act_move` (`0093_team_places.sql`) decides of each person for themselves
  and keeps what it did, so that `?moved=<act>` says it (`MoveDone.astro`) and one Undo takes the whole of it back within
  30 seconds. Who stayed is named with the reason and stays ticked. The same press sent twice is one move, and there is no
  other post that places or takes out anybody: `/admin/seasons/[season]/teams/board` takes a person's experience alone.
- The teams are read under `teams.manage` where the reader holds it for the season, else under `teams.read`, which is not
  told whether a parent has agreed (`readingAs` in `components/teams/load.ts`).
- `?person=` has somebody in hand, by their id or their application's: the cards say what matters for them, and the team
  their wish leads to has the main button (`packages/season/src/teams/wish.ts` reads what was typed and guesses nothing).
- `MoveTo.astro` draws the teams for another page. It names no leader, and `MoveDone.astro` no team beside a person,
  before the teams are out (`docs/slices/P1-24.md`, rule 5).
- Outside Teams a page that puts a person beside their team reads `out` of `teamsInOrder`, or `in` of what is made from
  it (`placedIn`, `teamsOfPeople`): the list of people, the record, the search, a field that completes and Today say
  "Placed" until the team is out, for whoever may read the teams too.
- Behind the title stands the night while the teams are a secret and the morning once they are open (`OpeningSky.astro`),
  and under it one line of until when and who knows (`openingLine` in `opening-words.ts`), which is also the first line on
  the paper of either page (`docs/slices/P1-24.md`, section 4).
- "Open the teams" is a sheet (`OpenTeams.astro`), which `?opening=open` draws open, and the sheet is the question: its one
  post is `action=open` with `way`, `day`, `hour`, `countdown`, `leaders`, `leadersDay`, `leadersHour` and `version`
  (`planOf` in `opening-plan.ts`). A day and an hour are of the season's own clock, which the database reads (`momentIn`
  of `packages/season/src/teams/when.ts`). "Undo" and "Remove the hour" post `action=close` with the version they were
  drawn from (`takeBack`): a plan that a colleague changed since is refused. An hour of another year is written with its
  year, and whoever leads is left out of the number who are told at the hour while they know first.
- Nothing opens the teams in the office's place: the morning after the first day stands for the press of a person, once
  the office has opened. So Today has its row (`teamsToOpen` of `panel/queue/counts.ts`) from a week before the first day
  until the last, while no hour is set or only one after the first day, for whoever holds `teams.manage` and opens the
  page of the teams.
- Once they are out, `loadAfter` (`after.ts`) reads for whoever holds `teams.manage` who has not opened theirs, their
  number under `applications.read`, and whom the reminder would reach. "Remind" posts to `/admin/applications/remind`,
  and is drawn for whoever was told a day ago or more.
- `?add=team` opens the sheet of a new team, with whoever it is made for in `with` and `item`. A place that has a team in
  the season leads to that one.
- A team's tasks and its cash are read each under its own permission (`loadTeamWork`), and left out where it is not held.

### Materials

`/materials` and `/materials/<id>` are one place behind `portal.read` (`docs/slices/P1-23.md`, section 4 and picture 34).
Whoever passes the guard of `/admin/resources` (`changesMaterials` of `components/resource-editor/reach.ts`) is drawn the
office's list and the office's page of a material, everybody else the reading side (`components/portal-resources`). The
posts keep their addresses under `/admin/resources`, whose GETs lead on. A role that holds `content.manage` alone is not
let into the place: it has the same screens at those addresses, so a link to a material is written with `materialsHome`.

- The list is the season's (`OfficeList.astro`): the songs of the set list, moved by hand or in words, beside the lessons,
  the documents and the games, with those of no season. `?all=1` is every year's, by kind, with `kind` and `published=no`.
- A song may be put in from any year. The people of a season read no song that is of other seasons alone, so putting it in
  gives it the season too, and Undo takes both back (`components/setlists/actions.ts`). A song whose season is taken off
  later says "For another season" on its row.
- A published material has "Read" at the title's end for whoever may open it as its readers do (`readsMaterial` of
  `reach.ts`): `/materials/<id>?read=1` draws the readers' own part (`OfficeReading.astro`), with the way back to the page
  it is changed on.
- The strip (`AddStrip.astro`, `?add=1`, `?add=link`) starts with the file or the address. It goes to a new material or
  to the one that misses that language (`to`, `locale`). `propose.ts` reads the title and the language out of the file's
  name, on the server for a title left empty and in the browser for the fields. A new song may come with its title alone:
  its page opens at its words (`wordsAlone` of `add.ts`). While the strip is open its button is the primary one, and Add
  at the title's end is not drawn.
- A row says which languages have nothing (`Languages.astro`), whether the material is published, and has "Publish" only
  where the store would take it: something to open, and not in draft seasons alone (`publishable` of `office.ts`).
- What is pressed on a row is answered with the list and, where it can be put back, `Undo` (`doneOf` of `list.ts`), a post
  like the first with the version it was drawn from. A publication and a place in the list are said while they hold: the
  address stays in the browser, and an Undo pressed after somebody else took the act back would do the opposite.

### The pages of the site

The place Website opens with the pages (`docs/slices/P1-22.md`, 3.8; `docs/slices/P1-23.md`, section 4): `/website` is the
list with the first page beside it, `/website/<key>` the page that is open, both behind `content.manage` for the
organisation. `/admin/pages` and what stood under it lead on and keep their posts. One drawing (`EditorScreen.astro` of
`components/page-editor`) answers the reads and a refused post.

- What is open is the address (`view.ts`): `part` and `text` the part and the language that is written in, `show` what
  stands at the right in place of the fields, `state` and `season` the opening of Home. Every press is a link or a form, so
  each is there without a script, and each part then has its Save.
- The page stands in the middle in a frame, drawn by the site's components with the draft's words: `canvas.astro`, one card
  a part (`canvas-cards.ts`). On Home the cards stand in the order the site composes. What the site fills in from what is
  published, or from the days of a season, says so on its card. Its one header is in
  [hardening.md](hardening.md), "The page in our own frame".
- A part is saved a moment after the last key (`typing.ts`, `save.ts`), and "Saved 09:20" stands after the title. A save
  carries the mark of its part as it was drawn (`base.ts`): what somebody else changed in another part is taken in, and for
  the same part both are shown and one is chosen (`Clash.astro`). Words that visitors read at once, those of a season, and
  a page that waits for its publishing hour are not saved by a pause; they say so first and have their button. Two saves
  of two parts at one moment wait for each other (`PAGE_LOCK`, taken by `draftToSave` before the draft is read).
- What is typed stays in its field whatever a save meets, and the line under it says what that was: no answer, a session
  that ended (with the way to sign in again, in another tab), a right that was taken, a part somebody removed. When the
  draft was published or thrown away meanwhile, the editor is drawn again with the words in their field, and the next save
  opens a new draft.
- The first change of a page without a draft opens one. To remove a part, to throw the draft away, to publish and to put an
  older version over a draft ask once (`Ask.astro`); the question before a publication has the day, and names a village
  or a team that is still a secret.
- Beside a person a page names a region at most (`village.ts`): a village in the region, the role, the words of the
  portrait, behind the name or in the heading over the people is refused beside its field, at a save and before a
  publication. What somebody is called is not compared.
- A part changes its place by its handle, in the list and in the frame, or by "Up" and "Down".
- The versions are a sheet with what changed, the hour and who it was: the name for whoever holds `roles.assign`, "You" or
  "A colleague" for everybody else. Hours are written in the organisation's zone and, by `hours.ts`, in the reader's.
- The opening of Home belongs to a season and is written here and nowhere else (`OpeningPanel.astro`, `opening.ts`), one
  state at a time. `content.manage` is enough for a season visitors were told of, for its words and its picture, and for
  nothing else of it: `pages/admin/pages/[key]/opening.astro` lets those acts through, and `season_guard` (0107) refuses
  every other column. A season that is still a draft is written by whoever holds `seasons.manage`. Visitors read these
  words as soon as they are saved, so what names a village, a team or a leader still a secret is asked about before that,
  as it is before a page is published (`secretsSaid`), and not again while the words of that state name it already;
  "Change it" gives the words back as they were typed.
- On a phone the fields come first and the page is behind a button.
- A page's visits of the last seven days stand in the list for whoever holds `statistics.visits`. `web` counts them where
  it answers the page, a day, a page and a number (`page_visit`, 0107): no cookie is set, no address is kept and no two
  visits are told apart. Browsers that fetch ahead and programs that name themselves are left out.
  `/website/visits` has every page, with the visits of the whole site.

### Testimonials and pictures

Two views of the place Website (`docs/slices/P1-22.md`, 3.8; `docs/slices/P1-23.md`, section 4): `/website/testimonials`
behind `testimonials.moderate` in any place, `/website/pictures` behind `content.manage` for the organisation. Their
posts and their files stay under `/admin/testimonials` and `/admin/gallery`, whose GETs lead on. Each view is one drawing
(`TestimonialsScreen.astro`, `PicturesScreen.astro` of `components/showcase`) for the list, the open record and a refused
post; `told.ts` and `library.ts` read it in one transaction, with one record of what was read.

- The strip of a testimonial names the first thing that keeps it off the site (`lackOf` of `told.ts`), and its button puts
  that right; "Publish" is there once nothing is missing. After "Publish" and "Decline" the next one that waits opens,
  with what was done and `Undo`, while that still stands.
- Who gave the consent and how is chosen by hand: nothing is chosen beforehand, and half of it is refused. A new
  testimonial may wait without one, and its row says so.
- A testimonial names a region at most. `testimonial_names_place` (0108) compares its words, and what stands behind the
  first name, with the places and the teams of every season; a match is refused when it is published, and the strip says
  so before. It compares whole names as they are written in the list: a name with another ending is not recognised. The
  place somebody typed is not drawn.
- Pictures are one library for the site and the seasons. Each file goes up in a post of its own, one after the other
  (`adding.ts`), and its line says what became of it; without a script one post takes ten. What is ready and has its
  English words can be ticked, and "Publish" asks once for all of them whether whoever is seen on them agreed.
- That consent is kept with the picture (`consent_recorded_at`, 0108), and the table refuses to show one without it. A
  picture that was on the site before 0108 stays there, and its page says that none is written down; once it is taken off
  it has no `Undo`, since it goes back only with one.
- The words of a picture that name a village, or a team or a leader still a secret, are asked about before visitors read
  them (`named.ts`): at "Publish", and at "Save" of a picture that is on the site, for the texts it did not have yet. A
  village may stand under a picture of the place alone, so nothing is refused. Publishing several leaves such a picture
  out and counts it; its own page asks.
- `pictureUses` names the pages and the seasons a picture stands in. To take a used one off the site asks first, with
  the places that lose it and those that keep a copy of their own; to delete one always asks.

Rules the kit keeps, which a page keeps too:

- One primary action a screen (`Action kind="primary"`, or a button of the class `rw-btn--primary`).
- Glass only on what floats (the tab bar, the menus, the filters' sheet); content is opaque.
- No colour, size or radius of a page's own: tokens of `packages/ui`, the kit's classes, or Tailwind's
  utilities of the theme where a page needs a layout of its own.
- Help only where someone asks for it: no paragraph before the work, no hint always on the page.
- No script and no `style` attribute: the policy refuses both.
- The fields of `components/staff` (`Field`, `Translated`) and its sheet `editor.css` stay usable inside the
  kit's cards: a form-heavy screen wraps its column in `<div class="se-page">`.

## 5. One whole example

A list of the regions with a link to each, the new region as the page's action, an empty state, and a
grouped form, under `/admin/regions/example` (an invented page; its entry in the manifest would be
`{ label: 'region.title', parent: '/admin' }`).

```astro
---
import Action from '../../components/panel/Action.astro';
import Badge from '../../components/panel/Badge.astro';
import Card from '../../components/panel/Card.astro';
import Cell from '../../components/panel/Cell.astro';
import Empty from '../../components/panel/Empty.astro';
import FormGroup from '../../components/panel/FormGroup.astro';
import FormRow from '../../components/panel/FormRow.astro';
import Row from '../../components/panel/Row.astro';
import Table from '../../components/panel/Table.astro';
import StatusLine from '../../components/staff/StatusLine.astro';
import { withQuery } from '../../components/staff/paths.ts';
import Panel from '../../layouts/Panel.astro';
import { asStaff, staffRequest } from '../../staff.ts';
import { loadRegions, type RegionRow } from './load.ts';

export const prerender = false;

const { actor, locale, t } = staffRequest(Astro);
let regions: RegionRow[] | undefined;
try {
  regions = await asStaff(Astro.locals.services().pool, actor, 'seasons.manage', loadRegions);
} catch {
  Astro.response.status = 500;
}
---

<Panel title={regions === undefined ? t('error.server.title') : t('region.title')} locale={locale}>
  <Fragment slot="actions">
    <Action kind="primary" icon="plus" href="#region-new">
      {t('region.add')}
    </Action>
  </Fragment>
  {regions === undefined ? (
    <Empty title={t('error.server.text')} icon="alert" />
  ) : (
    <>
      <StatusLine url={Astro.url} locale={locale} prefix="season" sources={new Set()} />
      {regions.length === 0 ? (
        <Empty title={t('region.empty')} icon="pin" />
      ) : (
        <Table
          caption={t('region.title')}
          captionHidden
          columns={[{ label: t('region.name') }, { label: t('region.countries') }]}
        >
          {regions.map((region) => (
            <Row>
              <Cell label={t('region.name')} head id={`region-${region.key}`}>
                {region.name}
              </Cell>
              <Cell label={t('region.countries')}>
                <Badge>{String(region.countries.length)}</Badge>
              </Cell>
            </Row>
          ))}
        </Table>
      )}
      <Card title={t('region.add')} id="region-new">
        <form method="post" action={withQuery(Astro.url.pathname, Astro.url)}>
          <FormGroup>
            <FormRow
              label={t('region.key')}
              for="region-key"
              hint={t('region.keyHint')}
              hintId="region-key-hint"
            >
              <input id="region-key" name="key" required aria-describedby="region-key-hint" />
            </FormRow>
            <Fragment slot="actions">
              <Action>{t('region.button.save')}</Action>
            </Fragment>
          </FormGroup>
        </form>
      </Card>
    </>
  )}
</Panel>
```

The converted screens to copy from: `components/season-editor/StateScreen.astro` (cards of forms, a history
table), `pages/settings/places/index.astro` with `components/teams/Places.astro` (a list of the settings),
`pages/settings/access/index.astro` with `components/roles/AccessScreen.astro` (rows with their sheets),
`pages/admin/index.astro` (tiles) and `pages/settings/index.astro` with
`components/settings/Sections.astro` (rows that lead on).
