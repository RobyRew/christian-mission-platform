# The content bundle

The organisation's own material reaches the platform as a **bundle**: a folder the owner prepares on his
own machine, checked there by the content tool (`check`) and then copied to the server, where the same tool
writes it into the database (`load`) through the functions the editors use. This file describes the
bundle's format, how to check it, how it is loaded, and what never goes in it. The decisions behind it are
in [slices/P1-15.md](slices/P1-15.md) (decisions 4 to 13 and 22); the developers' side of the tool is in
[development.md](development.md#content-load).

Nothing of a real bundle enters this repository: not its words, not its pictures, not its PDFs and not the
output of a run on it (decision 5). The example below is invented; the tool's own tests write an invented
bundle at test time, with generated pictures and PDFs.

## What a bundle is

A bundle is one folder holding:

- `bundle.json`: every text and setting of the material, in the format below. It is UTF-8 JSON of at most
  5 MiB; a byte order mark at its start is accepted. The tool reads no more than 5 MiB and one byte of it,
  even from a file that grows while it is read, and refuses a larger one with the code `too_large`.
- The files `bundle.json` names (pictures and PDFs), each **directly in the same folder**, named by a plain
  file name: a letter or a digit first, then letters, digits, `.`, `_` and `-`, at most 120 characters
  (`example-hero.png`). A name with `/`, a space, a leading dot or `..` anywhere in it (`example..png`) is
  refused. At most 2,000 files are named, and none holds more than 25 MiB (26,214,400 bytes, the largest
  file the platform takes): a larger file is refused with the code `too_large` before its bytes are read.

The tool reads only regular files of that folder. It refuses, whether `bundle.json` names it or not:

- a subfolder of any kind;
- a symbolic link, or any other entry that is not a regular file;
- a file `bundle.json` names that is not there.

A regular file that `bundle.json` does not name is left alone. Keep the bundle outside the folder of the
repository's clone, so that nothing of it can be committed by mistake.

## What never goes in a bundle

A bundle carries the organisation's public material and nothing about the people in it beyond what a page
publishes (decision 6):

- no person as a record: no account, no person's email address, telephone or date of birth, no role
  assignment, no season's contact person, no application, no participant list;
- no testimonial carrying a person's name (testimonials are a later feature);
- no audio or office file (PDFs and links only, until the owner decides otherwise);
- nothing from before 2022.

People reach the platform by signing in, by the import of past participants (a later slice) and by the
roles screen, never by a file. A person shown on a page is the name, public role, region and portrait that
the page publishes, inside a `people` block, and only with that person's agreement. A contact route goes to
a role, never to a person.

The tool enforces part of this: a field named `person`, `email`, `mail`, `phone`, `telephone`, `mobile`,
`account`, `assignment`, `contactPerson`, `application`, `testimonial`, `password`, `birthDate` (and their
plurals and spellings the tool lists) is refused anywhere in the bundle with the code `personal_data`,
inside a page's blocks and a season's questions as well, and every other field the format does not name is
refused as unknown. The rest is the owner's care: a name
written inside a text is not something a program can recognise.

## `bundle.json`, format 1

```json
{
  "format": 1,
  "regions": [],
  "seasons": [],
  "pages": [],
  "resources": [],
  "contactRoutes": [],
  "redirects": []
}
```

`format` is `1`. Every section is optional; a section left out is not touched. Each item of a section has a
`key`, unique in its section, of lower-case letters, digits and `-`, starting with a letter or a digit, at
most 60 characters. The key is how a later run finds the same item again, so it is never changed once
loaded. Some sections narrow the key further (below).

**A translated text** is written `{ "en": "…", "ro": "…", "es": "…" }`. English is required and is the base
text; Romanian and Spanish may be left out while they are being written, and `check` then reports them as
`missing`. A Romanian or Spanish text equal to the English is reported as `same`, a warning only: in content
it is often a name (a song, a village). Lengths count characters, in each language. Romanian addresses the
reader as _tu_ and Spanish as _tú_, as the rest of the site does.

### `regions`

| Field       | Value                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `key`       | a lower-case letter first, then letters, digits and `-`, at most 30 characters (`north`). A cost names its region by this key. |
| `name`      | translated, at most 60.                                                                                                        |
| `position`  | the place in every list, a whole number from 0 to 999.                                                                         |
| `countries` | up to 60 countries as ISO 3166-1 two-letter codes in capitals (`["MD", "RO"]`), each once.                                     |

A country named here moves to this region; a country the bundle does not name stays where it is.

### `seasons`

The `key` is the season's slug, the name it has in addresses (`mission-2027`): lower-case letters and
digits in groups joined by single `-`.

| Field                                                                                               | Value                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`                                                                                             | `draft` or `archived`. A season the bundle marks `archived` is created as a draft and then moved to the archive; announcing a season is a person's act, never the tool's.                                                                            |
| `name`                                                                                              | translated, at most 200.                                                                                                                                                                                                                             |
| `place`                                                                                             | optional, translated, at most 60: the town or region of the mission as visitors read it, never the address of a camp. Left out, a season loaded before keeps the place it has, one typed in the editor included; `null` clears it.                   |
| `timeZone`                                                                                          | required: the season's zone by its IANA name (`Europe/Chisinau`).                                                                                                                                                                                    |
| `registrationOpensOn`, `registrationClosesOn`, `trainingDay`, `startsOn`, `endsOn`, `evaluationDay` | optional days, `YYYY-MM-DD`. Registration closes on or after it opens and before the start; the end is on or after the start.                                                                                                                        |
| `startHour`, `trainingHour`                                                                         | optional hours, `HH:MM` on 24 hours. Without a start hour the season starts at 10:00 in its zone.                                                                                                                                                    |
| `trainingVenue`, `trainingAddress`                                                                  | optional lines, at most 200 and 300 characters.                                                                                                                                                                                                      |
| `costs`                                                                                             | by region key, each `{ "amountMinor", "currency", "note" }`: an amount in the currency's smallest unit (25000 for 250.00) with its ISO 4217 code (`EUR`), a translated `note` of at most 120, or both. The region must be in the bundle's `regions`. |
| `words`                                                                                             | by public state (`announced`, `registration_open`, `preparation`, `in_mission`, `thanks`), each `{ "headline", "sentence" }`: a translated headline of at most 40 and an optional sentence of at most 120.                                           |
| `hero`                                                                                              | optional `{ "file", "alt" }`: a picture of the bundle and its translated alternative text of at most 160, or `"alt": null` for a decorative picture.                                                                                                 |
| `questions`                                                                                         | optional: the season's application questions, `{ "questions": [ … ] }`, in the form the form editor keeps them (below).                                                                                                                              |

A past season needs only its key, `state: "archived"`, its name and its time zone; dates are given when they
are known, and costs, words and a hero are not needed.

**Questions.** Each question has a `key` (`q` and ten lower-case letters or digits, `qchurch0001`), a
`type` (`short_text`, `long_text`, `single_choice`, `multiple_choice`, `number`, `date`, `yes_no`,
`rating` or `file`), a translated `label`, an optional translated `hint`, and `required`. A choice question
has `options`, each with a `key` (`o` and ten letters or digits) and a translated `label`. The other fields
of each type are those of the form editor (`packages/forms/src/definition.ts`).

### `pages`

| Field    | Value                                                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`    | one of the site's pages: `home`, `about`, `mission`, `resources`, `rules`, `get-involved`, `contact`, `privacy`, `terms`. Each page appears once. |
| `blocks` | the page's blocks, in order, as the page editor keeps them (at most 30; a `hero` only as the first block).                                        |

Each block has a `key` (`b` and ten lower-case letters or digits, `babouthero1`), kept from one bundle to
the next, and a `type`:

| `type`           | Fields                                                                                                                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hero`           | `headline`, optional `sentence`, `picture`, `link` (`{ "label", "href" }`)                                                                                                               |
| `facts`          | optional `heading`; `items`, each `{ "label", "value", "note" }`, the `note` optional (a line under the value, at most 60)                                                               |
| `story`          | `scenes`, each `{ "words", "line", "picture" }`, the `line` optional (a second line under the words, at most 40)                                                                         |
| `numbers`        | optional `heading`; `items`, each `{ "value": <number>, "label" }`                                                                                                                       |
| `steps`          | optional `heading`; `items`, each `{ "label", "text" }`                                                                                                                                  |
| `donate`         | `sentence`, optional `link`                                                                                                                                                              |
| `questions`      | optional `heading`; `items`, each `{ "question", "answer" }`                                                                                                                             |
| `call_to_action` | `line`; `action`: `{ "kind": "apply" }`, `{ "kind": "donate" }` or `{ "kind": "link", "label", "href" }`                                                                                 |
| `rich_text`      | `body`: a text where a line starting `## ` or `### ` is a heading, lines starting `- ` or `1. ` a list, `**strong**`, `_emphasis_` and `[text](address)` inline                          |
| `people`         | optional `heading`; `people`, each `{ "name", "role", "region", "picture" }`, the name written once and not translated                                                                   |
| `rule_cards`     | optional `heading`; `cards`, each `{ "tone", "title", "items" }`, `tone` one of `do`, `dont`, `bring`, `note`, each item `{ "key", "text" }` with a key of `i` and ten letters or digits |

Every text of a block except a person's name is translated. A link's `href` is an `https:` address or a
path of the site (`/about`). **A picture** is written `{ "file": "<name>", "alt": { … } }`, with
`"decorative": true` added for a picture that carries no information (its alternative text is then never
shown); where the page editor stores a picture of the media library, the bundle names a file. The legal
pages (`privacy`, `terms`) are `rich_text` blocks, one per section, and hold no variable such as
`{season.start}`; the other pages may use the variables listed in
[development.md](development.md#page-content).

### `resources`

| Field         | Value                                                                                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`         | the resource's key in the bundle (`songs-2024`).                                                                                                                |
| `kind`        | `lesson`, `song`, `planning` or `game`.                                                                                                                         |
| `title`       | translated, at most 120.                                                                                                                                        |
| `description` | optional, translated, at most 600; `null` or left out for none.                                                                                                 |
| `seasons`     | the slugs of the seasons it belongs to, each a season of the bundle; may be empty.                                                                              |
| `items`       | one per language at most, by `en`, `ro`, `es`: `{ "file": "<name>" }` for a PDF of the bundle, or `{ "url": "https://…" }` for a link (a video is its address). |
| `published`   | `true` to show it on the site. A published resource needs at least one item, and a resource whose seasons are all drafts cannot be published.                   |

### `contactRoutes`

The subjects a visitor chooses on the contact form, each sent to the people who hold a role.

| Field      | Value                                                                                                                            |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `key`      | lower-case letters and digits, a letter first, at most 40 characters (`missions`); `location` is the platform's own and refused. |
| `label`    | translated, at most 60.                                                                                                          |
| `role`     | the key of a role of the platform's catalogue (`director`).                                                                      |
| `position` | the place in the list, a whole number from 0 to 99.                                                                              |

### `redirects`

The addresses of the old site that should lead to a page of the new one (decision 12).

| Field  | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`  | the entry's key in the bundle (`old-about`).                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `from` | the old address as a path (`/despre-noi/`), or the home with the old site's short form of a page (`/?page_id=12`, `/?p=34`). It is read as the site reads a request: decoded, in lower case, without its trailing slash, other query parameters ignored. Two entries that read as the same address are refused. A `from` holding a backslash (`\`) is refused with the code `format`: the address reader takes it for a slash and would store another address than the one written. |
| `to`   | a path of the new site in lower case, with an optional query naming only `lang`, `season` and `kind`: `/about`, `/about?lang=ro`, `/resources?season=mission-2024&kind=song`. Never another site.                                                                                                                                                                                                                                                                                   |

A `to` should be the home (`/`) or one of the site's pages: `/about`, `/mission`, `/rules`, `/get-involved`,
`/resources`, `/contact`, `/contact/location`, `/privacy`, `/terms`. `check` holds the form of a target and
not this list; an entry whose target is no page is stored, and the site passes it over and answers the old
address as unknown. A page of the new site is never redirected, whatever the bundle says, and the site's
language stays out of the path: an old Romanian address leads to `?lang=ro`.

Until the owner says which old addresses still receive visits, the list is made by these rules, and he can
change any entry: the home stays `/`; a page of a year's mission, its application or its dates goes to
`/mission`; rules, preparation or packing to `/rules`; support, donations or involvement to `/get-involved`;
about and contact to `/about` and `/contact`; a page or file of a year's material to
`/resources?season=<slug of that year>`, or `/resources` before 2022; testimonial posts to `/`; anything else
is not mapped and answers the not-found page.

## An invented example

Every value here is invented. With `example-hero.png`, `example-portrait.png` and `example-songs-2024.pdf`
beside it in the folder, it passes `check` with nothing to report.

```json
{
  "format": 1,
  "regions": [
    {
      "key": "north",
      "name": { "en": "North", "ro": "Nord", "es": "Norte" },
      "position": 1,
      "countries": ["MD", "RO"]
    }
  ],
  "seasons": [
    {
      "key": "mission-2024",
      "state": "archived",
      "name": {
        "en": "Summer mission 2024",
        "ro": "Misiunea de vară 2024",
        "es": "Misión de verano 2024"
      },
      "timeZone": "Europe/Chisinau",
      "startsOn": "2024-07-01",
      "endsOn": "2024-07-14"
    },
    {
      "key": "mission-2027",
      "state": "draft",
      "name": {
        "en": "Summer mission 2027",
        "ro": "Misiunea de vară 2027",
        "es": "Misión de verano 2027"
      },
      "timeZone": "Europe/Chisinau",
      "registrationOpensOn": "2027-01-15",
      "registrationClosesOn": "2027-05-31",
      "startsOn": "2027-07-05",
      "endsOn": "2027-07-18",
      "startHour": "10:00",
      "costs": {
        "north": {
          "amountMinor": 25000,
          "currency": "EUR",
          "note": {
            "en": "Travel within the region included",
            "ro": "Drumul în regiune este inclus",
            "es": "Viaje dentro de la región incluido"
          }
        }
      },
      "words": {
        "announced": {
          "headline": {
            "en": "The 2027 mission is coming",
            "ro": "Misiunea din 2027 se apropie",
            "es": "La misión de 2027 se acerca"
          },
          "sentence": {
            "en": "Save the dates and tell a friend.",
            "ro": "Notează datele și spune unui prieten.",
            "es": "Guarda las fechas y díselo a un amigo."
          }
        }
      },
      "hero": {
        "file": "example-hero.png",
        "alt": {
          "en": "Volunteers painting a fence",
          "ro": "Voluntari vopsind un gard",
          "es": "Voluntarios pintando una valla"
        }
      },
      "questions": {
        "questions": [
          {
            "key": "qchurch0001",
            "type": "short_text",
            "label": { "en": "Your church", "ro": "Biserica ta", "es": "Tu iglesia" },
            "required": true
          }
        ]
      }
    }
  ],
  "pages": [
    {
      "key": "about",
      "blocks": [
        {
          "key": "babouthero1",
          "type": "hero",
          "headline": { "en": "Who we are", "ro": "Cine suntem", "es": "Quiénes somos" },
          "picture": {
            "file": "example-hero.png",
            "alt": {
              "en": "Volunteers in a village square",
              "ro": "Voluntari într-o piață de sat",
              "es": "Voluntarios en una plaza de pueblo"
            }
          }
        },
        {
          "key": "baboutstory",
          "type": "rich_text",
          "body": {
            "en": "## Our story\n\nIt began as a group of friends who spent a summer in one village.",
            "ro": "## Povestea noastră\n\nA început ca un grup de prieteni care au petrecut o vară într-un sat.",
            "es": "## Nuestra historia\n\nEmpezó como un grupo de amigos que pasó un verano en un pueblo."
          }
        },
        {
          "key": "babouteam01",
          "type": "people",
          "heading": { "en": "The team", "ro": "Echipa", "es": "El equipo" },
          "people": [
            {
              "name": "Ana Example",
              "role": { "en": "Coordinator", "ro": "Coordonatoare", "es": "Coordinadora" },
              "picture": {
                "file": "example-portrait.png",
                "alt": {
                  "en": "Portrait of Ana Example",
                  "ro": "Portretul Anei Example",
                  "es": "Retrato de Ana Example"
                }
              }
            }
          ]
        }
      ]
    }
  ],
  "resources": [
    {
      "key": "songs-2024",
      "kind": "song",
      "title": { "en": "Songs of 2024", "ro": "Cântecele din 2024", "es": "Canciones de 2024" },
      "seasons": ["mission-2024"],
      "items": {
        "en": { "file": "example-songs-2024.pdf" },
        "ro": { "url": "https://example.org/cantece-2024" }
      },
      "published": true
    }
  ],
  "contactRoutes": [
    {
      "key": "missions",
      "label": {
        "en": "Questions about a mission",
        "ro": "Întrebări despre o misiune",
        "es": "Preguntas sobre una misión"
      },
      "role": "director",
      "position": 5
    }
  ],
  "redirects": [
    { "key": "old-about", "from": "/despre-noi/", "to": "/about?lang=ro" },
    { "key": "old-mission-page", "from": "/?page_id=12", "to": "/mission" },
    { "key": "old-songs-2024", "from": "/songs-2024/", "to": "/resources?season=mission-2024" }
  ]
}
```

## Pictures and PDFs

Each file is taken by its first bytes, never by its name: a picture is a JPEG, PNG, WebP or AVIF file of at
most 25 MiB (26,214,400 bytes), a PDF at most 20 MiB (20,971,520 bytes). A PNG named where a PDF is expected
is refused with the code `type`. On the server each picture is uploaded as an editor's would be: the worker
removes its metadata and makes the sizes the pages use, and the tool waits for that before it publishes the
pages that show it. Send pictures in their original size; the platform makes the smaller copies.

## Checking a bundle on a machine

`check` needs no database, no setting and no network. It needs Node 26 and a clone of the repository:

```sh
npm ci
npm run build --workspace @platform/content-load
node apps/content-load check /path/to/bundle
```

It reads the folder and `bundle.json`, then checks each item against the rules the platform holds when an
editor saves the same thing: the texts and their lengths, the days and their order, the blocks of each page
as the page editor would publish them, the resources' links, the redirects, the references between
sections (a cost's region, a resource's seasons) and each file's type and size. It writes one line per
finding on standard output and nothing else, then ends with:

| Exit | Meaning                                                                                                        |
| ---- | -------------------------------------------------------------------------------------------------------------- |
| 0    | Nothing to fix. Lines of level `same` may still be listed: they are warnings.                                  |
| 1    | Something is `missing` or is an `error` of an item or a file.                                                  |
| 2    | The bundle cannot be read: the folder, `bundle.json`, its shape (an unknown field, a repeated key), or a file. |

`--languages en,ro` checks only the languages kept, if the owner decides to launch without Spanish
(decision 22); English is always among them.

**A line names where something is, never what it says**, so the output can be shown to anyone who helps:

```text
same regions key=north field=name locale=ro
missing pages key=about field=baboutstory.body locale=es
error resources key=songs-2024 field=seasons.1 code=unknown_season
error resources key=songs-2024 field=items.en.file code=type
error redirects key=old-about field=to code=target
error contactRoutes key=missions code=personal_data
error seasons key=mission-2027 field=hero.file code=file_missing
error bundle code=directory
```

Each line is the level and the section, then `key=` (the item's key), `field=` (a path of field names,
positions counted from 0 and block keys), `locale=` (`ro` or `es`) and `code=` where they apply. A step of
`field=` is written only when it is a position, a field name of this format (the fields of the blocks and
of the questions included), a public state, or a key in the form of an item's key (a block's, a question's,
a region's); anything else is written `?`: a key of `costs` or `words` out of form, a field name the format
does not know, a file's name. The levels:

| Level                             | Meaning                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| `error`                           | the item, the file or the bundle cannot be used as it is; `code` says why.                   |
| `missing`                         | a Romanian or Spanish text is absent or blank.                                               |
| `same`                            | a Romanian or Spanish text equals the English one; a warning, often right for a name.        |
| `refused`                         | (`load`) a function of the platform refused a write; `code` is its reason.                   |
| `created`, `updated`, `unchanged` | (`load`) what was done with an item.                                                         |
| `absent`                          | (`load`) an item an earlier load wrote that the bundle no longer holds; it is left as it is. |

Codes met often: `blank` and `too_long` (a text), `unknown` (a country, a time zone, a kind), `format` (a key,
a day, an hour), `order` (days in the wrong order), `repeated` (a country or a season twice),
`unknown_region`, `unknown_season`, `amount_and_currency` (an amount without its currency or the reverse),
`amount_or_note` (a cost with neither), `not_visible` (a published resource whose seasons are all drafts),
`type` and `too_large` (a file, or `bundle.json` past 5 MiB), `file_missing`, `file_name`, `link` and
`directory` (the folder), `asset` (a picture named by the media library's id where a bundle names a file),
`personal_data`, `format`, `source` and `duplicate_source` (a redirect's `from`), `target` (a redirect's
`to`), `label` and `listed` (a contact route's label out of form; the route `location`), and
the codes of the page editor for a block (`blank`, `too_long`, `too_few`, `too_many`, `markup`, `link`,
`type`, `duplicate_key`, `position`, `too_large`), together with the schema's
own codes for a field of the wrong shape (`invalid_type`, `unrecognized_keys`, `invalid_value`,
`invalid_format` for an item's key or a file's name out of form).

## Loading a bundle on the server

The load into production is a step of the cut-over's runbook (P1-17), written in P1-16 and run on the
owner's word; the organisation's bundle is not loaded on staging unless he says so. The repository holds no
image of the tool yet: that runbook step says how the built tool reaches the server. Whatever carries it,
the run is:

```sh
node apps/content-load load /path/to/bundle --as <person id> --dry-run   # reads and compares, writes nothing
node apps/content-load load /path/to/bundle --as <person id>
node apps/content-load report --as <person id>
```

- **As a named person.** `--as` takes the id of a person of the deployment (a UUID). The tool refuses,
  before writing anything, a person who does not hold, for the organisation, every permission the bundle's
  sections need: `seasons.manage` (regions, seasons, questions), `content.manage` (pages, resources,
  redirects) and `inbox.manage` held plainly (contact routes). In practice that person is a System Admin.
  Every record of the run names that person, and the run writes one record of its own (`content.load`, with
  the digest of the bundle and the counts by section), so a load is told apart from an editor's work.
- **Its settings**, named in a refusal and never shown: `DATABASE_APP_URL` (the address of the services'
  role `app_rw`; the tool never connects as the superuser), `FILES_PRIVATE_DIR` and `FILES_PUBLIC_DIR` (the
  two file stores, the same folders the worker and the site use), and `CONTENT_LOAD_WAIT_SECONDS` (how long
  to wait for the worker to prepare the pictures: 60 to 7200, 900 when unset). `report` reads
  `DATABASE_APP_URL` only. The worker has to be running.
- **The order of a run:** regions; seasons, created as drafts, with their costs, words and questions; each
  season marked `archived` moved to the archive; resources, created, tagged, given their items and
  published when the bundle says so; pictures uploaded and page drafts saved; the wait for the worker,
  checked every 5 seconds; pages published; season heroes set; contact routes; redirects.
- **Running it again is safe.** The database keeps, for each item, what the run made and a digest of the
  item and of the bytes of its files. An item whose digest has not changed is left alone (`unchanged`); one
  that changed is written again through the same functions, so a page gets a new revision and a resource is
  updated and published again (`updated`); an item that has left the bundle is left as it is and reported
  (`absent`). Nothing is ever deleted, so what an editor added since stays.
- **A refusal stops only what depends on it.** A refused item is reported with its code and key; a page
  whose picture failed is not published, and the rest goes on. A run with any refusal ends with exit 1, so
  the bundle is corrected and the run repeated until it ends with 0.
- **Exit codes:** 0 done; 1 something refused or missing; 2 the command line, the settings or the bundle
  cannot be used, and nothing was written.

**`report`** reads the database after the load and lists every text of the content the site or an email
shows that lacks its Romanian or Spanish, with the same lines as `check`: the blocks of each current page,
the names, places, words, cost notes and hero texts of the seasons, the published resources, the listed contact
routes and the questions of each season not archived. It exits 1 while a text is missing. `--languages`
works as for `check`.

The output of `check`, `load` and `report` on the organisation's bundle holds no value of it, and is still
kept with the bundle, outside the repository.
