# TapeTyper – notes for AI coding assistants

Read `CONTRIBUTING.md` and follow it: what the app is, where it is described, the checks,
and the rules that matter. This file only adds what is specific to working with an AI
assistant. The person you work for comes first: where they explicitly ask for something
else, do that.

- Read the plan (`docs/plan.md`) before changing behaviour. If it conflicts with
  itself or leaves something open, ask instead of choosing.
- Do not change the plan or the design manual unless asked for that change. Recording in the
  plan how a finished change behaves and what it says is part of the change.
- Checks: `npm test` and `npm run typecheck` after every edit; `npm run check:app` once per
  finished change, before its last commit. Read a failing app check before rerunning it.
- Hand tests: name only what the checks cannot cover (how it looks, real mouse and keyboard,
  Windows itself, the printer, whether it feels right), each with why. If the checks cover
  everything, say so.
- The printer is usually not connected: use `test/fake-ptouch.js`.
- Commit after every working step, never leaving the build broken. A half-done step goes on a
  `wip/` branch.
- New behaviour comes with a check: a unit test, or a check in `scripts/check-app.mjs` where it
  needs the running app.
- No personal names or email addresses in docs, the app or release files, unless the person
  you work for explicitly asks (their own name as commit author is their choice).
