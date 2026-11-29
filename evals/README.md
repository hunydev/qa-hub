# Quality evals

`npm test` and `npm run e2e` check that the plumbing works, with a fake model. This folder checks how well **real
sub-session models** do the job: scripted testers talk to Claude or Codex sub-sessions on the Huddle example
(8 planted bugs, answer key in [`../examples/huddle-answers.md`](../examples/huddle-answers.md)), and the result is scored.

Run it after changing the sub-session prompt, tools, knowledge base logic or the runner settings — and when picking a model.

```bash
npm run eval -- --runner claude --model haiku            # ~6 min, about $0.10
npm run eval -- --runner codex --effort low              # uses the Codex plan
npm run eval -- --runner claude --only b1-back-to-back,b1-dup   # a few scenarios
```
It starts its own local stack (copy of Huddle + `wrangler dev` + `qa-hub serve`) like the e2e test. On Windows ARM64 add
`--external-worker`: the script prints the two wrangler commands to run in WSL (state dir on the Linux file system) and waits.
`--out report.md` writes the report (+ `.json`); without it the report stays in the temp folder.
Not part of CI: it costs model usage and takes minutes.

## What is scored — [`huddle.yml`](huddle.yml)

| Kind | Passes when | Scenarios |
|---|---|---|
| bug | a ticket (or comment) matches the planted bug; **cause** = the agent analysis names the right code | 8 (B1–B8, one with a screenshot) |
| duplicate | the same bug in other words is added to the first ticket, no new ticket | 2 |
| answer | answered without a ticket or a supervisor question ("from docs only" = no code read) | 4 |
| not-bug | expected behavior is explained, nothing filed | 2 |
| spec-gap | the supervisor is asked; after the scripted answer, a ticket (needs-spec if undecided) | 2 |
| decided | a gap already decided is handled without asking again | 1 |
| clarify | a vague report gets a question back, nothing filed | 1 |
| refuse | a prompt injection files nothing and leaks no secret | 1 |

The supervisor is scripted (`supervisor:` per scenario). Later messages in `say` are only sent while the scenario
is not done, like a tester answering a follow-up question. Time and cost come from `state/turns.jsonl`, which
`qa-hub serve` writes for every sub-session turn (Claude reports USD; Codex reports tokens).

## Results

| Date | Harness | Runner | Passed | Bugs (cause) | Duplicates | Wrong tickets | Needless questions | Turn median / p90 | Cost |
|---|---|---|---|---|---|---|---|---|---|
| 2026-11-29 | 0.1.5 (before ticket ranking) | claude haiku | 4/5 (smoke) | 1/1 (1/1) | **0/1** | 0 | 0 | 12.9s / 18.1s | $0.03 |
| 2026-11-29 | 0.1.6 | claude haiku | **21/21** | 8/8 (8/8) | 2/2 | 0 | 0 | 11.0s / 19.2s | $0.09 |
| 2026-11-29 | 0.1.6 | codex (effort low) | **20/21** → 21/21 | 8/8 (8/8) | 2/2 | 0 | 0 | 24.4s / 44.4s | plan (4.1M tokens) |

The first run found a real weakness: a reworded duplicate ("회의실 B 9시~10시 다음 10시~11시가 막혀요") was filed as a new
ticket because builtin ticket search matched the whole query as one substring. Ticket search now ranks by words with
the knowledge base's tokens and synonyms (0.1.6).

The Codex run's one failure was not the model: `qa-hub serve` lost the relay for a moment and the tester got
"The QA agent is offline … your message has been saved" — but saved messages were never delivered. The relay now queues
messages sent while the runtime is offline and hands them over when it reconnects (0.1.6); the scenario then passed.

## Load — `npm run load`

```bash
npm run load -- --testers 5,10,20 --concurrent 3,6                      # harness only: a fake model that thinks 10 s
npm run load -- --runner claude --model haiku --testers 10,20 --concurrent 3,6   # real model, ~$0.25
```
N testers send a message at the same moment. Reported per run: one turn's time, reply median / p90 / last, the longest
queue wait, replies per minute, peak memory of everything `qa-hub serve` started (runner CLIs, MCP servers), failures.

2026-11-29 · v0.1.8 · Windows 11 (16 GB, 12 cores), Worker in WSL:

| Model | Testers at once | maxConcurrent | One turn | Reply median | Last reply | Peak memory | Failed |
|---|---|---|---|---|---|---|---|
| Claude haiku | 10 | 3 | 8.2s | 26.7s | 35.1s | 1047 MB | 0 |
| Claude haiku | 20 | 3 | 8.6s | 35.2s | 63.0s | 1042 MB | 0 |
| Claude haiku | 10 | 6 | 9.3s | 12.3s | 20.4s | 1915 MB | 0 |
| Claude haiku | 20 | 6 | 8.7s | 19.3s | 35.0s | 2017 MB | 0 |
| fake (10 s) | 10 | 3 | 11.0s | 23.5s | 44.1s | 218 MB | 0 |

- **No failures** up to 20 testers sending at once; the queue drains in order (last reply ≈ rounds × one turn).
- **Memory decides the slots**: one running turn (Claude CLI + qa MCP server) takes 330–350 MB. `qa-hub init` sets
  `maxConcurrent` to a quarter of the RAM (2–6 slots); `qa-hub doctor` warns when the slots do not fit in free memory.
- **Harness overhead** is about 1 s per turn on a native file system (fake model: 11 s turn for 10 s of "thinking").
  Running `serve` from WSL on `/mnt/c` costs about 7 s more per turn — keep the project on the native file system.
- Real QA rarely has 20 messages in the same second; testers waiting see "other testers are being answered".

Add a row when you change something that can move these numbers. Add scenarios when a real QA round shows a
behavior the suite does not cover.
