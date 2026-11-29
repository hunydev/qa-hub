# qa-hub

> **Your coding agent runs human QA.** Testers talk, agents write the tickets, and the agent that built the project supervises.

You built something with Claude Code or Codex. Now real people need to test it.
qa-hub is a harness your agent reads and follows to:

1. **Set up a hub** for testers — a guide, test cases to tick off, team progress, and a chat (Cloudflare Worker + GitHub Pages or Worker-hosted).
2. **Write the test content** from the code it knows — the spec (expected behavior), areas, test cases.
3. **Run a sub-session per tester** — a lightweight agent that reads the code and the spec, asks follow-up questions,
   searches a local knowledge base (spec, FAQ, known issues, code map, past decisions, synonyms) first, looks at screenshots
   testers paste or attach, merges duplicates, and files tickets (GitHub Issues or the hub's own board).
4. **Supervise** — questions the spec and past decisions cannot answer come back to your agent while you keep working;
   it decides or asks you, and the decision is added to the knowledge base. Questions sub-sessions had to answer
   from the code are collected as FAQ candidates.
5. **Close the loop** — mark a fix ready, the reporter re-checks, the ticket is verified or reopened.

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
      └─ tracker: GitHub Issues | builtin
```

## Use it

Tell your agent, in your project:

> Read https://github.com/hunydev/qa-hub/blob/main/AGENTS.md and set up QA for this project.

It clones the harness, asks you a few questions, and walks through [`guide/`](guide/). You do the logins
(Cloudflare, GitHub, the agent CLI) and approve what gets created.

Claude Code users can also install it as a plugin: `/plugin marketplace add hunydev/qa-hub` → `/plugin install qa-hub`.

## Supported agents

| | Supervisor | Sub-session runner |
|---|---|---|
| Claude Code (desktop, CLI) | ✅ woken by background `qa-hub watch` | ✅ `claude -p` |
| Codex (CLI) | ✅ wait-loop or manual (not woken by background work; see sandbox notes) | ✅ `codex exec` |
| ChatGPT desktop (Codex) | expected to work like Codex, not verified | uses the Codex CLI |

Supervisor and sub-sessions can be different agents. Each runs on the operator's own login (subscription or API key);
qa-hub never provides or proxies a login. Sub-sessions handle other people's requests with your account — check your plan's terms and limits.

## Requirements

Node 22+, a Cloudflare account (free plan is fine), `claude` or `codex` CLI, `gh` for GitHub features.
Windows ARM64: run wrangler in WSL.

## Repository

| Path | |
|---|---|
| [`AGENTS.md`](AGENTS.md), [`guide/`](guide/) | instructions for the agent, phase by phase |
| `runtime/` | `qa-hub` CLI and local runtime (`serve`, runners, trackers, MCP servers) |
| `worker/` | Cloudflare Worker + D1 schema |
| `hub/` | static hub app (tester + developer views, en/ko) |
| `templates/instance/` | what `qa-hub init` creates in your project (`.qa-hub/`) |
| [`examples/`](examples/) | Huddle — a small project with planted bugs, for a full rehearsal |
| [`docs/design.md`](docs/design.md) | design (Korean) |

Status: v0.1, early. See [README.ko.md](README.ko.md) for Korean.
