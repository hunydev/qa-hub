# Notes for Codex (ChatGPT desktop and Codex CLI)

## As the supervisor
- Codex (CLI 0.169) does **not** re-invoke the session when a background process ends. Use wake mode **`wait-loop`**:
  in a dedicated supervisor session run `qa-hub watch --once --timeout 10m`, handle what it prints, repeat.
  Or `manual`: the developer says "check QA" and you run `qa-hub questions` / `qa-hub status`.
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
- Set a light configuration: `"effort": "low"` and, if available, a smaller `model`. The default (high reasoning) is slow and token-heavy.
- The read-only sandbox blocks writes but **not reads outside the project** — keep secrets out of the project folder.
- Windows: the sandbox may fail to start shell commands in some folders (e.g. under `AppData`); Codex then falls back to its built-in tools.
- Auth: `codex login status`. Typical reply time with `effort: low`: 12–45 s.
