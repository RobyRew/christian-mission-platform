# Chat

## 1. Requirements — CHT

- **CHT-01** Conversations: one per team and season; one for a season's leaders with coordinators and directors;
  one-to-one. The season's announcements (COM-05) are shown inside the chat interface as a read-only feed; they
  are not a conversation.
- **CHT-02** Who may open a one-to-one conversation: two members of the same team; a member with their team's
  leaders; anyone in the season with its Coordinators, Directors and System Admins.
- **CHT-03** Team, leaders and one-to-one conversations are end-to-end encrypted: content is encrypted on the
  sender's device and decrypted only on members' devices. Nobody with access to the server's database, files,
  backups or network traffic can read it, administrators included. The limits of that promise are stated in
  §3.9 and shown to users.
- **CHT-04** History is never lost by signing out, clearing browser data or changing device, including messages
  that arrived while the person had no working device, and a person can use several devices at once. Two
  exceptions: a person who loses every device **and** the recovery phrase loses their history; and nobody
  receives what was sent in a conversation while they were not a member of it.
- **CHT-05** A one-to-one conversation in which either person is under 18 is supervised: not end-to-end
  encrypted, readable by Directors, Coordinators, System Admins and the leaders of the minor's team, with a
  permanent notice on screen saying so and every supervisor access logged. Group conversations that include
  minors stay end-to-end encrypted.
- **CHT-06** Announcements are written by Coordinator or Director in the platform, optionally emailed, and
  appear in the chat interface for everyone in the season. They are not end-to-end encrypted.
- **CHT-07** Attachments: photographs (compressed on the device) and voice notes, with a size limit. No video.
- **CHT-08** Messages written offline are sent, in order and once, when the connection returns. Web push
  announces new messages without content; it names a conversation only when that is a group.
- **CHT-09** A season's conversations stay writable until 12 months after the season ends, whatever role the
  person holds by then, and are read-only afterwards. A system message at season end states the date.
- **CHT-10** Any participant can report messages to the supervisors. A report is checked against what the
  accused device actually sent before a supervisor sees it.
- **CHT-11** Conversations are created from team assignment, not by hand. A group conversation opens only when
  it has at least three members, two of them adults. Chat does not open for a minor before the guardian's
  consent is recorded.
- **CHT-12** A System Admin or Director can reset a person's chat access. The person is told by email and can
  cancel from that email; the reset takes effect after 24 hours; it is audited; and the person re-enters each
  conversation only when one of its leaders — in a one-to-one conversation, the other person — approves on
  their own device. Old messages stay unreadable to the person.

## 2. Starting point

The owner chose to extend his existing chat technology rather than adopt a simpler key model. Read in its code
on 2026-11-25:

- MLS (RFC 9420) through the `ts-mls` library behind a bytes-only provider; suite
  `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519`. The library states it has had no formal security audit.
- One browser per account. The MLS credential is the bare user id; the device id is a constant.
- History is a plaintext cache in one browser's IndexedDB. The server keeps MLS ciphertext, which a new device
  cannot decrypt. There is no key or history backup.
- Groups are created and changed only by their creator's browser. Leaving changes the server roster without an
  MLS removal.
- Reusable as they are: the WebSocket gateway and repository, per-conversation sequence numbers, catch-up by
  cursor, the IndexedDB outbox, attachments (AES-256-GCM, a fresh key per file), the in-ciphertext payload
  format, safety numbers.
- Present but not called anywhere: Argon2id, an XChaCha20-Poly1305 key wrap, 24-word recovery phrases.
- No web push. No idempotency key on send frames. No automated tests for catch-up and the outbox.
- The installed library version (1.6.4) exports `joinGroupExternal`, `createGroupInfoWithExternalPub`,
  `proposeAddExternal`, `processPublicMessage`, `mlsExporter` and `addHistoricalReceiverData`.

Section 3 is a design, reviewed three times on paper and not yet exercised in code. Each build step of section
5 starts by proving its part against the library and ends with the exit tests of section 6; a step that cannot
meet them returns to the owner with the alternatives.

## 3. Design

### 3.1 A service of its own, on its own origin

Chat runs as a sibling service at `chat.<domain>`: its own client, interface, WebSocket gateway, database (on
the shared PostgreSQL server) and encrypted-file store. The portal shows it inside a frame.

