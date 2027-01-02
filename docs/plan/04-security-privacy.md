# Security and privacy

## 1. What is protected

| Asset | Why it matters |
|---|---|
| Applicants' and participants' data | Includes minors, health details and church membership (which reveals religious belief). |
| Conversations | Private messages between young people and their leaders. |
| Money records | The organisation answers to donors for them. |
| Accounts and sessions | A staff account opens everything in its scope. |
| The public site | The organisation's face; defacement or spam damages trust. |

## 2. Threats and the control that answers each

| Threat | Control |
|---|---|
| Bots and spam on the application | Nothing is stored before the email is proven with a code; bot check when the code is asked for; honeypot and minimum fill time; limits on codes per mailbox, per network address and in all; a blocklist of disposable email domains at the identity provider. |
| Bots and spam on the contact form and newsletter box | These never pass through sign-in, so they carry their own: an invisible bot challenge, honeypot and minimum fill time, limits per address, server validation, and a cap on confirmation emails per recipient. |
| Duplicate or replayed submissions | Idempotency key per submit; unique (season, person) in the database. |
| Finding out who applied | No screen answers "has this email applied"; only the mailbox owner, with a code or signed in, sees an application. |
| Guessing or stuffing credentials | No passwords: one-time codes and passkeys; identifier lockout. |
| A single-factor account becoming staff | Staff permissions are refused without an enrolled second factor; a staff role cannot be granted to an account that has none ([03](03-data-and-permissions.md) §4). |
| One user reading another's data by changing an id | Central authorisation, a guard on every route, the route-by-role matrix test, and forced row security in the database. |
| A flaw in the public site | Its database role cannot read personal data; it runs as a separate service. |
| Script injected into the portal reading chat keys | Chat runs on its own origin with a locked-down content policy and no user- or staff-written markup ([06](06-chat.md) §3.1). |
| A page on another origin opening a live connection as the visitor | Server-sent events and the WebSocket require an exact `Origin`; the WebSocket also a single-use ticket. |
| A curious insider | Least privilege by role and scope; each kind of C3 data in its own table under its own policy and key; every detail read and export logged; exports need recent re-authentication; a System Admin opens C3 only with a recorded reason. |
| A stolen staff session | Host-only secure cookies; short idle timeout for staff; re-authentication for sensitive actions; device and session list with revocation. |
| The word the public site reads about a session | The app sets a second cookie, `signed-in`, only when the deployment names the domain both services share (`SITE_COOKIE_DOMAIN`). It holds `yes` or `edit` and nothing else: no name, no id, and no guard reads it. It is `HttpOnly`, taken away at the sign-out, at the next sign-in and when a session is found ended. A forged one changes a word of the site's header ([P1-23](../slices/P1-23.md), section 2). |
| What was typed in a form left behind by the second step of the sign-in | Held on the server for 15 minutes at most, sealed under a key the database does not have, for one account, one browser and one address; given once and removed; never a password, a code, a token or a file. The act is not done by itself: its post is guarded as any other. |
| A leaked database or backup | C3 data and supervised chat encrypted at application level; end-to-end encrypted chat content is not decryptable by the server; backups encrypted. |
| Script injection through content | No HTML accepted from users; rich text from staff passes an allowlist sanitiser; hash-based content policy; no inline event handlers or style attributes. |
| Malicious uploads | Type decided from content against an allowlist; size limits; images re-encoded; private files served as attachments with `nosniff` after a permission check. |
| A picture of the season outliving a photograph that was withdrawn | `/files/<name>.jpg` asks the database at each request whether the picture may still be shown and answers 404 from the moment its photograph leaves the gallery or the season; the file is deleted afterwards. A copy already in a chat or on a network cannot be called back ([P1-21](../slices/P1-21.md)). |
| A private address giving something away in a link preview | Only the public pages, `/apply` and `/apply/<season>` write a preview. The pages behind a sign-in and those opened with a token (a guardian's, an invitation's) write none, and an address in a preview keeps no parameter but the language it named. |
| Spreadsheet formula injection | Export cells starting with `=`, `+`, `-`, `@`, tab or carriage return are neutralised. |
| Forged cross-site requests | Origin check middleware on every state-changing request; `SameSite` cookies. |
| Email abuse | Per-recipient send limits; signed unsubscribe links; SPF, DKIM and DMARC on the sending domain; suppression list. |
| Supply chain | Lockfile, audit and image scan gates in CI; dependencies justified one by one; images pinned by digest. |
| Loss of the server | Off-site encrypted backups, restore drills, the identity provider's configuration kept as a script. |

Threats specific to chat (lost devices, a removed device coming back, forged group changes, false reports,
resets) are answered in [06-chat.md](06-chat.md) §3.

## 3. Rules for the application form

