# The CI question (DESIGN 36)

Kickoff, adopt and the install update ask it every time the AGENTS.md header has no `CI:` line.
Ask it in the user's language, as one AskUserQuestion (header "CI"), the recommended option first
with "(Recommended)" and one line of why. Do not skip it because the user did not mention CI:
most owners do not know there is a choice, and a project that runs out of Actions minutes ends up
merging by hand with no checks at all.

## Question

"Where should the checks (tests, build, E2E, secret scan) run before each merge?"

| Option | What it means | Costs and limits |
| --- | --- | --- |
| `actions` | GitHub Actions on GitHub's runners, on every PR. The default. | Free on a public repo. On a private one it spends the account's Actions minutes (2,000 a month on the free plan, then about USD 0.006 a minute); a busy project can use them up in under two weeks. |
| `local` | The merge gate runs the same checks itself, in the session that merges, on the exact PR head, and records the result on the PR. | No Actions minutes. Works with your computer off when the run is a cloud session or a routine. The checks run where the agent runs, so level 3 PRs wait for your merge. Each merge takes as long as Setup plus Verification. |
| `runner` | GitHub Actions on your own runner (Railway, or a server with Docker). | Same checks and the same independence as `actions`, no minutes. A small hosting bill (a few USD a month) and a one-time setup: docs/RUNNER.md in the Rockbuilt repo. Private repos only. |

## Recommendation

- Public repo: `actions` (free, and GitHub runs the checks independently of the agent).
- Private repo with minutes to spare, or a team, or real users' money or personal data: `actions`,
  or `runner` if they already pay for Railway or a server.
- Private repo, one owner, minutes are a concern: `local`.
- Unsure: `actions`; switching later is one line and `rb vendor --ci <mode>`.

## After the answer

- Pass it to `rb vendor --ci <mode>` (it writes `CI: <mode>` in the header).
- `local`: vendor does not install `rockbuilt-ci.yml`; `rb protect` requires the
  `rockbuilt-local-ci` status, which the gate posts. To merge a PR by hand, run
  `node tools/rockbuilt/rb.mjs ci-local <pr>` first.
- `runner`: point to docs/RUNNER.md; until the Actions variable `RB_RUNS_ON` is set, CI runs on
  GitHub's runners and `rb doctor` warns.
