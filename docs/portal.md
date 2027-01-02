# Building a page of a person's own

There is one app and one frame (docs/slices/P1-23.md, sections 1 and 3); docs/panel.md describes it. This page is what
is particular to the pages a person uses for themselves: Today, My trip, their team, their applications, their account
and its pages, which every person has, whoever works in the office too. The code calls them the portal's
(`src/portal/`, `Portal.astro`); no screen does. The pages of applying itself (`/apply`, `/apply/[season]`) keep their
own frame (`App.astro`), and so do the public pages of `app` (the guardian's link, the refusals, the offline page). The
look is docs/slices/P1-23.md, section 5: tokens of `packages/ui` only, and a page that is whole without a script.

## 1. The pieces

| Piece          | File                                                 | What it does                                                                                                                                                                                                                                                   |
| -------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The layout     | `apps/app/src/layouts/Portal.astro`                  | It hands its properties to the one frame (`layouts/One.astro`, docs/panel.md) with the width of one column. What is particular there: Receipt beside a leader's bar, the frame of somebody who waits, and the one of a page a device keeps.                    |
| Its sheets     | `layouts/panel.css` and `layouts/portal.css`         | The page and the kit as they are everywhere, and the rules of a person's own pages over them: one calm column, the page of the chat, the footer.                                                                                                               |
| The navigation | `apps/app/src/portal/nav.ts`                         | `PORTAL_PAGES`, the manifest of every page of a person's own, and `ownPages`, which tells the readers of `src/panel/nav.ts` what of them the menu draws. `portal/person.ts` reads who the person is; the route's guard says what they may open (`portalSees`). |
| The kit        | `apps/app/src/components/panel/`                     | The panel's kit, used as it is: Card, Section, List and ListRow, Stat, Badge, Empty, Notice, FormGroup and FormRow, Action, Table. docs/panel.md §4 describes each.                                                                                            |
| The install    | `apps/app/src/portal/install.ts`, `portal/worker.ts` | The manifest (`/manifest.webmanifest`), the icons and splash pictures drawn from the tokens (`/icons/[icon]`), the service worker (`/sw.js`) and the page it answers with offline (`/offline`).                                                                |

## 2. A new page, step by step

1. **The route.** Its entry in `src/routes.ts`, with `page: true`. A page of what is the person's own has the
   guard `SESSION`; a page of a season (the team, the resources, the chat) has the permission of the catalogue
   for the season its address names (`portal.read`, `portal.team`, `chat.use`), and its page reads the actor
   to draw (§4).
2. **The manifest.** Its entry in `PORTAL_PAGES` of `src/portal/nav.ts`, under the same pattern:
   - `label`: a message key, its name in the way back.
   - `parent`: the pattern above it, the page a person reaches it from. Every page but `/home` has one. The place
     marked in the bars is the nearest one above the page; under the person's own settings none is, since they stand
     behind the person's picture.
   - A new page is no new place. The places are the app's (`src/shell/places.ts`), five at most in the phone's bar
     (the table below). What belongs to a person's season is a part of My trip, not a page beside it.
   - A page the portal answers without a connection is under one of `OFFLINE_PATHS` of `src/portal/worker.ts`, the
     worker's own list; `test/worker.test.ts` holds every page of the manifest to it.
3. **The page.** It reads through a loader of its own under `components/<area>/load.ts`, in the person's own
   context (`asOwn` of `src/applicant.ts`) or in the context of its permission, acts through
   `components/<area>/actions.ts`, and draws with the layout and the kit. The rules themselves are in a package
   (`packages/apply/src/portal/` for the portal's own: the dashboard, the profile, the requests about one's
   data). The page draws no `h1` and no way back: the layout does. Its request is read with
   `applicantRequest(Astro)`, which gives the session, the person, the language (the address's `?lang=`, then
   the person's own, then the browser's) and marks the answer not to be stored.
4. **The words.** Every text a person reads is a message key with English, Romanian (tu) and Spanish (tú) in
   `packages/i18n/src/messages/{en,ro,es}.ts`. The portal's own are `portal.*`.

The places of a person who has no part in the office (docs/slices/P1-23.md, section 3):

| Who                          | The phone's bar                                      | The side bar              |
| ---------------------------- | ---------------------------------------------------- | ------------------------- |
| Has applied and waits        | None: one page, with the picture                     | None                      |
| Goes                         | Today, My trip, Team, Materials, Messages            | The same                  |
| Leads a team                 | Today, Team, Money, Materials, Messages, and Receipt | The same, and My trip     |
| Is between two seasons       | Today, Messages; the season's card stands on Today   | The same, and their years |
| Roles that could not be read | Today, My trip, Team, Messages                       | The same                  |

Team stands there from the day somebody is accepted, the same for whoever has a team, has none or has not opened theirs
(docs/slices/P1-24.md, section 3): the menu asks `own_team_doors` for a row and never for its state, and a person's own
line in the frame names a team of the season in hand once it is open, never that one waits.

They follow the roles the person has once the second sign-in step is made (`src/portal/person.ts`), read by the frame
once per request, so that the menu is the same on every page and before and after that step. They open nothing: every
page has its guard. What follows the session is the Receipt button (`expenses.enter` for a team the person leads) and
the places of the office (`opensPanel`), which a person whose only staff role is Team Leader has none of: with them the
menu is the office's on a person's own pages too. A page never hides or shows a navigation link itself.

## 3. The layout

```astro
<Portal title={title} locale={locale} actor={actor}>
  <Fragment slot="actions">…the page's buttons and links (Action)…</Fragment>
  …the page…
</Portal>
```

| Property        | Type                | Meaning                                                                                                                                                            |
| --------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`         | `string`            | The page's title, drawn as its one `h1`, large; on the first page of a place the place's name is the `h1`. The document's title is it and the organisation's name. |
| `locale`        | `Locale`            | The page's language (`applicantRequest(Astro).locale`).                                                                                                            |
| `actor`         | `Actor` (optional)  | The person's actor, for a page that has read one; without it the layout reads it.                                                                                  |
| `help`          | `string` (optional) | A sentence about the page, behind the "i" at the title's end.                                                                                                      |
| `names`         | `Record` (optional) | The names of the records above the page, by the pattern of their route, for the way back: `{ '/portal/money/[team]': team.name }`.                                 |
| `back`          | `{ label, href }`   | Where the way back leads, and its name, when the page draws a step opened from itself (`?step=…`): the page the step was opened from.                              |
| `width`         | `column`, `wide`    | `wide` gives the page 72rem, for two columns; otherwise it is one column of 52rem. Both begin where the title does.                                                |
| `frame`         | `page`, `app`       | `app` gives the page's last child the whole of the height the title and the bars leave, on a phone without margins, and no footer: the chat.                       |
| `display`       | `boolean`           | The title is what the page says ("We have what you wrote"): it is set in the size of a headline.                                                                   |
| `offline`       | `boolean`           | The frame of a page a device keeps: the same places, those that need a connection dimmed, without the name, the picture, the season, the numbers or the footer.    |
| `documentTitle` | `string` (optional) | The document's title when it is not the heading.                                                                                                                   |
| `titleLang`     | `string` (optional) | The language of the heading when it is a record's own name in another language (a season's name).                                                                  |
| slot `actions`  | markup (optional)   | The page's actions, at the end of the title: on a phone the main one with its words, another with an icon as its icon alone.                                       |

The footer with the legal pages is drawn under the person's own settings, and under the one page of whoever waits.

The layout reads the pattern (`Astro.routePattern`), the parameters and the session itself. The person's picture, the
first letters of their name, stands at the upper end of a phone's page and at the foot of the side bar, and opens their
own settings, `/me` (`ME_PATH` of `src/shell/places.ts`; `pages/me/index.astro`). There is no menu behind it: the page
holds each of its sections (`YOU_SECTIONS` of `components/you/paths.ts`), in a quiet list at the left at a desk and as
rows that fold on a phone, with the sign-out under them. `/more`, `/account`, `/account/data`, `/account/sessions`,
`/settings/notifications` and `/notifications/settings` lead there, each after its own guard, and still take their
posts, which lead back to the section with `?done=`. What is a step of its own stays a page under it: the second
sign-in step and the question before an erasure. What a person was told is "For me", the page `/messages` opens for
whoever does not answer the inbox (`docs/panel.md`, "Messages"); `/notifications` leads there. Whoever has no menu has
no Messages in it either: the section Notifications leads them to the same page.

What a person chose on a device is a cookie of its own, read by the frame: `appearance` for light and dark, and `keys=off`
once the keys of one letter are turned off (`components/you/keys.ts`; WCAG 2.1.4). The frame writes the second as
`data-keys` on the root element, and a script that answers such a key asks `singleKeys` of `components/panel/keys.ts`
first.

## 4. Rules these pages keep

- One primary action a screen (`Action kind="primary"`).
- Glass only on what floats: the phone's bar and the menus.
- No colour, size or radius of a page's own: tokens of `packages/ui`, the kit's classes, or a rule of
  `portal.css`. No `style` attribute.
- A page works without a script: every action is a form's post. A script only adds to a page that is already
  whole (the receipt's code, the search of the resources, the copy of a link, the switch of a device's
  notifications). The two Todays, which are both drawn at `/`, register the service worker
  (`components/door/Worker.astro`).
- A page of the portal is stored by no HTTP cache. The service worker (`portal/worker.ts`) keeps three
  caches and one queue, and nothing else; a slice that adds to them names it in its slice and here:
  - `portal-offline-1`: `/offline` and its style sheets (OFF-01), answered to a navigation the network
    cannot answer.
  - `portal-reading-1` (P2-05, OFF-02): the list `/portal/resources/offline` and what it names (the copy of
    each resource the person may read, its PDFs and recordings, their style sheets). The worker reads it on the first
    visit, as soon as it is active, then at most every 15 minutes while the app is used online, or after a minute when
    something was missing. `/materials` and `/materials/[resource]` are answered from it without a connection, without
    the rows the device does not hold. "Saved on this phone: 5 of 6" is counted by the page from the cache itself
    (`components/portal-resources/saved.ts`), and is not drawn before it was counted. A material that is not marked
    for phones is in neither the list nor the count (`kept.ts`). Each kept copy carries in a header (`x-drawn-as`) the
    language, the theme and the style sheets of the list it was read for, and is read again when the list has others. The
    pages are told of the end of a reading also when it broke off, since "Save the rest" waits for that word.
  - `portal-writing-1` (P3-06, OFF-03): the pages written in without a connection, from the list
    `/portal/sync` names: My trip of each season the person uses, under `/checklists/[season]`, the expense form of
    each team they enter for (`/portal/money/[team]/offline`) and their own tasks (`/portal/tasks/offline`). These copies
    hold what is the person's own and nothing of another person. The copy of My trip (`trip-steps/KeptTrip.astro`) holds
    the season, what to bring, the dates and the rules, and no name, number or sum; it answers `/trip/[season]` by the
    slug in its `data-kept-trip`, and the addresses the parts had. A copy a part of which cannot be read is not kept.
  - The queue, in the device's IndexedDB (`portal-sync`, store `writes`): each post the network did not
    answer, its fields and its photograph, with the person the form was drawn for and the key the worker gave
    it. It is sent again with the same key at the next page opened online, at a Background Sync where the
    browser has one, and with "Send now"; the server remembers each key 30 days (`sync_write`), and a write
    the rules refused is listed on `/portal/sync` and, for seven days while it is to be put right, on `/home`.
  - A sign-out forgets the reading and writing caches and the queue; nothing else behind the session is
    stored. A reading under way at that moment puts nothing back. A session that ended elsewhere empties both caches
    when a reading is answered with the sign-in, also half way, or when the door is next opened with its sign-in on it;
    what waits in the queue stays.
  - The page of a person's team is in none of them, nor the answer to a post of it. The press that opens the team, a post
    to `/portal/team`, makes both lists due again, so that pages kept while the team was a secret are read anew at the
    next page opened online.
  - The kept tasks (`/portal/tasks/offline`) answer `/team/tasks` and one task of it, and the addresses both had. A post
    of a task goes where it always went (`/portal/tasks`, `/portal/team/tasks/[task]`), and one that waits leads to the
    page at its short address.
  - "Remove the copies" of the person's own settings (`components/you/device.ts`) lets go of both caches but for the mark
    of whose device it is, and writes the moment of each as one far ahead, so that the worker does not fill them again
    until "Keep copies again" or "Save the rest" takes the moment away; the worker asks for that moment before each thing
    it puts in, so a reading under way stops there. The queue stays: what waits there is written nowhere else.
  - The mark: the worker writes one mark under the title of a page of the portal, only when there is something to say,
    and keeps it nowhere. On a page answered from a cache it says "Offline", or "Offline, 2 to send"; on a page of the
    network, "1 not sent". A press opens `/portal/sync`, where the page itself has it without a way to itself. A page
    draws no such mark, and its words are `sync.line.*` keys (`.pt-mark` of `portal.css`).
  - The sheet of the mark (`components/sync/UnsentSheet.astro`): over `/portal/sync` lies what is not sent, each thing by
    its name, with why it was refused, "Open to fix" and "Take it back". The page draws it always and `sync.css` shows it
    while it holds a row, since only the worker knows what waits. A form names its write by the thing alone
    (`components/sync/words.ts`); its kind stands beside the name, by the address the write was made on.
- A form that also works on a kept page names what it writes in `data-write` (`task:<id>` of a task's state,
  `item:<id>` of a checklist's item). While that write waits, the worker adds `data-waits` with the value written, which
  `tasks.css` draws as the new state, and shows the form beside it that takes the write back (`data-back`, the fields of
  `components/sync/BackFields.astro`). A form without the mark waits all the same and looks untouched.
- A tick of what to bring made without a connection is answered with the kept copy of My trip, at that item. The worker
  draws on it what waits (`data-tick`, `data-tick-next`, `data-tick-press` of `checklists/CheckList.astro`): the box as it
  will be, the words "Waiting to be sent", and the opposite as what the next press sends.
- A photograph taken with the Receipt button on Today changes page once: `components/finance/photo-shelf.ts` puts it in
  a cache of its own (`portal-photo-1`), for one address and for ten minutes, and the tile of the page that is opened
  next (`PhotoPick.astro`) takes it and empties the shelf. The worker does not read it, and lets it go at a sign-out
  with its own caches.
- The app starts at `/`, the door (docs/slices/P1-23.md, section 2; `src/door.ts`): the card of the sign-in without a
  session, the application of whoever holds an applicant's pass alone, the office's Today for whoever has a part in it,
  else the person's own. Each is drawn there by its own guard and its own page. A read of `/home`, `/admin` and "More"
  leads there with its parameters, after its own guard; a link to the start is written with `DOOR_PATH`. The card is
  `components/door/Door.astro`, which the refusals, a failed sign-in and an account that is not admitted are drawn in
  too. Without a connection the worker answers `/`, `/home` and `/admin` with `/offline`, in the language, the
  light or dark and with the rows of the person whose pages the device holds.
- Today (`pages/home.astro`) is another page at each stage of the season nearest to the person (`components/portal/today.ts`,
  `todayView`), over the season's own sea (`SeasonTop.astro`): the application itself for whoever does not go yet; before
  camp the days left, the one thing asked next, what is ready and the days ahead; at camp the hours and the tasks; just
  back the thank-you and their own words; between seasons their years and the way to come again. Hours are drawn from the
  calendar's events alone, and with none the tasks and the team stand in their place. "Come again" opens the application
  of the open season, which starts from the last answers (`packages/apply/src/prefill.ts`); the page says that they are
  kept, with how the person helps and their T-shirt (`readKept`), and names nobody of them. What waits is a row of
  `waiting-rows.ts` with the words of its button, since the first is drawn large; a date of the calendar is no such row. A tick of one's own task is posted to `/home`; without a connection the worker
  keeps that post as those of "My tasks", and leads there, since no device keeps Today.
- The team (`/team`; docs/slices/P1-24.md, section 3) is drawn from the state its season's door has for the person, which
  `own_team_doors` alone says; `components/reveal/` holds the parts, and `loadTeamDoor` reads a team only when that state
  is `open`. `/portal/team` leads on to it and takes the press that opens it.
  - `closed`: the sea before sunrise and "Your team is still a secret", with the time that is left where the office shows
    the hour. The number is the server's text; `clock.ts` keeps it moving from the server's `now`, and once the hour has
    come asks the server again, spread over twenty seconds, at most ten times.
  - `ready`: the sun at the horizon and a form with the season alone. The answer to the post leads to
    `?see=sunrise`, or to `?early=1`, which says "Not yet" whatever the cause was. `play.ts` lets the sun be drawn up by
    pointer or arrow keys, sends the same form and puts the morning of the answer in the page's place. An answer that the
    session is over has the page asked for again, which leads to the sign-in and back.
  - `open`: the page of the team, with the morning a second time in a `<template>` for "See the sunrise again".
  - `none`: that we are still choosing, and the way to the office.
  - The motion is of `reveal.css` alone, under eight seconds, ended by a key or a tap, and absent for whoever asked for
    less motion. The colours are the tokens `--mp-night-*`, `--mp-ready-*`, `--mp-morning-*`, `--mp-day-*` and
    `--mp-village-*`.
  - Today, before the camp and at it, and My trip say the state in one line (`DoorLine.astro`) that leads there, until
    the team is open. On Today it is the first line once the hour has come. While the day of the opening stands among the
    days ahead, that card says it in place of the line; whoever may open theirs before the others has no such card.
- Whoever leads an open team has more on its page (`components/leader/`, docs/slices/P1-22.md, 3.11 and 3.13), read by
  `loadLeaderPart` for a team that is no secret and whose leader waits for no second step:
  - The number of each person, from the opening of the team to the last day of the mission. `team_phones`
    (0100_leader_day.sql) gives it under the Team Leader's `applications.read`, and `readTeamPhones` records the reading.
    A member and an assistant have the number of whoever leads, as before.
  - "How was today?" (`TeamDay.astro`), the same card here and first on Today, from 20:00 to 6:00 in the season's time
    zone, with nothing chosen beforehand; the note of the last day until the morning after it, when Today is the page of
    who is just back. It is posted to `/team/day`, which leads back to where it was sent from; the database says which day
    may be written of, and asks that the role of whoever writes stands (`team_day_leads`). While it is asked it is the
    orange thing of the page. The season's coordinators read the notes on the page of the team (`/teams/[team]`, "How the
    days went"), and a reading of somebody else's words is recorded.
  - The health of the team (`Health.astro`): one row, the same for every team, that reads nothing. Its button is a post
    of `/team` behind `applications.read_medical`, in preparation and in mission alone; the answers are in the answer to
    that post and at no address, a line of the record is written for each person opened (`readTeamHealth`), and the
    script takes them out of a page that is left.
  - No device keeps the note or the health. Before either is sent the script asks for a file of the app that says nothing
    of anybody (`signal.ts`): without an answer the page stays, with what was typed, and says that there is no signal.
- The tasks of the person's team are one page, `/team/tasks` (`components/tasks/OwnTasks.astro`, read by `own.ts`), with
  Mine and All and how many are to do; whoever leads reads All first. A new task is a sheet of that page, which asks what,
  for whom and by when and is saved by one post. `/portal/tasks` and `/portal/team/tasks` lead on to it and take the posts.
- On a page of a person's own `Face` takes a colour only from a team `own_teams` or `team_roster` gave, and `plain`
  draws everybody else in quiet ink: the ring of "no team" is for the office's lists.
- One orange thing a page. On Today it is the first thing to do, and at camp or with nothing to do the camera
  (`ReceiptCamera.astro`): the Receipt button of the phone's bar, and at a desk, where there is no bar, the card.
- My trip (`/trip`) leads on to the person's season, `/trip/[season]` by its slug, one page: the steps of
  `components/trip-steps/steps.ts` on the kit's dated line with what is missing under "Getting ready" (`rows.ts`), the
  first of it as the one main action; the dates of that season alone, by their day, six of them and the others under
  "See all"; then the travel, the contribution, what to bring,
  the rules with one confirmation, and what they wrote. After the mission the thank-you, their words and the pictures come
  first. Each part has a fragment (`trip-steps/paths.ts`), and `/calendar`, `/travel`, `/checklists` and
  `/checklists/rules` lead whoever goes to it in one step. `/calendar` and `/checklists` stay a page for whoever goes with
  no season now (`goesNow`): a year that is archived is led to when it is named, and otherwise not. A
  tick is posted to `/checklists/[season]`, the confirmation to `/checklists/rules`, the travel to `/travel/[season]`, and
  each comes back to its part. The day of "Accepted" is that of the application's own event. A season that is not the
  person's is a 404 in the words of one that does not exist.
- `/calendar` is the season's for whoever keeps the events (`docs/panel.md`, "The calendar"), also when they go with a
  season themselves. `/calendar/programme` is the day of a leader's own team, reached from the page of the team; before
  the team is open for its members there is nothing to change, and the page does not say why.
- Money of whoever leads a team (`components/finance/LeaderMoneyScreen.astro`, read by `readLeaderScreen` of `leader.ts`)
  is drawn at `/money`, which is the season's money for the office: the page chooses by `opensPanel`. The leader of
  several teams has the list of them there and each at `/money/teams/[team]`, which leads the leader of one team to
  `/money`. The guard of `/portal/money` and of its pages is asked first and unchanged; a read of the first two leads to
  the address above, and the posts stay there. Whoever also works in the office reads the money of their own team at
  `/portal/money`, since `/money` is the season's for them, and with several each at `/portal/money/[team]`
  (`leaderHome`). The teams of earlier years stand under either; in an archived season nothing waits for anybody, and a
  team whose money is closed has that word in place of an amount.
- That page has one main thing, `LeaderSum.astro`: cash that waits for a yes, with "I have it"; else what the leader holds,
  with Receipt; and once the season's last day is over and the team has cash or an expense, or a reconciliation exists,
  what they give back or are owed, with the steps of the closing as a dated line (`closing/OwnBalance.astro`): the same
  moment from which the office's column Next waits for them (`next.ts`). Receipt of the phone's bar is the orange thing of
  the page while nothing else asks for the leader, quiet beside "I have it" and "Confirm the sum", and hidden here once
  the sum is confirmed, since no expense is entered then. Under it are the expenses by day (`ExpenseDays.astro`) and the cash
  received (`HandedRows.astro`); what is not settled is said in words under the name, and only a question for the reader has
  the colour of a warning.
- A leader without the second step gets the refusal of the guard, a 403, drawn as Money with one sentence and one button
  (`SecondStep.astro`, in `pages/refused.astro`). The middleware gives that page the person and nothing else, neither an
  actor nor a decision, and for an address of Money alone (`ofMoney` of `components/finance/paths.ts`).
- What was sent is one page in every state (`components/application/StatusView.astro`), at `/apply/[season]` for a session
  and for the code of an email alike. Its title is the state, its sentences are functions of `state.ts` (`titleText`,
  `leadText`, `stepsText`), and what it reads is `load.ts`. It reads nothing sealed: `readOwnApplication` gets no ring; of
  health, the parent and the pastor it says the day they were given, and of a sensitive question of the season that it was
  answered. "What you wrote" is `WhatYouWrote.astro`, in four groups, with "Change" while the status they were told is
  `submitted`.
- A page of the applicant takes the status from `toldStatus` (`@platform/apply/told`), never from the column: an answer
  the office can still take back is not there yet, "in review" is a word of the office alone, and an application the office
  closed is not one the person withdrew (docs/slices/P1-24.md, 2.3, rule 10). Whoever presses "Change" once somebody has
  opened what they sent reads that the office changes it now. The frame leaves out the roles, the place Team and the teams
  of an answer that was not told (`toldRoles` of `portal/person.ts`).
- A contribution with nothing left to give is one row in the same words, whether it was paid, given or let go
  (`TripContribution.astro`); which of them it was opens with a press.
- The card of a parent (`GuardianPart.astro`) stands there for as long as their yes is missing, on the waiting list too.
  The dated line names a day for the answer only when it does not come before the day of that yes. An application that
  nobody answered before its season was over says that the mission is over, with no day and no "Change". The calendar is
  offered while one of the season's dates is still to come.
- A post on what was sent (`OWN_ACTIONS`) made after the session or the pass has ended leads to
  `/applications?season=<season>`, which asks for the way in, whether there is an application or not.
- The link a parent agreed with (`/guardian/[token]`, `viewGuardianVillage`) opens until the season's last day: it says
  that they may ask at any time where their child will be and, from the hour the office opens the teams, the village,
  with a word while the child has not opened theirs. The team and its people are not on it, and no email names the village.
- The short second part of somebody accepted (`SecondPart.astro`, rules in `@platform/apply/second`) is four cards. The
  travel is the one that takes an answer, by the post `travel` of `/apply/[season]`, which writes for the person of the
  request and the season of the address alone; it is the one post of a trip that the code of an email reaches.
- What a season leaves behind is `AfterCamp.astro` with `loadAfter`: the person's words (`VoiceCard.astro`, at `#voice`),
  the team's thank-you, the day of looking back and the way to the site's pictures. `/portal/testimonials` leads on to it,
  `/portal/seasons` and its pages to My trip, `/surveys` to Today; a survey keeps its own address.
- A survey (`/surveys/[survey]`) is one form with two buttons, "Save draft" and "Send". Its questions are drawn with the
  controls of the application's form (`components/surveys/AnswerFields.astro`), its notes for the days of the mission
  under them (`Days.astro`), and before them while the camp runs. A refused post names each fault at its head as a link to
  the question. What was sent, or can no longer be, is read there; what somebody was writing when the survey closed is
  drawn once more, as not sent. `?done=` says what the state of the answers bears out and nothing else. The page names no
  team, no village and no leader.

## 5. One whole example

A list of the person's checklists under `/checklists` (an invented page; its route
`'/checklists': { methods: { GET: SESSION }, page: true }`, its entry in the manifest
`{ label: 'checklists.title', parent: '/trip' }`).

