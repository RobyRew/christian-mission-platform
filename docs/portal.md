# Building a screen of the portal

The portal is the participant's side of `apps/app`, as the control panel is the staff's (docs/slices/P2-02.md).
Every page a person uses for themselves is drawn in it: Today, My trip, their team, their applications, their
account and its pages. The pages of applying itself (`/apply`, `/apply/[season]`) keep their own frame
(`App.astro`), and so do the public pages of `app` (the guardian's link, the refusals, the offline page). This
page is what a builder of a new portal screen needs. The look is docs/plan/05-design.md §1, §2 and §7 (the row
of the portal): tokens of `packages/ui` only, and a page that is whole without a script.

## 1. The pieces

| Piece          | File                                                 | What it does                                                                                                                                                                                                                                       |
| -------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The layout     | `apps/app/src/layouts/Portal.astro`                  | The side bar (rail from 768 px, side bar from 1024 px), the phone's bar and Receipt button, the picture and its menu, the trail, the title as the page's one `h1`, the actions, the footer with legal pages, and what installs the portal (icons). |
| Its sheets     | `layouts/panel.css` and `layouts/portal.css`         | The panel's shell and kit as they are, and the portal's own rules over them: large titles, the top bar that takes the title as the page scrolls, the picture's menu, the bar, the frame of somebody who waits, one calm column, the footer.        |
| The navigation | `apps/app/src/portal/nav.ts`                         | `PORTAL_PAGES`, the manifest of every portal page, the places a person is drawn, and the readers of the bars, the trail and the link back. `portal/person.ts` reads who the person is; the route's guard says what they may open (`portalSees`).   |
| The kit        | `apps/app/src/components/panel/`                     | The panel's kit, used as it is: Card, Section, List and ListRow, Stat, Badge, Empty, Notice, FormGroup and FormRow, Action, Table. docs/panel.md §4 describes each.                                                                                |
| The install    | `apps/app/src/portal/install.ts`, `portal/worker.ts` | The manifest (`/manifest.webmanifest`), the icons and splash pictures drawn from the tokens (`/icons/[icon]`), the service worker (`/sw.js`) and the page it answers with offline (`/offline`).                                                    |

## 2. A new page, step by step

1. **The route.** Its entry in `src/routes.ts`, with `page: true`. A page of what is the person's own has the
   guard `SESSION`; a page of a season (the team, the resources, the chat) has the permission of the catalogue
   for the season its address names (`portal.read`, `portal.team`, `chat.use`), and its page reads the actor
   to draw (§4).
2. **The manifest.** Its entry in `PORTAL_PAGES` of `src/portal/nav.ts`, under the same pattern:
   - `label`: a message key, its name on the trail and in the link back.
   - `parent`: the pattern above it, the page a person reaches it from. Every page but `/home` has one. The place
     marked in the bars is the nearest one above the page; under the account none is, since it stands behind the
     person's picture.
   - A new page is no new place. The places are six at most (`PORTAL_PLACES`), five in the phone's bar, and
     `portalPlaces` chooses them by who the person is (the table below). A page of a season that is not part of My
     trip yet is named in `ALSO_IN_TRIP`, the quiet row "Also here" at the foot of My trip.
   - A page the portal answers without a connection is under one of `OFFLINE_PATHS` of `src/portal/worker.ts`, the
     worker's own list; `test/worker.test.ts` holds every page of the manifest to it.
3. **The page.** It reads through a loader of its own under `components/<area>/load.ts`, in the person's own
   context (`asOwn` of `src/applicant.ts`) or in the context of its permission, acts through
   `components/<area>/actions.ts`, and draws with the layout and the kit. The rules themselves are in a package
   (`packages/apply/src/portal/` for the portal's own: the dashboard, the profile, the requests about one's
   data). The page draws no `h1`, no link back and no trail: the layout does. Its request is read with
   `applicantRequest(Astro)`, which gives the session, the person, the language (the address's `?lang=`, then
   the person's own, then the browser's) and marks the answer not to be stored.
4. **The words.** Every text a person reads is a message key with English, Romanian (tu) and Spanish (tú) in
   `packages/i18n/src/messages/{en,ro,es}.ts`. The portal's own are `portal.*`.

The places of a person (docs/slices/P1-22.md, section 2):

| Who                          | The phone's bar                                      | The side bar          |
| ---------------------------- | ---------------------------------------------------- | --------------------- |
| Has applied and waits        | None: one page, with the bell and the picture        | None                  |
| Goes, or is staff            | Today, My trip, Team once published, Materials, Chat | The same              |
| Leads a team                 | Today, Team, Money, Materials, Chat, and Receipt     | The same, and My trip |
| Roles that could not be read | Today, My trip, Team                                 | The same              |

They follow the roles the person has once the second sign-in step is made (`src/portal/person.ts`), read by the
layout once per request, so that the bars are the same on every page and before and after that step. They open
nothing: every page has its guard. What follows the session is the Receipt button (`expenses.enter` for a team the
person leads) and the way to the control panel in the picture's menu (`opensPanel`), which is not offered to a person
whose only staff role is Team Leader. A page never hides or shows a navigation link itself.

## 3. The layout

```astro
<Portal title={title} locale={locale} actor={actor}>
  <Fragment slot="actions">…the page's buttons and links (Action)…</Fragment>
  …the page…
</Portal>
```

| Property        | Type                | Meaning                                                                                                                                                                                      |
| --------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`         | `string`            | The page's title, drawn as its one `h1`, large; on a phone also the small title of the top bar once the large one has scrolled away. The document's title is it and the organisation's name. |
| `locale`        | `Locale`            | The page's language (`applicantRequest(Astro).locale`).                                                                                                                                      |
| `actor`         | `Actor` (optional)  | The person's actor, for a page that has read one; without it the layout reads it.                                                                                                            |
| `help`          | `string` (optional) | A sentence about the page, behind the "i" at the title's end.                                                                                                                                |
| `names`         | `Record` (optional) | The names of the records on the trail, by the pattern of their route: `{ '/portal/money/[team]': team.name }`.                                                                               |
| `back`          | `{ label, href }`   | Where the link back leads on a phone when the page draws a step opened from itself (`?step=…`): the page the step was opened from.                                                           |
| `width`         | `column`, `wide`    | `wide` gives the page 72rem, for two columns (Home); otherwise one column of 52rem, in the middle of the space beside the side bar.                                                          |
| `frame`         | `page`, `app`       | `app` gives the page's last child the whole of the window between the bars, without margins, large title (on a phone) or footer: the chat.                                                   |
| `display`       | `boolean`           | The title is what the page says ("Your application is being read"): it is set in the size of a headline.                                                                                     |
| `offline`       | `boolean`           | The frame of a page a device keeps: the same places, those that need a connection dimmed, without the name, the picture, the bell, the counts or the footer.                                 |
| `documentTitle` | `string` (optional) | The document's title when it is not the heading.                                                                                                                                             |
| `titleLang`     | `string` (optional) | The language of the heading when it is a record's own name in another language (a season's name).                                                                                            |
| slot `actions`  | markup (optional)   | The page's actions: in the top bar on a phone (the main one with its words, another with an icon as its icon alone), at the trail's end on a wide screen.                                    |

On a phone the footer with the legal pages is drawn under the account alone.

The layout reads the pattern (`Astro.routePattern`), the parameters and the session itself. The person's picture, the
first letters of their name, stands at the head of a phone's page beside the bell, and at the foot of the side bar. It
opens the account, the language (which is the account's), the control panel for staff, and the sign-out: a sheet from
the bottom on a phone, a menu beside it on a wide screen. `/more`, which was the list of all this, leads to the
account.

## 4. Rules the portal keeps

- One primary action a screen (`Action kind="primary"`).
- Glass only on what floats: the phone's bar, the menus, the phone's top bar once the page has scrolled.
- No colour, size or radius of a page's own: tokens of `packages/ui`, the kit's classes, or a rule of
  `portal.css`. No `style` attribute.
- A page works without a script: every action is a form's post. A script only adds to a page that is already
  whole (the receipt's code, the search of the resources, the copy of a link, the switch of a device's
  notifications), and `/home` alone registers the service worker.
- A page of the portal is stored by no HTTP cache. The service worker (`portal/worker.ts`) keeps three
  caches and one queue, and nothing else; a slice that adds to them names it in its slice and here:
  - `portal-offline-1`: `/offline` and its style sheets (OFF-01), answered to a navigation the network
    cannot answer.
  - `portal-reading-1` (P2-05, OFF-02): the list `/portal/resources/offline` and what it names (the copy of
    each resource the person may read, its PDFs and recordings, their style sheets), read again at most every
    15 minutes while the portal is used online.
  - `portal-writing-1` (P3-06, OFF-03): the pages written in without a connection, from the list
    `/portal/sync` names: the checklists of each season the person uses, the expense form of each team they
    enter for (`/portal/money/[team]/offline`) and their own tasks (`/portal/tasks/offline`). These copies
    hold what is the person's own and nothing of another person.
  - The queue, in the device's IndexedDB (`portal-sync`, store `writes`): each post the network did not
    answer, its fields and its photograph, with the person the form was drawn for and the key the worker gave
    it. It is sent again with the same key at the next page opened online, at a Background Sync where the
    browser has one, and with "Send now"; the server remembers each key 30 days (`sync_write`), and a write
    the rules refused is listed on `/portal/sync` and, for seven days while it is to be put right, on `/home`.
  - A sign-out forgets the reading and writing caches and the queue; nothing else behind the session is
    stored.
  - The mark: the worker writes one mark under the title of a page of the portal, only when there is something to say,
    and keeps it nowhere. On a page answered from a cache it says "Offline", or "Offline, 2 to send"; on a page of the
    network, "1 not sent". A press opens `/portal/sync`, where the page itself has it without a way to itself. A page
    draws no such mark, and its words are `sync.line.*` keys (`.pt-mark` of `portal.css`).
- A form that also works on a kept page names what it writes in `data-write` (`task:<id>` of a task's state,
  `item:<id>` of a checklist's item). While that write waits, the worker adds `data-waits` with the value written, which
  `tasks.css` draws as the new state, and shows the form beside it that takes the write back (`data-back`, the fields of
  `components/sync/BackFields.astro`). A form without the mark waits all the same and looks untouched.
- My trip (`/trip`) leads on to the person's season, `/trip/[season]` by its slug: the steps of
  `components/trip-steps/steps.ts` on the kit's dated line, what is to prepare as rows that lead to the pages of today
  (`rows.ts`), the first of them that is missing as the one main action, and after the mission the season's thank-you
  first. A season that is not the person's is a 404 in the words of one that does not exist.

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

The screens to copy from: `pages/home.astro` (what waits for the person, the most urgent first and the others under
"See all"; a card for each season with its next date; the newest announcement; the service worker's registration),
`pages/trip/[season].astro` (one page in the order a person needs it, on the dated line),
`pages/account.astro` (who the account is, its details folded, a language chosen by one press),
`pages/account/data.astro` (one main action, a final one on a step of its own with a tick, the lines after a
post), `pages/account/second-factor.astro` (a state as the first row, the reason folded, and the sessions:
`/account/sessions` leads there and only takes the post of the sign-out on every device).
