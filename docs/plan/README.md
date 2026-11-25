# Plan

Planning set for the mission platform, written on 2026-11-25 from an interview with the project owner.
On that date this repository holds no application code.

## Files

| File | Holds |
|---|---|
| [01-product.md](01-product.md) | Who uses the platform and what each module must do. Requirement ids (`SEA-01`, `APL-08`…) are the unit every slice refers to. |
| [02-architecture.md](02-architecture.md) | Services, repository layout, stack rules, integrations, environments, deployment. |
| [03-data-and-permissions.md](03-data-and-permissions.md) | Entities, data classes, database roles, the role-and-scope model, the permission matrix. |
| [04-security-privacy.md](04-security-privacy.md) | Threat model, controls per layer, privacy rules, third parties. |
| [05-design.md](05-design.md) | Design language, tokens, motion, the home page section by section, the three-pass design process. |
| [06-chat.md](06-chat.md) | End-to-end encrypted chat: device model, history backup, supervised conversations, build order. |
| [07-finance.md](07-finance.md) | Budgets, cash advances, expenses, receipts, exchange rates, exports. |
| [08-phases.md](08-phases.md) | Phases, slices, dates, gates. |
| [09-decisions.md](09-decisions.md) | What the owner decided, what was assumed where he gave no answer, what is still owed. |

Read 01 and 09 first. The other files are read when a slice needs them.

## Vocabulary

| Term | Meaning |
|---|---|
| Organisation | The body running one deployment. The code is organisation-neutral; the first deployment serves Kingdom's Kids Ministry. |
| Season | One mission trip or event with its own dates, form, teams, budget, content and conversations. |
| Location | A village or site where a team serves. Lives across seasons. |
| Team | The missionaries assigned to one location in one season (the owner's "grupo"). Typically 8–14 people, two of them leaders. |
| Camp | The children's programme a team runs at its location. The platform stores numbers about a camp (expected children, age groups), never personal data of the children who attend. |
| Region | Where a participant comes from (for example Romania, Moldova, Spain/France, USA/Canada). A second grouping, independent of teams. |
| Function | What a member does in a team: leader, teacher, helper, other. Not an access role. |
| Role | An access role (System Admin, Director, Coordinator…) granted to a person in a scope. |
| Scope | Where a role applies: the organisation, a region, a season, or a team. |
| Person | Any human the organisation knows: applicant, missionary, staff, an imported past participant, a dependent child. A person may or may not have an account. |
| Staff | Team Leader, Editor, Regional Coordinator, Treasurer, Coordinator, Director, System Admin. |
| Owner | The project owner who commissioned the platform and administers it. |

## Conventions in these files

- "must" states a requirement. Nothing here describes behaviour that exists.
- A measurement carries its date and how it was taken.
- Ids: `D-nn` decision by the owner, `A-nn` assumption he can veto, `I-nn` input still owed, `P-nn` design choice made while planning.
