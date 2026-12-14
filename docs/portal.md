# Building a screen of the portal

The portal is the participant's side of `apps/app`, as the control panel is the staff's (docs/slices/P2-02.md).
Every page a person uses for themselves is drawn in it: the dashboard, "More", their applications, their
account and its pages. The pages of applying itself (`/apply`, `/apply/[season]`) keep their own frame
(`App.astro`), and so do the public pages of `app` (the guardian's link, the refusals, the offline page). This
page is what a builder of a new portal screen needs. The look is docs/plan/05-design.md §1, §2 and §7 (the row
of the portal): tokens of `packages/ui` only; no script.

## 1. The pieces

| Piece          | File                                                 | What it does                                                                                                                                                                                                                                       |
| -------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The layout     | `apps/app/src/layouts/Portal.astro`                  | The side bar (rail from 768 px, side bar from 1024 px), the phone's tab bar and top bar, the trail, the title as the page's one `h1`, the page's actions, the footer with the legal pages, and what installs the portal (manifest, icons, splash). |
| Its sheets     | `layouts/panel.css` and `layouts/portal.css`         | The panel's shell and kit as they are, and the portal's own rules over them: large titles at every width, the top bar that takes the title as the page scrolls, the centred tab bar, one calm column, the footer.                                  |
| The navigation | `apps/app/src/portal/nav.ts`                         | `PORTAL_PAGES`, the manifest of every portal page, and the readers that draw the side bar, the tab bar, "More", the trail and the link back from it. Who sees an item is asked of the route's guard (`portalSees`).                                |
| The kit        | `apps/app/src/components/panel/`                     | The panel's kit, used as it is: Card, Section, List and ListRow, Stat, Badge, Empty, Notice, FormGroup and FormRow, Action, Table. docs/panel.md §4 describes each.                                                                                |
| The install    | `apps/app/src/portal/install.ts`, `portal/worker.ts` | The manifest (`/manifest.webmanifest`), the icons and splash pictures drawn from the tokens (`/icons/[icon]`), the service worker (`/sw.js`) and the page it answers with offline (`/offline`).                                                    |

## 2. A new page, step by step

1. **The route.** Its entry in `src/routes.ts`, with `page: true`. A page of what is the person's own has the
   guard `SESSION`; a page of a season (the team, the resources, the chat) has the permission of the catalogue
   for the season its address names (`portal.read`, `portal.team`, `chat.use`), and its page reads the actor
   to draw (§4).
2. **The manifest.** Its entry in `PORTAL_PAGES` of `src/portal/nav.ts`, under the same pattern:
   - `label`: a message key, its name in the side bar, the trail, "More" and the link back.
   - `parent`: the pattern above it on the trail. Every page but `/home` has one. A page of the side bar whose
     parent is `/home` gets "More" as its link back on a phone.
   - `group` and `icon` (an `IconName` of `@robyrew/ui/icons`): for an item of the side bar and of "More". The
     groups, in order: `season` (the roots of the season's tabs and the season's pages: notifications,
     calendar, the team and its tasks, the chat, surveys, testimonials, past seasons, resources, team money;
     its name is read, not shown), `applying` (applications, checklists, travel), `account` (the profile,
     notices, the second factor, sessions, one's data).
   - `hint`: a message key, one line under its name in "More" and on the account's page.
   - `tab`: only for the root of a tab of the phone's tab bar: `home` (`/home`), `team` (`/portal/team`),
     `chat` (`/chat`), `resources` (`/portal/resources`), `more` (`/more`). All five have their root page; a
     tab is drawn when the person may open its root, and "More" always. Its name is the page's `label`, or the
     short name in `PORTAL_TAB_LABELS` (`team`, `chat`, `resources` have one).
3. **The page.** It reads through a loader of its own under `components/<area>/load.ts`, in the person's own
   context (`asOwn` of `src/applicant.ts`) or in the context of its permission, acts through
   `components/<area>/actions.ts`, and draws with the layout and the kit. The rules themselves are in a package
   (`packages/apply/src/portal/` for the portal's own: the dashboard, the profile, the requests about one's
   data). The page draws no `h1`, no link back and no trail: the layout does. Its request is read with
   `applicantRequest(Astro)`, which gives the session, the person, the language (the address's `?lang=`, then
   the person's own, then the browser's) and marks the answer not to be stored.
4. **The words.** Every text a person reads is a message key with English, Romanian (tu) and Spanish (tú) in
   `packages/i18n/src/messages/{en,ro,es}.ts`. The portal's own are `portal.*`.

Nothing decides who sees a link but the route's guard: a page whose guard is not the session's is drawn in
the side bar, the tab bar and "More" only when the page gave the layout the person's actor (`actor`) and the
guard lets that actor in. A page never hides or shows a navigation link itself.

## 3. The layout

```astro
<Portal title={title} locale={locale} actor={actor}>
  <Fragment slot="actions">…the page's buttons and links (Action)…</Fragment>
  …the page…
</Portal>
```

| Property        | Type                | Meaning                                                                                                                                                                                         |
| --------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`         | `string`            | The page's title, drawn as its one `h1`, large; on a phone also the small title of the top bar once the large one has scrolled away. The document's title is it and the organisation's name.    |
| `locale`        | `Locale`            | The page's language (`applicantRequest(Astro).locale`).                                                                                                                                         |
| `actor`         | `Actor` (optional)  | The person's actor, for a page that read one: an item whose route asks more than the session is then drawn when its guard lets the person in. The layout reads none itself (P2-02, decision 4). |
| `documentTitle` | `string` (optional) | The document's title when it is not the heading.                                                                                                                                                |
| `titleLang`     | `string` (optional) | The language of the heading when it is a record's own name in another language (a season's name).                                                                                               |
| slot `actions`  | markup (optional)   | The page's actions: in the top bar on a phone (an action with an icon shows its icon alone), at the trail's end on a wide screen.                                                               |

The layout reads the pattern (`Astro.routePattern`), the parameters and the session itself. The account's
menu (the handle, the one language control, the sign-out) is at the foot of the side bar; on a phone it is
the last group of "More". The way to the control panel is a row of "More" and of the dashboard, for a person
whose roles open `/admin` (`opensPanel`).

## 4. Rules the portal keeps

- One primary action a screen (`Action kind="primary"`).
- Glass only on what floats: the tab bar, the menus, the phone's top bar once the page has scrolled.
- No colour, size or radius of a page's own: tokens of `packages/ui`, the kit's classes, or a rule of
  `portal.css`. No `style` attribute, and no script: the one script of the portal is the registration of the
  service worker on `/home`.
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
    the rules refused is listed on `/portal/sync` and, for seven days, on `/home`.
  - A sign-out forgets the reading and writing caches and the queue; nothing else behind the session is
    stored.
- A tab is drawn for those its root's guard lets in: Team for every person signed in (its page says when
  they are in no team), Chat for those who hold `chat.use`, Resources for those who hold `portal.read`. A new page under a tab names the
  tab's root as its `parent`, and the tab is marked while it is drawn.

## 5. One whole example

A list of the person's checklists under `/checklists` (an invented page; its route
`'/checklists': { methods: { GET: SESSION }, page: true }`, its entry in the manifest
`{ label: 'checklists.title', parent: '/home', group: 'applying', icon: 'checklist', hint: 'checklists.hint' }`).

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

The screens to copy from: `pages/home.astro` (sections of a season, a card, a tile, a list of dates, the
service worker's registration), `pages/more.astro` (the lists of the manifest and the account's group),
`pages/account.astro` (a list of facts and a grouped form that posts), `pages/account/data.astro` (a choice,
a list with a button in a row, the lines after a post), `pages/account/sessions.astro` (a card with one
action).
