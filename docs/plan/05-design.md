# Design

## 1. Direction

The owner's brief: detailed, modern and professional in the way Apple's pages are; elegant, refined and
minimal; beautiful effects; one visual language across the whole platform; everything considered two or three
times.

Translated into rules:

1. **Content first.** Photographs of the mission and a few confident words carry each screen. Interface chrome
   steps back.
2. **Few elements, each finished.** One idea per section, one primary action per view, generous empty space.
3. **Large, calm typography.** Big display sizes with tight tracking, short lines, strong hierarchy.
4. **One accent.** A neutral canvas with the brand orange used sparingly: the main action, a key number, focus.
5. **Motion with a purpose.** Movement explains (where something came from, what changed) or tells the story
   (the home page). It never delays the reader.
6. **One system everywhere.** Every surface listed in section 7 uses the same tokens, type and shapes.
7. **Phone first.** Every screen is designed at 375–430 px first and enlarged from there.

## 2. Foundations

Built on the owner's design system (Apple-style controls, glass material, behaviours) through an instance theme
that overrides tokens. Glass is for floating chrome only — the navigation bar, sheets, the command palette —
never for content. Starting values; pass 1 (section 8) settles them and publishes them as theme constants.

| Token group | Starting point |
|---|---|
| Canvas | White and a very light neutral grey; whether to warm it slightly is decided beside the photographs. |
| Ink | Near-black for text, two greys for secondary text, all at AA contrast or better. |
| Accent | The logo orange. Text on orange is dark ink: white on that orange measured about 2.4:1 in the owner's earlier work. Pass 1 decides between an orange pill with dark text and an ink pill for the main action, by the contrast script and by eye. |
| Type | The system font stack, which renders San Francisco on Apple devices without shipping a font file; one self-hosted open variable font, subset for English, Romanian and Spanish, elsewhere. Tabular numerals for the countdown and money. |
| Scale | Fluid and in `rem`: display 3→6, title 2→3.5, heading 1.5→2, body 1.0625, small 0.8125–0.9375. Display line height near 1.05; body near 1.45; lines of at most 65 characters. |
| Space | A 4 px scale. Sections breathe: 64–96 px between them on phones, 96–160 on wide screens. |
| Shape | Continuous corners: 12 px controls, 20 px cards, 28–32 px large media; pill buttons. |
| Depth | Almost none on content; soft shadows only under floating elements. |
| Buttons | Primary (filled), secondary (ink outline), quiet (text). Minimum height 44 pt. Donate uses the secondary style, apply the primary; on its own page, whose one action it is, Donate is filled with ink. |
| Icons | The design system's line set at one stroke weight. No emoji as interface. |
| Theme | Two sets of colours under the same names, light and dark, on the site and in the app; whoever has chosen nothing gets the set their device asks for. *(P-298, before it D-30 and A-06)* |

Only tokens appear in components: a lint rule rejects raw colours and pixel values outside the theme.

**Light and dark.** The choice is Light, Dark or Same as the device. It stands in Your settings in the app and in the
Settings of the site's header, beside the language, and nowhere else: no page carries a button for it. The dark set
is drawn by hand and is no inversion: the sheet is a warm near-black that lies above a darker frame, a card is a
step lighter than its sheet, and the season's sea is an evening with the same sun, on which words take the full ink.
Text on the orange is dark ink in both sets. A photograph, a receipt, a printed page and an email keep their own
colours. `npm run check:contrast` asks every pair of colours of both sets (docs/slices/P1-23.md, section 6).

**The dated line.** A course of days or of steps is drawn in one way on the site, the portal and the panel: the
season, a person's way to the camp, a team's money, My trip, a leader's day (`DatedLine` of `packages/ui`;
docs/slices/P1-22.md, 3.1). A mark means the same on every one of them:

| Mark | What it means |
|---|---|
| A small filled circle with a tick | Done. |
| A larger filled circle | Now: the step that waits for someone. A line has one at most. |
| A ring | To come, or missing. The words say which. |
| The sun, orange | Today; on a day in hours, the present hour, with the word "Now". Only on a line of real days or hours; a team's money has none. |

