# 6. Observe and triage

## Status for the developer

```bash
qa-hub status
```
prints: runtime connection, testers (online), pass/fail marks, open questions, tickets by state, `needs-spec` items, open tickets.
When the developer asks "how is QA going?", run it and summarize in a few lines:
what is failing, what is new since last time, what needs their decision (`needs-spec`, open questions).

The developer view (`admin.html`, admin code) shows the same live: tiles, question box (answerable), tickets,
each tester's conversation, case matrix.

## Triage

- Read new tickets: the agent analysis names a suspected code location — verify it before fixing.
- Merge obvious duplicates the sub-sessions missed (comment + close one).
- `needs-spec` tickets: collect them and ask the developer for decisions in one go; then update `spec.md`, `qa-hub publish`,
  and close or convert the tickets.
- Keep the knowledge base current: a bug you decide not to fix now, or behavior that keeps surprising testers, goes into
  `knowledge/known-issues.md`; a question testers keep asking goes into `knowledge/faq.md`. No restart needed.
- Fix bugs as usual with the developer; deploy to the test target; then [07-reverify.md](07-reverify.md).

## Where things are

| Data | Where |
|---|---|
| Tickets | GitHub Issues (`qa` label) or the hub board; `qa-hub export --format csv\|md` |
| Conversations | hub (developer view) · `.qa-hub/state/sessions.json` maps testers to sub-session IDs |
| Images testers attached | Worker KV, linked from tickets; local copies in `.qa-hub/state/shots/` |
| Supervisor decisions | `.qa-hub/knowledge/decisions.md` (also searched by sub-sessions) |
| Runtime log | the `qa-hub serve` output |
