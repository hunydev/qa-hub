# 7. Re-verification

A ticket is not done when the developer says so — it is done when a tester confirms it.

```bash
qa-hub ticket <KEY> fix-ready --note "what changed / which build"
```
- The ticket gets `fix-ready` (GitHub: `qa:fix-ready` label).
- The reporter's sub-session is resumed: it tells the tester what was fixed and asks them to retry the steps.
  The hub shows "please re-check" on their report.
- When the tester answers, the sub-session records it: **fixed → `verified`** (closed) or **still failing → `reopened`**.
- You get a `RE-VERIFIED` event.

Only mark `fix-ready` after the fix is deployed to `target.url`. If the reporter is gone, ask another tester in chat
or verify yourself and `qa-hub ticket <KEY> closed`.

v0.1 is manual on purpose; automatic re-verify after deployments is planned.
