# Merge train (serial, through rb merge-gate)

Loaded by rb-build, rb-fix and rb-cycle when merges are on (no "no merges this run", not
`Autonomy: supervised`, not degraded). Only `rb merge-gate` merges; the orchestrator never merges
any other way, never approves a PR, never routes around a refusal. `rb <cmd>` means
`node tools/rockbuilt/rb.mjs <cmd>`.

Precondition: this run holds the lock (`rb lock acquire --run <run id>` succeeded; the gate checks
it through `--run`). Every task PR is in the train; one whose plan needs the owner merges once
the owner approved it or a delegation covers it (the gate checks, DESIGN 29).

## 1. The queue

`rb gh pr-list --state open --head-prefix rb/`. Skip `rb/bookkeeping-*` (rb-cycle merges those at
run start) and the human-only kinds (`rb/revert-*`, `rb/spec-*`, `rb/verify-*`, `rb/kickoff*`,
`rb/adopt*`, `rb/retro-*`): the gate refuses them without `--human-approved`. Keep PRs with a level label
(`rb:level-1`, `rb:level-2` or `rb:level-3`, or an old tier label) and none of `rb:needs-human`, `rb:blocked`, `rb:hold`.
A gate refusal `approval` is not a failure: leave the PR, it is in `rb state` for the owner. Order: PRs whose task other ready
tasks depend on first, then oldest PR number first. Human PRs and branches outside `rb/` are never
touched.

## 1b. The merge queue (two or more ready PRs)

Serial merging leaves every other PR behind after each merge, and each update costs a full CI run
(3d_brain: 12 PRs, one CI each). When two or more PRs in the queue order are **ready**, test them
together instead. Ready: CI completed green on its head, and a dry run `rb merge-gate <pr> --run
<run id> --dry-run --json` gives no reason, or only `behind`.

1. `rb queue build --run <run id> --prs <a,b,c in queue order>`. It merges them onto the default
   branch tip in that order and pushes step i (the base plus PRs 1..i) as `rb/queue-<...>-<i>`, so
   CI runs on every step at once. It skips a PR that conflicts with the ones before it or is
   stacked on one of them, and records each position on its PR. Exit 3 (fewer than two merge
   cleanly): serial train (section 2).
2. For each queued PR in the printed order: `rb merge-gate <pr> --run <run id> --json`, then the
   after-merge steps of section 2 step 6. The gate merges a queued PR behind its base only when
   GitHub's own test merge of it has exactly the tree of its step and CI passed on that step.
   - Reason `queue-pending` (its step's CI still running, or GitHub still computing the test
     merge after the previous merge): `sleep 60` and call the gate again, at most 30 times.
   - Any other refusal: that PR and the ones after it go to the serial train (section 2).
   - **Exit 1 with `STOP: ... landed a tree different from its tested queue step`:** run the
     `rb revert <pr>` it prints, escalate with the `Default branch red after merge` template, and
     stop the train (train-stopping, section 3).
3. `rb queue done --run <run id>` deletes this run's queue branches.

A PR updated while queued, a merge from outside the queue, or a red step all fall back to the
serial path below: the queue only skips work when GitHub shows the result is the tested one.

## 2. Per PR, one at a time

1. **Stop check.** `rb stop status`; exit 3 ends the train (record every remaining PR as
   "not merged: stop switch"). Unattended runs also stop the train when the run time budget is
   spent.
2. **Read it.** `rb gh pr-view <pr>`: head SHA, `mergeable_state`.
   - `dirty` (conflict): not eligible. Escalate on the task issue with the `Merge conflict`
     template (recommendation: rebuild from the current default branch) and continue.
   - The gate (step 5) refuses with `behind`: the base gained code since the PR's merge base
     (a PR behind only on bookkeeping files merges as it is, so `mergeable_state: behind` alone
     is not a reason to update). `rb gh pr-update-branch <pr>` once per PR per run (never a
     local merge, never a push to that branch from here), then read the new head SHA. Same
     head: hold, next PR.
3. **Wait for CI**, bounded, timed (`rb timing start <id> ci` ... `end`). `rb ci wait <head sha>
   --timeout 30` (it polls for you: exit 0 green, 1 red, 3 still running; never a hand-written
   `sleep` loop). Red: `rb ci logs <head sha>` gives the failing job's log tail. Exit 3: hold ("CI pending on <sha>", the next run re-reads
   it), next PR. No `rockbuilt-ci` check at all: not eligible, escalate once (`No CI` template),
   except with `CI: local` in AGENTS.md: `rb ci wait` returns at once and the gate runs the checks
   in step 5 (reason `local-ci` when they fail: treat it as CI red, step 4, with the log on the PR;
   `local-ci-owner` on a level 3 PR: it waits for the owner, list it in the digest like an approval).
   Unattended runs do not sit in this wait while build work remains: evaluate the train after the
   build batch, so most CI runs have finished.
4. **CI red**: the CI fix in `references/kickback.md` section 6 (one attempt per PR), then the
   next PR. The fixed PR is re-evaluated in a later pass of this train or the next run.