- Nothing else is served from that origin: no staff-written markup, no uploaded file rendered as a page, no
  third-party script. Its content policy allows only its own scripts and connections and lets only the portal
  frame it. A script injected into the portal or the administration cannot read the chat origin's storage,
  where keys and decrypted history live.
- Sign-in hand-off: the portal's server issues a single-use ticket valid for 60 seconds; the chat client
  exchanges it for a host-only session on the chat origin.
- The WebSocket upgrade is accepted only with an exact `Origin` match and a fresh single-use ticket obtained
  through a request that passed the origin check.
- The platform reaches the chat service through a provisioning interface with a service credential: rosters
  with each member's part (leader or member), supervised flags, consent gates, reset requests. The chat service
  returns unread totals for the portal's badge. No message content crosses this interface.
- The chat client is the only place React is used. The Astro applications contain none.

### 3.2 Identities

- **Account identity key.** One Ed25519 key pair per person, created on the first device. The public half is in
  the directory and behind the safety number.
- **Signed device list.** The identity key signs a numbered list of the person's devices, each with its id and
  MLS signature public key. An entry is either current, or marked as superseded by a named successor. The list
  is published in the directory. A client keeps the highest number it has seen for each person and refuses
  anything lower.
- **Acceptance rule.** A leaf is acceptable only if its key is current in its owner's list. A leaf whose key is
  marked superseded may do exactly one thing: commit the change to its successor (§3.4). A leaf that is in the
  list in neither form must be removed, and any member's device does so before it next sends.
- **Key change.** Whenever a device is removed, lost or replaced, the person's identity key and account seed
  (§3.3) are rotated. The old identity key signs the new one, so peers follow the change without a warning. The
  directory accepts one successor per key; a second is refused and raises an alert. A change the old key did not
  sign (a reset, §3.8) raises a visible notice in every conversation with that person.
- First contact relies on the directory. Comparing safety numbers removes that reliance.

### 3.3 Secure backup

- The account secret: the identity private key and a random 256-bit seed from which the history key and the
  escrow key are derived. Earlier history keys are kept in it after a rotation, so old records stay readable.
- It is stored on the server only as ciphertext, wrapped by a backup key derived from a 24-word recovery phrase
  generated on the device, shown once, and confirmed by re-entering some of its words.
- Optional unlocks, each an addition to the phrase and never a replacement: approval from an already signed-in
  device (a QR code and a short comparison string), and a passkey with the PRF extension where the browser
  supports it.
- On every device the account secret, MLS state, KeyPackage private keys and the plaintext cache are sealed
  under a non-extractable device key.
- Rotation. The device list carries an encryption public key for each device, and the account secret carries a
  public key derived from the recovery phrase; no device stores the phrase or the matching private key. The
  device that rotates seals the new account secret to each remaining device's key and to the phrase's public
  key. Each remaining device, once it holds the new secret, commits a fresh path in every conversation and
  stores its escrow under the new key; the server deletes escrow records made under the old one. Leaves that
  have not yet done so are removed by the commit that removes the old device (§3.6). A removed device that
  later obtained a copy of the database could therefore follow nothing sent after its removal.

### 3.4 History without gaps

Four things together satisfy CHT-04:

1. **Vault.** Every message a device sends or decrypts is also written to the person's vault on the server,
   encrypted under the history key and addressed by conversation and sequence number. Writes are idempotent.
   Attachment keys live inside message payloads, so a restored message can open its attachment.
2. **Leaf escrow.** Each device keeps on the server, encrypted under the escrow key, its group state for every
   conversation as of the last final epoch, plus the state it is about to commit while a commit is pending.
3. **KeyPackage escrow.** The private part of every unused KeyPackage is stored the same way when the package
   is published, and deleted when it is used. A device restored from backup can therefore open a Welcome that
   arrived while the old device was off.
4. **Retained traffic.** The server keeps the ciphertext and handshake messages of a conversation for its
   whole life.

**Taking over a leaf.** When a person has no working device (lost phone, wiped browser, or signed out of their
only device with "remove my data"), the next device they use:

1. unlocks the backup with the recovery phrase and loads the vault;
2. rotates the identity key and seed, and publishes a device list in which the old device's key is marked as
   superseded by this device's key;
3. for each conversation, resumes the old device's escrowed state, opens any pending Welcome, and replays the
   server's traffic from that position — decrypting what arrived while no device was live and writing it to the
   vault;
4. sends a commit, signed as the old leaf, whose path replaces that leaf's keys with its own;
5. when every conversation is done, publishes a list without the old key.

