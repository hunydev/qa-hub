# 7. Re-verification

A ticket is not done when the developer says so — it is done when a tester confirms it.

## Automatic: the fix is detected (`reverify`, on by default)

`qa-hub serve` watches for fixes and asks the reporter to re-check — no command needed:

| Tracker | What counts as a fix |
|---|---|
| builtin | a commit in the project repository whose message says `fixes QA-3` (also `fix`, `fixed`, `closes`, `resolves`, …; several keys: `fixes QA-3, QA-4`). A plain mention (`see QA-3`) is not a fix |
| github | a `qa` issue closed as **completed** — e.g. by a merged PR with `Fixes #12`, or closed by hand. Closed as "not planned" is ignored |

Then the ticket gets `fix-ready` (GitHub: `qa:fix-ready`; the issue may stay closed), the reporter's sub-session tells
the tester what was fixed and asks them to retry, and you get a `FIX DETECTED` event. Only open/reopened tickets are
asked; old commits from before `serve` started are not.

**When is the fix on the test target?** `config.reverify.on`:

| Value | Use when | What happens |
|---|---|---|
| `merge` (default) | the target follows the code: dev server on this PC, staging deployed on every merge | the reporter is asked right away |
| `deploy` | deploys happen later or by hand | fixes are held (`qa-hub fixes` lists them) until you run `qa-hub deployed --note "build 42"` after the deploy |
| `off` | you prefer the manual command below | nothing is watched |

`reverify.interval` (default `"1m"`) is how often it looks. `reverify.branch` (default: whatever is checked out)
names the branch the test target is built from, so a `fixes QA-3` commit on a feature branch does not ask the tester
too early. The repository is the project root (`.qa-hub/..`);
commits must be in the local checkout (pull after merging on GitHub) — with the github tracker the issue state is used instead.

## Manual

```bash
qa-hub ticket <KEY> fix-ready --note "what changed / which build"
```
The developer page has the same button ("Fixed — ask to re-check").

## What happens next

- The tester's answer is recorded: **fixed → `verified`** (closed) or **still failing → `reopened`** (GitHub: reopened).
- You get a `RE-VERIFIED` event.
- If the reporter is gone, ask another tester in chat or verify yourself and `qa-hub ticket <KEY> closed`.
