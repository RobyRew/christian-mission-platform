# Building a screen of the control panel

Every page under `/admin` of `apps/app` is drawn in the control panel (docs/slices/P1-18.md). This page is
what a builder of a new screen needs: the layout, where navigation comes from, the kit, and one whole
example. The look is docs/plan/05-design.md §1, §2, §3 and §7: calm, dense, exact; tokens of `packages/ui`
only; no script.

## 1. The three pieces

| Piece          | File                               | What it does                                                                                                                                                                                                                           |
| -------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The layout     | `apps/app/src/layouts/Panel.astro` | The side bar (from 1024 px) or the rail, the phone's bar and link back, the season, the menu of the person's picture, the trail, the one `h1` with its actions, the tabs, "Also here". Its two sheets: `panel-frame.css`, `panel.css`. |
| The navigation | `apps/app/src/panel/nav.ts`        | `PANEL_PAGES`, the manifest of every page route under `/admin`, and the readers that draw the seven places, their tabs, "Also here", Settings and the trail from it. Who sees an item is asked of the route's guard (`sees`).          |
| The kit        | `apps/app/src/components/panel/`   | Card, Section, Table (Row, Cell), List (ListRow), Toolbar, Tabs, Stat, Badge, Empty, Notice, FormGroup, FormRow, SaveBar, SeasonPick, Help, Action; and `ChoiceChips` of `packages/ui/src/components/`.                                |

## 2. A new page, step by step

1. **The route.** Its entry in `src/routes.ts` (the lead's file), with `page: true`.
2. **The manifest.** Its entry in `PANEL_PAGES` of `src/panel/nav.ts`, under the same pattern:
   - `label`: a message key, its name on the trail, among the tabs and in the link back.
   - `parent`: the pattern above it on the trail. Every page but `/admin` has one.
   - Where a person reaches it from, one of:
     - `place`: one of the seven places (`today`, `people`, `teams`, `money`, `messages`, `website`, `settings`).
       With `tab`, the tab's name, it is a tab of the place; without, it stands in the row "Also here" under the
       tabs, where a page waits until it is merged into another.
     - `section`: a section of Settings (`SECTIONS`), in which every page is a tab. `usedBy` names the place that
       leads to it for whoever has no Settings.
     - `set`: a page of one record, drawn as a tab under its title (`page`, `application`, `campaign`, `survey`).
     - `button: true`: a button of its parent opens it (an export, a new expense). "Also here" says it only to a
       person who may open it and not its parent.
     - `menu: true`: the menu of the person's picture opens it.
   - `follows: true`: the page shows one season, which its address names as `?season=`. Every link of the frame to it
     carries the season chosen there. A page whose path has `[season]` follows without it.
   - `later: true`: in a set or section of more than five tabs, its tab is behind "More", the row's last.
   - `icon` (an `IconName` of `@robyrew/ui/icons`): where a page shows a drawing beside its name. A button that opens
     the page takes its icon from here (`panelPageOf(PATH)?.icon`), so that a phone, which draws the icon alone,
     shows the one the row shows.

   `apps/app/test/panel-nav.test.ts` fails for a page route without an entry, an entry without a route, a missing
   parent, a loop, a label that is not an English message key, and a page that a role may open and no place leads to.

3. **The page.** It reads what it draws through a loader of its own (`load.ts`, under `asStaff` of
   `src/staff.ts`), acts through its actions (`actions.ts`), and draws with the layout and the kit. It
   draws no `h1`, no link back, no trail and no tab of its record: the layout does.
4. **The words.** Every text a person reads is a message key with English, Romanian (tu) and Spanish (tú) in
   `packages/i18n/src/messages/{en,ro,es}.ts`.

The side bar has the seven places: Today, People, Teams and Money, which are of the season chosen, a thin line, then
Messages, Website and Settings, which are the organisation's. A place leads to the first of its tabs the person may
open, and is not there when they may open none of its pages. On a phone a person with five places or fewer has all of
them in the bar at the foot; with more, Website and Settings are first in the sheet of their picture (`phonePlaces`).

Nothing decides who sees a link but the route's guard: the places, the tabs, "Also here", the sections of Settings, the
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
| `title`         | `string`                  | The page's title, drawn as its one `h1`, unless the page is a tab of a place, whose name is the `h1` then (`headingOf`); and the document's title before the panel's name. On a failure, `t('error.server.title')`.                                          |
| `locale`        | `Locale`                  | The page's language (`staffRequest(Astro).locale`): the address's `?lang=`, then the one the person saved, then the browser's.                                                                                                                               |
| `names`         | `Record<pattern, string>` | The names of the records on the trail by the pattern of their page: a season's name under `'/admin/seasons/[season]'`. Others are the manifest's labels.                                                                                                     |
| `back`          | `string` (optional)       | An address for the phone's link back, for a page that is a step of another page's flow; without it the link leads to the nearest page above that the person sees. A tab of a place has none; a page of Settings leads back to its sections.                  |
| `documentTitle` | `string` (optional)       | The document's title when it is not the heading: a heading may name a person, the title of a tab does not.                                                                                                                                                   |
| `titleLang`     | `string` (optional)       | The language of the heading when it is a record's own name in another language than the page's.                                                                                                                                                              |
| `place`         | pattern (optional)        | The page of the manifest this one stands at, when its own address is an action's: a refused post drawn again at `/admin/applications/[application]/notes` gives `'/admin/applications/[application]'`, and gets that page's trail, tabs and link back.       |
| `help`          | `string` (optional)       | A sentence about the page, behind the "i" at the title's end. It takes the place of a paragraph before the work.                                                                                                                                             |
| slot `actions`  | markup (optional)         | The page's actions: at the title's end on a wide screen, in the top row on a phone, where the main one keeps its words and another with an icon shows its icon alone, unless it is `labelled`; beside one with its words the link back is its chevron alone. |

The layout reads the pattern (`Astro.routePattern`), the parameters, the session and the actor itself.

**The season.** It is chosen once, in the frame, and carried in every address (`apps/app/src/panel/season.ts`). The
season drawn is the one the page's address names, in its path, by the record it opens or as `?season=` (an id or a
slug); without one, the one on the website, else the next to start. It is dark when another season is on the website,
and says "Archived" when it is. A page that shows one season reads it from its own address as before and draws
`SeasonPick` with it, which says nothing while the frame says the same. A page draws no season's name beside its title.
Before the first season "New season" stands in its place, for whoever may make one.

