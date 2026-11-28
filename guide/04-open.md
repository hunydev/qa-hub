# 4. Open the hub

## 4.1 Start the runtime

`qa-hub serve` must run for the whole QA period on the developer's PC. Start it as a **background process**
(not in your foreground shell) and check its log:
```
qa-hub serve · <Service> · runner=claude · tracker=github · control http://127.0.0.1:4700
relay connected. testers online: none
```
It connects out to the Worker (no inbound ports), runs one sub-session per tester, and keeps the question box.
If the PC sleeps or `serve` stops, the hub shows "offline" and messages are only stored.

## 4.2 Start supervising

Pick the wake mode for your agent (details in [05-supervise.md](05-supervise.md)) and start it now.

## 4.3 Rehearse once

Before inviting anyone, play a tester yourself:
```bash
node <harness>/scripts/tester-sim.js --api <apiBase> --code <access code> --name Rehearsal --client sim-rehearsal-01 "<a known bug, described vaguely>"
```
Expect: a follow-up question or a ticket, and a `NEW TICKET` event for you. Delete or close the rehearsal ticket afterwards.

## 4.4 Announcement

Draft a message for the developer to send (in `config.language`):
- what to test and until when (`service.version`, dates)
- hub URL (`hub.siteUrl`, or `hub.apiBase` in worker-assets mode) and the **access code** (`.qa-hub/state/secrets.json` → `accessCode`)
- where to test (`target.url`, access notes)
- "Tell the QA agent in the chat — no ticket format needed"

The developer view is `<hub>/admin.html` with the **admin code** (`adminCode`). Give it only to the developer.

Next: [05-supervise.md](05-supervise.md)
