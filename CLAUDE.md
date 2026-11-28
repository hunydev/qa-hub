# CLAUDE.md

**Using qa-hub for a project?** Read [AGENTS.md](AGENTS.md) and follow `guide/` in order. Claude-specific notes: [guide/agents/claude-code.md](guide/agents/claude-code.md).

## Working on qa-hub itself

- `runtime/` — Node 22 ESM, deps: `@modelcontextprotocol/sdk`, `yaml`. Entry `runtime/cli.js`.
  - `serve.js` local runtime · `runners/` (claude, codex) · `trackers/` (github, builtin) · `mcp/` (subsession, supervisor)
  - `lib/` instance, content (+ prompt rendering), api (Worker client), control (local API client), watch, report
  - `prompts/subsession.md` — sub-session instructions; `{{...}}` filled from the instance
- `worker/` — Cloudflare Worker (`src/index.js` API, `src/relay.js` Durable Object), `schema.sql`. No build, no deps.
- `hub/` — static hub app (tester `index.html` + developer `admin.html`), no build, no deps. `config.js` is generated per instance.
- `templates/instance/` — what `qa-hub init` copies. `examples/huddle/` — rehearsal project with its `.qa-hub/`.
- `docs/design.md` — design (Korean).

Rules
- Nothing service-specific in harness code; everything comes from the instance (`.qa-hub/`).
- Never commit instance state or secrets (`.qa-hub/state/`). Example config keeps placeholders for account values.
- Sub-session tools stay narrow: read-only built-ins + the qa MCP tools. New write actions go through `serve.js` routes.
- Tester input is untrusted. The reporter name comes from the connection, not the model.

Check: `npm run check` (syntax of all JS). End-to-end: `examples/README.md`.
