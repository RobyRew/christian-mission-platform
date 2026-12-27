# Finance

How money moves in the organisation: a season has a budget; parts of it are allocated to teams; team leaders
receive cash in hand before the mission; they spend it and record each expense with its receipt; at the end the
team's cash is reconciled. Leaders see only their team's money. Coordinators and Directors set budgets and
allocations. Treasurers review.

## 1. Requirements — FIN

- **FIN-01** Season budget: a total in the season's base currency (USD by default), with optional lines per
  category.
- **FIN-02** Allocations from the budget to teams and to a central season pot. Every change is audited. The sum
  cannot exceed the budget without a recorded reason.
- **FIN-03** Cash advances: who handed how much, in which currency, to which leader, when. The leader confirms
  receipt.
- **FIN-04** Expense categories: a catalogue of about ten per organisation, editable; a season can hide some.
  Seed: food; transport and fuel; accommodation; materials and crafts; help for families; printing; programme
  and events; health; communications; other.
- **FIN-05** An expense has: amount and currency (MDL, EUR, USD or RON), date, category, merchant, document
  type, how it was paid (from the advance, from the leader's own money, other), a note, photographs. Team
  leaders enter expenses for their team; Treasurer, Coordinator and Director can enter them for any team and
  for the season.
- **FIN-06** Document types: fiscal receipt, invoice, voucher or handwritten receipt, none. An expense without a
  document is allowed with a note and an optional photograph and is flagged for the reviewer.
- **FIN-07** Capture: photograph the receipt; a QR code on it is decoded on the phone and fills what it carries;
  a reading service proposes the remaining fields; the person corrects and confirms. Typing everything by hand
  is always possible. The original extraction is kept beside the confirmed values.
- **FIN-08** Currency: the expense keeps its original amount and currency, the rate used, the rate's date and
  source, and the amount in the base currency. Views can show any of the four currencies, with the stored rate
  or, on request, the rate of another date. An expense entered offline uses the last known rate and is marked
  provisional until it syncs.
- **FIN-09** States: draft, submitted, accepted, queried, rejected. The Treasurer reviews; the author answers a
  query. Nobody reviews their own expense: one entered by a Treasurer is reviewed by another Treasurer, the
  Coordinator or the Director.
- **FIN-10** Nothing is overwritten. Each edit is a new revision; an accepted expense changes only through a
  correcting entry.
- **FIN-11** Reconciliation per team at season end: advances minus accepted expenses is the cash to return, or
  the amount owed to the leader. The leader confirms, the Treasurer reviews, the Coordinator closes. A closed
  team ledger is locked. A team that gives cash back is closed with who received it and on which day.
- **FIN-12** Views and filters: season, team, category, dates, currency, state, author, document type. Totals,
  and budget against spending, per team and for the season.
- **FIN-13** Exports with a chosen scope, columns and format:
  - a spreadsheet workbook with sheets Summary, Ledger, By team, By category, Rates, Receipt index;
  - CSV of the raw rows;
  - a PDF report: cover, season summary, one reconciliation page per team with signature lines;
  - a ZIP of the receipt photographs named by team, date, merchant and amount.
  Every export is logged.
- **FIN-14** Entry works offline and syncs later (OFF-03).
- **FIN-15** Participants' contributions (APL-19) appear as income in the season summary.

## 2. Receipt codes

Measured on 2026-11-25:

- One publicly indexed Moldovan receipt link has the form
  `mev.sfs.md/receipt-verifier/<a>/<b>/<c>/<d>`, whose four parts look like the cash register's number, the
  total, the receipt number and the date. That reading is an inference from a single example. *(I-04: real
  receipts to settle it)*
- A request to that site from a server received HTTP 403 with a challenge page. No public interface for reading
  receipts was found.
- Some newer cash registers appear to print a shorter link that redirects to the long one (seen only in the
  titles of third-party code changes).

Rules:

1. The code is decoded on the phone from the photograph or the camera. The server never requests the tax
   authority's site.
2. A recognised link fills total, currency (MDL), date, receipt number and register number. The raw text of the
   code is stored.
3. An unrecognised code changes nothing; the person continues by hand or with the reading service.
4. A link "open the official receipt" lets the person look at the authority's page in their own browser.
5. The platform remembers which merchant a register number belonged to once a person has confirmed it, and
   proposes that merchant the next time the register appears.

## 3. Reading service

- One provider behind an interface, processing in the EU, switchable per instance, off by default until chosen.
  *(P-294: the one built, Cloudflare Workers AI, does not promise the EU; it stays off until the owner decides.)*
- It receives the photograph and returns merchant, date, total, currency, tax and line items where legible,
  with a confidence per field. Low-confidence fields are highlighted for the person.
- Receipts are in Romanian and Russian, in Latin and Cyrillic script, on thermal paper. The provider is chosen
  in phase 3 by trying the candidates on about 30 real receipts. With fewer than 2,000 receipts a year the cost
  is a few euros.
- A model whose licence withholds its use from integrators based in the EU is not a candidate. Routing users to
  different models by their region is not done: the licensee is the organisation, not the person uploading.

## 4. Exchange rates

- Source: the National Bank of Moldova's official daily rates (MDL per unit of EUR, USD and RON), fetched once
  a day and stored by date.
- Conversion between two of the other currencies goes through MDL at the same date's rates.
- The rate stored on an accepted expense never changes. A view "at the rates of <date>" recalculates on the fly
  without touching stored amounts.

## 5. Entities

`budget`, `budget_line`, `allocation`, `cash_advance`, `expense_category`, `expense`, `expense_revision`,
`receipt_file`, `receipt_extraction` (raw code text, the service's raw answer, proposed fields),
`register_merchant`, `fx_rate`, `team_reconciliation`. Amounts are integers in minor units with an ISO currency
code. An expense belongs to a team or to the season pot, never to both.

## 6. Access

The System Admin can do everything below; the permission matrix in
[03-data-and-permissions.md](03-data-and-permissions.md) §5 is the reference.

| Action | Who |
|---|---|
| Set the budget and allocations | Director, Coordinator |
| Record a cash advance | Treasurer, Coordinator, Director |
| Set a contribution's state | Treasurer, Coordinator, Director |
| Enter expenses for a team | That team's leaders; Treasurer, Coordinator, Director |
| Enter season-level expenses | Treasurer, Coordinator, Director |
| Review expenses | Treasurer; Coordinator or Director for those a Treasurer entered; never one's own |
| Close a team's reconciliation | Coordinator, Director |
| See a team's ledger | That team's leaders; Treasurer, Coordinator, Director |
| See everything, export | Treasurer, Coordinator, Director |

Assistant leaders have no access to money.
