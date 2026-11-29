# Rehearsal: Huddle

`huddle/` is a tiny meeting-room booking app (no dependencies) with **8 planted bugs** and a ready qa-hub instance
(`huddle/.qa-hub/`, Korean). Use it to try the whole flow before pointing qa-hub at a real project.
The answer key is [`huddle-answers.md`](huddle-answers.md) — keep it outside the project folder the sub-sessions read.

## Run it

1. Copy `huddle/` somewhere outside this repository (so sub-sessions cannot read the answer key) and `cd` into it.
2. Follow [`guide/02-infra.md`](../guide/02-infra.md) for this instance (`qa-hub infra commands` prints the steps;
   `--assets` is the quickest: no Pages repo). Set `hub.apiBase`.
3. `qa-hub publish`, `qa-hub doctor`.
4. `npm run dev` (Huddle on http://localhost:4000), `qa-hub serve` (background), and as supervisor `qa-hub watch --once` (background).
5. Play testers with the hub, or without a browser:
   ```bash
   node <harness>/scripts/tester-sim.js --api <apiBase> --code <accessCode> --name Kim --client sim-kim-0001 "TC-04 ..."
   ```

## What to expect (verified 2026-11-28; v0.1.2 on a real Cloudflare deploy with both runners 2026-11-29)

| Try | Expected |
|---|---|
| A vague report ("booking does not work") | follow-up questions |
| TC-04 back-to-back booking rejected | ticket, agent analysis points to `time.js` `overlaps` |
| The same bug from another tester, worded differently | comment on the existing ticket, ticket ID given |
| A screenshot of the timeline pasted with no text | the 9-hour shift is recognized from the image, ticket with the image |
| "All my bookings are gone" | answered from `knowledge/faq.md` (in-memory server restarted), no ticket |
| "Weekend bookings are possible" (not in the spec) | `QUESTION` event → `qa-hub answer … --decision undecided` → `needs-spec` ticket, tester told |
| `qa-hub ticket <KEY> fix-ready` | the reporter is asked to re-check; "it works now" → `verified` |
| Both runners | `subsession.runner: "claude"` (haiku) and `"codex"` (`effort: "low"`) |
