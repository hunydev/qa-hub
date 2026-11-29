# 6. Observe and triage

## Status for the developer

```bash
qa-hub status
```
prints: runtime connection, testers (online), pass/fail marks, open questions, tickets by state, `needs-spec` items, open tickets,
how many knowledge gaps are waiting, and **sub-session usage today** (turns, cost, reply time, failures).

```bash
qa-hub usage            # per day and per tester: turns, failures, cost (Claude) or tokens (Codex), median / p90 reply time
```
The developer page shows the same under "Sub-session usage today", with how many turns are running and waiting.

Events that need you (they come through `qa-hub watch` like questions; repeats are muted):
- `SUB-SESSION FAILED` — usually the runner's login expired or the CLI is missing: run `qa-hub doctor`, tell the developer.
- `SLOW REPLY` — testers wait too long: lighter model, `effort: "low"`, or a higher `maxConcurrent`.
- `BUDGET REACHED` — `subsession.budget` hit: ask the developer before raising it in `qa-hub.config.json`.
When the developer asks "how is QA going?", run it and summarize in a few lines:
what is failing, what is new since last time, what needs their decision (`needs-spec`, open questions).

The developer view (`admin.html`, admin code) shows the same live: tiles, question box (answerable), tickets,
each tester's conversation, case matrix.

## Triage

- Read new tickets: the agent analysis names a suspected code location — verify it before fixing.
- Merge obvious duplicates the sub-sessions missed (comment + close one).
- `needs-spec` tickets: collect them and ask the developer for decisions in one go; then update `spec.md`, `qa-hub publish`,
  and close or convert the tickets.
- Keep the knowledge base current (no restart needed):
  - `qa-hub knowledge gaps` — tester questions the knowledge base could not answer, with the answer the sub-session
    gave from the code. Check each answer, add the right ones to `knowledge/faq.md` (or the tester's words to
    `aliases.yml`), then `qa-hub knowledge gaps --clear`.
  - A bug you decide not to fix now, or behavior that keeps surprising testers → `knowledge/known-issues.md`.
  - A settled decision → `qa-hub knowledge promote <id> --to spec|faq|known-issues` (and `publish` for the spec).
- Fix bugs as usual with the developer; deploy to the test target; then [07-reverify.md](07-reverify.md).

## Where things are

| Data | Where |
|---|---|
| Tickets | GitHub Issues (`qa` label) or the hub board; `qa-hub export --format csv\|md` |
| Conversations | hub (developer view) · `sessions.json` in the local state folder maps testers to sub-session IDs; `qa-hub session reset <name>` starts a stuck one fresh |
| Images testers attached | Worker KV, linked from tickets; local copies in `shots/` in the local state folder |
| Supervisor decisions | `.qa-hub/knowledge/decisions.md` (searched by sub-sessions); promoted ones in `.qa-hub/decisions-archive.md` |
| Knowledge gaps | `knowledge-gaps.jsonl` in the local state folder — `qa-hub knowledge gaps` |
| Runtime log | the `qa-hub serve` output |
| Sub-session turns (time, cost, tokens, tools, failures) | `turns.jsonl` in the local state folder — `qa-hub usage` |