```astro
---
import { applicantRequest, asOwn } from '../applicant.ts';
import Empty from '../components/panel/Empty.astro';
import List from '../components/panel/List.astro';
import ListRow from '../components/panel/ListRow.astro';
import { failure } from '../components/staff/refusal.ts';
import { withQuery } from '../components/staff/paths.ts';
import { loadChecklists, type ChecklistRow } from '../components/checklists/load.ts';
import Portal from '../layouts/Portal.astro';

export const prerender = false;

const { person, locale, t } = await applicantRequest(Astro);
let rows: ChecklistRow[] | undefined = [];
if (person !== undefined) {
  try {
    const { pool } = Astro.locals.services();
    rows = await asOwn(pool, person, (client) => loadChecklists(client, person));
  } catch (error) {
    failure(error, 'checklists failed', { requestId: Astro.locals.requestId, page: 'checklists' });
    rows = undefined;
    Astro.response.status = 500;
  }
}
---

<Portal title={t('checklists.title')} locale={locale}>
  {rows === undefined ? (
    <Empty title={t('error.server.text')} icon="alert" />
  ) : rows.length === 0 ? (
    <Empty title={t('checklists.empty')} icon="checklist" />
  ) : (
    <List>
      {rows.map((row) => (
        <ListRow
          label={row.name}
          href={withQuery(`/checklists/${row.id}`, Astro.url)}
          detail={t('checklists.done', { done: String(row.done), all: String(row.all) })}
        />
      ))}
    </List>
  )}
</Portal>
```

The screens to copy from: `pages/home.astro` (what waits for the person, the first of it large with its button and the
others under "See all"; the season as a line; the newest announcement; the service worker's registration),
`pages/trip/[season].astro` (one page in the order a person needs it, on the dated line),
`pages/me/index.astro` (sections in a list at a desk and as folds on a phone, a switch that posts by itself with a
script and is a button without one, the word "Saved" after it), `pages/account/data.astro?step=erase` (a final action on
a step of its own with a tick; `?step=correct` is one field whose words come back when they are not taken),
`pages/account/second-factor.astro` (a state first, the reason folded).
