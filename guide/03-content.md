# 3. Test content

Goal: `spec.md`, `cases.yml`, `guide.md` and the `knowledge/` notes that let a careful stranger — and the sub-sessions —
tell a bug from intended behavior, and answer testers without digging through the code every time.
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

Where and how to test (URL, accounts, VPN, browsers), the period, how to use the hub (cases, chat, screenshots —
paste, 📎 or drag into the chat —, re-verify requests), whom to contact. Written for non-developers, in `config.language`.

## 3.5 Knowledge base (`.qa-hub/knowledge/`) — what makes sub-sessions fast

Sub-sessions are small models talking to people in real time. Before reading code they call `search_knowledge`,
a local search (BM25, no embeddings or API keys) over the spec, cases, guide, `content.context` docs and these files:

| File | What to write | Why |
|---|---|---|
| `faq.md` | questions testers will ask (login, test accounts, where a feature is, what is not in this version) with the answer | answered at once, no ticket |
| `known-issues.md` | intended-but-surprising behavior with the reason; known bugs with their ticket | no duplicate tickets, no needless questions to you |
| `codemap.md` | per area: screen → files and functions, API routes, validation, **UI text** | sub-sessions open the right file first |
| `decisions.md` | written by `qa-hub serve` — every answer you give to a question | the same question is not asked twice |
| `aliases.yml` | optional: groups of words that mean the same (`- [weekend, saturday, sunday]`) — the tester's words next to the spec's | a question in other words still finds the answer |

- One `##` heading per question / behavior / area — each heading becomes one search chunk. Use the words testers use
  (screen names, button text), not only code names.
- Write `faq.md` and `known-issues.md` in `config.language`. `codemap.md` may mix code names and UI text.
- Any extra `.md` in the folder is indexed too (source = file name). Do not put secrets or personal data here.
- Check what a sub-session would find: `qa-hub knowledge search "words a tester would use"`; `qa-hub knowledge stats`.
  If the right chunk is not in the top 3, add the tester's words to its heading or text, or a group to `aliases.yml`.
- During QA the knowledge base grows from two sides: `decisions.md` (your answers) and `qa-hub knowledge gaps`
  (tester questions sub-sessions had to answer from the code, with their answers) — see [06-observe.md](06-observe.md).

## 3.6 Review and publish

Show the developer the spec and the case list (titles are enough), apply their changes, then:
```bash
qa-hub lint       # format checks (also flags unfilled knowledge templates)
qa-hub publish    # uploads guide/spec/areas/cases to the hub (no site redeploy needed)
```
Re-run `publish` whenever the content changes — open hubs refresh automatically.
Knowledge files are read locally by `qa-hub serve` (re-indexed on change); they are not uploaded.

Next: [04-open.md](04-open.md)
