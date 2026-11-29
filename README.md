# qa-hub

> **Your coding agent runs human QA.** Testers say what they saw, agents write the tickets, and the agent that built the project supervises.

[한국어](README.ko.md)

You built something with Claude Code or Codex, and now real people need to test it. qa-hub is a harness your agent
reads and follows. It adds a QA hub next to your existing service without changing the service:
testers follow cases and report in plain words or screenshots, a sub-session per tester finds the cause in your code
and files the ticket, and your agent answers what the spec doesn't cover.

<p align="center"><img src="docs/assets/flow.svg" alt="The qa-hub loop in six steps: set up, report, analyze, ticket, question, re-check" width="960"></p>

## How it works with an existing service

The example is [Huddle](examples/), a small meeting-room booking app with planted bugs. Nothing in qa-hub is specific to it.

1. **Set up.** In your project, you ask your agent: *"Read qa-hub's AGENTS.md and set up QA for this project."*
   It reads the code and writes `.qa-hub/`: the spec (expected behavior), test cases, a guide for testers and a
   knowledge base (FAQ, glossary, known limits). It creates the Cloudflare resources and publishes the hub.
   You do the logins and approve what gets created. Your service's code stays as it is.
2. **Report.** A tester opens the hub next to the app under test, follows case TC-03 and writes:
   *"I booked room B for 14:00–15:00 but it shows 05:00–06:00"*, with a screenshot attached. No form to fill in.
3. **Analyze.** `qa-hub serve` on your PC hands the message to that tester's own sub-session (`claude -p` or
   `codex exec`). It searches the knowledge base and open tickets first, then reads the code:
   `formatTimeRange` in `packages/shared/src/time.js` uses `getUTCHours()`.
4. **Ticket.** If the report is vague, it asks back first. Otherwise it files **QA-3** with steps, cause, severity and the
   reporter's name (GitHub Issues or the hub's own board). When another tester says *"mine shows 1:00 instead of 10:00"*,
   it is added to QA-3 as another case, not filed as a new ticket.
5. **Question.** *"How do I book a weekly meeting?"* is not in the spec. Instead of guessing, the sub-session asks your
   agent (the supervisor), which decides or asks you. The answer ("out of scope for v0.3") goes into
   `knowledge/decisions.md`, so the next tester who asks gets it right away.
6. **Re-check.** You fix it and merge a commit with *"fixes QA-3"*. qa-hub notices and asks the reporter to re-check
   (or waits for `qa-hub deployed` if fixes go live later). The reporter marks it verified, or it is reopened.

## What's in it

| | |
|---|---|
| **Tester hub** | guide, current case with steps and expected results, pass / fail / blocked, team progress, spec, chat with screenshots (paste or drop) |
| **Developer view** | tickets, open questions, testers online, sub-session usage and cost, personal access codes |
| **Sub-sessions** | one per tester, read-only tools plus the qa tools (`search_knowledge`, `search_tickets`, `create_ticket`, `comment_ticket`, `ask_supervisor`, …). The reporter's name comes from the connection, never from the model |
| **Knowledge base** | `.qa-hub/knowledge/` + spec + cases, local BM25 search with Korean bigrams and synonyms (`aliases.yml`). Decisions are appended; questions answered from the code become FAQ candidates (`knowledge gaps`, `knowledge promote`) |
| **Supervisor** | your agent gets questions and events through `qa-hub watch` or the `qa-hub mcp supervisor` MCP server |
| **Re-check** | `reverify.on`: `merge` (default), `deploy` or `off` |
| **Operations** | per-turn log (`state/turns.jsonl`), `qa-hub usage`, a daily budget (`subsession.budget`), alerts for failed or slow turns |
| **Access** | a shared code or personal codes per tester (`qa-hub invite`, stored as SHA-256, revocable at once), `hub.sharedCode: false`, CSP and frame blocking, image retention (`hub.imageRetentionDays`) |