- A person's last leaf is never removed, neither for inactivity nor by signing out: signing out of the only
  device wipes the device and leaves the leaf dormant for the next device to take over.
- Members do not remove a superseded leaf for 30 days; after that, one still not taken over is removed.
- If an escrow record is missing or unreadable, another member's device adds the new device afresh (§3.5); the
  interface then shows which period could not be recovered.
- When the person has another working device there is no gap to close: that device kept writing to the vault.
- The server learns how many vault and escrow records a person has, their sizes and times. It learns no content.

### 3.5 Group changes

- Handshake messages (proposals and commits) travel as MLS `PublicMessage`: signed, and readable by the gateway,
  which holds no secrets.
- The gateway accepts a commit only if it comes from a device of a current member, or from the named successor
  of a superseded leaf; it builds on the current epoch; and it passes the policy:

  | Part of the commit | Allowed when |
  |---|---|
  | Add | The device is current in the signed device list of a person on the conversation's roster. If that person's identity key changed without the old key's signature, only a leader's device may add them (in a one-to-one conversation, the other person's device). |
  | Remove | The leaf belongs to the committer's own person and is not that person's last; or its person has left the roster; or it is in its owner's device list in neither form; or it has been superseded for more than 30 days; or it has been silent for 90 days and is not its owner's last. |
  | The committer's own path | The new leaf keeps the same person, and its signature key is current in that person's list, or is the named successor of the key it replaces. |
  | External join | Only as §3.6 allows. |
  | Update proposals, and anything else | Refused in v1. A device refreshes its leaf through its own commit's path. |

- Every member's client applies the same policy plus full MLS validation, and shows a system message for each
  addition and removal.
- The first accepted commit for an epoch wins; the others rebuild on the new epoch. Clients keep receive keys
  for the last few epochs so messages already in flight still decrypt.
- **Provisional, then final — one way only.** A commit opens a provisional epoch. Its void window runs from the
  first delivery to a device of another person who remains in the group, for one hour. Other persons' devices
  that fetch the commit report it processed or unprocessable; a new member's join from its Welcome counts as
  processed; reports from a person the commit removes, and from the committer's own devices, do not count.
  - At the end of the window, with at least one "processed" and no majority of "unprocessable", the epoch
    becomes **final** and can never be voided.
  - With a majority of "unprocessable", or with an "unprocessable" and no "processed" after 24 hours, it is
    **voided**.
  - Otherwise it stays provisional (nobody else has been online).
- While an epoch is provisional every device keeps its state of the previous epoch beside the new one, the
  escrow of the previous epoch is kept, and group information for external joins is not published. Messages can
  be sent in a provisional epoch.
- After a void every device returns to the previous state and re-sends its messages of the voided epoch from
  its outbox; someone who had joined through that epoch's Welcome is added again. A device whose commits are
  voided twice in a day is suspended until a leader looks.
- A device that cannot process a final commit recovers by resuming its escrowed state or, failing that, by
  being added afresh.
- Every send frame carries a client-generated idempotency key.

### 3.6 Several devices

- Each device is its own leaf. A message from one of my devices reaches my other devices like any member's;
  the client recognises "same person, other device" instead of skipping by sender id as it does today.
- KeyPackage pools and withdrawals are per device.
- A further device of a person joins by an MLS external commit, using the group information of the latest
  final epoch. The gateway and the members accept the join only if the device is current in its owner's signed
  list, the owner is on the roster, **and the group already holds a leaf of that person whose identity key is
  the joiner's or is linked to it by a chain of signatures**. Someone with no leaf in the group, or whose
  identity changed without such a chain (a reset), enters only through an Add under §3.5.
- Removing one of several devices: the rotation of §3.2 and §3.3, a new device list without it, then in each
  conversation one commit that removes its leaf together with any of the person's other leaves that have not
  yet moved to the new secret. Those devices come back by external commit when they are next online. The
  server stops delivering to the removed device at once.
- A device silent for 90 days is removed at the next commit, unless it is its owner's last.

### 3.7 Conversations

| Kind | Members | Protection |
|---|---|---|
| Team | The team's members in that season | End to end |
| Leaders | Team leaders, Coordinators, Directors of the season | End to end |
| Direct | Two people allowed by CHT-02, both adults | End to end |
| Supervised direct | Two people allowed by CHT-02, at least one under 18 | Encrypted at rest on the server (class C3) |

- The platform sends rosters from assignments. The MLS group is created by the first eligible device that opens
  the conversation (a leader's when possible); later additions and removals are committed by whichever member
  device is online, under the policy of §3.5.
- A group conversation stays closed until it has three members including two adults, and closes again if it
  falls below that.
- Whether a direct conversation is supervised is decided from birth dates when it is created and re-checked
  daily. If a corrected birth date makes one party a minor, the encrypted thread is frozen and a supervised one
  opens. When the younger person turns 18 the supervised thread becomes read-only and an encrypted one can start.
- Typing and read indicators and "last seen" are visible to the server. Presence can be switched off per
  instance.

### 3.8 Reset

For someone who lost every device and the phrase. A System Admin or Director requests it. The person receives
an email with a link that cancels the request; nothing shortens the wait. After 24 hours the person's leaves,
device list, backup and escrow are discarded and they set chat up again with a new identity key. Every
conversation shows that the person's key changed after a reset and which role requested it. The person
re-enters a conversation only when a leader of it — in a direct conversation, the other person — approves on
their own device, on a screen that shows the safety number to compare in person or by call; that approval is
the Add commit itself, signed by the approver's device, so the server cannot stand in for it. Request,
cancellation, effect and approvals are audited.

### 3.9 What the protection covers — the text users see

1. Covered: reading stored or transmitted content by anyone with access to the database, the files, the
   backups or the network, administrators included.
2. Visible to the server: who talks to whom, when, and how much.
3. The server keeps each conversation's roster. It cannot add anyone silently: every addition is a system
   message all members see, and devices refuse additions outside the roster and the signed device lists.
4. The software that encrypts is delivered by the organisation's own server. Whoever controls that server
   could deliver altered software. Serving chat from its own locked-down origin limits this to deliberate
   tampering by the operator, which no web application can rule out.
5. Before two people compare safety numbers, each trusts the directory for the other's key.
6. Whoever holds a person's recovery phrase can read that person's history and act as them.
7. Supervised conversations and announcements are not end-to-end encrypted, and say so.

### 3.10 Reports

Each message payload contains a random key. The sender computes an HMAC of the plaintext under that key and
places the tag in the MLS message's authenticated data, so it is signed with the message and stored by the
gateway beside it. A receiving device recomputes the tag after decrypting; on a mismatch it does not display the
message and tells the gateway, which flags the sender's device. A report reveals the plaintext and the key; the
service recomputes the tag and marks the report verified or not before a supervisor sees it.

### 3.11 Push

Subscriptions per device. The payload carries an opaque per-device handle. The notification says "New message
in <name>" for a group conversation and only "New message" for a direct or supervised one. Opening it starts the
app, which syncs and decrypts.

## 4. Entities

In the chat service's own database. Metadata is class C2; supervised content is C3; end-to-end ciphertext is
opaque to the server.

`conversation` (kind, season, team, state, writable until) · `member` (conversation, person, part, joined,
left) · `identity_key` (person, public key, number, signature by the previous key) · `device_list` (person,
number, payload, signature) · `device` (person, device id, signature public key, last seen, removed at) ·
`key_package` · `key_package_escrow` · `welcome` · `message` (conversation, sequence, epoch, sender device,
wire kind, ciphertext, report tag, idempotency key) · `commit_state` (conversation, epoch, provisional commit,
acknowledgements, failure reports, voided) · `group_info` (conversation, epoch, payload) · `backup` (person,
wrapped account secret, number) · `leaf_escrow` (device, conversation, epoch, final or pending, ciphertext) ·
`vault_record` (person, conversation, sequence, ciphertext) · `blob` (encrypted attachment) ·
`push_subscription` (device, endpoint, handle map) · `report` (reporter, conversation, sequences, revealed
content, verified, state) · `supervised_message` · `supervisor_access` (who, conversation, when) ·
`reset_request` (person, requested by, effective at, cancelled at, state).

Supervised conversations are deleted 24 months after their season ends. *(A-25)*

## 5. Build order

A track of its own, in the chat repository. Dates in [08-phases.md](08-phases.md). C6 and C7 do not depend on
C5 and are built before it.

| Step | Outcome |
|---|---|
| C0 | The existing chat packaged and running as the sibling service: own origin, ticket sign-in, the provisioning interface, idempotency keys, tests for catch-up and the outbox. One device per person and creator-managed groups, as today. |
| C1 | Account identity keys, signed device lists, per-device credentials and KeyPackage pools. |
| C2 | Secure backup under the recovery phrase; sealing at rest; key rotation. |
| C3 | Vault, leaf and KeyPackage escrow, taking over a leaf. Any member's device can send a commit that refreshes its own leaf. From here CHT-04 holds for one device at a time. |
| C4 | Conversations from assignments: public handshake messages with gateway policy, changes by any member device, provisional commits and voiding, the leaders conversation, the three-member rule, the consent gate. |
| C6 | Web push. |
| C7 | Supervised direct conversations, the supervisors' console and its access log, the age rules. |
| C5 | Several devices at once: external commits, group-information upload, removing one of several devices, removal of silent devices. The hardest step. |
| C8 | The platform's announcements shown as a feed inside the chat interface. |
| C9 | Verified reports; the 12-month rule; the reset flow; device approval and passkey unlock. |

## 6. Exit tests

1. A person with a phone and a laptop sees the same conversations and history on both; a message sent from one
   appears on the other as theirs.
2. The person's only phone is lost while others keep writing, and the person is added to a new conversation
   meanwhile. On a new phone, after sign-in and the recovery phrase, every earlier message is present, including
   those sent while the phone was lost, and the new conversation opens.
3. Clearing browser data, and signing out of the only device with removal, both behave like a new device.
4. The lost phone, switched back on, is refused: no delivery, and its attempts to send or rejoin are rejected
   by the gateway and by members.
5. A copy of the database taken after a device was removed, combined with that device's keys, opens no message
   sent after the removal.
6. A person removed from a team stops receiving and cannot decrypt anything sent afterwards; that person's
   device cannot void its own removal.
7. A modified client that commits an addition outside the roster, or an Update proposal, is refused by the
   gateway and by every member.
8. A malformed commit does not stall the conversation: it is voided and messaging continues.
9. Two devices committing at the same moment leave every member in the same epoch.
10. A dump of the chat database and file store contains none of a set of marker strings sent in end-to-end
    conversations.
11. A supervised conversation shows its notice to both people; a supervisor's read appears in the access log.
12. A message whose tag does not match is not displayed and its sender's device is flagged; a report with
    altered text is marked unverified; a genuine one is marked verified.
13. After a reset the person is in no conversation until a leader's device adds them; the server alone cannot.
14. A WebSocket upgrade from another origin, or without a ticket, is refused.
15. A team of 14 people with two devices each: join, message and attachment round trips complete within the
    latency target on a mid-range phone.
16. Messages written offline arrive in order after reconnection, each exactly once.

The tests run with the multi-browser harness already used in the chat repository (WebKit, intercepted
WebSockets for dropped and reordered frames), extended to three devices and two people.

## 7. Risks

| Risk | Handling |
|---|---|
| The MLS library is unaudited. | Accepted by the owner. It stays behind the bytes-only provider so it can be replaced. |
| The design of §3.4–3.6 is new ground for this code base and has not run. | Each step proves its part first (section 2, last paragraph). C5 is built behind a flag and after everything the July mission needs; a checkpoint on 2027-06-01 lets the owner choose between shipping C5 or shipping without it (one device at a time, history restored on replacement). |
| A person loses phrase and devices. | By design the history is gone; the setup screen says so plainly and asks the person to store the phrase. |
| Group conversations with minors are unreadable to supervisors. | The owner's decision. The three-member rule and verified reports are the safeguards. |
| The operator could deliver altered client code. | Stated to users (§3.9); reduced by the separate origin and its policy. |

## 8. To prove in code

Points the last paper review left for the step that implements them. Each is settled by a test before the step
is marked done; one that cannot be settled goes to the owner with the alternatives.

| Step | To prove |
|---|---|
| C1 | A client pins the first successor of an identity key itself, so a second successor signed by an old key is refused even if the directory serves it. |
| C2 | A rotation withdraws and republishes each remaining device's KeyPackages; the old escrow key stays usable until a take-over has finished; a KeyPackage's escrow is deleted only when its Welcome has been opened, last-resort packages included. |
| C3 | The library can emit a commit signed as the old leaf whose path leaf carries a new signature key and credential, and a serialised state resumes with its signature private key. |
| C3, C4 | A state resumed from escrow, or restored after a void, never reuses a sender generation that other members have already consumed. |
| C4 | Receive keys kept for past epochs reject anything sequenced after the commit that removed its sender. |
| C4, C5 | "Silent for 90 days" rests on the server's word; decide whether members also need their own evidence before removing a leaf. |