The way behind us is ink as far as the sun, or as far as the step of now where there is no sun; the way to come is a
hairline. A mark never speaks alone: a day, a name or a word stands beside it, and a screen reader hears the state of
each step as a word after its name. Colour alone says nothing: the orange has its word, and red and green are not used.
The line lies across where it has 34 rem of its own, and stands down where it has less. Nothing else is drawn as a sun.

**One drawing for a place.** Today a sun, People two persons, All people three, Teams and Team a flag, Money a
banknote, Messages and Chat a bubble, Calendar a sheet with its rings, Materials a book, Website a screen, My trip a
way between two points; Your settings and the season's settings sliders, the organisation's settings a shield
(`PlaceIcon`).
The globe means the language. The paper plane is not used.

**One box to tick, one field for a file.** A chosen box is ink with a tick, a chosen radio button ink with a dot. A
field for a file is a tile that says in the page's words what to choose; the browser's own button is not drawn.

## 3. Motion

Starting values, fixed in pass 1 and published as CSS custom properties and GSAP constants.

| Token | Value |
|---|---|
| Entrance easing | `cubic-bezier(0.22, 1, 0.36, 1)` |
| Interface easing | `cubic-bezier(0.4, 0, 0.2, 1)` |
| Durations | 150 ms small feedback · 250–350 ms interface changes · 600–900 ms hero reveals |
| Stagger between lines | 60 ms |
| Sheet spring | stiffness 300, damping 30 |
| Story scene | at most three pinned, each for half a viewport height of scroll, the photographs cross-fade over the middle 40%, the words one after the other within it |
| Photograph drift | at most 4% of the viewport, vertical |
| Count-up | 1.2 s, once |
| Countdown digit roll | 300 ms |

Rules:

- Nothing in the first viewport starts invisible. The headline is rendered by the server and painted at once;
  its entrance moves it a few pixels and unmasks it, using transform and clip only.
- GSAP loads after first paint. Scroll choreography exists only on the home page.
- Between pages: the View Transitions API where the browser has it (a cross-fade, and a shared element when a
  card opens its detail).
- Small interactions: pressed states, the navigation bar turning to glass on scroll, sheets following the
  finger.
- Reduced motion is honoured: scroll choreography becomes plain fades, digits change without rolling, and the
  hero shows its poster frame. *(A-05)*
- When text is enlarged, or a scene's content is taller than the viewport, pinned scenes become ordinary
  stacked sections.
- Only transform and opacity animate. The reference devices for smoothness are an iPhone SE (2nd generation)
  and a Pixel 6a.

## 4. Photography and video

- Source: the organisation's own photographs and clips. The 2026 set measured on 2026-11-25: 714 photographs,
  about two thirds portrait, long edge near 2048 px, and 287 short clips. The old site has no photograph wider
  than 1600 px.
- Minimum source sizes: 1290 px wide for a full-bleed portrait slot on phones; 2560 px wide for a full-bleed
  slot on wide screens. The current set meets the first and not the second, so until originals arrive *(I-03)*
  wide screens show hero and story media inset in a rounded frame of at most 1200 px instead of full bleed.
- Selection: 30–40 photographs proposed from contact sheets, approved by the owner. Faces, connection, light.
- One grade, defined once as a preset and applied to every chosen photograph: natural, warm, slightly lifted
  shadows.
- Synced social images are not regraded: they get a fixed square crop and a neutral frame.
- Portraits of people (contact cards, people grids, testimonial avatars): square crop, eyes at about 40% of the
  height, a neutral or blurred background, the same grade; a monogram on a canvas tint when there is no photo.
- The site's own captions do not name a child. Synced posts keep their captions as published. *(A-23)*
- Hero video: a 6–10 second muted loop cut from the clips; a phone variant of at most 2.5 MB loaded after first
  paint. Its poster is the page's largest element: AVIF of at most 120 KB on phones, preloaded. When autoplay
  is refused (for example in low-power mode) the poster stays, with no play symbol.
- Delivery: AVIF and WebP in responsive sizes, explicit dimensions, lazy below the fold.

## 5. The home page

Specified for the "registration open" state.