Front end: the right input types and autocomplete tokens, validation mirrored from the server schema, the
submit control disabled while a request is in flight, the draft kept on the server.
Back end: one schema per form version, validated again on the server; length and count limits; the season's
state and dates checked on submit; the actor taken from the session, never from the payload.
Database: the uniqueness and check constraints of [03](03-data-and-permissions.md), row security, the audit
trail.

## 4. Privacy rules

1. **Collect what is used.** Each core field has a stated purpose. The pastor's contact is third-party data and
   is collected with a note saying why.
2. **Consent is a record.** What was shown (text version), what was answered, when, and by whom (the person or
   a guardian). Withdrawal is recorded the same way and takes effect: a withdrawn photo consent removes the
   person from future publication choices; a newsletter unsubscribe stops the next send.
3. **Minors.** In the 2025 participant list about one participant in four was under 18, so this is a common
   path. A minor can apply and send the form. Guardian details are required and encrypted. A guardian's consent
   — to processing the minor's data including health details, to photographs, to the participation rules and to
   chat — is then recorded: the guardian confirms through a link sent to their email, or staff record a consent
   given by phone or on paper, with a note or the scanned form. A minor's application can be reviewed without
   it but not accepted, and chat does not open for the minor before it. *(A-24)* A one-to-one conversation with
   a minor is supervised and says so on screen ([06-chat.md](06-chat.md)). Young children travelling with a
   parent are dependents on the parent's application and have no account.
4. **Children at the camps.** No personal data. Counts only.
5. **Statistics are aggregates.** Page views, donate clicks and funnels are counted by day, country and
   referrer. The network address is used to derive a country and is not stored. Nothing ties a statistic to a
   person.
6. **Access is visible.** Detail reads and exports of personal data are logged with actor, filter and row count.
   System Admins are logged like everyone else. The audit trail records which fields changed, never their
   values.
7. **Retention.** Personal data is kept; after 24 months from a season's end a Director or System Admin may
   delete that season's personal data: export first, then delete, both audited. The export file is handed to
   whoever requested it and removed from the server after seven days. Sensitive data is not kept that long
   *(A-25)*: an application draft never sent is deleted 90 days after registration closes; the sensitive parts
   of an application (medical, guardian, pastor, notes) are deleted 90 days after the season ends for
   applicants who were declined or withdrew, and when the season is archived for participants; supervised
   conversations are deleted 24 months after the season ends. A person can ask for their own data, its
   correction or its erasure at any time; what they say is wrong is kept while that request is open and no
   longer; erasure reaches the backups as they rotate out.
8. **Messages stay private.** Staff "see everywhere" does not include end-to-end encrypted conversations; no
   role can read them.
9. **Emails carry little.** No sensitive value in a subject line; links instead of attachments for files that
   need permission.
10. **Staging holds invented people only.**

## 5. Third parties and what each receives

| Party | Receives |
|---|---|
| Email provider | Recipient addresses and message content. |
| Bot-check provider | A challenge token and the visitor's address on sign-in, application, contact, location-proposal and newsletter forms. |
| PayPal | The donor leaves the site; the platform sends nothing about the person. |
| Instagram / Facebook interfaces | Requests for the organisation's own posts. No visitor data. |
| Receipt-reading provider: Cloudflare Workers AI, only while `RECEIPT_READER` is `cloudflare` | A copy of the receipt's photograph without its metadata; no name and nothing of the expense. Where it is processed is not promised (P-294). |
| WhatsApp, Telegram, X, Reddit and Facebook, when a visitor presses one of them under Share | The public address of the site and the season's name, in the address the visitor's own browser opens. The pages load nothing from them, and nothing is counted. Their preview readers fetch the public pages as any visitor does; a deployment that is not indexed lets them in by name and nobody else. |
| National Bank of Moldova | The day whose exchange rates are asked for. No personal data. |
| Off-site backup storage | Encrypted backups. |
| Push services of browser vendors | An opaque subscription and a payload without message content. |

Analytics, the identity provider, the databases and file storage run on the organisation's own server in the EU.

## 6. What the organisation must supply

The legal identity of the data controller, a contact for privacy requests, the privacy notice and terms (the
build drafts technical versions for legal review), the guardian consent text, and the code of conduct text.
*(I-09)*

## 7. Review gates

Each slice passes a closed checklist review by a reviewer that did not write it:

1. Every new route is in the manifest with a guard, and the matrix test covers it.
2. Every input is validated on the server against a schema with length limits.
3. No personal data in logs, error messages, URLs or the audit trail's change summaries.
4. C3 data is read and written only through its kind's helper, table and policy.
5. Queries on C2 or C3 tables run inside an actor or named system context.
6. Exports are neutralised, logged and behind recent re-authentication.
7. User-supplied text is never rendered as markup; staff rich text passes the sanitiser.
8. New third-party calls are listed in section 5.
9. New emails carry no sensitive value in the subject and honour the suppression list.

Each phase ends with a full pass over this file.
