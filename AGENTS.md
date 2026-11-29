# qa-hub — instructions for coding agents

You are a coding agent (Claude Code, Codex, …) working with a developer on their project.
The developer asked you to use **qa-hub** to hand the project to human testers.
This file tells you what qa-hub is and how to run it. Follow the guides in order.

## What qa-hub does

- Testers open a **hub** (web page): a guide, test cases to tick off, and a chat.
- Each tester talks to a **sub-session**: a lightweight agent that reads the project's code and spec,
  asks follow-up questions, merges duplicates and files tickets (GitHub Issues or the hub's own board).
- **You are the supervisor.** Sub-sessions send you questions the spec cannot answer.
  You decide (or ask the developer), and they continue with the tester.
- Everything runs from the developer's PC (`qa-hub serve`) plus a small Cloudflare Worker. No servers to maintain.

## The phases

| # | Guide | You do | The human does |
|---|---|---|---|
| 1 | [guide/01-diagnose.md](guide/01-diagnose.md) | check tools, identify yourself, pick options | answer a few questions |
| 2 | [guide/02-infra.md](guide/02-infra.md) | Cloudflare Worker, hub site, tracker | log in (wrangler, gh), approve resource creation |
| 3 | [guide/03-content.md](guide/03-content.md) | write spec, cases, tester guide, knowledge base (FAQ, known issues, code map) from the code | review |
| 4 | [guide/04-open.md](guide/04-open.md) | start the runtime, start supervising, draft the announcement | send the announcement |
| 5 | [guide/05-supervise.md](guide/05-supervise.md) | answer sub-session questions while you keep working | decide when you ask |
| 6 | [guide/06-observe.md](guide/06-observe.md) | report status, triage tickets, fix bugs | prioritize |
| 7 | [guide/07-reverify.md](guide/07-reverify.md) | mark fixes, testers re-check | — |
| 8 | [guide/08-close.md](guide/08-close.md) | report, close access, clean up | decide what to keep |

Agent-specific notes: [guide/agents/claude-code.md](guide/agents/claude-code.md) · [guide/agents/codex.md](guide/agents/codex.md)

## Rules

- **The human logs in.** `wrangler login`, `gh auth login`, `claude auth login`, `codex login`: start the command, pass the URL on, wait.
  Never type passwords or approve trust / permission dialogs on the human's behalf.
- **Ask before creating anything outside the project**: Cloudflare resources, GitHub repos, labels, Pages sites. Say what and where.
- **Never commit secrets.** They live in the instance's local state folder, outside the project (`qa-hub status` prints where). Do not paste them into chat logs unless the developer asks for the access code to share.
- **Do not invent the spec.** Derive it from code and docs; ask the developer about anything you cannot confirm.
- Run `qa-hub doctor` whenever something looks off. Each ❌ comes with a fix.

## Running the CLI

```bash
npm install --omit=dev          # once, in this harness directory (dev tools are only for working on qa-hub)
node <harness>/runtime/cli.js <command>     # or: npm link → qa-hub <command>
```
Run commands from the project root (the folder that contains `.qa-hub/`) or pass `--instance <project>/.qa-hub`.
`qa-hub help` lists every command.