5. **Gate.** `rb merge-gate <pr> --run <run id> --json` (the run id that holds the lock). Exit 0: merged. Exit 3: read the reasons.
   - The only reasons are `behind` (and the checks it implies): update the branch as in step 2,
     then continue with the next PR; this one is re-evaluated after its CI finishes.
   - After an update that changed none of the task's files the gate accepts every review line on
     the old head by itself (it compares the task's files at both heads through GitHub, rockbuilt
     #43): no agent, no line to edit, only CI on the new head. So `stale-head` means the task's
     change is no longer identical. Then re-review once per PR per run, light or full (DESIGN 8.3). In a checkout of the new head (`git fetch origin`, then the PR
     branch at the new head, fast-forward only), run
     `rb review-delta --reviewed <head of the auditor line> --base origin/<default>`, and again for
     the security line's head when it differs (after a test-only kickback it does). Use those
     heads, not the verifier's. The verifier line may carry both keys, one per head:
     `identical-to=<security head> app-identical-to=<auditor head>`.
     It compares content: every file the task touched then or touches now, at the old and the new
     head (a stacked base task that was squash-merged meanwhile does not count as a change).
     - **`identical`** (the local check and GitHub disagree, for example a file GitHub could not
       compare): no agent. `rb review-delta --reviewed <old head> --base origin/<default>
       --line --task <id>` prints the verifier line for the new head with `identical-to=<old head>`;
       replace only the verifier line. Exit 3: treat as `different`.
     - **`test-only`:** only test files differ. Dispatch the verifier with
       `Previously reviewed commit: <old head>`, `Reviewed head: <new head>` and
       `Carry: <old head>`; its pass line carries `app-identical-to=<old head>`. The auditor line
       stays; the security review, when required, runs again (test code runs in CI with secrets).
     - **`different`, or the short verifier fails:** full re-review. Dispatch the verifier
       with `Previously reviewed commit: <old head>` and `Reviewed head: <new head>` (scope: the
       base merge), when the level needs it the auditor again (a re-audit, `audit.md`), security when
       required; rewrite every machine line with the new head.
     The gate re-checks the class through GitHub and refuses a carried line it cannot confirm.
     Then apply the new lines with `rb gh pr-line <pr> --stage <rb-agent> --task <id> --outcome
     <o> --head <sha>` (one call per line; the flags build and validate the line, rockbuilt #38) and run
     the gate once more.
   - `security` (rb risk says the diff needs the security review and the body lacks it: a PR
     opened before 0.11.0, or a kickback that added such a line): dispatch `rb-security-reviewer`
     once on the PR head (`Mode: task`, `Reviewed head: <head>`, the reasons the gate printed),
     post its verdict on the task issue, add `<!-- rockbuilt:security required -->` and its line
     (`rb gh pr-edit` for the flag, `rb gh pr-line` for the line), run the gate again. A blocker:
     kickback as in `kickback.md`.
   - Level rose (`rb risk` on the live diff above the label): relabel `rb:level-<n>`
     (`rb gh label-remove`, `rb gh label-add`), run the reviews the new level needs; an approval it
     brought goes to the owner (`rb:approval-pending`, `Level rose at merge` template).
   - Anything else: hold with the reasons verbatim in the digest; next PR.
   Exit 1 (error): stop the train for this run (merge-halting), digest it.
6. **After a merge.**
   - `git checkout <default>`, `git pull --ff-only`, then confirm the merge is in the local
     default branch (`git log -1 --format=%H` changed, or the PR's merge commit is an ancestor:
     `git merge-base --is-ancestor <merge sha> HEAD`). A pull that did not land stops the train.
   - `rb baseline --check` on the new head. A failure outside known-failures stops the train:
     run `rb revert <pr>` (it opens a revert PR labelled `rb:needs-human`; the
     harness never merges it), then escalate on the task issue with the `Default branch red after
     merge` template naming the revert PR as the recommended action.
   - **Deploy check** (rockbuilt #56), when AGENTS.md has `## Deploy check`: run each command of
     `rb verify-cmds "Deploy check"` and judge it by exit code. Pass: record "live" for the digest.
     Fail: record "not live" with the output tail and open `rb gh issue-create --title "Deploy
     check failed after PR #<pr>" --body-file <f> --label rb:bug`; it does not stop the train (the
     merged code passed CI), the digest names it first.
   - `rb sync` (tasks done, labels, merged branches cleaned), `rb worktree remove <id>` if one
     is left, then tasks.md `Status: done` and a Decision log line `- <date>: merged as PR #<pr>
     (squash, rb merge-gate).` when `rb sync` did not already write it.
   - Record for the digest: PR, title, level, `rb revert <pr>`, minutes from PR open to merge.
   - Minutes that happened after the PR opened (CI waits, re-reviews, the merge): `rb timing line
     <id> --pr <pr>` adds them to the line already in the body; replace that line with the output
     (`rb gh pr-line <pr> --line "<timing line>"`). Also after a hold, so the next run starts from it.
   - Tasks that depended on this one may now be ready: the caller loops back to the build queue
     when the run budget allows.
7. The next PR may now be behind: the gate decides (step 5); a bookkeeping-only gap needs no update,
   and a queued PR whose step passed needs none either (section 1b).

## 2b. CI after the merge, and fixing forward (PLAN-1.0 F11)

When the PR's CI did not run the whole suite (E2E sharded or skipped on PRs, evals only on main),
wait for the default branch's CI on each merge commit (`rb ci wait <merge sha>`) before the next
merge. Red, and caused by a merge of this run (it passed on the commit before): open an `rb:bug`
issue "fix forward: <check> after #<pr>" with the failing lines, build it at once through
`/rb-fix` under the same gates, merge it once. A second red in the same run stops the train:
`rb revert <pr>` of the merge that caused it, escalate `red-after-merge`, no more merges.

## 3. Outcome classes

- **Per-PR hold**: anything not eligible, CI pending, a conflict, a failed update. Continue with
  the next PR; the PR stays open with its reason in the digest.
- **Merge-halting** (rest of this run): a gate error (exit 1), an unexpected merge result. No more
  gate calls; build work may continue, PRs still open.
- **Train-stopping**: the stop switch, red default branch after a merge, a pull that did not
  land. No more merges and no new task dispatch; go to the run end.
