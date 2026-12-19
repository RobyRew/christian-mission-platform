# Building a screen of the control panel

Every page under `/admin` of `apps/app` is drawn in the control panel (docs/slices/P1-18.md). This page is
what a builder of a new screen needs: the layout, where navigation comes from, the kit, and one whole
example. The look is docs/plan/05-design.md §1, §2, §3 and §7: calm, dense, exact; tokens of `packages/ui`
only; no script.

## 1. The three pieces

| Piece          | File                               | What it does                                                                                                                                                                                                                           |
| -------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The layout     | `apps/app/src/layouts/Panel.astro` | The side bar (from 1024 px), the rail (768 to 1023 px), the phone's tab bar and link back (below 768 px), the trail, the title as the page's one `h1`, the page's actions, and the tabs of a record. Its sheet is `layouts/panel.css`. |
| The navigation | `apps/app/src/panel/nav.ts`        | `PANEL_PAGES`, the manifest of every page route under `/admin`, and the readers that draw the side bar, the tabs, the trail, "More" and the overview from it. Who sees an item is asked of the route's guard (`sees`).                 |
| The kit        | `apps/app/src/components/panel/`   | Card, Section, Table (Row, Cell), List (ListRow), Toolbar, Tabs, Stat, Badge, Empty, Notice, FormGroup, FormRow, Action.                                                                                                               |

## 2. A new page, step by step

1. **The route.** Its entry in `src/routes.ts` (the lead's file), with `page: true`.
2. **The manifest.** Its entry in `PANEL_PAGES` of `src/panel/nav.ts`, under the same pattern:
   - `label`: a message key, its name in the side bar, the trail, a tab and "More".
   - `parent`: the pattern above it on the trail. Every page but `/admin` has one.
   - `group` and `icon` (an `IconName` of `@robyrew/ui/icons`): only for an item of the side bar. The groups,
     in order: `overview`, `applications`, `seasons`, `money` (the money of a season, P3-01), `content`,
     `messages`, `people`, `system`.
   - `hint`: a message key, one line under its name in "More" and on its tile of the overview.
   - `tab`: only for the root of a tab of the phone's tab bar (`overview`, `applications`, `inbox`,
     `content`, `more`).
   - `set`: for a page of one record drawn as tabs under its title (`season`, `page`, `application`,
     `campaign`, `statistics`, `audit`, `survey`). The set's tabs are its pages in the manifest's order.
     `apps/app/test/panel-nav.test.ts` fails for a page route without an entry, an entry without a route, a
     missing parent, a loop, or a label that is not an English message key.
3. **The page.** It reads what it draws through a loader of its own (`load.ts`, under `asStaff` of
   `src/staff.ts`), acts through its actions (`actions.ts`), and draws with the layout and the kit. It
   draws no `h1`, no link back, no trail and no tab of its record: the layout does.
4. **The words.** Every text a person reads is a message key with English, Romanian (tu) and Spanish (tú) in
   `packages/i18n/src/messages/{en,ro,es}.ts`.

Nothing decides who sees a link but the route's guard: the side bar, the tab bar, "More", the overview's
tiles and a record's tabs leave out every page whose `GET` the person's roles do not open. A page never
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

