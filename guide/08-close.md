# 8. Close

1. **Report**: `qa-hub report` writes `.qa-hub/qa-report.md` (summary, case matrix, tickets, supervisor decisions, open questions).
   Review it with the developer; commit it if they want a record.
2. **Close access**: `qa-hub infra secrets --rotate` + `wrangler secret bulk …` (old codes stop working), or delete the Worker.
3. **Stop** `qa-hub serve` and your watcher.
4. **Clean up** — ask the developer what to keep:

| Resource | Remove with |
|---|---|
| Worker | `wrangler delete --config .qa-hub/state/worker/wrangler.jsonc` |
| D1 (progress, chats, tickets of the builtin tracker) | `wrangler d1 delete <name>` — export tickets first |
| KV (captures, linked from tickets) | `wrangler kv namespace delete --namespace-id <id>` — breaks images in tickets |
| Pages repo | `gh repo delete OWNER/<repo>` |
| Local state | `.qa-hub/state/` |

Keep `.qa-hub/` (config, spec, cases, guide) in the project for the next round — update the version, content, `publish`.
