# Notes for Claude Code (desktop app and CLI)

## As the supervisor
- Wake mode **`background`** works: run `qa-hub watch --once` with `run_in_background`. When it exits you are re-invoked
  with its output (`[qa-hub] QUESTION …`). Answer, then start it again. Tested with Claude Code 2.1.
- Alternatively use a monitor tool on `qa-hub watch` (one event per line) for a continuous stream.
- Keep `qa-hub serve` itself as a separate background process.
- The supervisor MCP is optional: `claude mcp add qa-hub -- node <harness>/runtime/cli.js mcp supervisor --instance <project>/.qa-hub`.

## As the sub-session runner (`subsession.runner: "claude"`)
- Runs `claude -p` with `--append-system-prompt-file`, `--resume`, `--strict-mcp-config`, an allow-list
  (`Read`, `Grep`, `Glob` limited to the project with `Read(./**)`-style rules, the qa tools) and `--permission-mode dontAsk`.
  Bash/Edit/Write/Web are blocked. Files outside the project are refused (a bare `Read` rule would allow the whole PC),
  except the folders of the images a tester attached. Read deny rules also cover the state folder's secrets and
  `control.json` by absolute path, and `.env*` / `.dev.vars` anywhere in the project.
- Auth: the CLI's login (`claude auth status`). The desktop app's own login does **not** log in the CLI — run `claude auth login`.
  If `claude` is not on PATH, set `subsession.command` to the full path of the CLI.
- `model: "haiku"` is fast and enough for intake; use `"sonnet"` for complex products.
- Typical reply time: 8–25 s.

## Plugin
This repository is also a Claude Code plugin (`.claude-plugin/`). With `/plugin marketplace add hunydev/qa-hub` and
`/plugin install qa-hub`, the `qa-hub` skill points you to `AGENTS.md`. You still need the cloned harness for the runtime.