| # | Section | Content and behaviour |
|---|---|---|
| 0 | Navigation | Transparent over the hero, a glass bar after scrolling. The organisation's name, at most four links and donate; at the other end one quiet Settings (a drawing, whose small sheet holds the language and light or dark), "Sign in" with an outline, and the apply pill — which stays hidden while the hero's own apply action is on screen. On phones: the name, "Sign in" and the menu button; the pill stands in a bar of 40 rem or more. The menu is a page of its own on a solid ground: Mission, About, Get involved, Calendar and donate as large rows, the other pages in two columns, and a foot with apply (else "Get notified") and Settings with the choices that stand, which stays in sight on a screen of 34 rem or more. Whoever is signed in to the app finds "Open the app" where "Sign in" stood, and whoever may edit the page "Edit this page" beside Settings ([P1-23](../slices/P1-23.md), sections 2 and 5). Only pages with something to show are listed, here, in the footer and in the sitemap. |
| 1 | Hero | Height `100svh`. Video or photograph with a scrim for legibility. Season name above the headline, one sentence beneath, the apply action and a quiet "see the mission" link, the countdown. The apply action is on screen at load on a 375×667 display. |
| 2 | Facts | The season's own first (when, apply by, the contribution), then place, who can come and the rest. The contribution: the regions as chips, one amount and one note under them; the detected region is chosen, otherwise "Choose where you live" stands over the chips. |
| 3 | Story | Three or four scenes — teach, play, serve, grow — each a photograph with a few large words on one middle line, no number over them. On wide screens the first three are pinned and give way to each other with the scroll, never two headlines at once, a fourth stands below them. On phones each scene is a snap card. |
| 4 | Numbers | Camps, children, missionaries, years. Counted up on entry. Editable values that default to the season's and the archive's figures. |
| 5 | How it works | Five steps with the season's dates (a variable in each step's date): apply, accepted, prepare, training day, mission. Equal columns under one line from 64 rem; on phones a thin line joins the numbers. |
| 6 | Voices | Testimonial cards that snap horizontally: portrait, quote, first name, season and place. |
| 7 | Gallery | A bento grid of uploads and synced posts with a filter (all, ours, Instagram, Facebook). On pointer devices a tile grows slightly on hover and reveals its caption and counts. Opening a tile shows it large, with swipe. |
| 8 | Give | One sentence, the donate action with the payment provider named beside it, a link to other ways. |
| 9 | Questions | Five to seven, as an accordion. |
| 10 | Prepare | Resources, Rules & preparation, Calendar: one white list of three rows on phones, three cards from 48 rem. After the questions and headed "Already coming?", since it serves people already accepted. A page that a list of the home page leads to is left out, and one card left alone is not drawn. |
| 11 | Final call | A large line and the apply action again; without a call of its own the page ends with the action of the season's state, as every public page does (section 7). Share, quiet, stands on the row of that action while a season is featured. Then the footer: "Get notified", the networks, the pages in two columns, and one line with the legal pages, Settings and the name; at most 520 px high on a phone and 320 on a laptop. |

