# Notes for Codex (ChatGPT desktop and Codex CLI)

## As the supervisor
- Codex (CLI 0.169) does **not** re-invoke the session when a background process ends. Use wake mode **`wait-loop`**:
  in a dedicated supervisor session run `qa-hub watch --once --timeout 10m`, handle what it prints, repeat.
  Or `manual`: the developer says "check QA" and you run `qa-hub questions` / `qa-hub status`.
- **Sandbox access** (verified 2026-11-28): the `qa-hub` commands talk to `qa-hub serve` on 127.0.0.1 and the harness lives
  outside the project, so start the supervisor session with
  `codex -s workspace-write --add-dir <harness> -c sandbox_workspace_write.network_access=true`.
  Without `--add-dir`, node cannot load the harness ("Cannot find module").
- On Windows, if node fails with `EPERM: operation not permitted, lstat …` inside the sandbox, run it as
  `node --preserve-symlinks --preserve-symlinks-main <harness>/runtime/cli.js …` (the sandbox denies reading some parent folders).
- Tested: a Codex supervisor received a question with `watch --once`, judged it against `spec.md` and answered with
  `qa-hub answer` in ~35 s (`model_reasoning_effort="low"`).
- Supervisor MCP (alternative to shell commands), in `~/.codex/config.toml`:
  ```toml
  [mcp_servers.qa-hub]
  command = "node"
  args = ["<harness>/runtime/cli.js", "mcp", "supervisor", "--instance", "<project>/.qa-hub"]
  tool_timeout_sec = 900
  ```
  Then loop on `qa_wait_for_event`, answer with `qa_answer`.
- The ChatGPT desktop app has not been verified yet; the same modes should apply.

## As the sub-session runner (`subsession.runner: "codex"`)
- Runs `codex exec --json` / `codex exec resume <thread>` with `sandbox_mode="read-only"`, the qa MCP server injected via
  `-c mcp_servers.qa.*`, and per-tool `approval_mode="approve"` (without it MCP calls are blocked in exec mode).
- Instructions are sent as the first message of a new session (command lines are length-limited on Windows);
  `developer_instructions` carries a short reminder.
- The read-only sandbox does not limit which files it can read. `serve` scrubs the instance's secret values from every
  reply and ticket, but other secrets in the project folder (`.env` files and the like) are readable: keep them out of the
  project folder, or use the Claude runner, which denies them.
- A resumed session keeps the instructions it started with; spec changes reach new sessions (and every Claude turn).
- Set a light configuration: `"effort": "low"` and, if available, a smaller `model`. The default (high reasoning) is slow and token-heavy.
- The read-only sandbox blocks writes but **not reads outside the project** — keep secrets out of the project folder.
- Windows: the sandbox may fail to start shell commands in some folders (e.g. under `AppData`); Codex then falls back to its built-in tools.
- Auth: `codex login status`. Typical reply time with `effort: low`: 12–45 s.
