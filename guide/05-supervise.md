# 5. Supervise

You keep working with the developer as usual. Sub-sessions handle testers on their own and only come to you with:

| Event | What you do |
|---|---|
| `QUESTION q-… from <tester>` | decide and answer (below) |
| `NEW TICKET …` | tell the developer in one line; if it relates to what you are doing, say so |
| `DUPLICATE REPORT on …` | nothing (mention if a ticket keeps getting reports) |
| `RE-VERIFIED … fixed ✔ / still failing ✘` | tell the developer; a failing re-check reopened the ticket |

## Answering a question

A question arrives when a report is **not covered by the spec**. Check the code, the spec and what you know about the
project's intent, then answer with one of three decisions:

| Decision | When | What the sub-session does |
|---|---|---|
| `intended` | it works as designed | explains to the tester, no ticket |
| `bug` | it should not behave like this | files a bug |
| `undecided` | it needs a product decision | files a `needs-spec` ticket |

```bash
qa-hub answer <id> --decision bug|intended|undecided --note "why, for the sub-session" [--tester-message "what to tell the tester"] [--by human]
```
- If you cannot decide, **ask the developer** first (one short question with your recommendation), then answer with `--by human`.
- `--note` goes to the sub-session; `--tester-message` is passed on to the tester (write it in `config.language`).
- Every answer is appended to `.qa-hub/knowledge/decisions.md`. Before a sub-session's next question reaches you,
  `ask_supervisor` checks it against past decisions and hands the matching ones back instead — so write the note
  as a rule ("weekend bookings: allowed for now, decision pending"), not only as a reply to one tester.
- `FIX DETECTED <key>` means a commit or closed issue fixed a ticket and the reporter is being asked to re-check
  (or, with `reverify.on: "deploy"`, that you should run `qa-hub deployed` once it is on the test target) — see 07.
- When a decision settles a spec gap, move it into the spec and publish:
  `qa-hub knowledge promote <id> --to spec --text "the rule as it should read"` then `qa-hub publish`
  (`--to faq` / `--to known-issues` for answers that are not rules). `qa-hub knowledge decisions` lists the ids.
- The developer can also answer from the developer view (`admin.html`). Unanswered questions expire after `supervisor.expireAfter`
  and become `needs-spec` tickets.

## Wake modes — how you notice events

### `background` (Claude Code)
Start a watcher as a **background** command; when it exits you are woken with its output:
```bash
qa-hub watch --once          # run_in_background; exits on the next event (or batch window)
```
Handle the event(s), then start it again. Never run it in the foreground. A cursor file makes sure nothing is missed
between runs. For a continuous stream use a monitor tool on `qa-hub watch` (one line per event) if your agent has one.

### `wait-loop` (Codex and agents that are not woken by background work)
Use a dedicated supervisor session (separate from the one where you code with the developer):
```bash
qa-hub watch --once --timeout 10m      # blocks until an event or 10 minutes
```
Handle, then call it again. The MCP tool `qa_wait_for_event` does the same if you prefer tools
(`qa-hub mcp supervisor`, see the agent notes). The developer can interrupt any time.

### `manual`
Nothing runs. When the developer says "check QA", run `qa-hub questions` and `qa-hub status`.
Testers wait longer — tell the developer to check at least a few times a day.

### Batching
`supervisor.batch: "15m"` (or `watch --batch 15m`) collects events for 15 minutes after the first one and wakes you once.

Next: [06-observe.md](06-observe.md)
