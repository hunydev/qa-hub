# qa-hub

**AI takes the reports from your human testers and turns them into bug tickets.**
Testers try your app and say in a chat what looks wrong. Finding the cause and writing the ticket is the AI's job.

[한국어](README.ko.md) · [Project site](https://hunydev.github.io/qa-hub/)

## When you'd use it

You built a service and now want a few colleagues or friends to test it. It usually goes like this:

- Tester: "The booking time looks wrong."
- You: "Which screen? What time did you pick? Do you have a screenshot?" … you ask, reproduce, dig through the code, write the issue.
- After the fix, you find that tester again and ask them to check once more.

With just five testers that eats your day. **qa-hub hands this middle part to AI.**

## How it works

<p align="center"><img src="docs/assets/flow.svg" alt="The qa-hub flow: set up, report, find the cause, ticket, question, re-check" width="960"></p>

There are three parts:

- **Tester**: the person testing. They open the **test site** in a browser.
- **QA agent**: an AI, one per tester. It chats with the tester, finds the cause and writes the ticket.
- **Your agent**: the Claude Code or Codex you already use. It sets qa-hub up and answers what the QA agents don't know.

Say you're testing a meeting-room booking app:

1. **Set up**: you tell your agent "set up QA". It reads your code, writes the test steps and a short guide, and opens
   the test site. **Your service's code is not changed**: qa-hub only adds a `.qa-hub/` folder (and an issue template
   if you use GitHub Issues).
2. **Report**: a tester follows the steps on the test site and writes in the chat:
   > I booked room B for 14:00–15:00 but it shows 05:00–06:00. (screenshot attached)
3. **Find the cause**: the QA agent asks back if it needs to, then reads the code and points at the cause:
   "The function that shows the time uses UTC instead of local time."
4. **Ticket**: it files a bug ticket (QA-3) with the steps and the cause. When another tester describes the same problem
   in other words, it's added to QA-3 instead of becoming a new ticket.
5. **Question**: when a tester asks something nobody decided ("How do I book a weekly meeting?"), the QA agent doesn't
   guess. It asks your agent, which decides or asks you. The answer is remembered, so the next tester gets it right away.
6. **Re-check**: when the fix lands (a commit that says `fixes QA-3`, or the issue closed), the tester who reported it gets "Fixed — please check again". If it works,
   the ticket is marked verified; if not, it's reopened.

What's left for you: **logging in, approving what gets created, answering questions, fixing bugs.**

## What runs where

From where you sit, almost everything runs on your PC and there's one hub outside. The diagram walks through steps 1–6 above and shows where each one goes.

<p align="center"><img src="docs/assets/architecture.svg" alt="qa-hub as you run it: you, your agent, the project folder, qa-hub serve and the QA agents on your PC; the QA hub and optional GitHub Issues outside" width="960"></p>

- **Your PC** holds your agent, the QA agents (AI) and the project folder. All you keep running is `qa-hub serve`
  (`qa-hub serve --detach` runs it in the background). It opens one connection outward and receives messages over it,
  so you open no inbound ports. Secrets and local state are kept in a folder outside the project, where the QA agents,
  which read the project, cannot reach them.
- **QA hub** (Cloudflare, free plan is fine): the test site testers open, and where chat, progress, tickets and
  screenshots are kept. Your agent creates it once. The test site can also live on GitHub Pages.
- **GitHub Issues** (optional) only if you want tickets as issues.
- QA agents only read your code. Fixing is up to you and your agent.

For what runs inside Cloudflare, see [Features and architecture](docs/details.md).

## Get started

You need Node 22+, a Cloudflare account (the free plan is fine) and Claude Code or Codex.

In the project you want tested, tell your agent:

> Read https://github.com/hunydev/qa-hub/blob/main/AGENTS.md and set up QA for this project.

It asks you a few questions and follows [`guide/`](guide/) step by step. Trying it for the first time? Practice on
[Huddle](examples/README.md), a small example app with planted bugs.

| Your agent | Support |
|---|---|
| Claude Code (desktop, CLI) | ✅ |
| Codex (CLI) | ✅ |
| ChatGPT desktop (Codex) | expected to work, not verified yet |

QA agents run on your own Claude or Codex account, so they handle other people's (testers') requests with it.
Check your plan's terms and usage limits.

## How well it works

We planted 8 bugs in the example app and ran 21 scripted tester conversations:
- Claude Haiku: all 21 passed. It found the cause of all 8 bugs and merged reworded duplicates into one ticket.
  A reply usually takes 11 seconds; the whole run cost about $0.09.
- Codex: all 21 passed.
- 20 testers writing at the same moment were all handled with no failures.

Full results: [evals/](evals/README.md).

## Learn more

- [Features and architecture](docs/details.md): feature list, diagram, commands, repository layout
- [Design notes](docs/design.md) (Korean)
- [Instructions for the agent](AGENTS.md), [step-by-step guide](guide/)

Status: v0.1.12, early. MIT license.
