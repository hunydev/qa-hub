# 1. Diagnose

Goal: know your environment, create the instance (`<project>/.qa-hub/`), and choose options.

## 1.1 Get the harness

If you do not have it yet, clone it next to (not inside) the project and install:
```bash
git clone https://github.com/hunydev/qa-hub ~/qa-hub   # any location
cd ~/qa-hub && npm install --omit=dev
```
`npm link` makes `qa-hub` available everywhere; otherwise use `node ~/qa-hub/runtime/cli.js`.

## 1.2 Check tools

| Tool | Needed for | Check |
|---|---|---|
| Node 22+ | runtime | `node -v` |
| `claude` or `codex` CLI, logged in | sub-sessions (headless) | `claude auth status` / `codex login status` |
| wrangler | deploying the Worker | `npx wrangler --version` (Windows ARM64: use WSL, see 02) |
| `gh`, logged in | GitHub tracker and/or GitHub Pages | `gh auth status` |
| git | GitHub Pages hub | `git --version` |

Even if you (the supervisor) run in a desktop app, the sub-sessions need a CLI on PATH (or `subsession.command` set to its full path).

## 1.3 Identify yourself

State which agent you are and test what you can do:

| Capability | Why it matters | How to tell |
|---|---|---|
| **Wake on background completion** — you get re-invoked when a background process you started ends or prints | supervisor wake mode | Claude Code: yes. Codex 0.169: no. If unsure: start a background command that sleeps 30 s then prints, end your turn, see if you react |
| MCP tools | optional supervisor MCP | — |
| Headless CLI with session resume | sub-session runner | `claude -p --resume` / `codex exec resume` |

## 1.4 Ask the developer (only what you cannot infer)

1. What should testers test? (version, where it runs, accounts, how they reach it — VPN, internal network)
2. Who are the testers, how many, which language? (`language`: `ko`, `en`, …)
3. Tickets: **GitHub Issues** of this repo (`tracker.type: github`) or the **hub's own board** (`builtin`, export later)?
4. Hub site: **GitHub Pages** (a small public repo is created for the hub app; the content stays behind the access code) or **served by the Worker** (no extra repo)?
5. Sub-session runner: `claude` (default model `haiku`) or `codex` (set a light model / `effort: "low"`)?

## 1.5 Create the instance

```bash
cd <project>
qa-hub init --name "<Service>" --language ko --timezone Asia/Seoul --tracker github --repo owner/name --runner claude --agent claude-code
```
This creates `.qa-hub/` with `qa-hub.config.json`, `spec.md`, `cases.yml`, `guide.md`, `knowledge/` (faq, known issues, code map), `.gitignore`.
Fill `service`, `target`, `areas` now; content comes in phase 3.

Config reference:

| Key | Meaning |
|---|---|
| `language` | language of the hub and of sub-session replies |
| `timezone` | IANA zone for every time people read (hub, logs, decisions, reports), e.g. `Asia/Seoul`. `init` writes this machine's zone (`--timezone` to override). Stored times stay UTC |
| `service.name/version/description` | shown on the hub |
| `target.url/notes` | where and how testers test |
| `content.spec/cases/guide` | files in `.qa-hub/` |
| `content.context` | project docs the sub-session should read first (paths from the project root) |
| `areas[]` | `{label, name, features}` — ticket areas (5–8, include an "Other") |
| `tracker` | `{type: "github", repo}` or `{type: "builtin"}` |
| `hub.apiBase` | Worker URL (phase 2) |
| `hub.sharedCode` | `true` (default): the shared access code works. `false`: only personal codes (`qa-hub invite <name>`) — publish after changing |
| `hub.imageRetentionDays` | images testers attach are deleted after this many days (default 90, `0` keeps them) |
| `hub.theme.accent` | optional accent color for the hub (any CSS color, e.g. your brand color). Nothing else to design |
| `supervisor.wake` | `background` · `wait-loop` · `manual` (see 05) |
| `supervisor.batch` | `immediate` or a window like `"15m"` |
| `supervisor.expireAfter` | unanswered questions become `undecided` after this (`"4h"`) |
| `supervisor.slowTurn` | a sub-session reply slower than this raises a `SLOW REPLY` event (`"2m"`) |
| `subsession` | `{runner, command?, model, effort, maxConcurrent, budget?}` |
| `subsession.maxConcurrent` | sub-session turns running at once; each takes ~350 MB. `init` sets it from the PC's RAM (2–6), `doctor` checks free memory. 3 slots answer 20 testers sending at the same moment within about a minute (Claude haiku) |
| `reverify` | `{on: "merge"\|"deploy"\|"off", interval: "1m", branch?}` — re-check requests when a fix is detected (commit `fixes QA-3` / GitHub issue closed); `branch` limits the commit watch to the branch the test target is built from; see 07 |
| `subsession.budget` | daily limits: `{dailyUsd, perTesterDailyUsd, perTesterDailyTurns}` (USD limits apply to Claude, which reports cost; turns apply to both). `init` sets `perTesterDailyTurns: 200` so one tester (or a leaked code) cannot run up your plan; set a `dailyUsd` too if you use an API key. Over a limit, the tester is told and the supervisor gets one `BUDGET REACHED` event per day. Edits apply without restarting `serve` |
| `subsession.turnTimeout` | a sub-session turn that runs longer is stopped and the tester gets "something went wrong" (default `"10m"`), so a hung CLI cannot hold a slot forever |

Next: [02-infra.md](02-infra.md)
