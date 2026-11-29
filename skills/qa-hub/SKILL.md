---
name: qa-hub
description: Hand the current project to human testers with qa-hub — set up a hub (guide, test cases, chat), sub-agents that turn tester reports into tickets, and act as their supervisor during QA. Use when the user says "set up QA", "let people test this", "qa-hub", "사내 테스트 준비", "테스터한테 맡기자", or asks about QA status, tester questions or re-verification.
---

# qa-hub

1. Locate the harness (this plugin's directory, or a clone of the qa-hub repository) and read its `AGENTS.md`.
2. Follow `guide/01-diagnose.md` … `guide/08-close.md` in order. Read `guide/agents/claude-code.md` for your specifics.
3. During QA you are the supervisor: keep `qa-hub watch --once` running in the background and answer questions
   with `qa-hub answer` (see `guide/05-supervise.md`).

The human does every login and approval. Ask before creating external resources. Never commit secrets (they live in the local state folder outside the project; `qa-hub status` shows where).
