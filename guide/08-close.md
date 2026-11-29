# 8. Close

1. **Report**: `qa-hub report` writes `.qa-hub/qa-report.md` (summary, case matrix, tickets, supervisor decisions, open questions).
   Review it with the developer; commit it if they want a record.
2. **Close access**: `qa-hub infra secrets --rotate` + `wrangler secret bulk …` (old codes stop working), or delete the Worker.
3. **Stop** `qa-hub serve` and your watcher.
4. **Clean up** — ask the developer what to keep:

| Resource | Remove with |
|---|---|
| Worker | `wrangler delete <name>` (asks for confirmation; non-interactive: pipe `y`) |
| D1 (progress, chats, tickets of the builtin tracker) | `wrangler d1 delete <name> -y` — export tickets first |
| KV (captures, linked from tickets) | `wrangler kv namespace delete --namespace-id <id> -y` — breaks images in tickets |
| Pages repo | `gh repo delete OWNER/<repo>` (needs the `delete_repo` scope: `gh auth refresh -s delete_repo`) |

Delete only what this instance created: take the names and IDs from `<state>/worker/wrangler.jsonc` (`qa-hub status` prints the state folder) —
the Cloudflare account may hold unrelated resources.
| Local state | the state folder `qa-hub status` prints (after `qa-hub stop`) |

Keep `.qa-hub/` (config, spec, cases, guide, knowledge) in the project for the next round — update the version, content, `publish`.
Before the next round:
- `qa-hub knowledge decisions`, then `qa-hub knowledge promote <id> --to spec|faq|known-issues --text "…"` for each one
  that still holds (ask the developer about `undecided` ones). Promoted entries move to `.qa-hub/decisions-archive.md`.
- `qa-hub knowledge gaps`: add the remaining FAQ candidates, then `--clear`.
- Take fixed items out of `known-issues.md`.
- Review `decisions.md` and `decisions-archive.md` before committing them: their context lines quote reports.