**The menu of the picture** is at the foot of the side bar, and at the top on a phone: a stand-in, the portal, the
account's page, the language and the sign-out. The language is posted to `/admin/settings/language`, which saves it on
the person and leads back to the page.

**A menu of the frame is a popover** (`popover="auto"`, `popovertarget`): the browser closes it on Escape, with the
focus back on its button, and on a press outside, without a script. A `details` element stays open until it is pressed
again, so none is a menu here. A browser gives the focus back for the first of two open popovers alone: a popover
opened from another, as the list of the languages is, leaves it nowhere after Escape on one of its items, and the next
Tab goes on in the menu around it.

**The number beside Today** is what the person can act on in the season of the frame and in the organisation
(`apps/app/src/panel/waiting.ts`), by the statements the rows of Today are counted with (`panel/overview.ts`). The rows
themselves are of every season the person reaches, so with a second season under way, or an archived one in the frame,
they say more than the number. Each count is read under the guard of the list it is of, and is left out where the person
may not open that list. The panel has no bell; the portal has one.

## 4. The kit

Every component is in `apps/app/src/components/panel/`. Import each by its file:
`import Card from '../../components/panel/Card.astro';`

| Component      | Properties                                                                                                                                                                                                                                                                                                                                                                              | Use                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Card`         | `title?`, `id?` (the heading's id; with `title` the card is a region named by it), `level?` (2, or 3 inside a Section), `description?`, `class?`; slots: default, `actions`.                                                                                                                                                                                                            | One form, one record's facts, one part of a page.                                                                                                                                                                                                                                                                                                                                                   |
| `Section`      | `title`, `id`, `description?`, `level?`, `class?`; slots: default, `actions`.                                                                                                                                                                                                                                                                                                           | A titled group of cards, a list, a table or tiles.                                                                                                                                                                                                                                                                                                                                                  |
| `Table`        | `caption`, `captionHidden?`, `columns` (`{ label, numeric?, hidden? }[]`), `class?`; slot: `Row`s.                                                                                                                                                                                                                                                                                      | A list of records. Its header stays at the top on a wide screen; below 768 px it is one surface of rows, and a row whose name is a link is opened by a tap anywhere on it.                                                                                                                                                                                                                          |
| `Row`          | `class?`; slot: `Cell`s.                                                                                                                                                                                                                                                                                                                                                                | One record of a Table.                                                                                                                                                                                                                                                                                                                                                                              |
| `Cell`         | `label` (the column's name, at the start of the cell's line on a phone), `head?` (the row's header), `id?`, `numeric?`, `actions?` (the row's buttons, without a name), `phone?`: `line` (name and value on one line, the default), `sub` (joined under the row's name: "Moldova · Example City"), `end` (at the end of the name's line: an amount, a state), `hide`; `class?`.         | One value of a record. An empty value or a dash is not drawn on a phone. A list a person scans gives most of its cells `sub`, `end` or `hide`. A Badge in the `head` cell stands after the name where there is room.                                                                                                                                                                                |
| `List`         | `label?`, `id?`, `level?` (2 or 3 makes the label a heading), `footer?`, `class?`; slot: `ListRow`s.                                                                                                                                                                                                                                                                                    | An inset grouped list, as a phone's settings: links to other pages, or rows of facts.                                                                                                                                                                                                                                                                                                               |
| `ListRow`      | `label`, `href?` (the row is a link with a chevron), `description?`, `detail?` (a value at the end, or under the name when it does not fit there whole), `icon?`, `badge?` (a count, or with `tone?` a word of state), `unread?` (a dot and bold words), `current?`, `lang?`; slots: default, controls at the end of a row without `href`; `end`, controls beside a row that is a link. | One row of a List; 44 points high at least.                                                                                                                                                                                                                                                                                                                                                         |
| `Toolbar`      | `locale`, `id?` (the sheet's id, unique on the page), `filtersLabel?`; slots: `filters`, `actions`.                                                                                                                                                                                                                                                                                     | The filters and actions of a list. On a phone a button opens the filters in a sheet from the bottom (a popover: no script).                                                                                                                                                                                                                                                                         |
| `Tabs`         | `label`, `tabs` (`{ href, label, current, later? }[]`), `id?` (the list's, for a second long set on a page).                                                                                                                                                                                                                                                                            | A row of tabs, the ones marked `later` of more than five in a list behind "More"; on a phone more than five are one button with the current page's name, which opens the list in a sheet (a popover: Escape and a tap outside close it). The layout draws a record's tabs from the manifest; use it only for tabs that are not pages of the manifest.                                               |
| `Stat`         | `label`, `value?` (a text, or a list with a line for each currency), `detail?` (lines), `parts?` (`{ label, value }[]`), `hint?`, `href?`, `icon?`.                                                                                                                                                                                                                                     | A tile with a number; a link into the panel with `href`. On a phone every tile is the name over the number, no icon; two counts stand side by side, an amount takes the row.                                                                                                                                                                                                                        |
| `Badge`        | `tone?` (`neutral`, `ok`, `warn`, `danger`, `info`), `class?`; slot: the word.                                                                                                                                                                                                                                                                                                          | A short word of state. The word says the state; the tone only adds a dot and a border. Its words wrap inside it, but in the columns of a wide table.                                                                                                                                                                                                                                                |
| `Empty`        | `title`, `text?`, `icon?`; slot: the action that fills it.                                                                                                                                                                                                                                                                                                                              | What is not there yet and what to do next; also the sentence of a failed read (`error.server.text`, icon `alert`).                                                                                                                                                                                                                                                                                  |
| `Notice`       | `tone?` (`done`, `refused`, `info`), `role?` (`status`, `alert`); slot: the sentences.                                                                                                                                                                                                                                                                                                  | A line the page writes itself. The line of `?done=` and `?error=` is `components/staff/StatusLine.astro`, drawn in the same look.                                                                                                                                                                                                                                                                   |
| `FormGroup`    | `title?`, `id?`, `description?`; slots: default (the rows), `actions`.                                                                                                                                                                                                                                                                                                                  | A grouped form: rows on one surface with hairlines between them, its buttons under the last row.                                                                                                                                                                                                                                                                                                    |
| `FormRow`      | `label`, `for` (the control's id), `hint?`, `hintId?`, `note?`, `noteId?`, `fault?`, `faultId?`; slot: the control.                                                                                                                                                                                                                                                                     | One field: the label beside the control from 768 px, above it on a phone. `hint` helps whoever asks, behind the "i" at the label's end, open when there is a fault; `note` is always drawn, for the few lines everybody must read: a rule that protects a person (a consent, a child's name, a private note), a limit, what is final once saved. The control names all three in `aria-describedby`. |
| `Help`         | `about` (what it helps with), `open?`.                                                                                                                                                                                                                                                                                                                                                  | The "i" itself, for a place no other component covers: inside an element of the class `pk-helped` that also holds the text, a paragraph of the class `pk-help-text`.                                                                                                                                                                                                                                |
| `SaveBar`      | `note?` (a short line, such as when it was last saved), `class?`; slot: the main button and at most one quiet way out.                                                                                                                                                                                                                                                                  | The last child of a long form: above the tab bar on a phone, at the foot of the window on a wide screen.                                                                                                                                                                                                                                                                                            |
| `SeasonPick`   | `seasons` (`{ id, name }[]`, the name written or in the three languages), `season` (the one shown, or its id), `url`, `locale?`, `parameter?` (`season`), `id?` (the list's, for a second one on a page).                                                                                                                                                                               | The season of a page, one tap in place of a menu and a "Show" button; the rest of the address is kept. One season is its name alone. It draws nothing where the frame's button shows the same season and offers every one the page does.                                                                                                                                                            |
| `ChoiceChips`  | `name`, `legend`, `options` (`{ value, label, href?, icon?, checked? }[]`), `type?` (`link`, `radio`, `checkbox`), `legendHidden?`, `required?`, `describedby?`, `invalid?`, `form?`. From `@platform/ui/components/ChoiceChips.astro`.                                                                                                                                                 | Two to seven choices in sight: links that filter a list (they scroll sideways on a phone), or the inputs of a form (they wrap).                                                                                                                                                                                                                                                                     |
| `Question`     | `title`, `lines?`, `does` (the verb, on its button), `kind?` (`primary`, `danger`), `icon?`, `keeps?`, `back?` (an address, when nothing was typed), `action`, `fields?` (the first press, `keptFields`), `enctype?`, `locale`, `id?`, `level?`; slot: what is answered with it, before the buttons.                                                                                    | The question before an act that reaches people or cannot be taken back: "Asking before it is done" below.                                                                                                                                                                                                                                                                                           |
| `QuestionFold` | `opens` (the words of the button that unfolds it), `id`, and what `Question` takes but `back` and `keeps`.                                                                                                                                                                                                                                                                              | The same question for a row of a list, unfolded in its place.                                                                                                                                                                                                                                                                                                                                       |
| `Action`       | `kind?` (`primary`, `secondary`, `quiet`, `danger`), `href?` (a link), `type?`, `icon?`, `labelled?` (keeps its words in a phone's top row), `name?`, `value?`, `form?`, `describedby?`; slot: its words.                                                                                                                                                                               | A button or a link drawn as one. A screen has one `primary`.                                                                                                                                                                                                                                                                                                                                        |

An instant is written in the season's or the organisation's time zone, never in UTC and never with the zone's name on
every line (`components/staff/words.ts`): `When.astro` (`at`, `zone?`) where it stands alone ("Today, 09:20", the
whole of it in its title), `whenText(locale, at, zone?)` for the same words as a text, `utcText(locale, at,
zone?)` inside a sentence ("Saved 2 Dec, 09:20"), which never says "today", since the sentences of the three
languages put "on", "pe" or "el" before it, and `fullText` for the whole.

A day is written in one order in every language, the day before the month (`siteDateLocale` of
`@platform/i18n/dates`, which `@platform/content/dates` gives too), on the pages, in the files and in the emails; a `dayText` of a page formats with it too.

Every `select` of a page is drawn by the panel's sheet, with one chevron and 44 points; a page draws none of its own.
`Translated` keeps English in sight and folds Romanian and Spanish under one line that says which is missing.

A part of a record that reads what the rest of the page does not need is a component with its loader beside it, which
takes everything as properties, so that it can stand on another page. `components/season-pictures/` is one ("Pictures
to share", docs/slices/P1-21.md): closed it is a row that reads two counts and links to `?open=pictures#pictures`;
open it lists photographs, and that read is recorded, since they show people. Its links and the redirects of its posts
take their address from one function (`partPath` of its `paths.ts`). It answers `?done=` and `?error=` itself, with the
prefix `pictures.`, and its images come through routes of the panel, whose policy loads its own origin alone.

