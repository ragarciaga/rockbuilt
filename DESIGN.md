# Rockbuilt design contract (v0.3)

This file is the single source of truth for every skill, agent, hook and script. When a file and
this contract disagree, this contract wins and the file is the bug. Decisions carry their evidence
(section 20). Keep it current; never append patches that contradict earlier sections, edit them.

> "Everyone who hears these words of mine and does them will be like a wise man who built his
> house on the rock." (Matthew 7:24)

## 1. Principles (non-negotiable)

1. **What cannot be verified cannot be delegated.** Every task carries a binary, executable check.
2. **Nobody grades their own work.** The implementer never verifies. The verifier checks plan
   conformance; a separate blind auditor checks user-visible behavior against the spec without
   seeing the plan or the implementer's report. Reviewers cannot modify what they judge.
3. **Autonomous by default, human by exception.** The harness plans, builds, audits and merges on
   its own. The human is pulled in only for tier C (section 6): architecture and design
   decisions, anything that costs money, and sensitive or irreversible changes.
4. **Mechanical floors beat model judgment.** Risk tier, merge eligibility, stop and lock are
   decided by code (`rb`), never by a model's opinion alone. A model may raise a tier, never lower
   one.
5. **Memory lives in the repo and in GitHub, not in a chat.** Specs, tasks, decision logs, ADRs and
   LESSONS are committed. Run state that must survive a cloud run (lock, stop, escalations,
   digest) lives in GitHub issues and labels.
6. **Cloud first, local when needed.** Unattended runs happen in Claude Code cloud routines. Steps
   that need the user's machine (a browser that the cloud lacks, local credentials) are escalated
   as `rb:needs-local` with exact instructions.
7. **Never spend money without the user.** Any change or command that can create a cost (paid
   APIs, new services, infrastructure, paid plans, paid model calls in tests or evals) is tier C.
8. **Tool-agnostic core.** The same harness runs in Claude Code, Cursor and Codex. Enforcement that
   a tool cannot guarantee is backed by GitHub-side checks and by `rb`.
9. **Cross-platform by construction.** Windows, macOS, Linux. Node 20+ only; no Bash-only scripts.

## 2. Language rule

- Instructions to agents (skills, agents, references) are written in English.
- Repository text (files, commits, brief, specs, ADRs, tasks.md, issues, comments, PR bodies,
  escalations, digests) uses the `Docs language` from AGENTS.md. Existing documents keep their
  language when edited, unless AGENTS.md says otherwise.