```
 testers ── hub (guide · cases · progress · chat · screenshots) ── developer view
              │ HTTPS / WebSocket
              ▼
   Cloudflare Worker ── D1 (content, progress, chat, questions, tickets) · KV (images) · Durable Object (relay)
              ▲ one outbound WebSocket — no inbound ports
              │
   developer's PC: qa-hub serve
      ├─ sub-session per tester: claude -p | codex exec   (read-only + knowledge search + ticket tools)
      ├─ knowledge base: .qa-hub/knowledge/ + spec + cases (local BM25, decisions appended automatically)
      ├─ question box  ──events──▶  your agent (supervisor): qa-hub watch / answer
      ├─ fix watch: "fixes QA-3" in a merged commit → ask the reporter to re-check
      └─ tracker: GitHub Issues | builtin
```

## Use it

Tell your agent, in your project:

> Read https://github.com/hunydev/qa-hub/blob/main/AGENTS.md and set up QA for this project.

It clones the harness, asks you a few questions and walks through [`guide/`](guide/):
diagnose → infra → content → open → supervise → observe → re-verify → close.

Claude Code users can also install it as a plugin: `/plugin marketplace add hunydev/qa-hub` → `/plugin install qa-hub`.

### Commands you will see

```bash
qa-hub init --language ko --tracker github --runner claude   # create .qa-hub/ in your project
qa-hub doctor                  # tools, logins, config, content, Worker, tracker
qa-hub publish                 # upload guide, spec, cases to the hub
qa-hub serve                   # keep running while QA is open
qa-hub watch                   # events for the supervisor, one line each
qa-hub answer q-m4x2a1 --decision intended --note "out of scope for v0.3"
qa-hub invite "Minji Kim"      # personal access code, shown once
qa-hub usage                   # turns, time, cost, failures per day and tester
qa-hub report                  # end-of-QA report
```

`qa-hub help` lists everything.

## Supported agents

| | Supervisor | Sub-session runner |
|---|---|---|
| Claude Code (desktop, CLI) | ✅ woken by background `qa-hub watch` | ✅ `claude -p` |
| Codex (CLI) | ✅ wait-loop or manual (not woken by background work; see sandbox notes) | ✅ `codex exec` |
| ChatGPT desktop (Codex) | expected to work like Codex, not verified | uses the Codex CLI |

Supervisor and sub-sessions can be different agents. Each runs on the operator's own login (subscription or API key);
qa-hub never provides or proxies a login. Sub-sessions handle other people's requests with your account, so check your
plan's terms and limits.

## How well it works

Measured on Huddle with real models ([`evals/`](evals/README.md)):

- **Quality** (`npm run eval`): 21 scripted scenarios (8 planted bugs, duplicates, FAQ answers, not-bugs, spec gaps,
  a vague report, a prompt injection). Claude Haiku 21/21 with the cause found for all 8 bugs, median turn 11 s,
  about $0.09 per run. Codex (effort low) 21/21.
- **Load** (`npm run load`): 20 testers sending at once with no failures. The harness adds about 1 s per turn; the rest is the model.

## Requirements

Node 22+, a Cloudflare account (free plan is fine), `claude` or `codex` CLI, `gh` for GitHub features.
Windows ARM64: run wrangler in WSL.

## Repository

| Path | |
|---|---|
| [`AGENTS.md`](AGENTS.md), [`guide/`](guide/) | instructions for the agent, phase by phase |
| `runtime/` | `qa-hub` CLI and local runtime (`serve`, runners, trackers, MCP servers, fix watch) |
| `worker/` | Cloudflare Worker (API, relay) + D1 schema |
| `hub/` | static hub app (tester + developer views, en/ko) |
| `templates/instance/` | what `qa-hub init` creates in your project (`.qa-hub/`) |
| [`examples/`](examples/) | Huddle, a small project with planted bugs, for a full rehearsal |
| [`evals/`](evals/README.md) | quality and load results, scenarios |
| `scripts/`, `test/` | checks, unit tests, e2e (fake model), eval and load runners |
| [`docs/`](docs/design.md) | design (Korean), `assets/` diagrams |

Contributing: `npm run check`, `npm test` and `npm run e2e` run in CI on every PR. See [CLAUDE.md](CLAUDE.md).

Status: v0.1.10, early. MIT license.
