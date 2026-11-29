# 4. Open the hub

## 4.1 Start the runtime

`qa-hub serve` must run for the whole QA period on the developer's PC, **once per hub**. Start it in the background so
it outlives your agent session (any agent, any OS):

```bash
qa-hub serve --detach     # waits until it is up, prints its pid and log file, then returns
qa-hub status             # first line: serve running (pid …) or NOT running
qa-hub stop               # at the end of QA, or before starting it again
```
The log is `serve.log` in the local state folder (`qa-hub status` prints the folder). After a reboot, run
`qa-hub serve --detach` again. `qa-hub serve` without `--detach` runs in the foreground (for watching it live).

`serve` refuses to start when one is already running for the project, and a second `serve` on the same hub (another
terminal or PC) makes the first one stop with a clear message. `qa-hub status` works whether or not it runs.
```
qa-hub serve · <Service> · runner=claude · tracker=github · control http://127.0.0.1:4700
relay connected. testers online: none
```
It connects out to the Worker (no inbound ports), runs one sub-session per tester, and keeps the question box.
If the PC sleeps or `serve` stops, the hub shows "offline"; messages sent meanwhile are kept and answered when `serve`
is back. Keep the PC awake during test hours, and run `serve` from the native file system (not WSL `/mnt/c`).
Capacity: see `subsession.maxConcurrent` in [01-diagnose.md](01-diagnose.md) and the load numbers in `evals/README.md`.

## 4.2 Start supervising

Pick the wake mode for your agent (details in [05-supervise.md](05-supervise.md)) and start it now.

## 4.3 Rehearse once

Before inviting anyone, play a tester yourself:
```bash
node <harness>/scripts/tester-sim.js --api <apiBase> --code <access code> --name Rehearsal --client sim-rehearsal-01 "<a known bug, described vaguely>"
```
Expect: a follow-up question or a ticket, and a `NEW TICKET` event for you. Close the rehearsal ticket afterwards (`qa-hub ticket <key> closed`).

## 4.4 Announcement

Draft a message for the developer to send (in `config.language`):
- what to test and until when (`service.version`, dates)
- hub URL (`hub.siteUrl`, or `hub.apiBase` in worker-assets mode) and an access code: either the shared one
  (`secrets.json` in the local state folder → `accessCode`) or, better, a **personal code per tester**: `qa-hub invite "김민지"`
  prints a code that only works with that name. Send each tester their own code (not in a group channel).
  `qa-hub revoke "김민지"` turns it off and closes their open chat; `qa-hub invites` lists them. With personal codes
  for everyone, set `hub.sharedCode: false` and `qa-hub publish` so the shared code stops working.
- where to test (`target.url`, access notes)
- "Tell the QA agent in the chat — no ticket format needed"
- "Keep the hub open next to the app (it works as a narrow side panel): it shows one case at a time — follow the steps,
  mark the result, and report problems in the chat below it"

The developer view is `<hub>/admin.html` with the **admin code** (`adminCode`). Give it only to the developer.
It lists what needs a decision first (open questions, `needs-spec` tickets), then tickets with the full report
(images, agent analysis, comments, conversation). Answers and ticket state changes made there go through `qa-hub serve`
(re-check request to the reporter, GitHub labels), so they need the runtime to be online.

Next: [05-supervise.md](05-supervise.md)
