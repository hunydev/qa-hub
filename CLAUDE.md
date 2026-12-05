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
- `site/` — the project site (en at `/`, ko at `/ko/`), static, deployed to GitHub Pages by `.github/workflows/pages.yml`
  on a push to main. Keep its claims in step with the README (numbers from `evals/README.md`).

Rules
- Nothing service-specific in harness code; everything comes from the instance (`.qa-hub/`).
- Never commit instance state or secrets. State lives outside the project (`runtime/lib/instance.js` `stateDirFor`; an old
  `.qa-hub/state/` is moved there once). Example config keeps placeholders for account values.
- Sub-session tools stay narrow: read-only built-ins + the qa MCP tools. New write actions go through `serve.js` routes.
- Tester input is untrusted. The reporter name comes from the connection, not the model.

Checks (CI runs these on every PR, on Ubuntu and Windows — `.github/workflows/ci.yml`)
- `npm run check` — syntax of all JS
- `npm run lint` — ESLint (`eslint.config.js`; dev dependency only, users install with `--omit=dev`)
- `npm test` — unit tests (`test/unit/`, node:test, no deps): knowledge search, ticket format, content, MCP tool arguments and tester identity, version sync
- `npm run e2e -- --wrangler wrangler` — local Worker (`wrangler dev`) + `qa-hub serve` + testers over WebSocket + supervisor CLI.
  The model is replaced by `test/fixtures/fake-claude.js` (keyword-driven MCP calls), so no API key. Needs wrangler 4 (CI pins the version);
  on Windows ARM64 run it in WSL. ~2 min. Shared stack setup: `scripts/lib/stack.js`.
- Bump the version in `package.json`, `.claude-plugin/plugin.json`, both MCP servers and the Worker health route together (a test checks).
- `npm run eval -- --runner claude|codex` — real sub-session models on scripted Huddle testers, scored (planted bugs,
  cause, duplicates, needless tickets/questions, time, cost). Run it after changing the prompt, tools, search or runner
  settings, and add a row to `evals/README.md`. Costs model usage; not in CI.
- `npm run load -- --testers 10,20 --concurrent 3,6 [--runner claude]` — N testers at once: waits, failures, memory
  (results in `evals/README.md`; capacity defaults in `runtime/lib/capacity.js`).
- Manual rehearsal with Huddle: `examples/README.md`.
