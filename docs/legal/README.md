# Legal texts: the build's drafts

This folder holds two technical drafts in English, written by the build from the plan (docs/slices/P1-07.md,
decision 14 and "The legal texts"; docs/plan/04-security-privacy.md §6):

- `privacy.en.md`: the privacy notice, which says what the platform does with personal data.
- `terms.en.md`: the terms of use of the site and the platform.

Each statement describes what the platform does by the plan. When the code changes what it does with data, the
draft is compared with it and changed in the same slice.

## The holes

What only the organisation can say is a hole in square brackets, such as `[legal name and address of the
controller]` or `[date of this version]`. The organisation supplies the holes and reviews both drafts: the data
controller's legal identity, the contact for privacy requests, the rights and the authority to complain to under
the controller's law, the providers once chosen, liability, availability, governing law and courts, and its own
wording where a hole asks for it (I-09, due 2027-01-17). The drafts cite no law; the organisation's review adds
what its law requires.

## The format

Each file is a sequence of sections, each starting with `## `. A section is pasted as one `rich_text` block of
the page, in the rich-text syntax of P1-04 decision 7: paragraphs, `- ` and numbered lists, `**strong**`,
`_emphasis_` and links to paths of the site. The drafts hold no season variable, no email address, no phone
number and no link to another host; `apps/web/test/legal-drafts.test.ts` reads them for that.

## The published text is the page row, not the file

The text a visitor reads is the published revision of the page `privacy` or `terms` in the database, not these
files. The organisation's reviewed English text, and then its Romanian and Spanish translations, are loaded as
those revisions in P1-15. Each revision has a number and a time, which a consent records as the version of the
text shown (APL-10). The seed holds invented legal pages, never these drafts (D-41).

Editing a file here changes no page; editing a page changes no file here.