| Property        | Type                      | Meaning                                                                                                                                                                                                                                                    |
| --------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`         | `string`                  | The page's title, drawn as its one `h1`, and the document's title before the panel's name. On a failure, `t('error.server.title')`.                                                                                                                        |
| `locale`        | `Locale`                  | The page's language (`staffRequest(Astro).locale`).                                                                                                                                                                                                        |
| `names`         | `Record<pattern, string>` | The names of the records on the trail by the pattern of their page: a season's name under `'/admin/seasons/[season]'`. Others are the manifest's labels.                                                                                                   |
| `back`          | `string` (optional)       | An address for the phone's link back, for a page that is a step of another page's flow; without it the link leads to the nearest page above that the person sees, and to "More" (`/admin/more`) from an item of the side bar whose parent is the overview. |
| `documentTitle` | `string` (optional)       | The document's title when it is not the heading: a heading may name a person, the title of a tab does not.                                                                                                                                                 |
| `titleLang`     | `string` (optional)       | The language of the heading when it is a record's own name in another language than the page's.                                                                                                                                                            |
| `place`         | pattern (optional)        | The page of the manifest this one stands at, when its own address is an action's: a refused post drawn again at `/admin/applications/[application]/notes` gives `'/admin/applications/[application]'`, and gets that page's trail, tabs and link back.     |
| slot `actions`  | markup (optional)         | The page's actions: at the title's end on a wide screen, in the top row on a phone, where an action with an icon shows its icon alone.                                                                                                                     |

The layout reads the pattern (`Astro.routePattern`), the parameters, the session and the actor itself. The
account's menu (the handle, the account's page, the one language control, the sign-out) is at the foot of
the side bar; on a phone it is the last group of "More".

## 4. The kit

Every component is in `apps/app/src/components/panel/`. Import each by its file:
`import Card from '../../components/panel/Card.astro';`

| Component   | Properties                                                                                                                                                                                                | Use                                                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Card`      | `title?`, `id?` (the heading's id; with `title` the card is a region named by it), `level?` (2, or 3 inside a Section), `description?`, `class?`; slots: default, `actions`.                              | One form, one record's facts, one part of a page.                                                                                                                          |
| `Section`   | `title`, `id`, `description?`, `level?`, `class?`; slots: default, `actions`.                                                                                                                             | A titled group of cards, a list, a table or tiles.                                                                                                                         |
| `Table`     | `caption`, `captionHidden?`, `columns` (`{ label, numeric?, hidden? }[]`), `class?`; slot: `Row`s.                                                                                                        | A list of records. Its header stays at the top on a wide screen; below 768 px each row is a card.                                                                          |
| `Row`       | `class?`; slot: `Cell`s.                                                                                                                                                                                  | One record of a Table.                                                                                                                                                     |
| `Cell`      | `label` (the column's name, shown above the cell on a phone), `head?` (the row's header and the card's title), `id?`, `numeric?`, `actions?` (the row's buttons, without a name).                         | One value of a record.                                                                                                                                                     |
| `List`      | `label?`, `id?`, `level?` (2 or 3 makes the label a heading), `footer?`, `class?`; slot: `ListRow`s.                                                                                                      | An inset grouped list, as a phone's settings: links to other pages, or rows of facts.                                                                                      |
| `ListRow`   | `label`, `href?` (the row is a link with a chevron), `description?`, `detail?` (a value at the end), `icon?`, `badge?` (a count), `current?`, `lang?`; slot: controls at the end of a row without `href`. | One row of a List; 44 points high at least.                                                                                                                                |
| `Toolbar`   | `locale`, `id?` (the sheet's id, unique on the page), `filtersLabel?`; slots: `filters`, `actions`.                                                                                                       | The filters and actions of a list. On a phone a button opens the filters in a sheet from the bottom (a popover: no script).                                                |
| `Tabs`      | `label`, `tabs` (`{ href, label, current }[]`).                                                                                                                                                           | A row of tabs. The layout draws a record's tabs from the manifest; use it only for tabs that are not pages of the manifest.                                                |
| `Stat`      | `label`, `value?`, `detail?` (lines), `parts?` (`{ label, value }[]`), `hint?`, `href?`, `icon?`.                                                                                                         | A tile with a number; a link into the panel with `href`.                                                                                                                   |
| `Badge`     | `tone?` (`neutral`, `ok`, `warn`, `danger`, `info`), `class?`; slot: the word.                                                                                                                            | A short word of state. The word says the state; the tone only adds a dot and a border.                                                                                     |
| `Empty`     | `title`, `text?`, `icon?`; slot: the action that fills it.                                                                                                                                                | What is not there yet and what to do next; also the sentence of a failed read (`error.server.text`, icon `alert`).                                                         |
| `Notice`    | `tone?` (`done`, `refused`, `info`), `role?` (`status`, `alert`); slot: the sentences.                                                                                                                    | A line the page writes itself. The line of `?done=` and `?error=` is `components/staff/StatusLine.astro`, drawn in the same look.                                          |
| `FormGroup` | `title?`, `id?`, `description?`; slots: default (the rows), `actions`.                                                                                                                                    | A grouped form: rows on one surface with hairlines between them, its buttons under the last row.                                                                           |
| `FormRow`   | `label`, `for` (the control's id), `hint?`, `hintId?`, `fault?`, `faultId?`; slot: the control.                                                                                                           | One field: the label beside the control from 768 px, above it on a phone; the hint and the fault under it. The control names `hintId` and `faultId` in `aria-describedby`. |
| `Action`    | `kind?` (`primary`, `secondary`, `quiet`, `danger`), `href?` (a link), `type?`, `icon?`, `name?`, `value?`, `form?`, `describedby?`; slot: its words.                                                     | A button or a link drawn as one. A screen has one `primary`.                                                                                                               |

Rules the kit keeps, which a page keeps too:

- One primary action a screen (`Action kind="primary"`, or a button of the class `rw-btn--primary`).
- Glass only on what floats (the tab bar, the menus, the filters' sheet); content is opaque.
- No colour, size or radius of a page's own: tokens of `packages/ui`, the kit's classes, or Tailwind's
  utilities of the theme where a page needs a layout of its own.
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
and `pages/admin/more.astro` (inset grouped lists).
