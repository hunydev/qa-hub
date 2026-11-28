# 3. Test content

Goal: `spec.md`, `cases.yml`, `guide.md` that let a careful stranger — and the sub-sessions — tell a bug from intended behavior.
**This is the phase where you add the most value**: you built the project, so you know what it is supposed to do.

## 3.1 Spec (`.qa-hub/spec.md`) — the source of truth

Sub-sessions judge every report against it:
differs from spec → bug · not covered → question to you · out of scope → explained, no ticket.

Derive it from the code and existing docs (routes, validation, UI strings, tests, README, PRDs):
- one rule per line, **with numbers and boundaries** ("1–80 characters", "30 min – 4 h", "back-to-back bookings are allowed")
- **UI text exactly as shown** (buttons, toasts, error messages) — sub-sessions compare them with screenshots
- interpretation rules: time zone, currency, rounding, sorting
- feature IDs (F1, F2 …)
- an **Out of scope** section (required — otherwise every unimplemented feature becomes a question)

Do not invent behavior. Mark what you could not confirm and ask the developer.
If the code disagrees with the intended behavior, that is a bug for the developer — write the intended behavior.

## 3.2 Areas (`config.areas`)

5–8 groups by feature or screen, plus "Other". They become ticket labels (`area:*`) and the area dropdown.

## 3.3 Cases (`.qa-hub/cases.yml`)

```yaml
- id: TC-01                 # unique, short
  title: Back-to-back bookings
  area: area:booking        # from config.areas
  feature: F3               # spec feature ID
  steps:
    - Book room A 10:00–11:00
    - Book room A 11:00–12:00
  expected:
    - Both bookings succeed
```
- Cover every spec feature: one happy path + **boundaries** (limits, empty, very long, back-to-back, time zones, permissions).
- Expected results must be visible on screen ("the toast says …", "the row disappears immediately").
- 1–4 checks per case; 15–30 cases to start. Use block lists (`- item`), not `[a, b]` — brackets in text break flow lists.

## 3.4 Tester guide (`.qa-hub/guide.md`)

Where and how to test (URL, accounts, VPN, browsers), the period, how to use the hub (cases, chat, tab capture,
re-verify requests), whom to contact. Written for non-developers, in `config.language`.

## 3.5 Review and publish

Show the developer the spec and the case list (titles are enough), apply their changes, then:
```bash
qa-hub lint       # format checks
qa-hub publish    # uploads guide/spec/areas/cases to the hub (no site redeploy needed)
```
Re-run `publish` whenever the content changes — open hubs refresh automatically.

Next: [04-open.md](04-open.md)