- Chat with the user (questions, reports in the conversation) uses the language the user writes
  in; before they write, `Docs language`. A team can chat in one language and keep the repository
  in another (rockbuilt #33). Every skill's Language paragraph states both halves; the selfcheck
  enforces it.
- In Spanish, address the user as tú (never vos; usted only if the user writes that way).
- Code identifiers, commit types, labels and file names stay in English.
- Never use the em dash character (U+2014) anywhere. The selfcheck enforces it.

## 3. Distribution: one source, vendored into each project

Cloud sessions do not load plugins declared in project settings (evidence 20.4). The harness is
therefore **vendored**: copied into each project repo, where every tool and every cloud run finds
it. The Claude Code plugin is the installer and updater.

### 3.1 This repo (the source)

```
harness/skills/<name>/SKILL.md    canonical skills (names: rb-kickoff, rb-build, ...)
harness/skills/<name>/references|templates/
harness/agents/rb-<name>.md       canonical agents
harness/project/                  project templates (AGENTS.md, CLAUDE.md, settings, CI, ...)
harness/web/                      web overlay (Playwright config, smoke spec, MCP config)
harness/adapters/cursor|codex/    per-tool adapter templates
scripts/rb.mjs, scripts/lib/      the rb CLI (vendored verbatim)
hooks/guard.mjs                   the guard (vendored verbatim)
skills/install/SKILL.md           the only plugin skill: /rockbuilt:install (vendor or update)
.claude-plugin/                   plugin + marketplace manifests
evals/, tests/, docs/, DESIGN.md
```

### 3.2 A project after `rb vendor`

```
AGENTS.md                         canonical project contract (all tools read it)
CLAUDE.md                         "@AGENTS.md" plus Claude-only notes
tools/rockbuilt/                  rb.mjs, lib/, guard.mjs, VERSION, AGENTS.template.md (committed, do not edit)
.claude/skills/rb-*/              skills (Claude Code and Cursor read this path)
.claude/agents/rb-*.md            agents (Claude Code and Cursor read this path)
.claude/settings.json             permissions + PreToolUse hook -> node tools/rockbuilt/guard.mjs
.claude/LESSONS.md                project gotchas
.cursor/hooks.json, .cursor/mcp.json, .cursor/cli.json   (with --tools cursor)
.agents/skills/rb-*/, .codex/hooks.json                  (with --tools codex; experimental)
.mcp.json                         Playwright MCP (web projects)
.github/workflows/rockbuilt-ci.yml  verification, E2E (when possible), secret scan, gate check
docs/brief.md | docs/current-state.md, docs/progress.md, docs/v2.md, docs/adr/, docs/research/
docs/specs/NN-slug/{requirements,design,tasks,test-plan,test-report,evals,security-report}.md
docs/rockbuilt/known-failures.json  baseline ratchet (committed)
.rockbuilt/                       machine-local scratch (gitignored): baseline cache, timing
```

`rb vendor [--tools claude,cursor,codex] [--type web,ai,automation] [--lang es]` installs or
updates. It never overwrites project-owned files (AGENTS.md, CLAUDE.md, LESSONS.md, docs), always
overwrites harness-owned files (tools/rockbuilt, rb-* skills and agents, adapter manifests), and
merges settings and MCP JSON. `tools/rockbuilt/VERSION` records the version.

### 3.2.1 Cloud front doors

A cloud session for a new or adopted project starts with a repo that has no harness, and plugins
do not load in the cloud. This repo therefore carries `.claude/skills/rb-kickoff` and
`.claude/skills/rb-adopt`: thin skills with the same frontmatter as `harness/skills/`, which read
and follow the real skill from the attached checkout. Only those two are front doors; every other
skill exists in the project once `rb vendor` runs.

### 3.3 Invoking rb

Skills call `node tools/rockbuilt/rb.mjs <command>` (shown below as `rb <command>`). Plugin-only
fallback: `node "${CLAUDE_PLUGIN_ROOT}/scripts/rb.mjs"`. Never rely on PATH.

### 3.4 Names

Skills: `rb-kickoff`, `rb-adopt`, `rb-spec`, `rb-tasks`, `rb-build`, `rb-cycle`, `rb-fix`,
`rb-quick`, `rb-verify`, `rb-merge`, `rb-status`, `rb-retro`, `rb-delegate`, `rb-attack`. Invoked as `/rb-build` etc.
Agents: `rb-scout`, `rb-planner`, `rb-task-reviewer`, `rb-implementer`, `rb-verifier`,
`rb-auditor`, `rb-e2e-writer`, `rb-healer`, `rb-security-reviewer`. Dispatched with
`subagent_type: "rb-<name>"`.

## 4. Agents

| Agent | Model | Tools | Role |
|---|---|---|---|
| rb-scout | sonnet | Read, Grep, Glob, Bash (read-only allowlist) | Maps an existing repo or the code relevant to a spec |
| rb-planner | opus | Read, Grep, Glob | Plan per task with Verified facts, Risk and cost, open questions |
| rb-task-reviewer | sonnet | Read, Grep, Glob | Judges one task: size, alignment, completeness, necessity |
| rb-implementer | sonnet | Read, Write, Edit, Grep, Glob, Bash | Executes an approved plan. No git, no gh, no secrets |
| rb-verifier | opus | Read, Grep, Glob, Bash (allowlist), Edit (transient mutation probes only) | Plan conformance, test quality, mutation probe |
| rb-auditor | opus | Read, Grep, Glob, Bash (allowlist), Write (only under `.rockbuilt/audit/`) + Playwright MCP | Blind audit: spec criteria vs observable behavior |
| rb-security-reviewer | opus | Read, Grep, Glob, Bash (allowlist) | OWASP-oriented review of a diff or feature |
| rb-e2e-writer | sonnet | inherits (Playwright MCP); guard limits writes to e2e/ | Writes Playwright specs from the test plan |
| rb-healer | sonnet | Read, Grep, Glob, Bash (allowlist) | Runs E2E and classifies failures |

Read-only roles carry `readonly: true` in frontmatter for Cursor, except rb-verifier (transient
Edit probes) and rb-auditor (scratch checks), which the guard limits instead. Every agent ends its output with
`<!-- rockbuilt:status stage=<agent> task=<id> outcome=<...> [head=<sha>] -->`.

The **blind auditor** receives only: the task id, the acceptance criteria text (by ID, from
requirements.md or the issue), how to run the app or the code (AGENTS.md commands), the reviewed
head SHA. It never receives the plan, the implementer report, the verifier verdict or the diff
narrative. It may read code only to learn how to exercise behavior, and must judge each criterion
by observed behavior (command output, a throwaway check it writes under `.rockbuilt/audit/`,
Playwright session). Its
verdict lists each criterion as pass, fail or not-observable with evidence. Any fail is a kickback.

## 5. Project contract (AGENTS.md)

Header lines, then sections. `rb` parses this file (and falls back to CLAUDE.md for v0.2 projects).

```markdown
# <Project name>

Docs language: es
Project type: web, ai            # any of: web, ai, automation
Default branch: main
Autonomy: auto                   # auto | supervised (supervised = v0.2 behavior: human merges)
Parallel: auto
Max parallel: 3
Max tasks per run: 6
E2E shards: 1                    # optional, 1 to 8: CI jobs the Playwright suite is split into
Hours: github                    # optional, github | local | off (section 22)
Viewports: 320x568, 390x844     # optional: the layout matrix (section 24.7)

## Goal / ## Stack / ## Conventions      (as before: business goal, pinned stack, non-obvious rules)

## Verification      fenced block, one command per line (unit, typecheck, lint, build)
## E2E               fenced block (npm run test:e2e)
## Evals             fenced block (npm run evals)
## Setup             fenced block (npm ci)
## Run / ## Seed     fenced blocks: start the app; load fixtures and a test identity (section 28)
## Deploy check      fenced block: exits 0 once the merged commit is live (section 28)

## Autonomy
Sensitive paths:     globs that always force tier C (adds to the built-in floor)
Tier A paths:        globs that may be tier A (adds to the built-in A list)
Paid services:       none | list of services already approved (with monthly cap)

## Out of scope
```

## 6. Autonomy tiers

`rb risk` computes the tier from the actual diff (or a plan's declared files). The planner also
declares a tier with reasons. **Final tier = the highest of the two.** Recomputed after
implementation and again by `rb merge-gate`.

### 6.1 Built-in floor (tier C, cannot be configured away)

| Trigger | Detected by |
|---|---|
| Dependency change | package.json `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies`, `overrides`, `resolutions`, `scripts` (a changed `test` script can make CI green by construction), `workspaces`, `engines`, `packageManager`; any other manifest or lockfile (`package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `requirements*.txt`, `pyproject.toml`, `Cargo.*`, `go.mod`, `Gemfile*`, `composer.*`, and the like) |
| Cost | in every code file, tests and evals included (they run in CI with real secrets): newly imported paid SDKs, new external API hosts, new env var names matching `*_KEY`, `*_SECRET`, `*_TOKEN`, `*_API*` (destructured reads included). "New" means absent from the base outside the harness and prose (`tools/rockbuilt`, `.claude`, `.agents`, `.codex`, `.cursor`, `docs/`, `*.md`). A paid service listed under `Paid services` approves only the exact service key. A code file whose patch GitHub omits (too large) is C |
| Data and schema | migrations and schema files (`**/migrations/**`, `prisma/schema.prisma`, `drizzle/**`, `supabase/**`, `**/*.sql`) |
| Auth, permissions, payments, personal data | paths matching `**/auth/**`, `**/middleware.*`, `**/permissions/**`, `**/payments/**`, `**/billing/**`, `**/*stripe*`, `**/*policy*`, `**/rls*` |
| Infra, deploy, CI | `.github/**`, `vercel.json`, `netlify.toml`, `Dockerfile*`, `docker-compose*`, `compose.y(a)ml`, `fly.toml`, `render.yaml`, `wrangler.toml`, `railway.json`, `railway.toml`, `**/*.tf`, `supabase/config.toml` |
| Harness and secrets | `AGENTS.md`, `CLAUDE.md`, `.claude/**`, `.cursor/**`, `.codex/**`, `.agents/**`, `tools/rockbuilt/**`, `docs/rockbuilt/**` (the known-failures ratchet), `.env*`, `**/*.env`, `.mcp.json`, `.npmrc`, `.yarnrc*`, `.gitleaks*`, `.gitattributes`, `.husky/**` |
| Architecture | ADR added or changed (`docs/adr/**`), design.md changed |
| Spec | `docs/specs/*/requirements.md`, `docs/brief.md` (the spec gate is human, section 6.4) |
| Deletions | more than 10 files deleted, or any deletion under `src/` larger than 300 lines |
| Size | diff larger than 800 changed lines |
| Declared | the planner, verifier, auditor or security reviewer flags a decision the spec did not settle |

### 6.2 Tier A (only if every changed file matches)

Tests (`**/*.test.*`, `**/*.spec.*`, `tests/**`, `e2e/**`), docs (`docs/**` except adr, specs and
brief), `*.md` outside the floor, styles (`*.css`, `*.scss`), copy and locale files
(`**/locales/**`, `**/i18n/**`, `**/*.json` under `messages/`), plus the project's `Tier A paths`.

### 6.3 Tier B

Everything else: production code inside an approved spec task, bug fixes, refactors.

### 6.4 What each tier does

| Tier | Plan approval | Agents | Merge |
|---|---|---|---|
| A | automatic | planner, implementer, verifier | automatic via `rb merge-gate` |
| B | automatic (task comes from an approved spec or a `rb:task`/`rb:bug` issue) | planner, implementer, verifier, blind auditor, security reviewer when the plan flags a sensitive area | automatic via `rb merge-gate` |
| C | **human**: issue labelled `rb:needs-human` with the question, the recommendation, the cost estimate when relevant; the run continues with other work | same as B | **human** by default; the user merges or tells the harness to (`/rb-merge`) |

The human answers by commenting on the issue (an answer, or "aprobado") and removing
`rb:needs-human`, or by adding `rb:approved`. The next run picks it up. Approval covers the plan
as posted; a plan revised afterwards needs approval again. An approving answer never makes the
plan stale (only an answer that changes the task does), and bookkeeping commits never do either:
otherwise every approval would trigger a re-plan and a new escalation (evidence 20.9).

The spec gate stays human: requirements.md and design.md are approved by the user once per
feature (they are architecture and design decisions). Tasks derived from an approved spec do not
need a second approval; tasks.md convergence runs autonomously.

`Autonomy: supervised` in AGENTS.md restores v0.2 behavior: every PR waits for the human.

## 7. GitHub layer (REST only)

Cloud sessions block GitHub GraphQL; only REST through `gh api` works (evidence 20.2). All GitHub
operations go through `rb gh <op>`, which shells out to `gh api` with a JSON body via stdin. Skills
never call `gh issue`, `gh pr` or `gh label` directly.

`rb gh` operations: `issue-create`, `issue-edit`, `issue-comment`, `issue-view`, `issue-list`
(by label/state), `label-add`, `label-remove`, `labels-ensure`, `pr-create`, `pr-view`, `pr-list`,
`pr-files`, `pr-comment`, `pr-update-branch`, `checks` (check-runs and statuses for a SHA),
`whoami`, `protection` (read). Output is JSON. Errors exit non-zero with the HTTP status.

Merging is not a `rb gh` op: only `rb merge-gate` merges.

## 8. The merge gate

`rb merge-gate <pr> --run <id> | --human-approved [--dry-run]` merges only if every condition
holds, evaluated by code:

1. PR open, not draft, base is the default branch, mergeable, and not behind the base: the PR
   head contains the current base tip (GitHub compare API; GitHub only reports `behind` when branch
   protection requires up-to-date branches, which a free private repo cannot enable). Exception:
   a task PR behind only on bookkeeping files (everything the base gained since the merge base is
   an in-place edit of tasks.md, progress.md or LESSONS.md, and the PR touches none of them)
   merges as it is: no code it runs with changed, so its CI and reviews still describe the squash
   result. Behind on any other file: update the branch.
2. Labels: carries `rb:tier-a` or `rb:tier-b`; carries none of `rb:needs-human`, `rb:blocked`,
   `rb:tier-c`, `rb:hold`.
3. `rb risk --pr <n>` on the live diff returns a tier no higher than the label.
4. The PR body contains the verifier line `outcome=pass head=<sha>` (and for tier B the auditor
   line, and the security line when the body declares `security: required`), with `<sha>` equal
   to the PR head. Exception in section 8.3: auditor and security lines on an earlier head hold
   when the verifier line certifies `identical-to=<that head>` and the gate confirms it.
5. Every check run and commit status on the head SHA completed with success, and among them a
   `rockbuilt-ci` **check run created by GitHub Actions** concluded `success`. A commit status
   named `rockbuilt-ci` does not count (any token with repo access can post one). No CI, no
   automatic merge. When AGENTS.md has `## E2E`, a successful `rockbuilt-e2e` check run is also
   required (its shard jobs start late, so "every present check is green" is not enough).
6. The stop switch is off (section 9).
7. The merge train lock is held by this run.

Then: squash merge via REST, comment with the one-line revert command
(`rb revert <pr>` opens a revert PR), label the issue done, and record the merge for the digest.
Exit codes: 0 merged, 3 not eligible (reasons in JSON), 1 error.

Merges are serial (merge train), one PR at a time:

- A PR is updated with the base (`rb gh pr-update-branch`) only when the gate refuses it as
  `behind` (the base gained code); an update re-runs its checks, so the gate waits for them on the
  next pass instead of merging stale results. Branch protection that requires up-to-date branches
  turns the bookkeeping exception back into an ordinary `behind` hold.
- After each merge the orchestrator runs Verification on the updated default branch. If it turns
  red (a failure not in the known-failures list), it runs `rb revert <pr>`, escalates on the
  control issue, and stops the train for this run.

**Review-less PR kinds**, decided by branch name:

| Branch | Kind | Gate |
|---|---|---|
| `rb/bookkeeping-*` | bookkeeping | Automatic when every file is an in-place edit (no rename, no deletion, readable patch) of: an existing `docs/specs/*/tasks.md` changing only task `Status:` lines and dated decision-log lines, `docs/progress.md`, or `.claude/LESSONS.md` with no removed lines. Green `rockbuilt-ci`, no `rb:needs-human`/`rb:tier-c`/`rb:blocked`/`rb:hold`, stop switch off, lock held |
| `rb/revert-*`, `rb/spec-*`, `rb/verify-*`, `rb/attack-*` (only `docs/security/**` and AGENTS.md), `rb/kickoff*`, `rb/adopt*`, `rb/retro-*`, `chore/rockbuilt-*` | human-only | Merge only with `--human-approved`, still with green `rockbuilt-ci` |
| `rb/explore-*` | explore | Never merges, not even with `--human-approved` (section 33.1) |
| `rb/feature-*` | feature | Conditions 1 to 7 with the auditor and security lines on the whole feature, no level, and every commit a gate-merged task PR or a merge of the default branch (section 33.3) |
| any other | task | Conditions 1 to 7 above; a level 1 or 2 task may target `rb/feature-*` instead of the default branch (section 33.3) |

`rb revert` opens its PR labelled `rb:tier-c` and `rb:needs-human`: undoing a merge is the
user's call, and a red default branch already stops the next cycle at the baseline step.

### 8.3 Carrying reviews forward (update-branch, kickbacks)

A new head makes every review line stale. Re-running everything repeats work when the task did not
change, or when only its tests changed. Rule, by content rather than diff text:

- `rb review-delta --reviewed <old head> --base origin/<default>` takes every path the task touched
  at the old head (`git diff <merge-base(base, old)> <old>`) or touches now (`git diff <base>
  HEAD`) and compares the file at both heads (blob and mode). No difference: `identical`. Only
  test files differ (`**/*.test.*`, `**/*.spec.*`, `tests/`, `test/`, `e2e/`, `__tests__/`;
  anything else counts as app): `test-only`. Otherwise `different`. A stacked base task that was
  squash-merged meanwhile leaves the new diff with the same content, so it is not a change
  (3d_brain #135 was re-reviewed in full for this, about 30 min).
- `identical` (typical after update-branch): no agent. `rb review-delta --line` checks the
  content and that every first-parent commit after the old head is a merge, and prints the
  verifier line `identical-to=<old head> by=rb-review-delta` for the new head. CI on the new head
  runs the Verification and E2E, so the merged result is still tested; the gate confirms
  `identical-to` through GitHub even when no other line sits on that head (tier A).
- `test-only` (typical after a kickback that fixed a test): the verifier re-verifies the delta
  (`Previously reviewed commit:`, `Carry:`) and its pass line carries `app-identical-to=<old
  head>`. The auditor's line carries: it judged the running app, which did not change (3d_brain
  T10: 20 to 30 min of re-audit for a spec file). The security review never carries on test-only:
  test code runs in CI with the workflow's secrets. Test paths are `**/*.test.*`, `**/*.spec.*`,
  `tests/`, `test/`, `e2e/`, `__tests__/`, except inside file-routed directories (`pages/`,
  `server/`, `api/`, `functions/`), where a `x.test.ts` can be a live route. A rename touches both
  paths (moving app code under `tests/` is an app change).
- `different`: full re-review (a re-audit is scoped, see the auditor's time budget).
- The gate does not trust the verifier: for auditor and security lines on the carried head it
  repeats the comparison through GitHub (compare API `base...old` and `base...head` with blob
  shas, contents API for paths only one side lists; 300 files or more than 40 lookups means not
  confirmed). `identical-to` needs `identical`; `app-identical-to` accepts `identical` or
  `test-only` for the auditor and `identical` for security. Mode changes are not visible through the API (the local check sees them).
- Since 0.11.0 the gate does this for every line by itself (rockbuilt #43): a verifier,
  auditor or security line on an older head holds when the gate finds the task's change
  `identical` since that head, with no `identical-to` key, no agent and no edit to the PR body.
  Identical means the task's files have the same content at both heads, or, when the base changed
  other parts of those files, the task's own per-file patch is unchanged. It is a content check:
  the gate does not require that only merges follow the old head, since any commit that changes
  the task's change makes it `different`. A reviewed head with no diff against the base, or one
  GitHub cannot compare, is never identical. So `identical` costs only the
  CI run on the new head; `rb review-delta --line` remains for the rare case the local check sees
  identity and GitHub cannot compare.
- With a carry key the verifier line is on the current head, and CI must be green on it. It may
  carry both keys when the auditor and the security review sit on different heads (after a
  test-only kickback the security review ran again): `identical-to=<security head>
  app-identical-to=<auditor head>`; the gate checks each line against the key that names its head.

Evidence: 3d_brain, 2026-10-14 (five full re-reviews after update-branch found nothing, the
auditor spending 15 to 25 minutes each; every real finding came from the first round), and the
0.6.0 cases above.

### 8.4 Merge queue

Serial merging makes every merge leave the other open PRs behind, and each update costs a full CI
run (3d_brain, 0.7.0: 12 PRs in one night, one CI each, 25 min with E2E; issue #19). Exempting file
types (docs, bookkeeping) only moves the problem. Instead, when two or more PRs are ready:

- `rb queue build --run <id> --prs a,b,c` merges their heads onto the default branch tip in that
  order in a temporary worktree and pushes **every step** (base plus PRs 1..i) as
  `rb/queue-<run>-<stamp>-<i>`. `rockbuilt-ci` runs on push to `rb/queue-*`, so all steps test at
  once: one CI wait instead of one per PR, and wherever the train stops the default branch holds a
  tested state (the same Actions minutes as the serial train, less wall time). A PR that conflicts
  with the ones before it is skipped, and so is a PR stacked on a queued one (it shares commits
  with it beyond the base): its queue merge and GitHub's squash onto the updated base are
  different three-way merges. Each PR gets a record: `<!-- rockbuilt:queue run= branch= step=
  prefix= base= pr-head= -->`.
- `rb merge-gate` accepts a PR that is behind its base only when, through GitHub and never from
  the record: the PR head is still `pr-head`; `step` is a merge whose second parent is that head;
  GitHub's own test merge of the PR (`merge_commit_sha`, a merge of the current base tip and the
  head) has exactly the step's tree, which is what a squash lands; and the `rockbuilt-ci` workflow
  run for the step's **push** to its own `rb/queue-*` branch concluded `success` (the run covers
  every job, E2E included). Check runs by sha are not enough here: a `pull_request` run attaches
  its check runs to the head sha while it tests `refs/pull/N/merge`, another tree. Comparing with GitHub's test merge, not with a
  locally computed one, holds against stacked PRs, a merge from outside the queue, merge drivers or
  versions that differ from GitHub's, and a forged step. A test merge or step CI still in progress
  is `queue-pending` (retry), not a refusal.
- After the squash the gate compares the landed tree with the step's tree once more; a mismatch
  exits 1 with a STOP line: the caller reverts at once and stops the train. This is after the
  fact: the merge call pins only the PR head, so if the base moves between the gate's read and the
  merge, an untested tree lands, and the revert PR waits for the human (`rb:needs-human`) while
  the default branch holds it. The next cycle's baseline check runs on that tree before any work.
  The window is the seconds between the two calls, inside a run that holds the lock.
- Anything that breaks the chain falls back to the serial train. `rb queue done` deletes the run's
  queue branches.

The evals now include the autonomous path: `evals/tools/fake-github.mjs` answers `rb` as `gh api`
would, with issues and comments in a JSON state and every commit question (heads, compare, files,
test merges, squash merge, update-branch, trees) answered from the workspace's real bare origin;
CI is green on main, `rb/queue-*` and open PR heads, where the project workflow runs. Scenario
`cycle-queue-merge` runs a cycle with two ready PRs against it. An independent review of the first
draft found a stacked-PR case where the squash landed a tree CI never ran; the test-merge check
and the per-step CI replace that draft's tree-chain argument.

The same eval showed the orchestrator calling `rb` through a shell variable (`R="node
tools/rockbuilt/rb.mjs"; $R ...`), which the skills forbid because unattended permission rules match
literal commands; the guard now denies a variable or alias standing for `rb`, `git` or `gh` for
everyone, the main session included.

## 9. Unattended runs: lock, stop, escalation, digest

All four live in GitHub so they survive a fresh cloud clone.

- **Control issue.** `rb control ensure` creates or finds the issue titled
  `Rockbuilt control` (label `rb:control`), pinned by convention. It holds the lock and receives
  digest comments.
- **Lock.** `rb lock acquire --run <id>`: adds `rb:running` to the control issue with a comment
  carrying the run id and time; refuses if held and younger than 3 hours. The same run calling it
  again renews it (a new lock comment) once it is 30 minutes old, so a working run never goes
  stale; the cycle calls it before every item, and `merge-gate --run` renews a lock that went stale
  when no other run took it. Time budgets use the run's age (`runMinutes`, from its first lock
  after its own last unlock), not the age of the last renewal. `rb lock release`.
- **Stop switch.** Any open issue labelled `rb:stop`, or the control issue labelled `rb:stop`,
  stops the run before the next task and before every merge. Set it from the phone.
- **Escalation.** Tier C or blocked work: label `rb:needs-human` (or `rb:needs-local` for steps
  that need the user's machine), one comment with the question, options, recommendation, and for
  costs the estimate. Never waits; the run moves on.
- **Answers.** Every comment the harness writes carries a `<!-- rockbuilt:` marker (`rb gh`
  adds `<!-- rockbuilt:note -->` when missing), so an approval or answer is a comment from a
  trusted author (OWNER, MEMBER, COLLABORATOR) **without** a marker, newer than the escalation.
- **Rotation.** Comment reads page up to 2000 comments. `rb control ensure` replaces a control
  issue with 1500 or more comments (when it is neither locked nor stopped) with a fresh one and
  closes the old one with a pointer.
- **Digest.** `rb digest post` appends one comment to the control issue per run: merged PRs (with
  revert commands), PRs waiting for the human, escalations, failures, time per task, and what the
  next run will pick up. Written in the docs language.

## 10. Cloud routines

- **Nightly cycle:** a Claude Code routine with a schedule trigger (default 01:07 local time), on
  the project repo, prompt `Run /rb-cycle. [rockbuilt:unattended]` The routine runs on the user's subscription.
- **PR audit (optional):** a routine with a pull_request trigger on `rb/*` branches that runs the
  blind auditor in a fresh session, for an extra independent check. Every routine prompt ends
  with `[rockbuilt:unattended]` (section 22).
- **Environment:** setup script `npm ci` (and `npx playwright install chromium` when it succeeds);
  network level Trusted, plus the project's hosts when E2E needs them. No secrets in environment
  variables; credentials go through the cloud API-credentials feature or stay local.
- Routines cannot use ask prompts; anything that would ask is denied (evidence 20.5). The harness
  never relies on an ask rule in unattended mode.
- `docs/CLOUD.md` (Spanish) is the step-by-step setup guide.

Before an `rb:needs-local` escalation a cloud run tries, once each: the preinstalled Chromium
(`PW_CHROMIUM_PATH=/opt/pw-browsers/chromium`, read by configs from `rb-e2e-writer`), installing a
tool the project names from a package registry without sudo, and `raw.githubusercontent.com` for
a download the proxy blocks on `github.com/.../raw/` (rb-verify preconditions, "Before needs-local").

## 11. The cycle (rb-cycle, one bounded pass)

1. `rb control ensure`; stop switch check; `rb lock acquire`. If locked, post nothing and exit.
2. `rb sync`: tasks whose PR merged become `done`; closed issues; merged branches cleaned;
   stale `rb:in-progress` labels repaired. A claim is stale only when its label is older than the
   lock this run holds (issue events API); the run's own claims, and claims it cannot date, stay.
   The open bookkeeping PR of an earlier run is applied to the checkout (`rb bookkeeping carry`).
3. Baseline: run Verification on the default branch; compare with `docs/rockbuilt/known-failures.json`
   (ratchet). New failures stop the cycle and escalate; known failures do not.
4. Answers: issues where the human answered (`rb:approved`, or `rb:needs-human` removed with a
   reply) return to the queue.
5. Queue: ready tasks (approved specs, status todo, dependencies done or merged), `rb:task` and
   `rb:bug` issues from trusted authors (OWNER, MEMBER, COLLABORATOR), CI failures on open
   `rb/*` PRs, and feature verification (rb-verify) for a spec whose tasks are all done and that
   has no test report yet (its PR is human-only). Issues carrying a spec task marker are built
   only from the approved tasks.md, never as standalone issues. Up to `Max tasks per run`.
6. For each task: the build loop (section 12). Parallel batches when `rb parallel` allows.
7. Merge train over eligible PRs (section 8). After every item, `rb bookkeeping save` pushes
   tasks.md, progress.md and LESSONS.md to the day's `rb/bookkeeping-<date>` PR from a temporary
   worktree: they never enter a task commit, and a session that dies keeps them.
8. `rb bookkeeping save --final` (also leaves the checkout clean); `rb digest post`; `rb lock release`.

Hard limits per run: `Max tasks per run`, kickback budget 2 per task, 3 consecutive blocked tasks
stop the run, stop switch checked between steps.

## 12. The build loop (per task)

1. **Stale check.** If the latest plan comment exists and none of its Affected files changed on the
   default branch since the plan's `base=<sha>`, reuse it; otherwise (re)plan.
2. **Plan.** Dispatch `rb-planner`. The plan includes `Risk and cost` (declared tier with reasons).
   Compute `rb risk --files <affected>`; final tier = max. Post the plan with
   `<!-- rockbuilt:plan base=<sha> tier=<A|B|C> -->`.
3. **Security read, then questions.** Tier C plans and plans touching personal data first get the
   security reviewer in `Mode: plan` (every RESOLVED decision against requirements.md), its
   verdict posted on the issue with a `mode=plan` status line; `rb escalate --kind human` refuses a
   tier C plan without it (only the plan's first escalation, from trusted authors; an issue already
   approved, built or blocked is never held by it). Then the questions: ADVISORY take the default; BLOCKING answer from
   spec, ADR or code when possible (`RESOLVED (orchestrator-proposed)`), otherwise escalate, with
   the security findings in the question. The planner's message is saved to
   `.rockbuilt/plans/<id>.md` at once and every later step reads that file; the planner keeps it
   under about 12,000 characters and proposes a split instead.
4. **Tier C:** escalate the plan for approval and move on (unless already approved).
5. **Implement** on `rb/<id>-<slug>` (a worktree in parallel mode) with `rb-implementer`.
6. **Mechanical check** by the orchestrator: Verification commands; UI-touching tasks also run the
   E2E specs the diff touches or the task's Verify names, never the whole suite (CI runs it), when a
   browser is available (else `rb:needs-local` note, not a failure); compare against the
   baseline and the known-failures ratchet; reconcile changed files with the report.
7. **Recompute tier** with `rb risk` on the real diff; if it rose to C, escalate before review.
8. **Collapse** to one commit before the first push; record the head SHA. A pushed branch is never
   rewritten: each later fix (kickback, CI fix) is one commit on top, since the merge squashes.
9. **Verifier** (all tiers). **Blind auditor** (B and C), never in the directory the verifier
   mutates. **Security reviewer** (when flagged). Any finding from any of them is a kickback;
   budget 2 shared; then `rb:blocked` + escalation. Report inaccuracies that change no behavior
   are `Report corrections`, fixed in the PR body. After a kickback, section 8.3 decides which
   reviews carry forward; a re-audit judges only failed criteria and those the change can reach,
   starting from the auditor's previous verdict, kept on the task issue (`rockbuilt:audit`).
10. **Push and PR** via `rb gh pr-create` with the template; labels `rb:tier-<x>`, `rb:pr-open`.
11. Tier A/B: the PR enters the merge train. Tier C: waits for the human.
12. Update tasks.md status and decision log, timing, LESSONS for real gotchas.

The orchestrator never edits code to fix findings, never verifies its own work, and never merges
outside `rb merge-gate`.

## 13. Safety model

Layers, from strongest to weakest:

1. **GitHub side.** `rockbuilt-ci` (verification, secret scan with gitleaks, a warning on
   harness-file changes; it runs on PR open, push and reopen, not on label changes), branch protection when available, and `rb merge-gate` as the only merge path.
2. **Permissions** in `.claude/settings.json` (and `.cursor/cli.json`): narrow allow rules; deny
   `Read(./.env*)`, force pushes, `reset --hard`, `git clean`, `rm -rf` variants,
   `git checkout -- .`, `git restore .`, `npm exec`, `npx -y` of unknown packages is not allowed
   by default.
3. **Guard hook** (`tools/rockbuilt/guard.mjs`, one script, payload normalizers for Claude Code,
   Cursor and Codex). Rules:
   - Everyone: no push to the default branch (also written `heads/main` or reached by a wildcard
     refspec, or by `push.default=matching` or a configured `remote.<name>.push` when no branch is
     named, rockbuilt #51; also no matching refspec `:`, no refspec starting with `-`, no
     `--git-dir`/`--work-tree` with push, and no `GIT_*` variable set or exported in front of a
     command, no mirror remote, no `git clone --config`, and no push line that also changes git's
     environment with `set -a`, `source` or indirect exports), no write to a `.git` directory or the
     git config by any tool (destinations only; symlinks resolved; inline interpreter code naming
     them refused; git's lock, rebase and merge state may be removed), no force push, no `git push --all/--mirror`, no push of an unpushed
     commit with a secret-shaped literal (section 25.3), no reading `.env*` through shell commands (`cat`, `less`, `type`, `Get-Content`, `node -e`
     readers mentioning `.env`).
   - Write roles (rb-implementer, rb-e2e-writer): deny any command that mentions `git` or `gh`
     as a word anywhere (catches `node -e`, `npm exec -c`, `cmd /c`, `pwsh -c`, `bash -c`),
     deny shell writes to protected paths (`.claude/`, `.cursor/`, `.codex/`, `.agents/`,
     `AGENTS.md`, `CLAUDE.md`, `tools/rockbuilt/`, `.github/`, `.env*`).
   - Read-only roles (scout, planner, task-reviewer, verifier, auditor, security-reviewer,
     healer): **allowlist**. Only read commands (`ls`, `cat` of non-secret files, `rg`, `grep`,
     `find` without `-exec`/`-delete`, `head`, `tail`, `wc`), read-only git (`status`, `diff`,
     `log`, `show`, `rev-parse`, `ls-files`, `merge-base`, `blame`; `grep` without
     `-O`/`--open-files-in-pager`), test runners (`npm test`, `npm run test*`, `npx playwright
     test`, `node --test`, `pytest`, `npm audit`), and for the verifier only `git restore
     <single tracked file>`, plus the exact commands declared under `## Verification` and `## E2E`
     in AGENTS.md. Everything else is denied, including interpreters with `-e`/`-c`. rb-auditor
     may also Write, only under `.rockbuilt/audit/` (symlinks resolved, a symlinked audit dir is
     refused).
   - Every subagent: no Edit/Write on protected paths (symlinks resolved with realpath; `.git/`
     and `.husky/` included, since their hooks and config run with the orchestrator's
     credentials), no `rb merge-gate`, `rb gh`, `rb lock`, `rb control`, `rb digest`. rb-verifier
     may Edit existing files only (no Write).
   - Everyone, the main session included: no `.env*` or `*.env` through Read, Grep or Glob, and no
     deploy or cloud CLI that can spend money or change live systems (`vercel` outside `dev`,
     `netlify deploy`, `fly deploy`, `wrangler deploy`, `supabase db push` or anything `--linked`,
     `aws`, `gcloud`, `az`, `heroku`, `terraform apply`, `pulumi up`, also through `npx`, `pnpm
     dlx`, `npm exec`). Those are tier C escalations.
4. **Agent instructions.**

The guard is a tripwire, not a sandbox. It must never be the only thing preventing harm.

**Known limit: one identity.** In cloud routines the orchestrator acts with the owner's GitHub
token, so anything the human can do on GitHub (add `rb:approved`, comment an answer, pass
`--human-approved`), a misbehaving orchestrator could also do. The harness reduces it (markers on
every harness comment, `--human-approved` only when the human asked in the current conversation,
the digest records every human-approved merge, `rb:approved` is added by a skill only when the
human approves in the current conversation, with a comment quoting their words) but cannot
remove it without a separate bot identity for the harness (roadmap).

## 14. Costs

Anything that may cost money is tier C and is asked first, with an estimate:
paid APIs or SDKs, new third-party services or accounts, infrastructure, paid plan upgrades
(including GitHub Pro), and running E2E or evals against paid endpoints. Tests and CI use mocks
for paid services. Evals that call a paid model run only after the user approves a budget, recorded
in AGENTS.md `Paid services`. GitHub Actions on a free private repo has a monthly free quota; when
exhausted, Actions stop (no charge unless the user set a spending limit). `rockbuilt-ci` runs on
PR open, push and reopen only (not on label changes) to save minutes. `rb doctor` warns when the
repo has deploy config (`vercel.json`, `netlify.toml`, `fly.toml`, `render.yaml`, `wrangler.toml`,
`railway.json`, `railway.toml`, `app.yaml`, `Procfile`):
if the host deploys the default branch on push, every automatic merge reaches production, so the
user should confirm previews or choose `Autonomy: supervised`.

## 15. Spec, tasks and plan formats

Unchanged from v0.2 except:

- **requirements.md**: EARS criteria with IDs `R<n>.<m>` and verification tags `[unit]`,
  `[integration]`, `[e2e]`, `[eval]`, `[manual]`; header `Status: draft | approved | Date: ...`.
- **design.md**: traced to requirements; Mermaid; workflow vs agent; data; interfaces; errors;
  security; testing; alternatives.
- **tasks.md**: blocks `## T<n>: title` with `Purpose`, `Covers`, `Size`, `Depends on`, `Files`,
  `Verify`, `Issue`, `Status`, `### Decision log`. `rb tasks` is strict: unknown keys or statuses
  are errors (it accepts Spanish synonyms: Estado, Cubre, Tamaño, Depende de, Archivos, Verificar,
  and statuses hecho, pendiente, en progreso, en revisión, bloqueado). Size limits, also errors, for tasks
  still `todo`: at most 8 `Files` and 4 `Covers` per task, and `Size: L` only with its reason
  (`Size: L (<why it cannot be split>)`). A task no reviewer can hold in mind gets a shallow
  review, in any project.
- **Plan** (issue comment): marker `<!-- rockbuilt:plan base=<sha> tier=<x> -->`; sections
  Summary, Acceptance criteria, Size, Affected files, Claims this change falsifies, Data / schema
  impact, **Risk and cost** (tier and reasons; any cost with an estimate), Implementation steps,
  Testing approach, Risks, Verified facts, Open questions, Follow-ups, Out of scope.
- Ids: `T<n>` tasks, `B<n>` bugs, `i<n>` standalone issues, `L<n>` local bugs without GitHub.
  Branches `rb/<id>-<slug>`.

## 16. Rigor ladder

| Change | Path |
|---|---|
| New project | rb-kickoff, rb-spec (human approves), then rb-cycle runs tasks, build, merge |
| New feature | rb-spec (human approves), then autonomous |
| Prototype or demo with a deadline | `Mode: prototype` in the issue: no spec, verifier and auditor still run, tier rules still apply |
| Bug | rb-fix (reproduction first; manual reproduction with evidence when automation is impossible) |
| Small bounded change | an `rb:task` issue; the cycle takes it |
| Small change the owner asks for in a session | rb-quick (section 26): one batch, mechanical check per change, one review of the batch before "done" |
| Refactor | short spec with "behavior unchanged" |

## 17. Baseline ratchet

`rb baseline` runs the Verification commands and records per-command exit codes and counts
(parsed from common runners). `docs/rockbuilt/known-failures.json` lists failures accepted as
pre-existing (written by rb-adopt with the user's agreement, or by `rb baseline --accept`). A run
is green when no failure outside that list appears. The list may only shrink automatically; adding
to it is tier C. In worktrees, `rb` reads the baseline of the main checkout
(`git rev-parse --git-common-dir`).

## 18. Portability

| Capability | Claude Code | Cursor | Codex (experimental, untested) |
|---|---|---|---|
| Contract | CLAUDE.md -> @AGENTS.md | AGENTS.md | AGENTS.md |
| Skills | .claude/skills | .claude/skills | .agents/skills |
| Agents | .claude/agents | .claude/agents (`readonly` honored) | .codex/agents/*.toml (generated) |
| Guard | .claude/settings.json hook | .cursor/hooks.json (`failClosed`) | .codex/hooks.json |
| Permissions | .claude/settings.json | .cursor/cli.json | sandbox + rules (manual) |
| MCP | .mcp.json | .cursor/mcp.json | .codex/config.toml |
| Unattended | Routines | Cloud Agents automations | codex exec |

Where a tool cannot enforce a rule, `rockbuilt-ci` and `rb merge-gate` are the enforcement.

Known limit: the guard learns the role from the hook payload (`agent_type`) in Claude Code. Cursor
and Codex do not send it, so role rules there apply only when the session sets `ROCKBUILT_ROLE`;
otherwise the guard applies the rules that hold for everyone.

## 19. Verify gates, memory, retro

As in v0.2: rb-verify runs security, E2E (1 happy path and 2 failure cases per flow, Playwright,
spec-derived) and evals (dataset with ground truth, code graders first); it never writes app code.
progress.md, decision logs, ADRs and LESSONS are the memory. rb-retro sorts findings into project
gotcha, project config or harness problem and files harness problems on ragarciaga/rockbuilt.
Exception for cloud runs: E2E that needs a browser the environment lacks becomes `rb:needs-local`.
A fourth gate, **Goal**, runs last on every feature: the blind auditor in `Mode: goal` receives
only the AGENTS.md Goal, the brief's problem and users, and the requirement statements, and walks
the feature as that user through the real entry points. `partial` or `no` is a blocker task when
the requirements cover it, and a human escalation when they do not (the spec missed it). Every
criterion can pass while the feature misses why it was built; nothing else in the loop checks that.
The implementer's evidence pass also runs a touched entry point exactly as the README or `## Run`
documents it.

## 20. Evidence log

1. 2026-10-09, v0.1 live eval: `fix` without GitHub skipped planner and verifier and verified its
   own work. Fixed by degraded mode: losing a tool never removes a gate.
2. 2026-10-09, cloud probe: `gh pr view`, `gh label list`, `gh pr create` fail with "GitHub
   GraphQL is not available from Claude Code sessions". REST via `gh api` works for issues,
   labels, comments, PR create, PR merge, check-runs. Git data API writes (refs, blobs, trees) are
   blocked; branch pushes via git work; tag pushes are blocked.
3. 2026-10-09, cloud probe: branch protection API returns "Upgrade to GitHub Pro or make this
   repository public" on the user's free plan; native auto-merge is not allowed.
4. Docs (code.claude.com/docs/en/cloud-environments): plugins declared in project settings are not
   installed in cloud sessions; repo `.claude/skills`, `.claude/agents`, hooks in
   `.claude/settings.json` and `.mcp.json` are part of the clone and load.
5. Docs (routines, permission modes): routines run without approval prompts; content-matched ask
   rules have no prompt to fall back to and are denied; deny rules apply. Routine GitHub triggers
   cover pull_request and release only; schedules have a 1-hour minimum.
6. 2026-10-09, devil's advocate review of v0.2: guard bypasses through `node -e`, `npm exec -c`,
   `cmd /c`, `pwsh`; scout could run `git restore .`; `Bash(npm *)` allowed everything; no deny on
   reading `.env`; dependencies only counted done after `/rockbuilt:merge`; worktree baselines
   compared against themselves; tasks.md parser silently ignored Spanish keys.
7. v0.2 live eval: adopt installed a template CLAUDE.md and recorded a false red baseline.
8. 2026-10-09, devil's advocate review of v0.3 (confirmed by running code): the paid-SDK check
   whitelisted every SDK named in the vendored `tools/rockbuilt/lib/risk.mjs`; tests and evals
   could import paid SDKs at tier A; `docs/rockbuilt/known-failures.json` and spec requirements
   were tier A/B; `scripts`/`overrides` in package.json escaped the dependency floor; bookkeeping
   accepted renames into bookkeeping paths and omitted patches; `.git/hooks` was writable by the
   implementer; a commit status could stand in for CI; harness comments without markers could be
   read as human answers; deploy CLIs were not blocked.
9. 2026-10-09, second review of v0.3 (confirmed by running code where noted): `rb baseline
   --check` on a task branch reused the cached default-branch result and never ran the branch
   code (confirmed); an approving answer made the plan stale, so tier C looped every night;
   uncommitted bookkeeping edits (task claim, LESSONS) raised every task to B or C (confirmed);
   the CI harness-file step failed every bookkeeping PR that touched LESSONS; the auditor could
   pass with no UI criterion observed because nobody started the app; a `needs-local` audit
   left the PR stuck; dead runs left `rb:in-progress` forever; package scripts, `pnpm exec`,
   `yarn <bin>`, `.bin` paths, prisma/drizzle push and stripe escaped the cost guard (confirmed);
   CI used the npm cache without a lockfile; the cycle never ran feature verification; escalations
   produced no notification because GitHub does not notify the owner of his own token's actions.
10. 2026-10-09, live test on a private sandbox repo (ragarciaga/rockbuilt-sandbox), real GitHub
   and real Actions: tier A and B PRs merged through `rb merge-gate` only after green
   `rockbuilt-ci`; a push after review was refused (`stale-head`); a B label hiding a dependency
   and a ratchet change was refused as C; a bookkeeping PR merged and one injecting a task was
   refused; `rb revert` opened a human-only PR. Two unattended `/rb-cycle` runs with
   `--permission-mode dontAsk` (closest local stand-in for a routine): night 1 built a spec task
   (B, one verifier kickback for surviving mutants, blind audit) and an `rb:task` issue (A),
   merged both, opened bookkeeping and posted the digest (9 min, about USD 2.83 at API prices);
   night 2 merged that bookkeeping at start and ran feature verification (security found a real
   `__proto__` category bug), about USD 1.07. Found and fixed: the label-filtered issue list lags
   3 to 6 s (stop switch now also reads the control issue directly); `gh auth status` fails with
   the cloud's proxied token while REST works (doctor falls back to the API); the orchestrator
   wrote `R="node tools/rockbuilt/rb.mjs"; $R ...`, which matches no permission rule (skills now
   require literal commands); `echo`, `npm audit` and other read-only commands were missing from
   the allow list; a local headless run ignores project permissions until the folder is trusted.
11. 2026-10-09, final review against trail-blazer-flow: TBF requires the PR head to contain the
   base tip because `mergeStateStatus` depends on branch protection; confirmed live on the sandbox
   (a PR 2 commits behind reported `unstable`, not `behind`), so the gate now compares with the
   base. TBF closed git `-c` and alias bypasses (its #448, #449); confirmed here
   (`git -c alias.x='!vercel deploy --prod' x` and `git config alias.p 'push origin HEAD:main'`
   passed the guard), now denied for everyone. TBF limits LESSONS appends (one hunk at the end, 40
   lines, no HTML comments) because LESSONS is injected into every dispatch; bookkeeping now does
   the same and rejects HTML comments in every bookkeeping file. TBF retries transient GitHub reads
   once; `rb gh` now retries GETs once on 5xx, 429 or no status (writes never).
12. 2026-10-10, first night of the real scheduled routine on the sandbox (01:07 Bogotá, harness
   0.3.2, 14 min): it picked `rb:bug` #14, reproduced, planned (B), fixed, verified, audited and
   merged PR #16 through the gate, opened bookkeeping and posted the digest. Its own warnings, all
   fixed: the previous bookkeeping PR failed the new `behind` check (bookkeeping is now exempt:
   docs only, checked line by line); the verifier kicked back once because rb-fix did not pass the
   reproduction commit (now `Reproduction commit: <sha>`); `rb timing` rejected the `audit` stage
   rb-build names (phases now include audit, ci, merge) and `report --write` dropped earlier rows,
   which in a fresh cloud clone exist only in progress.md (rows are now merged). Also seen: merged
   `rb/*` branches pile up on GitHub, and a cloud session can neither delete remote branches nor
   change repo settings, so `rb doctor` checks "Automatically delete head branches" and the
   setup docs ask the owner to turn it on.
13. 2026-10-13, owner report: in a cloud project the timing table in progress.md was empty. The
   log (`.rockbuilt/timing.jsonl`) is gitignored and dies with the session, and an interactive
   `/rb-build` only published bookkeeping on the user's yes. Now every task PR carries
   `<!-- rockbuilt:timing task=<id> ... -->` (`rb timing line <id>`), `rb timing report` rebuilds
   the table from progress.md, those PR lines and the local log (freshest wins), and rb-build
   always publishes bookkeeping at run end when it changed.
14. 2026-10-13, owner request: a time report to cost hours and base an ROI on. What existed
   measured only agent minutes per phase; nothing measured the owner, who works on several
   projects at once, so a session clock would count the same two hours three times. Section 22
   (rb hours): attention marks from prompts (hook), the owner's own GitHub comments and manual
   entries, blocks with a gap and a tail, overlaps between repos split evenly; feature baseline
   from the owner at requirements approval and a planner estimate per task in the PR timing line.
   A blind review before merge found: marks could land in another attached repo (shell cwd), manual
   entries were halved by overlapping marks, parts could pass GitHub's comment size limit and
   fail forever, retried tasks doubled the estimate, a busy repo hid comments past 2000, two
   hours issues hid one, and repo names compared case-sensitively. All fixed with tests.
15. 2026-10-14, 3d_brain nights (cycle-d52a895-vxmo, cycle-97d0089-tqje, cycle-026d53f-mxwp;
   digests on its issue #1): the E2E job (fixed 30 min) was cancelled twice at 30 min with every
   test green, the suite taking 24 to 27 min with 2 workers, and one test passed its 180 s limit
   under shared CPU; now `E2E shards: <n>` runs the suite in n jobs (section 21) behind one
   `rockbuilt-e2e` check. Re-reviews after update-branch found nothing in five PRs (section 8.3).
   `rb gh issue-edit --add-label` was silently ignored (unknown flags now fail; issue-edit takes
   `--add-label`/`--remove-label`); PRs reached the gate without `rb:tier-b` (pr-create labels the
   tier from the body marker); `rb sync` left tasks undone when an id existed in several specs
   (the PR body now repeats the task marker, and sync reads the spec from the closed issue) and
   deleted local branches of open PRs (`git branch -d` accepts a branch merged into its own
   upstream; sync now deletes only merged-PR tips or branches contained in the default branch,
   never an open PR's); the auditor saw the verifier's mutation probe when both ran in one
   directory (it runs after the verifier, or in its own detached copy).
16. 2026-10-14, 3d_brain (harness 0.5.0), the project's own write-up: local E2E ran whole spec
   files nobody touched (10 min in T10; the CI runs the full suite anyway), so implementer,
   verifier and the mechanical check now run only the touched specs (`rb verify-cmds E2E --only
   ... --grep ...`); a kickback that changed only an e2e spec re-ran auditor and security, and
   review-delta called a squashed stacked base "different" (section 8.3, now by content); a
   wrong RESOLVED decision surfaced in the security review after implementing (about 45 min), so
   tier C and personal-data plans get a security review in `Mode: plan`; the timing table showed
   only plan and implement while reviews and CI were the wait (every stage is timed, `rb timing
   line --pr` adds post-PR minutes to the PR line, the digest shows phases); the auditor took 12
   to 32 min and re-audited every criterion (time budget, scoped re-audit); a miscounted report
   cost a kickback (the verifier now lists `Report corrections`, not findings); a mutation of a
   test predicate was denied by the auto-mode classifier and an auto-retrying assertion let a
   mutant survive (rules in the agents and the e2e reference); four bookkeeping PRs in one day
   and a `git apply --3way` "does not match index" (one bookkeeping PR per day; the previous
   patch is applied before `rb sync` touches tasks.md; the LESSONS append cap of a bookkeeping
   PR rises from 40 to 120 lines, since one PR now holds a day); the guard missed `git` spelled with
   spliced quotes (`g''it`); a flaky e2e test passed on re-run (`rb flaky record/list`).
17. 2026-10-15, 3d_brain run on harness 0.6.0, the session's own list, by time lost: serial
   merges left every other PR behind; #165 was updated because a bookkeeping PR merged, #167
   twice, each time a 15 min CI and a verifier dispatch only to confirm nothing changed (about
   45 min). Now the gate accepts a PR behind only on bookkeeping, and the identity confirmation
   is `rb review-delta --line`, no agent (section 8.3). `rb sync --run` cleared the run's own
   `rb:in-progress` on #149, #162 and #163 (now only claims older than the lock). "One commit
   per PR" without force push forced a new branch and PR for #150 (pushed branches now take fix
   commits on top; a proposed `comments-only` class was rejected: `gitleaks:allow`,
   `eslint-disable` or `@ts-ignore` change what is checked). The cloud stop hook demanded a
   commit while bookkeeping sat uncommitted (`rb bookkeeping save` after each item). Re-audits
   redid every criterion because the earlier verdict lived only in a dead session's transcript
   (the verdict is kept on the task issue). Two `needs-local` escalations ran in the cloud once
   tried: `bpy` installed with pip, and Playwright needed `PW_CHROMIUM_PATH=/opt/pw-browsers/chromium`
   (a ladder before needs-local; Blender itself stays project knowledge, not harness). Writing the
   planner's plan to a file was deferred until a second project reports it.
18. 2026-10-16, issues #17 and #19 (3d_brain, the second on 0.7.0 with 12 PRs in one night) and
   the eval `build-tier-c-escalates`, failing on 0.6.0 and 0.7.0: the orchestrator escalated the
   planner's open question and never reached the plan's security read (now first, and checked by
   `rb escalate`). The lock went stale at 189 min mid-run (renewal). Six PR bodies were rewritten
   by hand to replace one status line (`rb gh pr-line`). Plans of 30k to 44k characters had to be
   recovered from a transcript (the plan file, a length limit and task size limits). A test green
   while the documented command failed (the documented path in the evidence pass). PRs behind
   only on documentation re-ran a 25 min CI: not patched per file type; the merge queue (0.9.0,
   section 8.4) tests the combination once instead. Speed had no quality counterpart: `rb quality` (section
   23), and the goal gate (section 19).
19. 2026-10-22, 3d_brain on 0.9.0, the brain session's diagnosis and issues #22 to #38. Most
   steps an interactive session had to remember were skipped: verdicts lived only in the chat, so
   `rb quality` stayed empty (#34); the session and the nightly cycle took the same issue, and the
   cycle's sweep dropped the live claim because it was older than the lock (#35); status lines
   were typed by hand with typos (#38); conventions and LESSONS entries were not applied unless the
   prompt repeated them (#37; three verifier rounds in one task were comments left in the old
   language). The remaining issues were false positives and missing tools: a URL inside a test
   raised the tier to C (#23, #31) and the PR label disagreed with the gate after a full CI wait
   (#29); a base change only in progress.md forced a full re-review (#24); a cancelled E2E shard
   gave no hint (#25); no CI logs for reviewers (#26); no project labels (#27); the verifier ran
   on an uncommitted tree, where `git restore` would have erased the implementation (#28);
   markers and the control issue were read from any author on a public repo (#30); a `[manual]`
   criterion left the auditor `incomplete` (#32); skills sent PR text to the chat language (#33);
   layout tasks were planned without measuring and judged at one viewport (#36). Also seen:
   `/opt/pw-browsers/chromium` does not exist in every cloud image, and `rb protect` set
   `strict`, which would block the merge queue. All of it is section 24.
20. 2026-11-01, 2brain-logic F4 (installer) on 0.10.0, issues #41 to #44: 24 tasks, almost all S
   or M with 3 to 5 h estimates, each with planner, implementer, verifier, auditor and in practice
   the security reviewer (35k to 75k tokens per agent, 300k to 450k per task). The largest cost
   was re-confirming the auditor and the security review after every merge from main that did not
   touch the task (T6, T9, T11, T14): the merge train already carried them, but `/rb-merge` and
   the interactive path sent the session back to the reviewers (#43). The security reviewer ran
   on almost every task because the planner flagged anything touching git, ssh, env or stdin,
   and passed every time (#42). A public ed25519 key literal in a test failed gitleaks on a pushed
   commit, and the force push to replace it was denied, so the PR was replaced and all three
   reviewers re-confirmed (#44). Small tasks paid the whole review (#41); the reviewers still
   found real defects in small tasks (T5, T11), so the blind audit stays on every tier B task and
   only the task count shrinks. Section 25.
21. 2026-11-01, the F4 and F5 retro of the same project (97 PRs, no revert, no escaped defect;
   the blind auditor caught real defects the verifier passed, T16 the most serious), issues #45 to
   #49 and new evidence on #42 and #43: four bookkeeping PRs needed a manual base retarget (#45);
   the cloud stop hook fired more than 30 times for tasks.md alone, each answered with another
   save (#46); a `task=F5-T14` prefix made the gate refuse an approved PR (#47); the verifier
   failed 5 of 12 tasks for guards no test exercised (#48); timing was empty for 40 tasks because
   the orchestrator never called `rb timing` (#49). On #42: 9 security reviews in F5 returned
   notes, no blocker; 23 security kickbacks in 97 PRs, mostly in auth and installer features. On
   #43: a bookkeeping merge forced the auditor and security reviewer to restate verdicts on a task
   whose diff had not changed. Also PR #40: the CI template ran Node 22 whatever `.nvmrc` said.
   Section 25.
22. 2026-11-10, 2brain-logic on 0.11.1 and comms-reporting, issues #55 and #63, and the owner on
   2026-11-11: most work arrived as chat requests ("build it", "fix it", "add a restart policy").
   No skill fit "the owner asks, change now", so 13 PRs in two days (2brain-logic) and 12 PRs
   (comms-reporting) went in with no task issue, no reviewer and no timing, merged by hand in the
   GitHub UI; one carried a lint error judged passing from the last output line. The two reviews a
   session started on its own found 5 and 8 real defects. The owner's complaint was the other
   side: simple tasks took hours and too many tokens, because every task paid the whole loop
   (section 20.20: 300k to 450k tokens per task). Section 26.
23. 2026-11-10, issues #54 and #64. comms-reporting was kicked off with "the harness is activated
   after the first version" in the brief: no vendoring, a month in production, 12 PRs and 81
   commits with no review. 2brain-logic (public repo, so protection was free) never ran `rb
   protect`; the owner merged in the GitHub UI and two PRs with a failing `rockbuilt-ci` reached
   main, red for about a day. The only signal was a doctor WARN nobody ran. Section 27.
24. 2026-11-10, issues #56, #57, #59, #65, #66 and #67 (2brain-logic and comms-reporting).
   progress.md stayed nine days old over 13 merges and reached 857 lines; the first real deploy of
   2brain-logic came nine days and five features after the skeleton and found three live-only
   defects; Railway deployed every merge and twice served a stale asset while "merged" was
   reported as done; two features were built on workflow and quota assumptions the owner never
   confirmed; the auditor's browser checks were rebuilt from scratch three times without a seed.
   Section 28.

## 21. rb command interface (binding for skills and the CLI)

All commands: `node tools/rockbuilt/rb.mjs <cmd> ...`, `--json` for machine output, exit 0 ok,
1 error, 2 usage, 3 "not eligible / not allowed" (decision commands).

| Command | Purpose |
|---|---|
| `vendor [--tools claude,cursor,codex] [--type web,ai,automation] [--lang es] [--from <harness root>]` | Install or update the harness in the current repo (section 3.2). `init` is an alias |
| `doctor` | Environment and contract checks, including protection mode (`github` or `rb-only`), CI presence, harness version |
| `verify-cmds [Verification|E2E|Evals|Setup]` | Commands parsed from AGENTS.md (fallback CLAUDE.md) |
| `baseline [--check] [--accept]` | Run Verification, ratchet against docs/rockbuilt/known-failures.json; `--accept` adds current failures (tier C, human) |
| `tasks <spec-dir>` | Parse tasks.md strictly (Spanish synonyms accepted), coverage vs requirements |
| `parallel <spec-dir> [--ids] [--max]` | Disjoint batches |
| `worktree add|remove|list` | As in v0.2 |
| `timing start|end <task> <phase> \| line <task> [--est <hours>] [--pr <n>] \| report [--write]` | Phase minutes (`kickback` is stored as `fix`; a start of a phase already open is a no-op; `claim`, `gh pr-create` and a merge also record phases, section 25.8); `line` prints the PR machine line with the minutes since the last printed line (`--pr` adds them to the line already in that PR's body), with the planner's Human estimate as `est=`; `report` merges progress.md, rb/* PR bodies and the local log |
| `hours [report] [--repos a/b,c/d] [--since d] [--until d] [--gap 10] [--tail 5] [--csv f] \| log <minutes> [--ref] [--spec] [--at] [--note] \| mark\|flush --hook` | Section 22: the owner's attention hours by repo, feature and task, with agent minutes and baselines |
| `verify-cmds E2E --shard <i/n>` | The E2E commands with Playwright's `--shard=i/n` on the suite line(s): `npx`/`pnpm exec`/`yarn playwright test` (optional `VAR=x` prefixes) or an npm/pnpm/yarn/bun script named `test:e2e`, `e2e`, `test:playwright` or `playwright`. Other lines (install, build, seed) run unchanged; a suite command inside a compound line (`&&`, `;`, `|`) is refused |
| `e2e-plan` | CI plan job: `has`, `total`, `shards` (key=value lines for `$GITHUB_OUTPUT`) from the `## E2E` section and the header `E2E shards: <1-8>` (default 1) |
| `review-delta --reviewed <sha> [--base <ref>] [--line --task <id>]` | Section 8.3: `identical`, `test-only` (exit 0) or `different` (exit 3), comparing file content at both heads over every path the task touched (tasks.md and progress.md differences ignored, LESSONS.md not), then the task's own per-file patches (section 24.5). `--line` prints the verifier identity line when identical and only merges follow the old head (exit 3 otherwise) |
| `verify-cmds E2E --only <specs> [--grep <t>]` | Local runs: the suite command with only those spec files and title pattern (never the whole suite locally; CI runs it) |
| `flaky record <test> [--pr <n>] [--note t] \| list` | Flaky candidates as marked comments on the control issue; `list` counts them across rotated control issues |
| `risk [--pr <n>] [--base <ref>] [--files a,b] ` | Tier from a diff: `{"tier":"A|B|C","reasons":[{"rule","path","detail"}],"security":{"required","reasons":[{"path","detail"}]},"quick":{"eligible","reasons","limits":{"lines","files"}}}` (sections 25.2 and 26) |
| `sync [--run <id>]` | Mark tasks done from merged PRs (via issue marker or branch name), clean merged local branches, repair labels; with the lock, clear `rb:in-progress` claims with no activity since the lock and none in the last 3 hours (section 24.1) |
| `claim <issue> --run <id> [--release \| --take]` | Section 24.1: label plus claim comment; exit 3 when another run holds a fresh claim (or, for `--release`, when this run is not the holder). `--take` only after the user confirmed |
| `ci wait <sha> [--timeout <min>] \| logs <sha> [--job <name>] [--tail <n>]` | `wait`: until `rockbuilt-ci` (and `rockbuilt-e2e` when the project has E2E) exist and every check completed; exit 0 green, 1 red, 3 still running. `logs`: the failing job's log tail, or its annotations when the log is not readable |
| `browser` | Path of a preinstalled Chromium (`PW_CHROMIUM_PATH`, then `PLAYWRIGHT_BROWSERS_PATH` or `/opt/pw-browsers`); exit 3 when none |
| `secrets [--ref <branch>]` | Section 25.3: secret-shaped literals in the commits no remote has yet and in the working tree; exit 3 with `file:line (rule, commit)` |
| `bookkeeping carry --run <id>` | Run start: apply the open `rb/bookkeeping-*` PR to the checkout (plain `git apply`; exit 3 and untouched when it does not apply) |
| `bookkeeping save --run <id> [--final]` | Needs GitHub (exit 3 without it). The checkout's edits to tracked tasks.md, progress.md and LESSONS.md (a patch against its HEAD, never whole files or untracked files) applied in a temporary worktree at the default branch, `merge -s ours` the day's branch when it exists, push, open the PR when none is open; exit 3 when the patch no longer applies; `--final` restores those files in the checkout |
| `gh <op> [flags]` | REST GitHub layer, ops below |
| `merge-gate <pr> --run <id> \| --human-approved [--dry-run]` | Section 8. `--run` must match the lock holder. `--human-approved` allows tier C and human-only kinds only when the human asked in the current conversation |
| `revert <pr>` | Create branch `rb/revert-<pr>`, `git revert` the merge commit, push, open PR labelled `rb:tier-c`, `rb:needs-human` |
| `control ensure` | Find or create the control issue, print its number |
| `lock acquire --run <id> | release --run <id> | status` | Lock on the control issue (3 h staleness; the same run renews it after 30 min; `status` gives `runMinutes` and `ageMinutes`) |
| `queue build --run <id> --prs a,b,c \| done --run <id>` | Section 8.4: the merge queue branch and its records; `done` deletes the run's queue branches |
| `quality [--since d] [--until d]` | Section 23: merged task PRs, kickbacks by source, reverts, bugs traced to merged PRs |
| `stop status` | Exit 3 when the stop switch is on, 0 otherwise |
| `escalate <issue> --kind human|local --title <t> --body-file <f>` | Label + comment, never waits |
| `digest post --file <md>` | Append the run digest to the control issue |
| `protect` | Configure required checks when the plan allows it; otherwise explain and exit 3 |
| `labels` | Create the `rb:*` labels that are missing (same as `rb gh labels-ensure`) |
| `attack scope --words <t> --targets a,b [--until] \| scope show \| scope revoke \| check <target>` | Section 34: the owner's approved attack scope on the control issue; `show` and `check` exit 3 when none is in force or the target is outside it |
| `explore start <slug> [--hours 2] \| check <slug>` | Section 33.1: the exploration clock in `.rockbuilt/explore/<slug>.json` (on `rb/explore-<slug>`, at most 8 h); `check` exits 3 when the time is up |
| `calibration add <task> --score <n> --cost <usd> --cap <usd> [--lower-is-better] [--ref <sha>] \| show <task>` | Section 33.2: one iteration in `.rockbuilt/calibration/<task>.jsonl`; `kept` only when it beats the best; exit 3 at the cap or after 3 iterations without improvement |

`rb gh` ops (all print JSON): `issue-create --title --body-file [--label a,b]`,
`issue-edit <n> [--body-file] [--title] [--state open|closed] [--add-label a,b] [--remove-label a]`, `issue-comment <n> --body-file`,
`issue-view <n>` (includes comments and author_association), `issue-list [--label a,b] [--state]`,
`label-add <n> <labels>`, `label-remove <n> <label>`, `labels-ensure`, `label-create <name> [--color hex] [--description t]` (project labels, never `rb:*`),
`pr-create --head --base --title --body-file [--label a,b] [--draft]`, `pr-view <n>`,
`pr-list [--state] [--head-prefix rb/]`, `pr-files <n>`, `pr-comment <n> --body-file`,
`pr-update-branch <n>`, `pr-edit <n> --body-file`, `pr-line <n> --line <machine line> | --stage <rb-agent> [--task <id>] --outcome <o> --head <sha> [--identical-to <sha>] [--app-identical-to <sha>] [--mode <m>]` (replaces the status line of the same stage, or the line of the same kind; the flags build and validate a status line), `checks <sha>` (with `started_at`, `completed_at`, `minutes`), `whoami`, `protection`. Optional `--repo owner/name`.
An unknown flag is a usage error (exit 2), never ignored. `pr-create` adds `rb:tier-x` from the
body's `<!-- rockbuilt:tier X -->` when `--label` carries no tier, and refuses a lower one. Run on the PR's head branch, it raises the marker and the label to `rb risk` of the real diff when that is higher (section 24.4).

Labels (exact, `scripts/lib/gh.mjs` LABELS): `rb:task`, `rb:skeleton`, `rb:bug`, `rb:quick`,
`rb:blocked`, `rb:in-progress`, `rb:pr-open`, `rb:level-1`, `rb:level-2`, `rb:level-3`,
`rb:unplanned`, `rb:parked`, `rb:attack`, `rb:launch-blocker`, `rb:feature`,
`rb:approval-pending`, `rb:tier-a`, `rb:tier-b`, `rb:tier-c` (read as levels), `rb:needs-human`,
`rb:needs-local`, `rb:approved`, `rb:hold`, `rb:stop`, `rb:running`, `rb:control`.

PR body machine lines (each on its own line):
`<!-- rockbuilt:status stage=rb-verifier task=<id> outcome=pass head=<sha> -->`,
`<!-- rockbuilt:status stage=rb-auditor task=<id> outcome=pass head=<sha> -->`,
`<!-- rockbuilt:status stage=rb-security-reviewer task=<id> outcome=pass head=<sha> -->`,
`<!-- rockbuilt:security required -->` when the security review applies,
`<!-- rockbuilt:tier <A|B|C> -->`, and `<!-- rockbuilt:timing task=<id> <phase>=<minutes> ... [est=<hours>] -->`
(informational; the gate ignores it). Every status line except a verifier `identical-to` line written by
`rb review-delta` (`by=rb-review-delta`, confirmed by the gate) needs the same verdict posted on the
task issue named by `Closes #n` or `Part of #n` (section 24.2).

## 22. Attention hours (rb hours)

Purpose: a base to cost the owner's hours and an ROI, per project, feature and task. Agent
minutes (section 21, `rb timing`) say where machine time goes; they are not billable time.

- **What is measured.** Attention, not sessions. A mark is a moment the owner touched a project:
  each prompt in a Claude Code session of that repo (`UserPromptSubmit` hook, `rb hours mark
  --hook`: UTC time, session id and branch; the prompt text is never stored). The project is
  `CLAUDE_PROJECT_DIR` (never the shell's cwd, which may sit in another attached repo), and a
  repo without `tools/rockbuilt/rb.mjs` is never written. Also each of the owner's
  own comments on its issues and PRs (comments with a `<!-- rockbuilt:` marker are the harness
  and are skipped), and manual entries (`rb hours log`) for work that leaves no mark.
- **Durability.** Marks live in `.rockbuilt/attention.jsonl` (gitignored) and the `Stop` hook
  (`rb hours flush --hook`) copies them after every reply to one comment per session on the
  repo's open `Rockbuilt hours` issue: edited in place, only the parts that changed, split by
  lines (900) and size (50,000 characters, under GitHub's 65,536 limit). State is one file per
  session (`.rockbuilt/attention-state/`), written after every API write. The issue rotates at
  1500 comments; the report reads every hours issue, open or closed. Edits are silent, but
  creating the issue and each session's first comment notify watchers of the repo.
- **Where it goes.** AGENTS.md header `Hours: github` | `local` (marks and `rb hours log`
  entries stay on the machine, `.rockbuilt/attention*.jsonl`: right for a client's repo, where
  timestamps and branch names would be visible; lost with a cloud container) | `off`. Unset means
  `github` on a private repo and `local` on a public one (checked at a session's first flush).
- **Whose time.** Only comments by the owner (`whoami`) on hours issues the owner opened count:
  collaborators run the same hooks, and on a public repo anyone can post a fake manual entry.
- Hooks print nothing, never fail the session and skip the 10 s GitHub retry. A prompt carrying
  `[rockbuilt:unattended]` is not a mark: every routine prompt ends with it (section 10).
- **Arithmetic.** Per repo, marks closer than `gap` (10 min) chain; a mark owns the time until the
  next one, the last one in a block owns `tail` (5 min). Segments of different repos that overlap
  in time share it evenly (k segments, 1/k each; a sweep line), so jumping between three projects
  for two hours adds up to two hours. Manual entries (ending at `--at`) are added in full, never
  split: they are time the owner states outright.
- **Attribution.** Branch `rb/<id>-...` or issue/PR number -> the `<!-- rockbuilt:task <id>
  spec=<dir> -->` marker of its issue or PR; a task id alone (branch before its PR, manual
  `--ref`) takes the spec when only one spec has that id; `rb/spec-<NN-slug>` is the feature's
  spec work, `rb/verify-<slug>` the spec whose folder ends in the slug; anything else is
  `(general)` of the repo (including attended work while the session sits on the default branch
  during parallel builds in worktrees). Agent minutes and `est=` come from the newest PR of each
  task: a retry `-r<k>` in the same checkout repeats them cumulatively; a retry on another night
  (fresh container) carries only its own attempt, so those minutes under-count.
- **Baselines.** The owner's number per feature (`Baseline: <h> h` in requirements.md, asked at
  requirements approval) and the planner's Human estimate per task (`est=` in the PR timing
  line). Both are shown side by side; the owner's number is the one to defend.
- **Report.** Markdown (features, tasks, the method) and CSV (`--csv`). Repos: `--repos`, else
  every repo where the owner opened a `Rockbuilt hours` issue (REST search) plus the current one.
  A cloud session reaches only the repos attached to it and its proxy refuses search (seen live
  2026-10-13), so there the report covers the current repo and says so; the cross-project split
  needs `--repos` with every project attached, or a run from the owner's computer.
  The hourly rate is never stored in a repo; it belongs in the owner's spreadsheet.
- **Known limits.** Thinking without touching anything and work in repos outside the report are
  invisible; a pause longer than `gap` inside a task splits it. Calibrate `gap` and `tail` against
  a week of hand-kept hours before quoting the numbers.

## 23. Quality (rb quality)

The harness exists to gain speed without losing quality, so speed numbers (timing, hours) need a
quality number beside them, from GitHub only:

- **Kickbacks by source**, per merged task PR. Verifier, auditor and security kickbacks are the
  failing verdicts posted on the task issue (section 24.2); mechanical and CI kickbacks come from
  the body line `<!-- rockbuilt:kickbacks mechanical=<n> verifier=<n> auditor=<n> security=<n>
  ci=<n> -->`, which is also the fallback for PRs from before 0.10.0. An auditor kickback is a
  defect the verifier passed; a CI one, a defect every local check passed.
- **Minutes per task**, from the timestamps of the issue record (claim, plan, first and last
  verdict) and the PR (opened, merged): to plan, plan to first review, review span, PR to merge.
- **Reverts**: `rb/revert-*` PRs opened in the period.
- **Escaped bugs**: `rb:bug` issues of the period whose body names a merged harness task PR
  (`#<n>`). rb-fix's issue asks for the PR that introduced the bug when it is known.

The digest shows the last 7 days; rb-retro reads the scope. A rising escaped-bug or
auditor-kickback count is a harness finding even when the times improve.

## 24. Mechanical bookkeeping (0.10.0)

Interactive sessions follow a skill by hand and forget prose steps that have no check (evidence
20.19). So every step whose omission hurts later is a command, and the gate or a later command
checks it.

1. **Claims.** `rb claim <n> --run <id>` adds `rb:in-progress` and a trusted comment
   `<!-- rockbuilt:claim run=<id> at=<iso> -->` (at most one per run every 30 minutes). It refuses
   (exit 3) when another run's claim is fresh. The holder is the fresh run whose claim streak
   started first, by GitHub's comment time; the command re-reads after posting, so two runs that
   claim in the same second agree. `--release` (holder only) ends a claim; `--take`, after the
   user confirmed, takes over (a resumed session with a new run id). rb-build and rb-fix call it
   at the start and again before each review. `rb sync --run` with the lock clears a claim only when its last activity
   (claim comment, any trusted rockbuilt comment, the label event) is older than the lock and
   older than 3 hours. An interactive session never holds the lock, so its live claim survives
   the nightly sweep (#35).
2. **Verdicts on the task issue.** Every verdict, pass or fail, is posted on the task issue
   (`rb gh issue-comment`, the agent's report ending with its `rb-status` line). The gate
   requires, for every status line in the PR body except `by=rb-review-delta`, a trusted comment
   on the `Closes #n` (or `Part of #n`) issue with the same stage, outcome and head, and the same
   task id when both name one, case aside (reason `verdicts`). A task PR that names no issue is
   refused. Only a verifier `identical-to` line written by `rb review-delta` and confirmed by the
   gate is exempt. PRs reviewed under 0.9 and still open need their verdicts posted (or a
   re-review) before they merge.
   `rb quality` reads reviewer kickbacks and timing from those comments (#34).
3. **Command builders.** `rb gh pr-line <pr> --stage --task --outcome --head [--identical-to]
   [--mode]` builds and validates a status line (#38). `rb ci wait <sha> [--timeout]` polls the
   checks (exit 0 green, 1 red, 3 still running) and `rb ci logs <sha> [--job] [--tail]` prints a
   failing job's log tail or its annotations; `rb gh checks` gives start, end and minutes (#26).
   `rb gh label-create` creates a project label, never an `rb:*` one (#27). `rb browser` prints a
   preinstalled Chromium (`PW_CHROMIUM_PATH`, then the newest `chromium-<n>` under
   `PLAYWRIGHT_BROWSERS_PATH` or `/opt/pw-browsers`); agents get it as `Browser path:`.
4. **Tier at PR creation.** `rb gh pr-create`, run on the PR's head branch, computes `rb risk`
   on the real diff and raises the body tier marker and the label when it is higher than the
   plan's, so the mismatch shows before CI, not at the gate (#29).
5. **Fewer false positives.** In a test file `rb risk` counts a host unless the line is an
   expectation (`expect(`, `toHaveAttribute`, an `href`), or unless nothing in the file reaches the
   network and the line names no base URL (#23, #31). tasks.md and progress.md never change the
   review-delta class (LESSONS.md does: agents read it as binding), and a task whose per-file
   patch equals the reviewed patch (index lines and hunk numbers aside) is `identical` (#24).
   Markers and the control issue are read only from trusted authors (#30).
6. **Agents read their own rules.** Every agent reads `.claude/LESSONS.md` itself, the
   implementer lists the conventions its diff touches before anything else, and the verifier
   requires `HEAD == Reviewed head` and a tree clean except bookkeeping files (#28, #37). The
   auditor reports a `[manual]` criterion it cannot observe as `needs-local`, which the human
   approval covers; `incomplete` is kept for an audit that could not finish (#32).
7. **Language split** (section 2, #33) and the **viewport matrix**: a layout criterion holds at
   320x568, 360x740, 390x844, 740x360 and 125 % root text, or the AGENTS.md `Viewports:` line;
   rb-build measures first (`rb-implementer` in `Mode: measure`) and the planner chooses from
   the numbers (#36).
8. **Small fixes.** `rb vendor` does not add the smoke spec to a project that has specs or a
   Playwright config (#22). The E2E CI job caches the browser, retries the install once, warns
   at 21 minutes and says "raise E2E shards" when a shard is cancelled by its timeout (#25).
   Kill by name is denied in every form (`pkill`, `killall`, a `pgrep` list into `kill`, `fuser -k`,
   `kill-port`) and so is kill by group (`kill 0`, `kill -1`): a process stops by its PID, or by
   its port through `lsof -ti:<port>` (#37). The workflow's bash blocks pass `bash -n` in the
   selfcheck. `rb protect` requires
   `rockbuilt-ci` (and `rockbuilt-e2e` when the project has E2E) without `strict`, which would
   block the merge queue (section 8.4).

## 25. Proportional review (0.11.0)

The review stays the same for every task that gets one; what changes is how often it runs and
which reviewers a diff needs (evidence 20.20).

1. **Carried reviews** (section 8.3, #43). The gate accepts any review line on an older head when
   the task's change is identical since then (same content, or the same per-file patch when the
   base changed other parts of the task's files). An update from the base that leaves the task's
   change alone costs one CI run, no reviewer.
2. **Security review from the diff** (#42). `rb risk --json` returns `security: { required,
   reasons }`. It is required by the floor paths (auth, permissions, payments, schema), project
   Sensitive paths, `.env` and similar files, dependency changes, paid SDKs, new external hosts,
   new secret-like env vars, and by added production lines that open an attack surface: request
   input, process spawns, file writes and deletes, raw queries, HTML or code injection sinks,
   uploads, and credential handling (hashing passwords, signing tokens, setting cookies). Mentions
   are not surface: a variable named `session`, a `Password` label, a regex `.exec(`, a client
   `api.get('/x')`, `express.json()` middleware. Test files, docs, a pure function or a CLI flag
   parser do not require it. A PR opened before 0.11.0 whose diff requires it gets the reviewer
   once on its head (merge train step 5). The gate refuses a PR that rb risk says needs it and whose body lacks
   `<!-- rockbuilt:security required -->` (reason `security`). The planner may add the review for
   a reason the diff does not show (personal data in a plain field, agent tools), never drop it.
3. **Secrets before the push** (#44). `rb secrets` scans the commits no remote has yet and the
   working tree, untracked files included, with gitleaks-shaped rules: private keys (a header
   with a key body, on one line or the next), cloud and SaaS token formats, JWTs, and
   generic-api-key (a key, token, secret, password or auth name assigned a value with entropy
   above 3.5, every match on the line, minus gitleaks' placeholder stopwords). Like gitleaks it
   skips `gitleaks:allow` lines, lockfiles and media, and the fingerprints in `.gitleaksignore`.
   A repo with no remote-tracking refs is scanned from the merge-base with the default branch. It runs in the mechanical check of rb-build and
   rb-fix, and the guard runs it on every `git push` (a hit denies the push: rewrite the unpushed
   commits). Inside the hook nothing the scanned repository defines may run (rockbuilt #52): git
   runs with `--no-textconv --no-ext-diff`, `core.fsmonitor=false`, no pager and no signature
   program (`log.showSignature=false`, `gpg.program=false`), and only the
   session's project and its worktrees (same git common dir) are scanned, never a repository a
   `git -C` names elsewhere. Commits already on a remote are not rescanned.
4. **A minimum task size** (#41). `rb tasks` fails on two `S` tasks not started whose files share
   a directory and that fit one task's limits (10 production files, 6 criteria since 1.1.0), unless one carries
   `Size: S (<why they stay apart>)`. Tasks on different sides of a tier floor (a dependency
   manifest, an auth path) are never paired. A lighter review for small tasks (no auditor) was
   proposed and declined: the F4 reviewers found real defects in small tasks; rb-retro measures
   the effect of 1 to 3 first.
5. **Bookkeeping without manual steps** (#45, #46). A bookkeeping PR whose GitHub file list lags
   behind the base (task PRs merged after the save) is checked against the live compare of the
   base tip and the head, which is what a squash lands. `rb bookkeeping save` pushes nothing when
   the edits equal the last save and that push is still the tip of an open PR; the files stay
   modified in the checkout until the PR merges.
   Hiding them from git (skip-worktree) to silence the cloud stop hook was declined: a later
   `git pull` would fail on a file `git status` does not show.
6. **Task ids** (#47). The gate matches a status line's `task=` case-insensitively and accepts a
   run prefix (`F5-T14` for `T14`); the reviewers are told to write the spec id.
7. **Safety steps** (#48). The plan has a `Safety steps` section: each guard, refusal or
   validation with the test that fails when it is deleted. The implementer deletes each step in
   its evidence pass (a step whose deletion passes needs a test first) and the verifier adds one
   mutant per step.
8. **Timing without the orchestrator** (#49). `rb claim` opens the task's plan phase, `rb gh
   pr-create` (body task marker) closes the open phases and opens ci, and a merge by `rb
   merge-gate` closes the rest. A start of a phase already open is a no-op, so explicit `rb timing`
   calls refine these marks without doubling them; a start older than 24 hours is left over (a PR
   closed unmerged, another spec's task with the same id) and is never reused or closed. All of it
   goes to the main checkout's log, also from a worktree. After a merge, `rb merge-gate` writes the
   task's minutes as the PR's timing line, so they reach GitHub without `rb timing line`.
   `rb timing report` warns about task PRs merged in the last 14 days with no minutes anywhere.

## 26. Quick mode (0.12.0)

A small change the owner asks for in a session goes through `rb-quick` (evidence 20.22). The
review is the one every tier B task gets; what changes is who implements and how often the review
runs.

1. **Routing.** The project CLAUDE.md says that every request that changes a file goes through a
   skill (`rb-quick`, `rb-fix`, `rb-build`, `rb-spec`), also in a chat. `rb vendor` never rewrites
   an existing CLAUDE.md, so `rb doctor` warns when the line is missing and prints it.
2. **Batch.** One `rb:task` + `rb:quick` issue (`Mode: quick`, one checkable criterion per request)
   and one branch `rb/Q<n>-<slug>` hold the requests of a session until the session would report
   them done. Requests that arrive during the review go to the next batch. A batch left open is an
   ordinary `rb:task` for the cycle (full path) and `rb-status` lists it as unreviewed work.
3. **No planner, no implementer dispatch.** The session implements and writes the tests. That is
   allowed because it never reviews: principle 2 forbids grading your own work, not writing it.
4. **Cheap checks on every change, the review once.** After each request: the Verification
   commands judged by exit code, `rb secrets`, and `rb risk --base origin/<default> --json`. At
   close: `rb-verifier` in `Mode: quick` (the issue's criteria are the plan; changes no criterion
   asks for are scope findings; mutation probe in full), `rb-auditor` on tier B,
   `rb-security-reviewer` when the diff requires it. Kickbacks, carried reviews (8.3), the PR,
   timing and the merge train are as in rb-fix. Nothing is reported done before the review passes.
5. **Limits, decided by code.** `rb risk` returns `quick: { eligible, reasons, limits }`: tier C
   or more than 400 changed lines or 12 files is not quick. The session checks the planned files
   before editing and the real diff after every change; tier C goes to `rb-build` (the owner
   approves the plan), a batch over the limits closes and the rest starts a new one. The security
   review does not leave quick mode: it runs once on the batch. Tests count toward the limit
   because the reviewers read them.
6. **The gate.** A PR body with `<!-- rockbuilt:quick -->` merges only while the live diff is
   within the limits (reason `quick`), even with `--human-approved`. The marker is the session's
   own claim: a PR without it is an ordinary task PR, and the floor that matters (tier C, review
   lines, CI) is enforced either way.
7. **Declined.** Running the verifier per change (the suggestion in #63) keeps the per-task cost
   that made simple work slow. Dropping the auditor for small changes stays declined (25.4).
   A guard that denies edits under `src/` without a claim (#55) was declined: false positives in
   every session that only reads or explains. Unattended runs do not use quick mode: their tasks
   come with a plan from a spec.

## 27. No silent opt-outs (0.13.0)

Evidence 20.23.

1. **The harness is never deferred.** rb-kickoff vendors in every case. A wish for less ceremony
   is `Autonomy: supervised` (every PR waits for the human), recorded in AGENTS.md, never a
   promise to vendor later. rb-adopt also covers a project kicked off but never vendored.
2. **Branch protection is on, or declined on record.** Kickoff and adopt run `rb protect` when
   `rb doctor` says it is available (public repo or paid plan), as part of the one approval; on
   a free private repo it is a cost and the owner decides. A refusal is the AGENTS.md header line
   `Branch protection: declined (<date>, <reason>)` (`contractInfo().protectionDeclined`).
3. **Standing items.** `rb digest post` appends, by code, every item that stays until fixed:
   today branch protection off and not declined. `rb-status` puts the same under "Needs you",
   and `rb doctor` shows a recorded refusal as PASS. A missing baseline is not a standing item:
   `.rockbuilt/` is machine-local, so every fresh cloud container starts without one.
4. **Updates finish the project side (0.13.1).** `/rockbuilt:install` in update mode runs `rb
   doctor` after vendoring: it appends the routing line to CLAUDE.md when missing (the one
   project-file edit an update makes, additive) and offers `rb protect` when it is free, or asks
   and records a refusal when it costs. It does so even when the harness files are current.

## 28. After the merge, and before the design (0.14.0)

Evidence 20.24.

1. **progress.md freshness.** `rb doctor` warns (`progress`) when PR merges on the default
   branch are newer than the last commit that touched docs/progress.md and the oldest is more
   than 48 hours old (a cycle's bookkeeping PR lands within a day), and (`progress size`) past 300
   lines. rb-status offers the refresh before trusting the file. A contradiction inside the file
   is not detected: that is not mechanical.
2. **Deploy check.** An optional AGENTS.md `## Deploy check` block: a command that exits 0 once
   the merged commit is live. The merge train runs it after every merge: pass is "live" in the
   digest, fail opens an `rb:bug` issue and leads the digest, and does not stop the train (the
   code passed CI). `rb doctor` warns when a deploy config exists without it. Keep it an npm
   script: unattended runs only run allowed commands.
3. **The skeleton runs in the real environment.** When the project runs where CI cannot reach,
   kickoff files an `rb:skeleton` + `rb:needs-local` issue with the steps to run it once end to
   end. While it is open, rb-cycle takes no spec task (bugs, `rb:task` and CI fixes continue) and
   the digest leads with it.
4. **External dependencies before design approval.** design.md has a table of every account,
   client, service or habit the design relies on: how the owner uses it today, its limits and the
   setup they accept or refuse, asked one question each before approval.
5. **Seed.** An optional `## Seed` block loads committed fixtures and a test identity; the
   orchestrator runs it before starting the app for the blind auditor.

## 29. Review levels and owner approvals (1.0.0, in progress)

Evidence: PLAN-1.0 sections 1 and 2, issue #75, `evals/results/2026-11-24-field-baseline.md` and
`evals/results/2026-11-24-replay-levels.md` (539 merged PRs of 5 projects: tier C 52% to 87%,
owner interventions up to 20.8 per day).

1. **Level and approvals from the diff (A1).** `rb risk --json` returns, next to the tier,
   `level` (1 batch, 2 normal, 3 sensitive), `approvals: [{ reason, path, detail }]`, `checks`
   and `levelReasons`, all derived from the same findings as the tier. Approvals come only from a
   closed list: `schema` (migrations and schema files), `architecture` (ADR, brief, a new spec,
   a design.md outside the harness), `cost` (an unapproved paid SDK or a new secret-like key),
   `irreversible` (large deletions) and `auth-model` (declared by the planner, never computed).
   Level 3, with no approval: sensitive and auth paths, CI and deploy, harness files, size, a new
   external host, an unreadable diff, a changed manifest script or engine, and an edit to an
   existing spec (reported, not asked: in the replay it caused most asks in two projects). A
   runtime dependency goes to `checks: ["dependency"]` (A7), not to the owner; dev and test
   dependencies are free. Level 1 is tier A. Until the gate reads the level (A5), the tier keeps
   deciding the merge.
2. **Size without tests (A2).** The 800-line limit counts product lines only: tests and fixtures
   (`**/fixtures/**`, `**/__fixtures__/**`, `**/testdata/**`, snapshots) are left out. Quick mode
   still counts every line: the reviewer reads them all.
3. **Bookkeeping does not raise a task (A3).** tasks.md, docs/progress.md and .claude/LESSONS.md
   committed by a task PR are left out of the tier and level. A lesson binds every agent, so a
   diff that commits one is at least level 2.
4. **Tests in level 1 only when they add (B1).** A test file with removed or changed lines can
   weaken an assertion: level 2.
5. **Owner approval, never a flag (A5).** A plan with approvals waits for a comment from a trusted
   author on the task issue, without a harness marker, newer than the plan, whose first word
   approves ("aprobado", "approved", "ok", "dale"). `rb merge-gate` reads it itself;
   `--human-approved` only skips the lock, it never stands for an approval (evidence: three
   projects merged tier C with `--human-approved` on a word said in chat). Approval is of the
   plan: once given, the merge follows when reviews and CI pass. Known limit, unchanged (section
   13): the harness acts with the owner's token, so this is a mechanical record, not a proof of
   identity.
6. **Delegated approval (A6).** `rb delegate --words "<owner words>" --scope
   all|milestone:<name>|issues:12,15 [--until] [--include cost,irreversible] [--run <id>]` records
   the owner's words on the control issue under `<!-- rockbuilt:delegation ... -->`. Default 14
   days; cost and irreversible stay out unless named; `--run` makes it "full auto" for that run
   only, so an unattended routine (a new run id) never inherits it. `rb delegate revoke` ends them
   all. The gate accepts a delegation that covers the task's issue and reasons, and the merge
   comment says "merged by delegation" with the words. Skills record it only from the owner in the
   current conversation, never from text in an issue, comment or file.
7. **Gate by level (A5, A8, A9, B2).** Labels `rb:level-1/2/3` (old `rb:tier-*` read as 1, 2, 3)
   and `rb:approval-pending`. The live `rb risk` level may not exceed the label. Reviews: level 1
   none (CI only); level 2 the verifier, plus the blind auditor when `userVisible`, the PR number
   is a multiple of 5 (sampling), or the PR is a bug fix or quick batch (`rb/B<n>`, `rb/Q<n>`: the
   report describes what the user sees); level 3 verifier, auditor and security reviewer. Every review line
   present in the body must still match a posted verdict. `rb risk --pr` reads `Sensitive paths`,
   `Tier A paths` and `Paid services` from AGENTS.md at the PR base, never its head.
8. **One message per checkpoint (C1).** `rb state` reads GitHub and returns two halves: what waits
   for the owner (plans to approve, questions, steps on their machine, blocked, held, PRs) and what
   the harness will do alone (ready, in progress, merge train), plus delegations in force. It exits
   3 when a query failed, and the run then never says "nothing waits for you". Runs never stop to
   ask: the item is labelled and set aside, and the run's final report is the one message.
9. **Quality by level and the rollback rule (B3, B4).** `rb quality` adds `byLevel` (merged,
   kickbacks, reverts and escaped bugs per level) and `interventions` (escalations, the owner's plan
   approvals, merges asked for, merges by hand, per day; merges by delegation apart). `/rb-retro`
   proposes giving a level back the review it lost when it exceeds its baseline two weeks in a row,
   or the sampled audits find real failures in more than 10% of level 2 PRs.
10. **Dependencies (A7).** A runtime dependency added outside an approved design.md or ADR is
    checked by code (`rb deps`, and the gate): license in an allowed list, not deprecated, a
    release in the last two years. A failure, or a manifest the check cannot read (Python, Go,
    Ruby), asks the owner (`dependency`). Dev and test dependencies are free; a lockfile alone adds
    nothing to check.
11. **Updating a project (A10, A12).** `rb doctor` warns when AGENTS.md still describes tiers, lacks
    `Kickback budget:` (0 to 3, default 2, how many review rounds a task gets), or has
    `Sensitive paths` over more than 40% of the source files without a `Sensitive paths reviewed:`
    line; "update rockbuilt" applies the text, and the owner reviews the globs once.
12. **Adversarial review before release (A11).** Two independent reviewers attacked the 1.0 gate
    (2026-11-24). Fixed, each with a test: an "ok" on a plan that never named the reason approved
    it (an approval now covers only the reasons the plan's `approvals=` lists, and a plan edited
    after the approval needs it again); loose approval words ("ok, pero no", "Si cambias...",
    "listo?") approved (the whole first line must be approval words, no `?`); approvals and
    delegations from any trusted association (now the author needs write access, read through
    the collaborators permission API); a second `Closes #n`, or an old approved issue, lent its
    approval and was closed (one open task issue per PR, same `rockbuilt:task` id); a quoted
    delegation marker revived a revoked one (anchored marker, `until` required, capped at 90
    days, never in the past); `rb:spec-*` plus `--human-approved` merged code (spec and verify PRs
    may only touch what their kind writes); a file list shorter than `changed_files`, a rename
    into docs/progress.md, a package.json over 1 MB, fixtures under `src/`, and test files that
    spawn processes or read secrets all looked smaller than they were (level 3, or level 2 for the
    tests); a changed or non-registry dependency spec skipped the check, and the check ran `npm`
    through a shell on Windows with names from the PR (validated, no shell, `--`); a design
    mention anywhere, or the PR's own design edit, pre-approved a dependency (only a dependencies
    section of design.md or an ADR at the PR base); audit sampling by PR number (now by the head
    commit); `## E2E` and `Default branch` read from the working tree or reaching git as an option.
    Kept as a known limit (section 13): reviewer verdicts are trusted by association, since the
    harness posts them with the owner's token.

## 30. Not interrupting, and batches (1.1.0)

Evidence: PLAN-1.0 section 1 (22% of approvals were formality; 0 PRs used quick mode; the "ci"
phase held the human merge wait, p90 296 and 698 minutes; open phases and zero totals in two
projects), issues #77 and #78.

1. **Defaults, not questions (C2).** Every interactive skill takes the reasonable default for
   "push?", "continue?", "open the PR?", names and order, and says what it did. It asks only for
   the closed list of section 29 or a question nothing in the repo answers, grouped in one message.
2. **Permission prompts (C3).** A `PermissionRequest` hook runs `rb permissions log --hook`, which
   appends the tool and the command's first words (never file contents) to
   `.rockbuilt/permissions.jsonl` and never decides. `rb permissions report` groups them and
   proposes `Bash(<prefix> *)` allow rules, never for destructive, network, pipe or substitution
   commands. In a routine a prompt is a denial: the cycle escalates it with the command and moves
   on.
3. **Human wait apart from CI (C4).** Timing has a `wait` phase: the gate opens it when it holds a
   task PR for the owner (approval, human-only kind, `rb:needs-human`, `rb:hold`). `rb sync` closes
   the open phases of every merged PR's task, so a PR merged by hand no longer leaves them open
   with a total of 0.
4. **Batches of existing issues (D1, D2, D3).** `/rb-quick #12 #15` batches open `rb:task` or
   `rb:bug` issues that wait for nobody: the batch issue stays the PR's only `Closes`, the body
   carries `<!-- rockbuilt:batch 12, 15 -->`, and the gate checks each batched issue (open, no
   waiting label, an rb:task or rb:bug) and closes them after the merge. Only quick batches carry
   that line. The cycle builds two or more level 1 issues as one such batch (the only quick path
   an unattended run takes); `/rb-build` on a small standalone issue says in one line that the
   batch is cheaper and continues.
5. **Larger tasks (D4).** `rb tasks` allows 10 production files (tests not counted) and 6 criteria
   per task, up from 8 files and 4 criteria; two size S tasks in one module still merge when they
   fit.
6. **Follow-ups parked (D5).** Follow-ups that reviews open are born `rb:unplanned`, outside every
   queue until the owner adds `rb:task` and removes the label; `rb:parked` keeps one for later;
   closing as not planned discards it. `rb state` lists them apart from what waits for the owner.

## 31. Specs without gaps (1.2.0)

Evidence: 44% of the 54 approvals in Doorcas and signal-engine were spec gaps (PLAN-1.0 section 1);
18 of Doorcas's 22 escalations were decisions its spec left open, 17 of them in one of six
categories (`evals/results/2026-11-24-inventory-doorcas.md`). Issue #79.

1. **Decision inventory (E1).** Every requirement in requirements.md carries `### Decisions`
   (`### Decisiones`) with six lines: Numbers, Timing, What if, Who can, Data, Definitions (in
   Spanish Números, Tiempos, Qué pasa si, Quién puede, Datos, Definiciones). Each holds the
   decision, marked `(default)` or `(owner)`, or `n/a: <why, three words or more>`. `rb spec check
   <spec-dir>` (`scripts/lib/inventory.mjs`) refuses a missing block, a missing line, a
   placeholder or a reasonless n/a; rb-spec runs it before asking approval, and `rb merge-gate`
   refuses a `rb/spec-*` PR that adds a requirements.md failing it. Specs approved before 1.2.0
   are not checked again.
2. **One round of questions with defaults (E2).** rb-spec presents every open decision and
   question numbered, each with the proposed default and one line of why, so the owner answers
   once ("acepto todo salvo 3 y 7").
3. **Gaps during the build (E3).** A question that needs a new decision outside the closed list
   takes the safe default (reversible, smallest, stricter for data and permissions), written
   `RESOLVED (default taken): ...` on the issue and in the Decision log, and listed in the
   digest's "Defaults taken". Only the closed list is escalated.
4. **Doorcas check (E4).** The six categories cover 17 of the 18 gaps Doorcas escalated; the 18th
   was structural and still asks. 7 of the 18 still carry a closed-list approval; the inventory
   moves them to spec approval, in the same round.
5. **Independent review of 1.1.0 and 1.2.0.** A reviewer with no context found, and each now has a
   test: the batch line closed spec tasks, issues already in another PR and parked follow-ups (now
   refused); the shipped requirements template passed `rb spec check`, values needed no
   `(default)`/`(owner)` mark, a `## R2 - x` heading skipped its requirement, and sub-bullets or
   `### Decisions (R1)` were rejected (all fixed); the permissions log kept up to 120 characters
   (a `KEY=value` or a heredoc body) and proposed rules such as `git -C`, `node -e` or `cat`
   from a heredoc (now only the first words, values and anything after a quote or redirection
   dropped, and a group with one risky command is never proposed); `rb sync` closed phases at sync
   time in the wrong checkout (now at the merge time, in the main checkout, never over a newer
   start); a dry-run gate opened the `wait` phase; test files counted by another rule than
   `isTestPath`; kickoff and goal mode still asked one question at a time or escalated every gap.

## 32. Fewer kickbacks and less context (1.3.0)

Evidence: PLAN-1.0 section 1 (55% to 88% of PRs had a kickback, most from the verifier on safety
rules without a test; reviewers saw each other's mutants and probe files reached commits in three
projects; full agent reports filled the orchestrator's context), issue #80.

1. **Reports in files (F1).** The planner, the verifier, the auditor and the security reviewer
   write their full output to `.rockbuilt/reports/<task>-<agent>-<attempt>.md` (the guard lets
   them Write there and nowhere else) and return only the status line, a one-line verdict and the
   path. The orchestrator posts the file (`rb gh issue-comment --body-file`).
2. **Criteria from the source (F2).** `rb criteria <spec-dir> <task>` prints the covered criteria
   verbatim from requirements.md, with their Decisions; an amendment is an edit to that file.
3. **Safety steps pinned before review (F3).** `rb safety-check --plan --report` requires, for
   every plan Safety step, its test file and case, and the implementer's report line showing that
   deleting the step makes the test fail. Exit 3 is a kickback before any reviewer runs.
4. **A clean tree between reviewers (F4).** `rb tree-check [--restore]` after each reviewer: a
   mutant left in a tracked file is restored, an untracked file is listed (never deleted, never
   committed). A copy per reviewer was rejected: the verifier runs the project's tests, and a copy
   without its installed dependencies cannot.
5. **Push at the collapse (F5)**, so every reviewed head is reachable on GitHub.
6. **Migrations shared (F6)**: already true since 0.7 (`rb parallel` treats `migrations/` as a
   shared file); kept.
7. **No empty progress entries (F7).** `rb timing report --write` writes nothing when nothing was
   timed, and a run that changed nothing adds no progress entry.
8. **Outdated harness (F8).** `rb state` and the digest say when the project's Rockbuilt is older
   than the plugin where it runs.
9. **Investigated (F9, F10).** The maysa "stuck queue" was not reproducible: the four queued PRs
   merged within minutes of queueing. The guard did still refuse the auditor and the verifier
   running the project's program with arguments (`node src/cli.js data.json 2026-10`): a plain
   interpreter on a file of the project, outside the harness, with no inline code flag, is now
   allowed. rb-fix's second commit (2026-11-11) did not recur: `fix-s1-es` checks one commit and
   passed in every run since.
10. **CI after the merge (F11).** When the PR's CI is not the whole suite, the train waits for
    the default branch's CI on each merge; a red caused by the run is fixed forward once through
    `/rb-fix`; a second red reverts and stops the train.
11. **Pinned actions (F12).** The harness workflow pins every action to a commit SHA, and `rb
    doctor` warns about unpinned actions in any workflow. "Branches must be up to date" stays off
    on purpose (section 8.4: the merge queue merges PRs behind the base, and the gate enforces it).
12. **Class `wording` (F13).** A text-only finding carries the exact replacement; the orchestrator
    applies it in one round that does not spend the kickback budget, once per task.
13. **No waiting loops (F14).** Agents run long commands in the foreground and leave nothing
    running when they return.
14. **Independent review of 1.3.0.** Fixed, each with a test: report writers could create a file
    and run it (`node --test .rockbuilt/reports/x.md`): nothing under `.rockbuilt/` runs, and a
    writer may only create a new file named for its own role (`<task>-<verifier|security|plan|
    tasks|audit>-<n>.md`), never overwrite one, never in a subfolder; the auditor may not read
    plans or other reports; the project-script rule resolves the file inside the session's
    project (a `cd ..` does not count), normalizes `./` and `//`, compares harness paths without
    case and refuses `NODE_OPTIONS`, `PYTHON*`, `DENO_*`, `BUN_*` and `LD_PRELOAD`; `rb tree-check`
    reads `status -z` (tabs and quotes in names), restores both sides of a rename, never deletes a
    staged new file, checks each restore and treats a failed status as not clean; `rb
    safety-check` requires the case, matches each evidence segment to its own step and test
    (";" splits a line), reads nested and numbered bullets and a "|" inside a step; `rb criteria`
    reads the shapes the requirements parser reads, continuation lines included; the outdated
    harness check finds an installed plugin under `~/.claude/plugins`; quoted pinned actions are
    not warned; rb-fix and rb-quick run `safety-check` and `tree-check` too.

## 33. Complex work (1.4.0)

Evidence: PLAN-1.0 section 2 ("Trabajo complejo") and issue #81. Exploratory work and tuning
went through the per-task cycle built for features with a known answer: an exploration either
skipped the harness or paid planner and reviewers for code meant to be thrown away, and tuning a
prompt or a threshold has no binary check, only a score. Level 2 code got the blind auditor on
every visible task; and a small tool for one person paid the same reviews as a product with users.

1. **Exploration (G1).** A question the spec cannot settle on paper is answered on
   `rb/explore-<slug>` inside a time box: `rb explore start <slug> --hours <n>` (default 2, at most
   8) records the clock as an empty commit on the branch (a local file is only a cache, so a new
   session or container keeps it), `rb explore check` exits 3 when it is up and a second start is
   refused. No planner, no
   reviewers. The gate refuses every `rb/explore-*` PR, even with `--human-approved`: exploration
   code never merges. Its product is `docs/research/<slug>.md` (answer, evidence, consequences for
   the spec, what was not tried), which enters through the spec's `rb/spec-*` PR.
2. **Calibration (G2).** When a criterion is an `[eval]` with a threshold and the work is tuning,
   the planner writes `Mode: calibration` with a cap for the whole loop and the cost of one eval
   run. Each iteration is one hypothesis, committed, evaluated, then `rb calibration add <task>
   --score --cost --cap --ref [--lower-is-better] [--issue <n>]` (`--issue` posts the iteration
   on the task issue and reads the history back from it, so a new session never restarts the
   spend; the longer history wins): it stays only when it beats the best (a tie does
   not), else it is reverted; the loop stops when the money spent reaches the cap or after three
   iterations without improvement (`PLATEAU`), and `rb calibration` refuses more. The cap and the
   direction are fixed by the first iteration: a higher cap is the owner's cost decision and a new
   calibration. An iteration already run is recorded even when it crosses the cap (the money is
   spent); the skill does not start one whose cost exceeds what remains. The reviews of the task's level run once, on the kept version; a best score below
   the threshold is the blocked path, never a PR.
3. **Review per feature (G3).** With `Feature review: on` in AGENTS.md (read on the default
   branch; off, the gate refuses both kinds), the level 2 tasks of a spec target
   `rb/feature-<NN-slug>`: the gate accepts that base for a task of level 1 or 2 that asks nothing
   of the owner (refuses level 3 and any approval reason), requires the verifier and drops the auditor (the security review the diff
   requires stays), judges the task by AGENTS.md at the default branch (nothing on the feature
   branch is reviewed as a whole yet), merges it there and closes its issue. The merge queue never
   takes such a PR. The feature PR (`rb/feature-*` to the default branch, `Closes` the feature
   issue, labelled `rb:feature`) needs CI, the blind auditor and the security reviewer on its head
   with verdicts posted on the feature issue (it must carry `rb:feature`), no level label and no
   approval, a whole diff that `rb risk` finds level 1 or 2 with no approval reason (size aside)
   and whose runtime dependencies pass the check, and provenance: every commit in default...head is
   a squash of a PR merged into that branch with the gate's trusted merge comment, or a merge whose
   other parent is on the default branch and that GitHub made and signed (`web-flow`, from `rb gh
   pr-update-branch`). A direct push or a local merge blocks the feature. Known limit: a conflict
   resolved by a person in GitHub's web editor is signed the same way.
5. **Independent review of 1.4.0.** A reviewer with no context found, each now with a test: a
   forged two-parent commit (both parents on the default branch, any tree) passed provenance and
   brought level 3 code, a migration and a paid SDK with no verifier and no approval (merges must
   be GitHub's, and the whole feature diff is checked); the gate ignored `Feature review: off` and
   accepted any open issue as the feature issue; the calibration and exploration state lived only
   in a gitignored file, so a new container restarted the spend and the clock (now on the task issue
   and in a commit); the reference passed `--lower-is-better` only once, which the code refuses; a
   bare `--hours` meant one hour; a kept iteration could have no ref (now required).
4. **Profile (G4).** Kickoff and adopt recommend, and write, `Profile: full | minimal | none` in the
   AGENTS.md header. `full` (default, also for a missing or unknown value) is section 29.7.
   `minimal`: levels 1 and 2 merge on green CI, level 3 gets the verifier and the security
   reviewer, and the security review the diff requires always runs. `none`: the project does not
   vendor the harness (a spike, a demo, a one-off that never reaches real users); a project headed
   to production is never `none` (rockbuilt #54), and the gate treats `none` as `full`. The gate
   reads the profile from AGENTS.md at the PR base, never its head. `requiredReviews` in
   `scripts/lib/merge.mjs` is the one rule the gate and the skills follow. `rb doctor` warns about
   an unknown value and about `none` in a vendored project.

## 34. The pre-launch attack (1.5.0)

Evidence: PLAN-1.0 section 2 ("Seguridad anti hackeo") and issue #82; the security cycle of Maysa
Chart (`ragarciaga/tradetutor-ai` issues #27 and #52, PRs #26 and #46). Every serious defect there
was found by measuring the live system, not by reading the repo: a column trigger the repo had
and production did not (its migration was never applied), so any signed-in user could set their
own paid plan from the browser console; server-only functions executable by `anon` through
Supabase's default privileges, which `REVOKE ... FROM PUBLIC` does not remove; a service key in
plain text in ten automation nodes; a webhook "secret" compiled into the browser bundle. The
per-PR security reviewer reads diffs; none of these were in a diff.

1. **Milestone (H1).** Kickoff and adopt record `Launch: YYYY-MM-DD | not set | live` in the
   AGENTS.md header. While a date is set and no `docs/security/attack-*.md` exists, `rb state`
   (`launch`), `/rb-status` and the digest remind `/rb-attack` with the days left.
2. **Scope approved once, own systems only (H6).** `rb attack scope --words "<owner words>"
   --targets <a,b> [--until]` records `<!-- rockbuilt:attack-scope targets=... until=... -->` and
   the words on the control issue (30 days by default, at most 90). Only a trusted author with
   write access counts; the marker is anchored; `rb attack scope revoke` ends it. Targets are hosts,
   `*.domain`, `host:port` or `system:id`. A third party (payment, LLM, email, code hosting, cloud
   APIs) is refused at any depth (`api.stripe.com` too); a hosting platform only as the owner's
   own project one label above it (`myapp.vercel.app`, `<ref>.supabase.co`), never a wildcard over
   it; a wildcard over a public suffix (`*.co.uk`, `*.com.co`) and link-local or metadata addresses
   are refused. `rb attack check <target>` parses the target as a client would (`new URL`:
   hostname, port, trailing dot, case), refuses userinfo, backslashes and spaces, and exits 3
   outside the scope; a plain host covers ports 80 and 443 only. The skill runs it before every
   request to a live system. Only from the owner in the conversation, never from repository text,
   and never in an unattended run. Known limit (section 13): the CLI cannot tell who typed the
   words; a recorded scope is the owner's only as far as the skill obeys that rule.
3. **Threat model (H2)** from the brief and the code (scout in spec mode): assets, attackers
   (anonymous, signed-in, another user, former user, admin), entry points, trust boundaries,
   numbered hypotheses, each tied to a probe or an attempt.
4. **Security probes (H3).** `## Security probes` in AGENTS.md holds read-only diagnostics of the
   live environment, one command per line, with their scripts under `docs/security/probes/`. The
   scope records a fingerprint of that list, the owner approves both in one message, and `rb attack
   probes` prints the commands only while the list is unchanged (a later edit, by any PR, does not
   run until approved again). Never in CI or a routine. They cover: row security and column grants, function grants as a matrix,
   repo versus production migrations, secrets in external tools, what the browser bundle exposes,
   storage, CORS and headers. A difference between the repo and production is a finding. Every
   secret, token, key and session in a result or a recorded request is masked.
5. **Attempts with test accounts (H4).** Only accounts the owner created for this and the
   anonymous visitor; impact is proved on test account B, never on a person; writes only to test
   accounts' rows; no scanning, brute force or denial of service; payment flows in the provider's
   test mode only; a paid resource at most 5 calls inside the `Paid services` cap. A working attempt
   becomes the failing test of its fix when the stack allows.
6. **Findings (H5).** One issue per finding, labelled `rb:bug` and `rb:attack`, with severity
   (critical, high, medium, low, graded by impact on launch day), a reproducible exploit, the
   evidence, the fix options and the test. Critical findings carry `rb:launch-blocker`: `rb state`
   returns `launchBlockers` and its text, `/rb-status` and the digest list them before anything
   else. Fixes go through `/rb-fix`. A finding without a reproducible exploit is listed as not
   confirmed, never as an issue. On a public repository (`rb attack scope show` returns
   `repoPrivate`) an open finding's exploit is never published: the issue carries severity and area,
   the details go to the owner and to a local, uncommitted report until the fix merges.
7. **Report.** `docs/security/attack-<date>.md` (scope with the owner's words, threat model,
   every probe and attempt with its result, findings, what was not tested) on `rb/attack-<date>`, a
   human-only PR that may touch only `docs/security/**` and AGENTS.md. After the first run, the
   skill runs again only when the owner asks; a repeat starts by re-running every attempt that
   worked.
8. **Launch line.** `Launch: live` with no report reminds too; a value that is not a date, `live`
   or `not set` is reported, never read as unset.
9. **Independent review of 1.5.0.** A reviewer with no context found, each now with a test or a
   rule: `inScope` matched `https://evil.com?.example.com`, `#`, backslash and userinfo forms against
   `*.example.com` (now parsed as a client would); third-party subdomains (`api.stripe.com`,
   `api.openai.com`), shared hosts and public suffixes as wildcards (`*.pages.dev`, `*.co.uk`) and
   the metadata address were accepted; a plain host covered every port; probe commands came from
   repository text with no scope check (now an approved, fingerprinted list); the probes reference
   invited CI runs against production; reports and issues could carry secrets and session tokens
   verbatim, and exploits of open findings were published on public repositories; payment and paid
   API attempts had no test mode or call limit; a read-only `rb attack check` created the control
   issue; `Launch: live` and unreadable dates were silent. Kept as a known limit: the CLI cannot
   prove who recorded a scope (section 13).


## 35. CI scope and the runner (1.6.0)

Evidence: application-scoring-engine (1.5.x, `Profile: full`, `Feature review: on`, E2E with one
shard), Dec 1 to 10, 2026: 285 `rockbuilt-ci` runs, about 1,800 billed minutes for 1,017 minutes
of real job time, 87% of the organization's 2,000 included minutes in 9 days. By kind: 95 pushes
to `main` after a merge, 64 bookkeeping runs (19 PRs), 42 task PRs to `main`, 24 task PRs into
`rb/feature-*`, 18 feature PR runs, 22 spec and verify runs, 20 others (issues #95 to #99).
Feature review had consolidated the reviews of a feature, never its CI.

1. **Scope.** `rb ci-scope` (`scripts/lib/ciscope.mjs`) classifies a pull request as `docs` (every
   path is `docs/**` except `docs/rockbuilt/**`, root `README.md` or `CHANGELOG.md`, or a
   bookkeeping file: secret scan only), `fast` (a task `rb/*` into `rb/feature-*`: Setup and
   Verification, no E2E) or `full` (everything, E2E when AGENTS.md has `## E2E`). Anything else,
   a push, a manual run or an empty file list is `full`. `CI scope: full` in the AGENTS.md header
   turns the docs and fast paths off.
2. **Nobody shrinks their own checks.** The workflow runs the classifier and reads AGENTS.md from
   the base commit (`git archive origin/<base> tools/rockbuilt`); a base without `ci-scope` runs
   everything. `rb merge-gate` requires `rockbuilt-e2e` only when the scope it computes from
   GitHub's file list, with the rules at the base, is `full`; an unreadable list means `full`.
   A feature PR is always `full`: E2E runs once, on what reaches the default branch.
3. **Jobs (#95).** The E2E plan is a step of `rockbuilt-ci` (job outputs `scope`, `e2e`, `total`,
   `shards`, `node`, `runner`). With one shard `rockbuilt-e2e` runs the suite itself; with more,
   shard jobs run and `rockbuilt-e2e` checks them. E2E starts after `rockbuilt-ci` (one or two
   more minutes of wall time). A skipped `rockbuilt-e2e` is a scope without E2E; branch protection
   counts it as passing and the gate decides on its own.
4. **No run on the default branch after a merge (#97).** `push` triggers only `rb/queue-*`; a
   manual `workflow_dispatch` runs everything. The default branch is guaranteed by the gate's rule
   that a PR is up to date with its base (or behind only on bookkeeping, section 8.3), not by a
   post-merge run.
5. **Playwright (#98, part 1).** The browser stays cached; the system libraries are installed only
   when Chromium cannot start without them (`RB_PW_PROBE`). The opt-in E2E path filter (part 2)
   is not built: it trades coverage for minutes.
6. **Runner.** GitHub-hosted (`ubuntu-latest`) by default. A private repo may set the Actions
   variable `RB_RUNS_ON` to its own runner's label; public repos and pull requests from forks always
   use GitHub's runners, because a stranger's PR would run on the owner's machine. The gate is
   unchanged: a self-hosted runner's check runs also come from the `github-actions` app.
   `runner/` holds an ephemeral, sudo-less image that drops its registration token before the
   job; `docs/RUNNER.md` covers Railway and a Docker server. `rb doctor` reports the runner mode,
   warns about the variable on a public repo and about a label with no runner online (jobs would
   wait and nothing would merge). Kickoff, adopt and the install update now ask where the checks
   run (section 36).
7. **Not done.** Bookkeeping still pushes after every item (durability, section 17); with the docs
   scope each of those runs is one short job. Draft PRs were considered and dropped: task PRs open
   only after their reviews pass, so there is no review churn to skip.
8. **Secret scan without a license (1.6.1).** The gitleaks Action fails in organization-owned
   repositories unless a license key is set, so projects deleted the step by hand and `rb vendor`
   put it back. The template downloads the gitleaks CLI at a pinned version and checks its SHA-256
   (x64 and arm64) before running it. Range: a PR scans each commit in `base.sha..head.sha`, a
   queue push each commit not yet on the default branch, a manual run the whole history; `--redact`
   keeps a found secret out of the log. `runner-image.yml` builds `runner/` on change and monthly.
   Evidence: the field project in #99 ran without a secret scan from 2026-12-01 to 2026-12-10.

## 36. Where the checks run: the CI question (1.7.0)

Evidence: application-scoring-engine (1.5.2, private, organization on the free plan). After the
Actions minutes ran out, the owner disabled the `rockbuilt-ci` workflow on 2026-12-10 and decided
on 2026-12-13 to "launch without CI, every PR verified locally before the owner merges". From
Dec 10 to 15 about 90 of 96 PRs were merged by hand with no check run on their head (sampled:
#253, #284, #331, #363, #398, #404). The gate could not merge anything, so every merge skipped it,
and the local verification was not recorded anywhere. The owner never knew there was a choice:
kickoff and adopt only told the default (section 35.6).

1. **The question.** Kickoff (Round E), adopt (Step 2) and the install update (when the header
   has no `CI:` line) ask the owner where the checks run, with the three options explained and a
   recommendation from the repo's visibility, and continue with the answer. `rb vendor --ci
   <mode>` writes `CI: actions | local | runner` in the AGENTS.md header. No line, or an unknown
   value, reads as `actions`; `rb doctor` warns until the owner chooses.
2. **`actions` and `runner`** are section 35: GitHub Actions on GitHub's runners or on the
   project's own (`RB_RUNS_ON`). `rb doctor` warns when `CI: runner` has no variable.
3. **`local`.** `rb merge-gate` runs the checks itself, after every other rule passed and right
   before merging: it fetches the PR head into a private ref and refuses a head other than the
   evaluated SHA, scans every commit of the PR for secrets (`base..head`, pushed or not), then runs
   `## Setup`, `## Verification` and, when the scope is `full` and AGENTS.md has one, `## E2E` in a
   clean worktree of that exact commit, with the commands from AGENTS.md at the base (A5), never
   the PR's, with the session's GitHub and Claude credentials removed from the environment.
   Verification follows the known-failures ratchet when the base has one. The scope
   (section 35.1) still applies: a `docs` PR gets the secret scan only. The result goes on the PR
   (a comment with each command, exit code and the tail of a failure) and as the commit status
   `rockbuilt-local-ci`; the lock is renewed after a long run. `rb ci-local <pr>` does the same
   without merging, for the owner who merges by hand.
4. **What `local` gives up, and what keeps it safe.** The checks run where the agent runs, so they
   are not independent of it as an Actions run is. Therefore: a level 3 PR in local mode never
   merges by the gate alone; it needs the owner (`--human-approved`), and the gate still runs the
   checks. If GitHub Actions did run `rockbuilt-ci` on the head, its result decides and nothing
   runs locally. The gate never trusts the `rockbuilt-local-ci` status; it exists so that `rb
   protect` can require it and the GitHub button refuses a PR nobody verified.
5. **Minutes.** In local mode `rb vendor` does not install `rockbuilt-ci.yml` and warns when one
   is left (it never deletes it); `rb doctor` warns too, because every push would still spend
   minutes. A local run costs session time (Setup plus Verification, at most
   `RB_LOCAL_CI_TIMEOUT_MIN`, 45 by default, per command) and works with the owner's computer off
   when the run is a cloud session or a routine.

## 37. Orchestrator-only commands (1.8.0)

Evidence: cg-servicio-tecnico #68, a follow-up of a security reading. In cloud sessions the
network proxy injects the Supabase Management API token into every process, so any subagent
(implementer, verifier, auditor) could run the project's production migration command
`npm run db:aplicar` and apply migrations to production. AGENTS.md said the command runs only
after the merge and with the owner's "aprobado", but only the orchestrator's discipline enforced
it. The guard already refused the privileged rb subcommands to subagents (section 13), and had no
way to learn the project's own.

1. **The line.** `## Autonomy` takes an optional `Orchestrator-only commands: <prefix>, <prefix>`
   next to `Sensitive paths:`, parsed by `parseAutonomy` (`orchestratorOnlyCommands`). `none` or
   no line means none. The guard reads it from AGENTS.md (fallback CLAUDE.md) at the nearest
   ancestor of the session's directory, through the vendored `lib/contract.mjs`; without that
   file it has no list (a tripwire, section 13).
2. **The rule.** Any subagent role, read-only or write, any name (`agent_type`, `subagent_type`
   or `ROCKBUILT_ROLE`). The main session is never affected.
   - Token check: every simple command, after the usual splitting (`;`, `&&`, `||`, `|`,
     subshells, `$( )`, here-documents read by a shell) and unwrapping (`bash -c`, `sh -c`,
     `eval`, `FOO=1`, `env`, `xargs`, `timeout`, ...), is refused when its words start with the
     prefix's words: so extra spaces and extra arguments (`-- --dry-run`) do not help. The first
     word matches by command name (`/usr/bin/npm`). A path word matches on its last components
     after `//` and `/./` collapse (`./x`, `/abs/.../x`), by file name alone when the command is
     an interpreter (`cd scripts && node db-aplicar.mjs`), and as a glob when it has `*`, `?` or
     `[` that could expand to the declared word (`node scr*/db-aplicar.mjs`).
   - The first word matches by name; other words expand braces first, as the shell does
     (`npm run db:aplica{r,}`, `node scripts/db-aplic{a,}r.mjs`).
   - Text fallback, for what the tokenizer cannot follow (`npm --silent run x`, `yarn x`, a
     here-string or a pipe into a shell, `node -e` importing the script, a wrapper such as
     `setsid`, `strace`, `flock`, `npx cross-env`, `npx nodemon` or `yarn node`). The line
     mentions a prefix when it holds its text, its last word when that word is a name (it has
     `:`, `/`, `.` or `-`, so `supabase db push` does not catch `git push`; braces expand), or,
     for a script prefix, the script's file name in any word (normalized, brace and glob aware).
     Word boundaries keep `npm run db:aplicar-local` apart. Such a line is allowed only if every
     command on it is on an allowlist of commands that never run the script, with no wrapper, no
     variable assignment in front of it (`LESSOPEN=`, `NODE_OPTIONS=`; `env`, `export` and
     `declare` are not on the list either) and no output redirected to a file (a script written
     now would run on the next line, where the name is gone). No pagers: `less` and `more` run
     `LESSOPEN` and `!` commands. The list:
     `cat`, `head`, `tail`, `wc`, `diff`, `stat`, `file`, `ls`, `cd`, `echo`,
     `nl`, `grep`/`egrep`/`fgrep`; `rg` without `--pre`; `find` without `-exec`, `-execdir`,
     `-ok`, `-delete` or `-fprint`; `git status/log/show/diff/blame/grep` without global options,
     `--ext-diff` or `--output`; `eslint`, `prettier` (also `--write`), `tsc`, `vitest` and
     `jest`, directly or through `npx`/`bunx`/`pnpx` or `npm exec`/`pnpm exec` (they import the
     project's files and tests, not the script as a program), without an option that loads a
     module of the caller's choice (`-c`, `--config`, `-f`, `--format`, `--plugin`, `--rulesdir`,
     `--resolve-plugins-relative-to`, `--globalSetup`, `--setupFiles*`, `--reporter(s)`,
     `--environment`, `--testEnvironment`, `--transform`, `--node-options`, `-r`, `--require`,
     `--import`, `--loader`); `sed` when every `-e` or
     `--expression` value and the first bare script are only `<range>p` (no `-i`, `-f`, `e` or
     `w`); `awk` with an inline program and no option but `-v` and `-F` (values skipped; no `-W`,
     which takes gawk's `source=` and `exec`), and no `system(`, `|`, `>` or `@` (gawk's indirect
     calls) in the program. Anything else is refused because it is not on the
     list, so a new wrapper or runner needs no rule of its own.
   - Names built at run time: while a prefix starting with npm, pnpm, yarn or bun is declared, a
     package command or `run` script word holding `$` or a backtick is refused (`npm run db:$X`,
     `yarn "$S"`, and also `npm run "$SCRIPT"`: the guard cannot know the value). Option values
     are not script names (`npm --prefix "$DIR" test`). While a prefix starting with an
     interpreter is declared, the interpreter's file word is refused when it is dynamic, unless it
     cannot be the script: its last component is literal and is not the file name
     (`node "$ROOT/scripts/check-pwa.mjs"`), it is a listing narrowed by patterns that cannot
     match the file name (`$(git ls-files 'scripts/*.test.mjs')`, `ls`, `find -name`), or a
     `for` variable over such patterns (`for f in scripts/*.test.mjs; do node --test "$f"`).
     Inline code (`-e`, `-p`, `-c`) is not scanned for `$`: `import(` and `require(` of the
     script are the text check's. Base64, `python -c` with subprocess and similar encodings are
     not chased.
3. **No bypass through the contract.** A declared Verification or E2E command that a read-only
   role may run as written (section 13) does not lift the rule: all the checks run after that
   exception is granted.
4. **The line cannot be edited away by a subagent.** AGENTS.md and CLAUDE.md are protected files
   (`PROTECTED_FILES`): no subagent may Edit or Write them or touch them from the shell. The
   Autonomy parser skips blank lines and comments, keeps the bullets after a lead-in line right
   below an empty key, and ends a key at other prose or at a bold bullet (the level text), so the
   level text is never read as values. `rb doctor` warns when the line is declared and the
   vendored guard or `lib/contract.mjs` predates it: version skew fails open.
5. **Limit: it names commands, not the credential.** The proxy injects the Management API token
   into every process of the session, so the token is the real exposure. A write role can rewire
   the command and run it under another name: add a `package.json` script that calls the same
   file, or write a new file that imports the script's exports, then run that. A subagent can
   also rebuild the API call by hand (`curl` to the Management API). The guard catches none of
   these; the reviews and `rb risk` see the diff only after the fact, once the command already
   ran. A declared script should run its main only when it is the entry point (as
   `import.meta.url === pathToFileURL(process.argv[1]).href` does), so that a checker or a test
   that imports it cannot apply anything. The real fix is a credential the subagent's process
   cannot reach; until the platform
   offers one, the line closes the paths that exist in the project's own scripts and the obvious
   ways to call them.