### A record and its decision

The parts of a place whose rows open a record (docs/slices/P1-22.md, 3.1). A page puts them together and draws none of
its own: no second dated line, strip, "Undo" line or box to tick.

| Component                           | Properties                                                                                                                                                                                                    | Use                                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Beside`                            | `listName`, `record?` (`name`, `lang?`, `about?`, `back`, `place?`, `previous?`, `next?`), `sheetName?`; slots: `list`, `lead`, `tools`, default, `done`, `strip`, `question`.                                | The one child of `Panel`: a list and the record opened from it. From 80 rem side by side; below, the record is a page of its own. Without `record` the sheet holds what the place shows until a row is pressed. |
| `Strip`                             | `title`, `note?`, `action?`, `fields?`, `id?`; slots: default (the tick, or what is missing), `refuse`, `wait`, `accept`.                                                                                     | The step that waits and the buttons that answer it, at the foot. The strip puts them in order. Nobody who may not decide gets one.                                                                              |
| `DoneLine`                          | `done`, `then?`, `undo?` (`action`, `fields?`), `tone?` (`done`, `told`); slot: one other way on.                                                                                                             | What was just done, with "Undo" for 30 seconds. One a page: over the strip, under the name where there is none, and at the top when no record is open.                                                          |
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
  and the record, and the record keeps its guard, its reason and its recorded read; `Beside` reads nothing.
- `Panel`'s `title` stays the place's name. The record's name is a heading under it, takes the focus when the page
  opens and is described by the line of `done`, so a screen reader says what was done right after the name.
- The strip follows the step: "Answer" with three buttons, then "Still missing" with "Remind". The order is refusing,
  waiting, accepting, and the last is the page's one orange button.
- "Undo" goes after 30 seconds without a script. The page that takes the press has to refuse a late one, and keeps
  "Reopen".
- When the last one is answered and no record is open, the line of `done` stands first on the page and the reader is put
  there: under the tabs on a phone, at the top of the sheet at a desk.
- A page may write a slot by a condition (`{may && <Strip slot="strip" … />}`): `Beside`, `Strip`, `PersonRow` and
  `LineStep` draw nothing around a slot that turned out empty. `Astro.slots.has` alone says yes to such a slot;
  `slotMarkup` of `@platform/ui/slot` reads what is in it.
- An act that asks first: the page draws the `Question` of the server in the slot `question`. It stands where the strip
  was and takes the focus; the strip is not drawn with it.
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
   nothing and draws a `Question` with status 200, in the place of the form it came from.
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

The question takes the focus, not its button: a second Enter answers nothing. `QuestionFold` is for the removal of
one thing in a row of a list; it is in the page from the start, so opening it posts nothing.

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

The converted screens to copy from: `pages/admin/seasons/index.astro` (a table, the page's actions),
`pages/admin/seasons/[season]/index.astro` and `state.astro` (a record's tabs, cards of forms, a history
table), `pages/admin/regions.astro` (a card for each record), `pages/admin/roles/index.astro` with
`components/roles/Screen.astro` (cards with actions in their heading), `pages/admin/index.astro` (tiles)
and `pages/admin/settings/index.astro` (inset grouped lists).