**Countdown.** Counts to the season's start instant (a date and hour in the season's time zone), so it shows
the same remaining time everywhere; beneath it the start is written in the visitor's own time zone. Days are
the large figure and, while more than seven remain, the only one: nothing moves, so nothing has to be paused. In
the last week the hours, minutes and seconds join them, small, with a pause control. The server renders the day
count, so nothing jumps when the script takes over. Digits sit in boxes as wide as the digits shown. Screen readers get one sentence ("100 days until the
mission") that is not announced on every tick. At zero the section switches to the "in mission" wording.
Without a start date it is not shown.

**By season state**

| State | What changes |
|---|---|
| Announced | Main action "Get notified" (newsletter). The facts show the dates and when registration opens. |
| Registration open | As specified above. |
| Preparation | Registration is closed. Main action "Sign in". Countdown stays. The steps go, here and on the Mission page, until the next season. Public announcements appear. |
| In mission | "We are there now": recent gallery and social posts first. Main action "Donate", which leads to its page. |
| Thanks | A thank-you headline, the season's numbers, gallery, voices, and "be told about next year" (newsletter). |
| No featured season | An evergreen hero about the organisation, with "Get notified" as the main action. |

**When content is missing or a source fails**

| Section | Rule |
|---|---|
| Voices | Hidden with fewer than three published testimonials. |
| Gallery | Falls back to uploads when the social sync has nothing or has failed; hidden with fewer than six items. |
| Numbers | A figure of zero is not shown; the section hides with fewer than three figures. |
| Facts | A missing value is omitted, never shown as a dash or "to be announced" unless staff typed that. |
| Questions, Prepare | Hidden when empty. |
| Give | If the payment page cannot be reached the action still leads to the "other ways" block. |

**Length limits**, enforced by the editor in every language and tested with the longest Romanian string:
headline 40 characters, sentence beneath 120, button label 18, scene words 24, fact value 28, step label 22,
quote 220, question 90. A string that still overflows steps the type down one size; nothing is ever truncated.

## 6. The application flow

The page everything else leads to.

- The form is one page and opens with no account and no sign-in: one column of cards, with a card beside them on
  wide screens (the season, and the sections with a tick as each is complete) and a slim bar at the foot of a
  phone's screen with the count and the button. The email is proven with a code on the same page, on sending
  ([P1-19](../slices/P1-19.md)).
- A choice is pressed, not typed; help is one sentence behind a small "i"; what is optional waits behind "Add more
  about you". A closed tab loses nothing but the answers that are not kept on a device.
- Each input uses the right keyboard and autocomplete token. Validation runs when a field loses focus; the
  message appears under the field in plain words; on submit, focus moves to the first field with an error.
- Guardian and dependents groups appear only when they apply.
- No visible puzzle or checkbox challenge.
- The confirmation screen says what happens next and when, offers the season's dates as a calendar file, and
  links to the rules and checklists.
- Returning to the page later shows the status, not an empty form.

## 7. One system: every surface

| Surface | Rule |
|---|---|
| The app | One app with one frame for everybody ([P1-23](../slices/P1-23.md)); the server decides which places a person has. At a desk a side bar on the frame's ground with the season as a card in it, under its own sea, and the work on one sheet beside it. On a phone a bar at the bottom of at most five places, large titles that collapse on scroll, sheets for actions. Whoever has applied and waits has one page and no menu. The person's picture leads to their own settings. |
| The app at a desk | The same tokens at a tighter density. Tables with sticky headers become rows of two lines on a phone; filters open in a sheet; the bar for the people in hand sits above the bar of places. The views of a place stand on the line of its title. |
| Sign-in pages | Logo, accent and custom CSS so type, shapes and spacing match. Reviewed against section 9 like any screen. |
| Chat | Message bubbles, composer, conversation list and system messages have component specs in the theme; the frame is visually seamless with the portal. |
| Calendar | Month grid and list have component specs. |
| Donate | "Donate" in the header, the menu, the footer and a hero leads to one page, `/get-involved`. It opens with the season's picture, the title, one sentence and the platform's own button, which posts to the payment provider with the provider named beside it (never the provider's image button). Under it, each a part with a link of its own: what a gift does, once somebody has written it; the other ways to give; help without money. Without a payment address the other ways come first. |
| Public pages | Each shows one main action at load or ends with one: a page whose last block is not a call closes with the action of the season's state (Apply, Get notified, Sign in or Donate). The legal pages take none. |
| Share | A quiet button beside the last action of the home page and beside the action of the season on Mission; one popup for both ([P1-21](../slices/P1-21.md)). From the top: the format (Link, Story, Post, Square), the preview, one line that says what the format is for, the language, the styles as small pictures or the networks. One filled button at the foot does what the device can do: Share, Copy link or Download; the round buttons beside it are the other ways. The link in the page's language is chosen at the start, so the common case is two presses. Nothing changes its place when a choice is made: the preview has a box of one size, a chip keeps its width, and a row keeps its room while it is empty. A page carries the button and an empty sheet; the panel (`/share/panel`) with its style sheet and script is asked for after the page has loaded, when the button is within a screen, because with the page it put the home page's largest paint past its budget (section 10). `/share` is the same as a page, without a script; from 64 rem its preview stands at the left and the choices with the button at the right, all in sight at 1440×900. |
| Link previews | The season's picture, the organisation's card without a season, and no picture before one is drawn: never a photograph of the gallery. The home page's preview has the season's name, its dates and its place; every other page has its own title and sentence. |
| Emails | One 600 px column, the system font stack, the mark at the top, one accent button, a plain footer; colours that survive dark mode. |
| Documents | PDF reports and spreadsheet exports use the same type, colour and spacing. |
| Days and hours | One order in every language, the day before the month ("2 August 2027"), and a 24-hour clock, on the pages, in the files and in the emails. |
| Installed app | Theme and background colours, maskable icons and splash screens come from the tokens; notifications use the mark. The public site's tab icon and home screen icon are the same drawing (`packages/ui/src/icons.ts`). |
| Empty, loading, error, offline | Empty states say what to do next. Loading shows skeletons in the shape of the content. Errors use plain sentences. The offline page is designed. |

Phone rules for every surface: `env(safe-area-inset-*)` on the navigation bar, tab bar and sheets; sheets
resize with the visual viewport when the keyboard opens; nothing depends on hover; landscape phones get the
phone layout.

## 8. Process: three passes

1. **Concepts.** Three independent concepts of the home page (hero plus two sections) built as static pages
   with real photographs and real words. The owner picks a direction or a mix by 2026-12-10; if no answer comes
   by then, the build continues with the concept its critic ranks first and the existing orange, and records
   that. Tokens of sections 2 and 3 are fixed after this.
2. **System.** Components and the whole home page built. A critic that did not build them reviews screenshots
   of every page at every width in section 10 against the checklist in section 9; the fix list is worked
   through. Two rounds at most before the remaining points go to the owner.
3. **Polish.** After real content and all three languages are in: a typography, spacing and motion audit; the
   long-text check; the budgets of section 10; accessibility including 200% text at 375 px. The owner reviews
   before launch.

Each later phase repeats pass 2 for its new screens.

## 9. Review checklist

1. One primary action per view; it is at least 44 pt high, meets 4.5:1 contrast and is the largest filled
   element on screen.
2. The apply action is on screen at load and again at the end of the home page; donate is reachable from the
   navigation on every public page.
3. Only theme tokens are used (the lint rule passes).
4. No line exceeds 65 characters; nothing is truncated or overflows in Romanian or Spanish at any review width.
5. Edges align to one grid at every width.
6. The accent fills at most one element per view, small states aside.
7. Every image has dimensions, a fitting crop for the width, and an alternative text or an empty one.
8. Motion uses the tokens of section 3 and has its reduced-motion form.
9. Contrast AA or better; visible focus; everything reachable by keyboard; touch targets at least 44 pt.
10. Glass appears only on floating chrome.
11. Empty, loading and error states exist for the screen.
12. Safe areas are respected on a notched phone, with the keyboard open and closed.

## 10. Budgets and devices

| Measure | Budget |
|---|---|
| Largest contentful paint, home page, reference phone on 4G | ≤ 2.0 s at the 75th percentile |
| Layout shift | ≤ 0.05 |
| Interaction to next paint | ≤ 200 ms |
| Script on the home page | ≤ 120 KB compressed in total, of which GSAP with ScrollTrigger ≤ 45 KB |
| Hero poster on phones | ≤ 120 KB |
| Hero video, phone variant | ≤ 2.5 MB, never blocking first paint |

Review widths: 375×667, 390×844, 430×932, 768×1024, 1280×800, 1440×900. Safari on iPhone is the primary
browser; Chrome on Android and Safari, Chrome and Firefox on desktop are checked.

## 11. Accessibility

WCAG 2.2 level AA: contrast, visible focus, labels and landmarks, keyboard paths, text that resizes to 200%
without loss, a pause control on moving media, reduced motion. Accessibility never removes an interaction for
other users.

## 12. Owed by the owner

The logo as a vector file, confirmation of the orange and the hand mark, two or three sites he likes, and the
originals of the chosen photographs. *(I-01, I-02, I-03)* Until they arrive the build uses the orange from the
existing logo and a text wordmark.
