# 2. Infrastructure

Goal: a deployed Worker (API + relay + storage), a hub site testers can open, and a ready tracker.
Ask the developer before creating each external resource.

## 2.1 wrangler

```bash
npx wrangler --version
npx wrangler login        # opens a browser; with --browser=false it prints a URL — pass it to the human
```
**Windows ARM64:** wrangler's runtime has no Windows ARM64 build. Use WSL (Ubuntu): install Node 22 with nvm,
`npm i -g wrangler@4`, and run wrangler there with `/mnt/c/...` paths. Run multi-step commands from a script file —
passing `$variables` through `wsl -- bash -lc '…'` from PowerShell breaks quoting.
The OAuth callback (`localhost:8976`) reaches WSL from the Windows browser. If it does not, ask the human for the
callback URL and `curl` it inside WSL.

## 2.2 Worker, database, storage

`qa-hub infra commands` prints the exact sequence for this instance. In short:

```bash
wrangler d1 create qa-hub-<name>                     # → database_id
wrangler kv namespace create qa-hub-<name>-shots     # → id
qa-hub infra config --d1 <database_id> --kv <id> [--origins https://OWNER.github.io] [--assets]
qa-hub infra secrets                                 # access code, admin code, daemon token → <state>/secrets.json
                                                     # (made before 0.1.10? add --rotate: older codes were short)
wrangler d1 execute qa-hub-<name> --remote --file <harness>/worker/schema.sql --config <state>/worker/wrangler.jsonc
qa-hub hub build                                     # only with --assets (hub served by the Worker)
wrangler deploy --config <state>/worker/wrangler.jsonc
wrangler secret bulk <state>/worker/secrets.json --config <state>/worker/wrangler.jsonc
```
`<state>` is the instance's local state folder, outside the project so sub-sessions cannot read the secrets in it:
`%LOCALAPPDATA%\qa-hub\<project>-<id>` on Windows, `~/Library/Application Support/qa-hub/…` on macOS,
`~/.local/state/qa-hub/…` on Linux. `qa-hub status` prints it, and `qa-hub infra commands` prints the lines above with it filled in.
Then set `hub.apiBase` in `qa-hub.config.json` to the printed `https://qa-hub-<name>.<subdomain>.workers.dev`.

- `--assets` serves the hub from the Worker itself (one URL, no Pages repo). Without it, publish the hub with Pages (2.3).
- `--origins` must list the hub site origin (scheme + host, no path, no trailing slash) for CORS.
- Secrets are compared after trimming, so a trailing newline does not break them — but prefer `secret bulk` anyway.

## 2.3 Hub site on GitHub Pages (skip with --assets)

`--repo` here is a **new, separate repository** for the hub site (for example `<owner>/<project>-qa-hub`), never the
project repository: `hub pages` replaces that repo's `main` branch. It refuses an existing repo that it did not create
unless you pass `--force`.

```bash
qa-hub hub pages --repo OWNER/<service>-qa-hub     # creates the repo if needed (public by default), pushes, enables Pages
```
The hub app contains no project content — guide, spec and cases are loaded from the Worker behind the access code.
After the first publish, make sure the Pages origin is in `--origins` and redeploy the Worker.
If the first Pages deployment fails (Pages enabled after the push), run `gh workflow run pages.yml --repo OWNER/<repo>`.
GitHub Enterprise users can use `--private` and Pages access control.

## 2.4 Tracker

- **builtin**: nothing to do. Tickets live in the hub; `qa-hub export` writes CSV/Markdown.
- **github**: `qa-hub tracker setup --dry-run`, show the developer, then `qa-hub tracker setup`.
  It creates labels (`qa`, `qa:agent`, `qa:fix-ready`, `qa:verified`, `needs-spec`, `severity:*`, your `area:*`) and
  `.github/ISSUE_TEMPLATE/qa-report.yml` in the project — commit the template. `gh` must have `repo` scope.
  Tickets are mirrored to the hub so testers without GitHub accounts can follow them.

## 2.5 Check

```bash
qa-hub doctor
```
Everything except "content" should be ✅ now.

Next: [03-content.md](03-content.md)
