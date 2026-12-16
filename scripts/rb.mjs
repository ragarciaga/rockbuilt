#!/usr/bin/env node
// rb: the Rockbuilt CLI (DESIGN.md section 21). Zero dependencies, Node >= 20.
// Exit codes: 0 ok, 1 error, 2 usage, 3 not eligible / not allowed.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptBaseline, checkBaseline, runBaseline } from './lib/baseline.mjs';
import { COMMAND_SECTIONS, contractInfo, headerField, readContract, sectionCommands } from './lib/contract.mjs';
import { acquireLock, digestWithStanding, ensureControl, escalate, listFlaky, lockStatus, postDigest, recordFlaky, releaseLock, standingItems, stopStatus } from './lib/control.mjs';
import { runDoctor } from './lib/doctor.mjs';
import { GH_OPS, GhError, makeGh, ops, replaceMachineLine, runGhOp } from './lib/gh.mjs';
import { DEFAULTS as HOURS_DEFAULTS, HOURS_TITLE, UNATTENDED_TAG, computeHours, makeResolver, manualComment, parseAttention, parseBaseline, parseWindow, readMarks, readState, readManualLocal, recordManualLocal, recordMark, renderCsv, renderHours, sessionComments, writeState } from './lib/hours.mjs';
import { carryBookkeeping, saveBookkeeping } from './lib/bookkeeping.mjs';
import { qualityReport, qualityText } from './lib/quality.mjs';
import { buildQueue, finishQueue } from './lib/queue.mjs';
import { findBrowser } from './lib/browser.mjs';
import { findingsText, scanBranch } from './lib/secrets.mjs';
import { identityLine, reviewDelta } from './lib/delta.mjs';
import { e2ePlan, onlyCommands, parseShard, shardCommands } from './lib/e2e.mjs';
import { ciScope } from './lib/ciscope.mjs';
import { evaluateGate, mergeGate, prKind, revertPr, runLocalCi } from './lib/merge.mjs';
import { LOCAL_CI_CONTEXT, ciMode } from './lib/localci.mjs';
import { parseDelegations, recordDelegation, revokeDelegations } from './lib/approval.mjs';
import { projectState, stateText } from './lib/state.mjs';
import { dependencyCheck, depsText } from './lib/deps.mjs';
import { logPermission, permissionReport, permissionText } from './lib/permissions.mjs';
import { inventoryProblems } from './lib/inventory.mjs';
import { treeCheck, treeText } from './lib/treecheck.mjs';
import { safetyCheck } from './lib/safety.mjs';
import { addIteration, calibrationLine, calibrationState, calibrationText, entriesFromComments, readCalibration } from './lib/calibration.mjs';
import { checkExploration, exploreText, startExploration } from './lib/explore.mjs';
import { inScope, probeList, recordScope, revokeScope, showScope } from './lib/attack.mjs';
import { planBatches } from './lib/parallel.mjs';
import { currentBranch, defaultBranch, mainCheckoutRoot } from './lib/repo.mjs';
import { computeRisk, riskText } from './lib/risk.mjs';
import { coverage, loadSpec, taskCriteria, taskProblems } from './lib/spec.mjs';
import { claimIssue, syncProject, syncText } from './lib/sync.mjs';
import { addRows, aggregate, appendEvent, autoPhase, localRow, markPublished, mergeReports, parseBlock, parseTimingLines, readEvents, renderTable, taskMarker, timingLine, writeProgressBlock } from './lib/timing.mjs';
import { CliError, git, gitRaw, listFlag, parseArgs, projectRoot, readText, requireRepoRoot, sleepMs, stringFlag } from './lib/util.mjs';
import { vendorProject, vendorText } from './lib/vendor.mjs';
import { addWorktree, listWorktrees, removeWorktree } from './lib/worktree.mjs';

export const COMMANDS = {
  vendor: 'Install or update the harness  [--tools claude,cursor,codex] [--type web,ai,automation] [--lang es] [--ci actions|local|runner] [--from <harness root>]',
  init: 'Alias of vendor',
  doctor: 'Environment, contract, vendored version, CI, protection mode, labels, control issue',
  'verify-cmds': 'Commands from an AGENTS.md section  [Verification|E2E|Evals|Setup|Run|Seed|"Deploy check"|"Security probes"]; E2E only: [--shard i/n] (CI) or [--only a.spec.ts,b.spec.ts] [--grep "title"] (local)',
  'e2e-plan': 'CI: has E2E, shard count and matrix from AGENTS.md (key=value lines for GITHUB_OUTPUT)',
  'ci-scope': 'CI: docs, fast or full for this diff, plus the E2E plan (key=value lines for GITHUB_OUTPUT)',
  'review-delta': 'Task change since the reviewed head, by content: identical | test-only | different  --reviewed <sha> [--base origin/<default>] [--line --task <id>: print the verifier identity line, exit 3 unless identical after merges only] (exit 3 when different)',
  baseline: 'Run Verification and ratchet against docs/rockbuilt/known-failures.json  [--check] [--accept]',
  tasks: 'Parse tasks.md strictly and check coverage against requirements.md  <spec-dir>',
  parallel: 'Batch ready tasks with disjoint files  <spec-dir> [--ids T4,T6] [--max 3]',
  worktree: 'add <task> [--base main] [--slug s] [--title t] [--spec dir] | remove <task> [--force] | list',
  timing: 'start|end <task> <phase> | line <task> [--est <hours>] [--pr <n>] | report [--write]',
  hours: 'Your attention hours by feature and task  [report] [--repos a/b,c/d] [--since d] [--until d] [--gap 10] [--tail 5] [--csv f] | log <minutes> [--ref T3] [--spec dir] [--at iso] [--note t] | mark|flush --hook',
  risk: 'Autonomy tier of a diff, security need and quick-mode limits  [--pr <n>] [--base <ref>] [--files a,b]',
  bookkeeping: 'The day\'s bookkeeping PR: carry (apply the open one at run start) | save [--final] (push tasks.md, progress.md, LESSONS.md to rb/bookkeeping-<date>)  --run <id>',
  ci: 'CI on a commit: wait <sha> [--timeout <min>] (until rockbuilt-ci, and rockbuilt-e2e when the project has E2E, exist and every check completed; exit 0 green, 1 red, 3 timed out) | logs <sha> [--job <name>] [--tail <n>] (log tail, or annotations when the log is not readable)',
  browser: 'Print the Chromium executable for PW_CHROMIUM_PATH (exit 3 when none is found)',
  secrets: 'Secret-shaped literals in the commits no remote has yet, and in the working tree: [--ref <branch>] (exit 3 with file:line when found; the guard runs it on git push)',
  queue: 'Merge queue: build --run <id> --prs a,b,c (merge them onto the default branch as rb/queue-*, CI runs once) | done --run <id> (delete this run\'s queue branches)',
  quality: 'What escaped the reviews: merged task PRs, kickbacks by source, reverts, bugs traced to merged PRs  [--since d] [--until d]',
  claim: 'Mark an issue as being worked on by this run or session: <issue> --run <id> [--release | --take] (exit 3: another run holds it; rb sync keeps claims active in the last 3 h; --take only after the user confirms)',
  sync: 'Mark tasks done from merged PRs, delete merged rb/* branches, repair labels  [--run <id>]',
  gh: `REST GitHub layer  <op> [--repo owner/name]; ops: ${Object.keys(GH_OPS).join(', ')}`,
  'merge-gate': 'Merge a PR only if every gate condition holds  <pr> --run <id> | --human-approved [--dry-run]',
  'ci-local': 'CI: local projects: run the checks the gate would run for a PR, record them on it, merge nothing  <pr> (exit 1 when they fail)',
  revert: 'Open a revert PR for a merged PR  <pr>',
  control: 'ensure: find or create the control issue',
  lock: 'acquire --run <id> | release --run <id> | status',
  stop: 'status: exit 3 when the stop switch is on',
  escalate: '<issue|new> --kind human|local --title <t> --body-file <f>',
  delegate: 'Delegated approval on the control issue: --words "<owner words>" [--scope all|milestone:<name>|issues:12,15] [--until YYYY-MM-DD] [--include cost,irreversible] [--run <id>] | revoke [--words t] | list',
  deps: 'Runtime dependencies the branch adds outside the design: license, deprecation, maintenance  [--base <ref>] (exit 3 when one needs the owner)',
  'safety-check': 'Before the verifier: every Safety step of the plan has its test and the report shows it fails without the step  --plan <file> --report <file> (exit 3 with what is missing)',
  criteria: 'The criteria a task covers, verbatim from requirements.md, with their Decisions  <spec-dir> <task id> (exit 3 when a covered id is missing)',
  'tree-check': 'After a reviewer: the working tree equals the reviewed head (bookkeeping and .rockbuilt/ aside)  [--restore] (exit 3 when it did not)',
  spec: 'check <spec-dir>: the decision inventory of requirements.md is complete (exit 3 with the gaps)',
  attack: 'Pre-launch attack scope on the control issue (/rb-attack): scope --words "<owner words>" --targets a.example.com,supabase:<ref> [--until YYYY-MM-DD] | scope show (exit 3 when none in force) | scope revoke | probes (the ## Security probes commands, exit 3 unless approved with the scope) | check <target> (exit 3 outside the scope)',
  explore: 'Exploration time box on rb/explore-<slug> (never merged): start <slug> [--hours 2] (max 8) | check <slug> (exit 3 when the time is up)',
  calibration: 'Calibration loop, the eval is the gate: add <task> --score <n> --cost <usd> --cap <usd> --ref <sha> [--lower-is-better] [--issue <n>] (kept only when it beats the best; exit 3 at the cap or after 3 without improvement) | show <task> [--issue <n>] (--issue keeps the history on the task issue, for a new session)',
  permissions: 'Permission prompts Claude Code showed in this project: log --hook (PermissionRequest hook, reads stdin) | report (proposed allow rules)',
  state: 'What waits for the owner and what the harness will do on its own, from GitHub (exit 3 when a query failed)',
  digest: 'post --file <md>: append the run digest to the control issue',
  flaky: 'record <test> [--pr <n>] [--note t] | list: flaky candidates on the control issue (a failure that passed on re-run)',
  protect: 'Require the rockbuilt-ci check on the default branch (exit 3 when the plan does not allow it)',
  labels: 'Create or update the rb:* label set (same as gh labels-ensure)',
  help: 'Show this help',
};

const BOOLEAN_FLAGS = ['json', 'check', 'write', 'force', 'help', 'accept', 'dry-run', 'human-approved', 'draft', 'hook', 'restore', 'lower-is-better'];

function makeIo(io) {
  return {
    cwd: io.cwd || process.cwd(),
    out: io.out || ((s) => process.stdout.write(`${s}\n`)),
    err: io.err || ((s) => process.stderr.write(`${s}\n`)),
    ghRunner: io.ghRunner || null,
    stdin: io.stdin || (() => readFileSync(0, 'utf8')),
  };
}

function helpText() {
  const width = Math.max(...Object.keys(COMMANDS).map((k) => k.length));
  const lines = ['Usage: rb <command> [options] [--json]', '', 'Commands:'];
  for (const [k, v] of Object.entries(COMMANDS)) lines.push(`  ${k.padEnd(width)}  ${v}`);
  const opWidth = Math.max(...Object.keys(GH_OPS).map((k) => k.length));
  lines.push('', 'rb gh ops (JSON output, optional --repo owner/name):');
  for (const [k, v] of Object.entries(GH_OPS)) lines.push(`  ${k.padEnd(opWidth)}  ${v}`.trimEnd());
  lines.push('', 'Exit codes: 0 ok, 1 error, 2 usage, 3 not eligible / not allowed.');
  return lines.join('\n');
}

const json = (d) => JSON.stringify(d, null, 2);

function client(root, flags, io) {
  return makeGh({ cwd: root, repo: stringFlag(flags, 'repo') || null, runner: io.ghRunner });
}

function bodyFile(cwd, flags, name = 'body-file') {
  const f = stringFlag(flags, name, { required: true });
  const text = readText(path.resolve(cwd, f));
  if (text === null) throw new CliError(`cannot read ${f}`);
  return text;
}

// The open "Rockbuilt hours" issue (attention marks and manual entries), created on demand. A
// full one (1500 comments, like the control issue) is closed and replaced; the report reads all.
export const HOURS_ROTATE_AT = 1500;
const HOURS_BODY = '<!-- rockbuilt:hours -->\nAttention marks and manual time entries for `rb hours` (one comment per Claude Code session). Do not close this issue.';

// Only issues the owner opened count: in a shared or public repo anyone can open one.
function hoursIssue(c, { create, login }) {
  const found = ops.issueList(c, { state: 'open' }).filter((i) => i.title === HOURS_TITLE && i.author === login).sort((a, b) => a.number - b.number)[0];
  if (found && !(create && (found.comment_count || 0) >= HOURS_ROTATE_AT)) return found;
  if (!create) return null;
  const next = ops.issueCreate(c, { title: HOURS_TITLE, body: found ? `${HOURS_BODY}\nPrevious: #${found.number}.` : HOURS_BODY });
  if (found) ops.issueEdit(c, found.number, { state: 'closed' });
  return next;
}

// Every hours issue, open or closed (rotated ones, or two created at once by parallel sessions).
function hoursIssues(c, login, issues = null) {
  return (issues || ops.issueList(c, { state: 'all', maxPages: 200 })).filter((i) => i.title === HOURS_TITLE && i.author === login);
}

// AGENTS.md header `Hours: github | local | off`; null when unset (then: github on a private repo,
// local on a public one, decided at the first flush).
function hoursMode(root) {
  const v = (headerField(readText(path.join(root, 'AGENTS.md')) || '', 'Hours') || '').trim().toLowerCase();
  return ['github', 'local', 'off'].includes(v) ? v : null;
}

const digest = (text) => createHash('sha1').update(text).digest('hex');

// Upserts this session's attention comment(s) from the local marks, touching only parts that
// changed. Quiet no-op without new marks.
function flushSession(root, session, flags, io) {
  const marks = readMarks(root).filter((m) => m.session === session);
  if (!marks.length) return { flushed: 0 };
  const known = readState(root, session) || { issue: null, comments: [], sent: [], count: 0 };
  if (known.count === marks.length) return { flushed: 0 };
  if (known.localOnly && hoursMode(root) !== 'github') return { flushed: 0 };
  if (known.localOnly) known.localOnly = false;
  const c = client(root, flags, io);
  const bodies = sessionComments(session, marks);
  if (!known.issue) {
    // Unset mode on a public repo: keep marks local (timestamps and branches would be public).
    if (hoursMode(root) === null && !ops.repoInfo(c).private) {
      writeState(root, session, { ...known, localOnly: true, count: marks.length });
      return { flushed: 0, skipped: 'public repo, set Hours: github to publish' };
    }
    known.issue = hoursIssue(c, { create: true, login: ops.whoami(c).login }).number;
  }
  bodies.forEach((body, k) => {
    const h = digest(body);
    if (known.comments[k] && known.sent[k] === h) return;
    if (known.comments[k]) ops.commentEdit(c, known.comments[k], body);
    else known.comments[k] = ops.issueComment(c, known.issue, body).id;
    known.sent[k] = h;
    writeState(root, session, known); // after every write, so a later failure never re-posts
  });
  known.count = marks.length;
  writeState(root, session, known);
  return { flushed: marks.length, issue: known.issue, comments: known.comments };
}

// Each handler returns { data, text, code }.
const handlers = {
  help() {
    return { data: { commands: COMMANDS, ops: GH_OPS }, text: helpText(), code: 0 };
  },

  doctor({ cwd, io }) {
    const r = runDoctor(cwd, io.ghRunner ? { gh: makeGh({ cwd: projectRoot(cwd), runner: io.ghRunner }), ghStatusFn: () => ({ installed: true, authenticated: true, detail: 'injected runner' }) } : {});
    const width = Math.max(...r.checks.map((c) => c.name.length));
    const text = r.checks.map((c) => `${c.status.padEnd(4)}  ${c.name.padEnd(width)}  ${c.detail}`).join('\n');
    return { data: r, text, code: r.ok ? 0 : 1 };
  },

  vendor({ cwd, flags }) {
    const r = vendorProject(projectRoot(cwd), { from: flags.from, type: flags.type, lang: flags.lang, tools: flags.tools, ci: flags.ci });
    return { data: r, text: vendorText(r), code: 0 };
  },

  labels({ cwd, flags, io }) {
    const results = ops.labelsEnsure(client(projectRoot(cwd), flags, io));
    return { data: { labels: results }, text: results.map((r) => `${r.action.padEnd(8)} ${r.name}`).join('\n'), code: 0 };
  },

  'verify-cmds'({ cwd, positionals, flags }) {
    const wanted = positionals[0] || 'Verification';
    const section = COMMAND_SECTIONS.find((s) => s.toLowerCase() === wanted.toLowerCase()) || wanted;
    const { file, text } = readContract(projectRoot(cwd));
    if (text === null) throw new CliError('AGENTS.md (or CLAUDE.md) not found at the project root');
    let commands = sectionCommands(text, section);
    if (commands === null) throw new CliError(`section "## ${section}" not found in ${file}`);
    const shard = stringFlag(flags, 'shard');
    const only = listFlag(flags.only);
    const grep = stringFlag(flags, 'grep');
    if ((shard !== undefined || only.length || grep !== undefined) && section !== 'E2E') throw new CliError('--shard, --only and --grep apply to the E2E section only', 2);
    if (shard !== undefined && (only.length || grep !== undefined)) throw new CliError('--shard is for CI; --only/--grep are for local runs: pick one', 2);
    if (shard !== undefined) {
      const { index, total } = parseShard(shard);
      commands = shardCommands(commands, index, total);
    } else if (only.length || grep !== undefined) {
      commands = onlyCommands(commands, only, grep);
    }
    return { data: { file, section, commands }, text: commands.join('\n'), code: 0 };
  },

  'e2e-plan'({ cwd }) {
    const { text } = readContract(projectRoot(cwd));
    const plan = e2ePlan(text || '');
    return { data: plan, text: `has=${plan.has}\ntotal=${plan.total}\nshards=${JSON.stringify(plan.shards)}`, code: 0 };
  },

  // DESIGN 35. --base-ref: the commit to diff against (origin/<base>); --base/--head: the PR's
  // branch names. Without them (push to rb/queue-*, manual run): full. The rules come from
  // AGENTS.md at the base ref, as the gate reads them.
  'ci-scope'({ cwd, flags }) {
    const root = requireRepoRoot(cwd);
    const baseRef = stringFlag(flags, 'base-ref');
    const base = stringFlag(flags, 'base');
    const head = stringFlag(flags, 'head');
    let files = [];
    let contract = null;
    if (baseRef) {
      const d = gitRaw(root, ['diff', '--name-only', '--no-renames', '-z', `${baseRef}...HEAD`]);
      if (!d.ok) throw new CliError(`cannot diff ${baseRef}...HEAD: fetch the base first (${d.stderr.trim()})`);
      files = d.stdout.split('\0').filter(Boolean);
      const at = git(root, ['show', `${baseRef}:AGENTS.md`]);
      if (at.ok) contract = at.stdout;
    }
    if (contract === null) contract = readContract(root).text || '';
    const s = ciScope({ files, base: baseRef ? base : null, head: baseRef ? head : null, contract });
    const plan = s.e2e ? e2ePlan(contract) : { has: false, total: 1, shards: [1] };
    const data = { ...s, total: plan.total, shards: plan.shards, files: files.length };
    return { data, text: `scope=${s.scope}\ne2e=${s.e2e}\ntotal=${plan.total}\nshards=${JSON.stringify(plan.shards)}\nreason=${s.reason}`, code: 0 };
  },

  'review-delta'({ cwd, flags }) {
    const root = requireRepoRoot(cwd);
    const reviewed = stringFlag(flags, 'reviewed', { required: true });
    const base = stringFlag(flags, 'base') || `origin/${defaultBranch(root)}`;
    if (flags.line) {
      const r = identityLine(root, { base, reviewed, task: stringFlag(flags, 'task') });
      return { data: r, text: r.ok ? r.line : `${r.class}: ${r.detail} (no identity line: re-review)`, code: r.ok ? 0 : 3 };
    }
    const r = reviewDelta(root, { base, reviewed });
    return { data: r, text: `${r.class}: ${r.detail}`, code: r.class === 'different' ? 3 : 0 };
  },

  baseline({ cwd, flags, io }) {
    const root = requireRepoRoot(cwd);
    const log = flags.json ? () => {} : io.err;
    if (flags.check && !flags.accept) {
      const r = checkBaseline(root, { log });
      const status = r.record.green ? 'green' : 'RED';
      const why = r.reran ? (r.moved ? `${r.defaultBranch} moved, re-ran` : 're-ran') : 'unchanged since last green baseline';
      return { data: r, text: `baseline ${status} at ${String(r.record.sha).slice(0, 7)} (${why})${newFailuresText(r.record)}`, code: r.record.green ? 0 : 1 };
    }
    const rec = runBaseline(root, { log });
    const lines = rec.commands.map((c) => {
      const counts = Object.entries(c.counts || {}).map(([k, v]) => `${v} ${k}`).join(', ');
      const head = `${c.exitCode === 0 ? 'PASS' : 'FAIL'}  ${c.cmd}  (${c.durationMs} ms${counts ? `; ${counts}` : ''})`;
      return c.exitCode === 0 ? head : `${head}\n      ${c.summary.join('\n      ')}`;
    });
    if (flags.accept) {
      const acc = acceptBaseline(root, rec);
      lines.push(`WARNING: accepting failures is a tier C decision; the user must agree. Commit ${path.relative(root, acc.file).replace(/\\/g, '/')} in a PR labelled rb:tier-c.`);
      lines.push(acc.added.length ? `accepted: ${acc.added.map((a) => (a.test ? `${a.cmd} :: ${a.test}` : `${a.cmd} (allowFailure)`)).join('; ')}` : 'nothing new to accept');
      return { data: { ...rec, accepted: acc }, text: lines.join('\n'), code: 0 };
    }
    for (const s of rec.ratchet.shrinkable) lines.push(`known failures now passing (remove from the list): ${s.cmd} :: ${s.tests.join(', ')}`);
    lines.push(`baseline ${rec.green ? 'green' : 'RED'} at ${String(rec.sha).slice(0, 7)} on ${rec.branch}${rec.worktree ? ' (worktree; ratchet from the main checkout)' : ''}${newFailuresText(rec)}`);
    return { data: rec, text: lines.join('\n'), code: rec.green ? 0 : 1 };
  },

  tasks({ cwd, positionals }) {
    const specDir = specDirArg(cwd, positionals[0], 'tasks');
    const spec = loadSpec(specDir);
    const problems = taskProblems(spec.tasks, spec.errors);
    const cov = spec.criteria ? coverage(spec.criteria, spec.tasks) : null;
    const data = { specDir, feature: spec.feature, status: spec.status, tasks: spec.tasks, problems };
    const lines = [`${spec.tasks.length} task(s) in ${specDir}`];
    for (const t of spec.tasks) lines.push(`  ${t.id} [${t.status}] ${t.title}  covers ${t.covers.join(', ') || '-'}  depends ${t.depends.join(', ') || 'none'}`);
    if (cov) {
      data.criteria = spec.criteria;
      data.coverage = cov;
      lines.push('', 'Coverage:');
      for (const row of cov.matrix) lines.push(`  ${row.id.padEnd(6)} ${row.tasks.join(', ') || 'UNCOVERED'}`);
      if (cov.uncovered.length) lines.push(`Uncovered criteria: ${cov.uncovered.join(', ')}`);
      if (cov.unknown.length) lines.push(`Unknown IDs: ${cov.unknown.map((u) => `${u.id} (in ${u.task})`).join(', ')}`);
    } else {
      lines.push('', 'requirements.md not found: coverage not checked');
    }
    if (problems.length) lines.push('', 'Problems:', ...problems.map((p) => `  ${p}`));
    const bad = (cov && (cov.uncovered.length || cov.unknown.length)) || problems.length;
    return { data, text: lines.join('\n'), code: bad ? 1 : 0 };
  },

  parallel({ cwd, positionals, flags }) {
    const specDir = specDirArg(cwd, positionals[0], 'parallel');
    const spec = loadSpec(specDir);
    const ids = typeof flags.ids === 'string' ? flags.ids.split(',') : null;
    const max = flags.max !== undefined && flags.max !== true ? Number(flags.max) : 3;
    if (!Number.isInteger(max) || max < 1) throw new CliError('--max must be a positive integer');
    const r = planBatches(spec.tasks, { ids, max });
    const lines = [];
    if (r.batches.length === 0) lines.push('No ready tasks.');
    r.batches.forEach((b, i) => lines.push(`Batch ${i + 1}: ${b.join(', ')}`));
    if (r.excluded.length) lines.push('', 'Not ready:', ...r.excluded.map((e) => `  ${e.id}: ${e.reason}`));
    if (r.reasons.length) lines.push('', 'Reasons:', ...r.reasons.map((x) => `  ${x}`));
    return { data: { specDir, ...r }, text: lines.join('\n'), code: 0 };
  },

  worktree({ cwd, positionals, flags }) {
    const root = requireRepoRoot(cwd);
    const [sub, task] = positionals;
    if (sub === 'add') {
      const r = addWorktree(root, task, { base: flags.base, slug: flags.slug, title: flags.title, spec: flags.spec });
      const text = [`path: ${r.path}`, `branch: ${r.branch}${r.reusedBranch ? ' (existing)' : ` (from ${r.base})`}`, `env files copied: ${r.envCopied.join(', ') || 'none'}`, `suggested port offset: +${r.portOffset}`].join('\n');
      return { data: r, text, code: 0 };
    }
    if (sub === 'remove') {
      const r = removeWorktree(root, task, { force: Boolean(flags.force) });
      return { data: r, text: `removed ${r.path} (branch ${r.branch} kept)`, code: 0 };
    }
    if (sub === 'list') {
      const list = listWorktrees(root);
      const text = list.length ? list.map((w) => `${w.task}  ${w.branch || '(detached)'}  ${w.path}`).join('\n') : 'No rockbuilt worktrees.';
      return { data: { worktrees: list }, text, code: 0 };
    }
    throw new CliError('usage: rb worktree add <task> [--base main] [--slug s] [--title t] [--spec dir] | remove <task> [--force] | list', 2);
  },

  timing({ cwd, positionals, flags, io }) {
    // One timing log per repo: the main checkout's, also from a linked worktree.
    const root = mainCheckoutRoot(projectRoot(cwd));
    const [sub, task, phase] = positionals;
    if (sub === 'start' || sub === 'end') {
      const rec = appendEvent(root, sub, task, phase);
      return { data: rec, text: `${sub} ${task} ${phase} at ${rec.ts}`, code: 0 };
    }
    if (sub === 'line') {
      if (!task) throw new CliError('usage: rb timing line <task>', 2);
      const est = stringFlag(flags, 'est');
      let estHours = est === undefined ? null : Number(est);
      if (est !== undefined && !(estHours > 0)) throw new CliError('--est must be a positive number of hours', 2);
      const pr = stringFlag(flags, 'pr');
      const local = localRow(readEvents(root), task);
      let row = local.total;
      if (pr !== undefined) {
        // The PR body already holds the minutes published earlier (maybe by another run, in a
        // checkout that no longer exists); add what happened since here: CI, re-reviews, merge.
        const body = ops.prView(client(root, flags, io), pr).body;
        const prior = parseTimingLines(body).filter((t) => t.task === task).pop() || null;
        if (!prior && !local.total) throw new CliError(`no timing for ${task} in PR #${pr} or in this checkout`);
        if (estHours === null && prior) estHours = prior.estHours;
        row = prior ? addRows(prior, local.since) : local.total;
      }
      if (!row) throw new CliError(`no timing events for ${task} in this checkout`);
      const line = timingLine({ tasks: [row], open: [] }, task, { estHours });
      markPublished(root, task, local.total ? local.total.phases : {});
      return { data: { line }, text: line, code: 0 };
    }
    if (sub === 'report') {
      const local = aggregate(readEvents(root));
      // Oldest to freshest: progress.md rows, then timing lines in rb/* PR bodies on GitHub, then
      // this checkout's events. A fresher source replaces a task's row.
      let report = { tasks: parseBlock(readText(path.join(root, 'docs', 'progress.md'))), open: [] };
      let github = null;
      let githubRead = false;
      try {
        const prs = ops.prList(client(root, flags, io), { state: 'all', headPrefix: 'rb/' });
        const rows = prs.slice().reverse().flatMap((p) => parseTimingLines(p.body));
        report = mergeReports(report.tasks, { tasks: rows, open: [] });
        github = `${rows.length} task(s) from PR bodies`;
        githubRead = true;
        // rockbuilt #49: say so when merged task PRs carry no timing at all.
        // Only recent merges (older PRs predate automatic timing) whose task has no row anywhere.
        const recent = Date.now() - 14 * 24 * 60 * 60 * 1000;
        const haveRow = new Set([...report.tasks.map((t) => t.task), ...aggregate(readEvents(root)).tasks.filter((t) => t.totalMs > 0).map((t) => t.task)]);
        const silent = prs.filter((p) => p.merged_at && Date.parse(p.merged_at) >= recent && prKind(p.head.ref) === 'task' && !parseTimingLines(p.body).length && !haveRow.has(taskMarker(p.body))).map((p) => `#${p.number}`);
        if (silent.length) github += `; WARNING: ${silent.length} merged task PR(s) with no timing (${silent.slice(0, 8).join(', ')}): call rb timing, or claim and open PRs through rb so it records on its own`;
      } catch (e) {
        github = `not read (${e.message})`;
      }
      // This checkout: a task whose minutes went into a PR line adds only what came after that
      // line (CI, re-reviews); a task never published here takes its row as it is.
      const events = readEvents(root);
      const rows = report.tasks.map((t) => {
        const l = localRow(events, t.task);
        // Without GitHub the rows come from progress.md, which an earlier report here already
        // wrote with these minutes: only the GitHub rows are a clean base.
        return githubRead && l.since && l.published ? addRows(t, l.since) : t;
      });
      const known = new Set(rows.map((t) => t.task));
      for (const t of local.tasks) {
        if (known.has(t.task)) {
          const l = localRow(events, t.task);
          if (!l.published) { const i = rows.findIndex((x) => x.task === t.task); rows[i] = t; }
        } else rows.push(t);
      }
      report = { tasks: rows, open: local.open };
      const table = renderTable(report);
      // PLAN-1.0 F7: a run that timed nothing writes nothing (no empty table in progress.md).
      const written = flags.write && report.tasks.length ? writeProgressBlock(root, table) : null;
      const text = `${table}${written ? `\n\nwritten to ${written}` : ''}\n\nGitHub: ${github}`;
      return { data: { ...report, table, written, github }, text, code: 0 };
    }
    throw new CliError('usage: rb timing start|end <task> <phase> | line <task> | report [--write]');
  },

  // Attention hours (DESIGN.md section 22). `mark` and `flush` run as Claude Code hooks: they read
  // the hook JSON on stdin, print nothing and never fail the session.
  hours({ cwd, positionals, flags, io }) {
    const [sub = 'report', ...rest] = positionals;
    if (sub === 'mark' || sub === 'flush') {
      if (!flags.hook) throw new CliError(`usage: rb hours ${sub} --hook (reads the Claude Code hook JSON on stdin)`, 2);
      try {
        let input = {};
        try { input = JSON.parse(io.stdin() || '{}') || {}; } catch { input = {}; }
        // The project is the session's project dir, never the shell's cwd (it may sit in another
        // attached repo), and only a vendored project is ever written to.
        const at = process.env.CLAUDE_PROJECT_DIR || input.cwd || cwd;
        const project = projectRoot(at);
        const root = mainCheckoutRoot(project);
        if (!existsSync(path.join(root, 'tools', 'rockbuilt', 'rb.mjs'))) return { data: { skipped: 'not a Rockbuilt project' }, text: null, code: 0 };
        const mode = hoursMode(root);
        if (mode === 'off') return { data: { skipped: 'Hours: off' }, text: null, code: 0 };
        const session = String(input.session_id || 'unknown');
        if (sub === 'mark') {
          if (String(input.prompt || '').includes(UNATTENDED_TAG)) return { data: { skipped: 'unattended' }, text: null, code: 0 };
          const rec = recordMark(root, { session, branch: currentBranch(project), ts: Date.now() });
          return { data: rec, text: null, code: 0 };
        }
        if (mode === 'local') return { data: { skipped: 'Hours: local' }, text: null, code: 0 };
        // A hook must not stall the end of a reply: no 10 s retry wait on a flaky GitHub.
        process.env.RB_GH_RETRY_MS = '0';
        return { data: flushSession(root, session, flags, io), text: null, code: 0 };
      } catch (e) {
        return { data: { error: e.message }, text: null, code: 0 };
      }
    }
    if (sub === 'log') {
      const root = projectRoot(cwd);
      const minutes = Number(rest[0]);
      if (!(minutes > 0) || minutes > 24 * 60) throw new CliError('usage: rb hours log <minutes> [--ref T3] [--spec docs/specs/NN-slug] [--at iso] [--note text]', 2);
      const atFlag = stringFlag(flags, 'at');
      const at = atFlag === undefined ? new Date() : new Date(parseWindow(atFlag, 'at'));
      const entry = { minutes, at: at.toISOString(), ref: stringFlag(flags, 'ref') || null, spec: stringFlag(flags, 'spec') || null };
      const c = client(root, flags, io);
      let mode = hoursMode(mainCheckoutRoot(root));
      if (mode === null) mode = ops.repoInfo(c).private ? 'github' : 'local';
      if (mode === 'local' || mode === 'off') {
        recordManualLocal(mainCheckoutRoot(root), entry);
        return { data: { local: true, ...entry }, text: `logged ${minutes} min on this machine only (Hours: ${mode})`, code: 0 };
      }
      const issue = hoursIssue(c, { create: true, login: ops.whoami(c).login });
      const body = manualComment({ ...entry, note: stringFlag(flags, 'note') });
      const comment = ops.issueComment(c, issue.number, body);
      return { data: { issue: issue.number, comment: comment.id, minutes, at: at.toISOString() }, text: `logged ${minutes} min on #${issue.number} (${c.repo})`, code: 0 };
    }
    if (sub !== 'report') throw new CliError('usage: rb hours [report] [--repos a/b,c/d] [--since d] [--until d] [--gap 10] [--tail 5] [--csv file] | log <minutes> ... | mark|flush --hook', 2);

    const root = projectRoot(cwd);
    const num = (name, dflt) => {
      const v = stringFlag(flags, name);
      if (v === undefined) return dflt;
      const n = Number(v);
      if (!(n > 0)) throw new CliError(`--${name} must be a positive number of minutes`, 2);
      return n;
    };
    const opts = { gapMin: num('gap', HOURS_DEFAULTS.gapMin), tailMin: num('tail', HOURS_DEFAULTS.tailMin), since: parseWindow(stringFlag(flags, 'since'), 'since'), until: parseWindow(stringFlag(flags, 'until'), 'until') };
    const here = client(root, flags, io);
    const notes = [];
    let login = null;
    try { login = ops.whoami(here).login; } catch (e) { throw new CliError(`cannot reach GitHub (${e.message}); rb hours needs it`); }
    let repos = listFlag(flags.repos);
    if (!repos.length) {
      let current = null;
      try { current = here.repo; } catch { current = null; }
      try {
        repos = ops.reposWithIssueTitled(here, login, HOURS_TITLE);
      } catch (e) {
        // Cloud sessions only reach the repos attached to them (search is refused).
        notes.push(`Only this repository is included: finding your other projects failed (${String(e.message).split(':')[0]}). Overlaps with projects not in the report are not split. Pass --repos with every project (in a cloud session, attach them first), or run it from your computer.`);
      }
      if (current) repos.push(current);
    }
    const seenRepo = new Set();
    repos = repos.filter((r) => !seenRepo.has(r.toLowerCase()) && seenRepo.add(r.toLowerCase())).sort();
    if (!repos.length) throw new CliError('no repositories: pass --repos owner/name[,owner/name]');
    const sinceIso = opts.since === null ? null : new Date(opts.since).toISOString();
    const localRepo = (() => { try { return here.repo; } catch { return null; } })();
    const projects = repos.map((repo) => {
      const c = makeGh({ cwd: root, repo, runner: io.ghRunner });
      const issues = ops.issueList(c, { state: 'all', maxPages: 200 });
      // Only the owner's own comments on the owner's own hours issues: collaborators run the same
      // hooks, and on a public repo anyone can post a fake manual entry.
      const att = parseAttention(hoursIssues(c, login, issues).flatMap((i) => ops.issueComments(c, i.number).filter((x) => x.author === login).map((x) => x.body)));
      let marks = att.marks;
      if (localRepo && repo.toLowerCase() === localRepo.toLowerCase()) {
        att.manual.push(...readManualLocal(mainCheckoutRoot(root)));
        const seen = new Set(marks.map((m) => `${m.session}|${new Date(m.ts).toISOString()}`));
        const local = readMarks(mainCheckoutRoot(root)).filter((m) => !seen.has(`${m.session}|${new Date(m.ts).toISOString()}`));
        if (local.length) notes.push(`${local.length} mark(s) from this machine are not on GitHub yet (they are flushed at the end of each reply).`);
        marks = [...marks, ...local];
      }
      const human = (x) => x.author === login && !/<!--\s*rockbuilt:/.test(x.body) && x.number;
      const comments = [...ops.repoComments(c, { since: sinceIso }), ...ops.repoComments(c, { since: sinceIso, review: true })]
        .filter(human)
        .map((x) => ({ ts: x.created_at, number: x.number }));
      const prs = ops.prList(c, { state: 'all', maxPages: 200 });
      const resolver = makeResolver({ prs, issues });
      const inWindow = (iso) => {
        const t = Date.parse(iso || '');
        if (!Number.isFinite(t)) return opts.since === null && opts.until === null;
        return (opts.since === null || t >= opts.since) && (opts.until === null || t < opts.until);
      };
      // One row per task: the newest PR's timing line (a retry rb/<id>-<slug>-r<k> repeats the
      // estimate, and locally its minutes already include the earlier attempt).
      const latest = new Map();
      for (const p of [...prs].sort((a, b) => a.number - b.number)) {
        if (!inWindow(p.merged_at || p.created_at)) continue;
        const ref = resolver.number(p.number);
        for (const t of parseTimingLines(p.body)) {
          const task = ref.task === '(general)' ? t.task : ref.task;
          latest.set(`${ref.spec || ''}\u0000${task}`, { task, spec: ref.spec, minutes: t.totalMs / 60000, estHours: t.estHours });
        }
      }
      const agent = [...latest.values()];
      const baselines = {};
      const specs = [...new Set([...prs, ...issues].map((x) => resolver.number(x.number).spec).filter(Boolean))];
      if (specs.length) {
        let ref = null;
        try { ref = ops.repoInfo(c).defaultBranch; } catch { ref = null; }
        for (const spec of specs) {
          const b = parseBaseline(ops.fileAt(c, `${spec}/requirements.md`, ref || 'main'));
          if (b !== null) baselines[spec] = b;
        }
      }
      return { repo, marks, comments, manual: att.manual, resolver, agent, baselines };
    });
    const report = computeHours(projects, opts);
    const text = renderHours(report, { repos, notes });
    const csv = stringFlag(flags, 'csv');
    let written = null;
    if (csv) {
      written = path.resolve(cwd, csv);
      writeFileSync(written, renderCsv(report));
    }
    return { data: { ...report, repos, notes, csv: written }, text: written ? `${text}\n\nCSV written to ${written}` : text, code: 0 };
  },

  risk({ cwd, flags, io }) {
    const root = requireRepoRoot(cwd);
    const files = listFlag(flags.files);
    const pr = stringFlag(flags, 'pr');
    const r = computeRisk(root, { files, pr, base: stringFlag(flags, 'base'), gh: pr ? client(root, flags, io) : null });
    return { data: r, text: riskText(r), code: 0 };
  },

  ci({ cwd, positionals, flags, io }) {
    const root = requireRepoRoot(cwd);
    const c = client(root, flags, io);
    const [op, sha] = positionals;
    if (!sha || !/^[0-9a-f]{7,40}$/i.test(sha)) throw new CliError('usage: rb ci wait|logs <sha>', 2);
    const table = (checks) => checks.map((x) => `${x.name.padEnd(28)} ${(x.conclusion || x.status).padEnd(12)} ${x.minutes != null ? `${x.minutes} min` : ''}`.trimEnd()).join('\n');
    if (op === 'wait') {
      const tmin = Number(stringFlag(flags, 'timeout') ?? 30);
      if (!Number.isFinite(tmin) || tmin < 0 || tmin > 360) throw new CliError('--timeout must be minutes, 0 to 360', 2);
      const limit = Date.now() + tmin * 60000;
      const poll = Math.max(0, Number(process.env.RB_CI_POLL_S ?? 60) || 0) * 1000;
      // The aggregate checks are created after their jobs, so "every present check completed" can be
      // true before rockbuilt-ci or rockbuilt-e2e exists: wait for the required ones too.
      let required = ['rockbuilt-ci'];
      try { if (e2ePlan(readContract(root).text).has) required.push('rockbuilt-e2e'); } catch { required = ['rockbuilt-ci']; }
      // CI: local (DESIGN 36): nothing to wait for; the gate runs the checks before merging.
      const local = ciMode(readContract(root).text || '') === 'local';
      for (;;) {
        const checks = ops.checks(c, sha);
        if (local && !checks.some((x) => x.name === 'rockbuilt-ci')) return { data: { sha, checks, local: true, green: null }, text: `CI: local, no Actions run on ${sha.slice(0, 7)}: rb merge-gate runs the checks before it merges (rb ci-local <pr> to run them now)`, code: 0 };
        const done = checks.length > 0 && required.every((n) => checks.some((x) => x.name === n)) && checks.every((x) => x.status === 'completed');
        if (done) {
          const red = checks.filter((x) => !['success', 'neutral', 'skipped'].includes(x.conclusion));
          return { data: { sha, checks, green: !red.length }, text: `${red.length ? 'RED' : 'green'} on ${sha.slice(0, 7)}\n${table(checks)}`, code: red.length ? 1 : 0 };
        }
        if (Date.now() + poll > limit) return { data: { sha, checks, timedOut: true }, text: `still running on ${sha.slice(0, 7)} after the timeout\n${table(checks)}`, code: 3 };
        sleepMs(poll);
      }
    }
    if (op === 'logs') {
      const checks = ops.checks(c, sha).filter((x) => x.source === 'check-run' && x.id);
      const job = stringFlag(flags, 'job');
      const pickList = job ? checks.filter((x) => x.name === job || x.name.includes(job)) : checks.filter((x) => x.conclusion && !['success', 'neutral', 'skipped'].includes(x.conclusion));
      if (!pickList.length) return { data: { sha, jobs: [] }, text: job ? `no job named ${job} on ${sha.slice(0, 7)}` : `no failed job on ${sha.slice(0, 7)}`, code: 3 };
      const tail = Number(stringFlag(flags, 'tail') || 200);
      const jobs = pickList.map((x) => ({ name: x.name, conclusion: x.conclusion, minutes: x.minutes ?? null, ...ops.jobLog(c, x.id, { tail }) }));
      return { data: { sha, jobs }, text: jobs.map((j) => `== ${j.name} (${j.conclusion || 'running'}${j.minutes != null ? `, ${j.minutes} min` : ''}) [${j.source}${j.note ? `: ${j.note}` : ''}]\n${j.lines.join('\n')}`).join('\n\n'), code: 0 };
    }
    throw new CliError('usage: rb ci wait|logs <sha>', 2);
  },

  secrets({ cwd, flags }) {
    const root = requireRepoRoot(cwd);
    const r = scanBranch(root, { ref: stringFlag(flags, 'ref') || 'HEAD', worktree: true });
    if (!r) throw new CliError('git could not list the commits to scan');
    const text = r.findings.length ? `secret-shaped literals: ${findingsText(r.findings)}\nBuild the value from parts (or add gitleaks:allow when it is public), then rewrite only the unpushed commits (git reset --soft @{u}, or origin/<default> for a branch not pushed yet) before pushing.` : `no secret-shaped literal in ${r.commits} unpushed commit(s) and the working tree`;
    return { data: r, text, code: r.findings.length ? 3 : 0 };
  },

  browser() {
    const r = findBrowser();
    return { data: r, text: r.path || `no Chromium executable found (tried ${r.tried.join(', ') || 'nothing'}); run npx playwright install chromium`, code: r.path ? 0 : 3 };
  },

  queue({ cwd, positionals, flags, io }) {
    const root = requireRepoRoot(cwd);
    const c = client(root, flags, io);
    if (positionals[0] === 'build') {
      const r = buildQueue(root, c, { run: flags.run, prs: stringFlag(flags, 'prs', { required: true }) });
      const lines = [r.detail];
      if (r.built) lines.push(`order=${r.included.map((x) => x.pr).join(',')}`, ...r.included.map((x) => `#${x.pr} step=${x.step} branch=${x.branch}`));
      for (const x of r.skipped) lines.push(`skipped #${x.pr}: ${x.reason}`);
      return { data: r, text: lines.join('\n'), code: r.built ? 0 : 3 };
    }
    if (positionals[0] === 'done') {
      const r = finishQueue(root, c, { run: flags.run });
      return { data: r, text: `queue branches deleted: ${r.deleted.join(', ') || 'none'}${r.failed.length ? `; failed: ${r.failed.map((f) => f.branch).join(', ')}` : ''}`, code: 0 };
    }
    throw new CliError('usage: rb queue build --run <id> --prs a,b,c | done --run <id>', 2);
  },

  quality({ cwd, flags, io }) {
    const root = requireRepoRoot(cwd);
    const r = qualityReport(client(root, flags, io), { since: parseWindow(stringFlag(flags, 'since'), 'since'), until: parseWindow(stringFlag(flags, 'until'), 'until') });
    return { data: r, text: qualityText(r), code: 0 };
  },

  bookkeeping({ cwd, positionals, flags, io }) {
    const root = requireRepoRoot(cwd);
    const [op] = positionals;
    let c = null;
    try {
      c = client(root, flags, io);
      void c.repo;
    } catch {
      c = null;
    }
    if (op === 'carry') {
      const r = carryBookkeeping(root, c, { run: flags.run });
      return { data: r, text: r.detail, code: r.code || 0 };
    }
    if (op === 'save') {
      const r = saveBookkeeping(root, c, { run: flags.run, final: Boolean(flags.final) });
      return { data: r, text: r.detail, code: r.code || 0 };
    }
    throw new CliError('usage: rb bookkeeping carry|save --run <id> [--final]', 2);
  },

  claim({ cwd, positionals, flags, io }) {
    const root = requireRepoRoot(cwd);
    const r = claimIssue(client(root, flags, io), positionals[0], { run: flags.run, release: Boolean(flags.release), take: Boolean(flags.take) });
    if (r.claimed && r.task) autoPhase(mainCheckoutRoot(root), r.task, 'plan');
    const text = r.released === false ? `#${r.issue} is claimed by ${r.holder}: not released` : r.released ? `released #${r.issue}` : r.claimed ? `#${r.issue} claimed by ${r.run}` : `#${r.issue} is claimed by ${r.holder} since ${r.since}: leave it`;
    return { data: r, text, code: r.claimed === false || r.released === false ? 3 : 0 };
  },

  sync({ cwd, flags, io }) {
    const root = requireRepoRoot(cwd);
    let c = null;
    try {
      c = client(root, flags, io);
      void c.repo;
    } catch {
      c = null;
    }
    const run = typeof flags.run === 'string' ? flags.run : null;
    const r = syncProject(root, c, { log: flags.json ? () => {} : io.err, run });
    return { data: r, text: syncText(r), code: 0 };
  },

  gh({ cwd, positionals, flags, io }) {
    const [op, ...rest] = positionals;
    if (!op) throw new CliError(`usage: rb gh <op>; ops: ${Object.keys(GH_OPS).join(', ')}`, 2);
    const root = projectRoot(cwd);
    // pr-create: the tier comes from the real diff too, not only from the plan (rockbuilt #29: a
    // PR labelled B waited a full CI before the gate said rb risk is C). On the head branch, the
    // body's tier line and the tier label rise to rb risk's tier when it is higher.
    let raised = null;
    if (op === 'pr-create' && typeof flags.head === 'string') {
      const cur = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
      if (cur.ok && cur.stdout === flags.head) {
        const base = typeof flags.base === 'string' ? flags.base : defaultBranch(root);
        let risk = null;
        try { risk = computeRisk(root, { base: `origin/${base}` }); } catch { risk = null; }
        const file = typeof flags['body-file'] === 'string' ? path.resolve(cwd, flags['body-file']) : null;
        const text = file ? readText(file) : typeof flags.body === 'string' ? flags.body : null;
        const lv = text && (text.match(/<!--\s*rockbuilt:level\s+([123])\s*-->/i) || [])[1];
        const tv = text && (text.match(/<!--\s*rockbuilt:tier\s+([ABC])\s*-->/i) || [])[1];
        const declared = lv ? Number(lv) : tv ? 'ABC'.indexOf(tv.toUpperCase()) + 1 : null;
        if (risk && text !== null && risk.level > (declared || 1)) {
          raised = { from: declared, to: risk.level, reasons: (risk.levelReasons || []).slice(0, 5).map((r) => `${r.rule} ${r.path || ''} ${r.detail || ''}`.trim()) };
          const marker = `<!-- rockbuilt:level ${risk.level} -->`;
          let body = text.replace(/<!--\s*rockbuilt:tier\s+[ABC]\s*-->\n?/i, '');
          body = lv ? body.replace(/<!--\s*rockbuilt:level\s+[123]\s*-->/i, marker) : `${body.trimEnd()}\n${marker}\n`;
          flags.body = body;
          delete flags['body-file'];
          if (typeof flags.label === 'string') flags.label = flags.label.split(',').filter((l) => !/^rb:(tier-[abc]|level-[123])$/i.test(l.trim())).join(',') || undefined;
          if (flags.label === undefined) delete flags.label;
        }
        // PLAN-1.0 A8: a PR whose plan waits for the owner says so on GitHub.
        if (risk && risk.approvals && risk.approvals.length) {
          const extra = 'rb:approval-pending';
          flags.label = typeof flags.label === 'string' ? `${flags.label},${extra}` : extra;
        }
      }
    }
    const data = runGhOp(client(root, flags, io), op, rest, flags, { cwd, defaultBranch: () => defaultBranch(root) });
    if (raised) data.levelRaised = raised;
    if (op === 'pr-create') {
      const bodyText = typeof flags.body === 'string' ? flags.body : typeof flags['body-file'] === 'string' ? readText(path.resolve(cwd, flags['body-file'])) : null;
      const t = taskMarker(bodyText);
      if (t) autoPhase(mainCheckoutRoot(root), t, 'ci');
    }
    return { data, text: json(data), code: 0 };
  },

  'ci-local'({ cwd, positionals, flags, io }) {
    const root = requireRepoRoot(cwd);
    const pr = positionals[0];
    if (!pr) throw new CliError('usage: rb ci-local <pr>', 2);
    const c = client(root, flags, io);
    const g = evaluateGate(root, c, pr, { humanApproved: true, dryRun: true });
    if (!g.ci || !g.ci.local) {
      const why = g.ci && g.ci.mode === 'local' ? 'GitHub Actions already ran rockbuilt-ci on this head; its result decides' : `AGENTS.md says CI: ${g.ci ? g.ci.mode : 'actions'}; the checks run on GitHub`;
      return { data: { pr: g.pr, mode: g.ci ? g.ci.mode : 'actions', ran: false }, text: `#${g.pr}: nothing to run locally (${why})`, code: 0 };
    }
    const r = runLocalCi(root, c, g, flags.json ? () => {} : io.err);
    return { data: { pr: g.pr, mode: 'local', ran: true, ...r }, text: `#${g.pr} local CI ${r.ok ? 'passed' : 'failed'} on ${String(r.head).slice(0, 7)} (scope ${r.scope}): ${r.detail}`, code: r.ok ? 0 : 1 };
  },

  'merge-gate'({ cwd, positionals, flags, io }) {
    const root = requireRepoRoot(cwd);
    const pr = positionals[0];
    if (!pr) throw new CliError('usage: rb merge-gate <pr> --run <id> | --human-approved [--dry-run]', 2);
    const r = mergeGate(root, client(root, flags, io), pr, { dryRun: Boolean(flags['dry-run']), run: stringFlag(flags, 'run') || null, humanApproved: Boolean(flags['human-approved']), log: flags.json ? () => {} : io.err });
    // PLAN-1.0 C4: a PR held for the owner starts the human-wait phase; CI minutes stop counting.
    if (!r.merged && !flags['dry-run'] && r.task && (r.reasons || []).some((x) => (x.rule === 'approval' && /needs the owner|does not name/.test(x.detail)) || x.rule === 'human-only' || (x.rule === 'blocking-label' && /needs-human|hold/.test(x.detail)))) autoPhase(mainCheckoutRoot(root), r.task, 'wait');
    if (r.merged && r.task) {
      // Close the task's phases and publish its minutes on the merged PR, so the numbers live on
      // GitHub even when the orchestrator never ran `rb timing line` (rockbuilt #49).
      const home = mainCheckoutRoot(root);
      autoPhase(home, r.task, null);
      try {
        const c = client(root, flags, io);
        const body = ops.prView(c, r.pr).body;
        const prior = parseTimingLines(body).filter((t) => t.task === r.task).pop() || null;
        const local = localRow(readEvents(home), r.task);
        const row = prior ? (local.since ? addRows(prior, local.since) : null) : local.total;
        if (row && row.totalMs > 0) {
          ops.issueEdit(c, r.pr, { body: replaceMachineLine(body, timingLine({ tasks: [row], open: [] }, r.task, { estHours: prior ? prior.estHours : null })) });
          markPublished(home, r.task, local.total ? local.total.phases : {});
          r.timing = row;
        }
      } catch { /* timing never blocks a merge */ }
    }
    const lines = [];
    if (r.merged) lines.push(`merged #${r.pr} (tier ${r.tier}) as ${String(r.mergeSha).slice(0, 7)}; revert: node tools/rockbuilt/rb.mjs revert ${r.pr}`);
    else if (r.eligible) lines.push(`#${r.pr} eligible (tier ${r.tier}); dry run, not merged`);
    else lines.push(`#${r.pr} NOT eligible (label ${r.labelTier || '-'}, risk ${r.riskTier || '-'}):`, ...r.reasons.map((x) => `  ${x.rule.padEnd(15)} ${x.detail}`));
    for (const a of r.after || []) if (!a.ok) lines.push(`WARN after-merge ${a.step}: ${a.error}`);
    // Exit 1 stops the train: the queued merge landed a tree CI did not run.
    if (r.treeMismatch) lines.push(`STOP: #${r.pr} landed a tree different from its tested queue step. Run ${r.revert} now and escalate.`);
    return { data: r, text: lines.join('\n'), code: r.treeMismatch ? 1 : r.eligible ? 0 : 3 };
  },

  revert({ cwd, positionals, flags, io }) {
    const root = requireRepoRoot(cwd);
    if (!positionals[0]) throw new CliError('usage: rb revert <pr>', 2);
    const r = revertPr(root, client(root, flags, io), positionals[0]);
    return { data: r, text: `revert PR #${r.pr} opened from ${r.branch} (reverts #${r.reverted})`, code: 0 };
  },

  control({ cwd, positionals, flags, io }) {
    if (positionals[0] !== 'ensure') throw new CliError('usage: rb control ensure', 2);
    const r = ensureControl(client(projectRoot(cwd), flags, io));
    return { data: r, text: String(r.number), code: 0 };
  },

  lock({ cwd, positionals, flags, io }) {
    const c = client(projectRoot(cwd), flags, io);
    const sub = positionals[0];
    if (sub === 'acquire') {
      const r = acquireLock(c, stringFlag(flags, 'run'));
      const text = r.acquired ? `lock ${r.renewed ? 'renewed' : r.already ? 'already held' : 'acquired'} by ${r.run} on #${r.control}${r.tookOverStale ? ` (stale lock of ${r.previous} taken over)` : ''}` : `lock held by ${r.holder} since ${r.since}${r.race ? ' (lost a race)' : ''}`;
      return { data: r, text, code: r.acquired ? 0 : 3 };
    }
    if (sub === 'release') {
      const r = releaseLock(c, stringFlag(flags, 'run'));
      return { data: r, text: r.released ? `lock released by ${r.run}` : r.reason, code: r.released ? 0 : 3 };
    }
    if (sub === 'status') {
      const r = lockStatus(c);
      const text = r.held ? `held by ${r.run} since ${r.since} (run ${r.runMinutes} min, renewed ${r.ageMinutes} min ago)` : r.stale ? `free (stale lock of ${r.run}, ${r.ageMinutes} min)` : 'free';
      return { data: r, text, code: 0 };
    }
    throw new CliError('usage: rb lock acquire --run <id> | release --run <id> | status', 2);
  },

  stop({ cwd, positionals, flags, io }) {
    if (positionals[0] !== 'status') throw new CliError('usage: rb stop status', 2);
    const r = stopStatus(client(projectRoot(cwd), flags, io));
    return { data: r, text: r.stop ? `STOP: ${r.issues.map((i) => `#${i.number} ${i.title}`).join(', ')}` : 'stop switch off', code: r.stop ? 3 : 0 };
  },

  delegate({ cwd, positionals, flags, io }) {
    const c = client(projectRoot(cwd), flags, io);
    const [sub] = positionals;
    const wrap = (fn) => { try { return fn(); } catch (e) { throw new CliError(e.message, 2); } };
    if (sub === 'revoke') {
      const r = wrap(() => revokeDelegations(c, ops, ensureControl, { words: stringFlag(flags, 'words') || '' }));
      return { data: r, text: `every delegation revoked on #${r.control}`, code: 0 };
    }
    if (sub === 'list') {
      const ctl = ensureControl(c, { create: false });
      const list = ctl ? parseDelegations(ops.issueComments(c, ctl.number)) : [];
      return { data: list, text: list.length ? list.map((d) => `${d.scope}${d.run ? ` (run ${d.run})` : ''} until ${d.until}: ${d.words}`).join('\n') : 'no delegation in force', code: 0 };
    }
    if (sub) throw new CliError('usage: rb delegate --words "<owner words>" [--scope ...] | revoke | list', 2);
    const r = wrap(() => recordDelegation(c, ops, ensureControl, { scope: stringFlag(flags, 'scope') || 'all', until: stringFlag(flags, 'until') || null, include: listFlag(flags.include), run: stringFlag(flags, 'run') || null, words: stringFlag(flags, 'words') }));
    return { data: r, text: `delegation recorded on #${r.control}: ${r.scope} until ${r.until}`, code: 0 };
  },

  deps({ cwd, flags }) {
    const root = requireRepoRoot(cwd);
    const risk = computeRisk(root, { base: stringFlag(flags, 'base') || undefined });
    const r = dependencyCheck(root, risk);
    return { data: r, text: depsText(r), code: r.ok ? 0 : 3 };
  },

  'safety-check'({ cwd, flags }) {
    const root = requireRepoRoot(cwd);
    const plan = readText(path.resolve(cwd, stringFlag(flags, 'plan', { required: true })));
    if (plan === null) throw new CliError('--plan file not found', 2);
    const report = readText(path.resolve(cwd, stringFlag(flags, 'report', { required: true }))) || '';
    const r = safetyCheck(root, plan, report);
    return { data: r, text: r.ok ? `${r.steps.length} safety step(s) pinned by a test` : r.problems.join('\n'), code: r.ok ? 0 : 3 };
  },

  criteria({ cwd, positionals }) {
    const [dir, task] = positionals;
    if (!dir || !task) throw new CliError('usage: rb criteria <spec-dir> <task id>', 2);
    const r = taskCriteria(path.resolve(cwd, dir), task);
    const text = [...r.criteria, ...r.missing.map((m) => `MISSING in requirements.md: ${m}`), ...r.decisions.flatMap((d) => [`${d.requirement} decisions:`, ...d.lines.map((l) => `  ${l}`)])].join('\n');
    return { data: r, text, code: r.missing.length ? 3 : 0 };
  },

  'tree-check'({ cwd, flags }) {
    const t = treeCheck(requireRepoRoot(cwd), { restore: Boolean(flags.restore) });
    return { data: t, text: treeText(t), code: t.clean ? 0 : 3 };
  },

  spec({ cwd, positionals }) {
    const [sub, dir] = positionals;
    if (sub !== 'check' || !dir) throw new CliError('usage: rb spec check <spec-dir>', 2);
    const root = requireRepoRoot(cwd);
    const file = path.join(path.resolve(cwd, dir), 'requirements.md');
    const text = readText(file);
    if (text === null) throw new CliError(`no requirements.md in ${dir}`, 2);
    const problems = inventoryProblems(text);
    void root;
    return { data: { spec: dir, problems }, text: problems.length ? problems.join('\n') : 'decision inventory complete', code: problems.length ? 3 : 0 };
  },

  attack({ cwd, positionals, flags, io }) {
    const [sub, arg] = positionals;
    const root = requireRepoRoot(cwd);
    const c = client(root, flags, io);
    if (sub === 'scope' && !arg) {
      const r = recordScope(c, { root, words: stringFlag(flags, 'words', { required: true }), targets: stringFlag(flags, 'targets', { required: true }), until: flags.until === undefined ? null : String(flags.until) });
      return { data: r, text: `attack scope recorded on #${r.control}: ${r.targets.join(', ')} until ${r.until}`, code: 0 };
    }
    if (sub === 'scope' && arg === 'show') {
      const r = showScope(c);
      let priv = null;
      try { priv = ops.repoInfo(c).private; } catch { priv = null; }
      return { data: { scope: r, repoPrivate: priv }, text: r ? `in force until ${r.until}: ${r.targets.join(', ')} ("${r.words}")` : 'no attack scope in force: ask the owner once and record their words', code: r ? 0 : 3 };
    }
    if (sub === 'scope' && arg === 'revoke') {
      const r = revokeScope(c);
      return { data: r, text: `attack scope revoked on #${r.control}`, code: 0 };
    }
    if (sub === 'probes' && !arg) {
      const scope = showScope(c);
      const p = probeList(root);
      const ok = Boolean(scope) && p.commands.length > 0 && scope.probes === p.hash;
      const why = !scope ? 'no attack scope in force' : !p.commands.length ? 'no ## Security probes commands in AGENTS.md' : `the probe list changed since the owner approved the scope (${scope.probes} then, ${p.hash} now): show the owner the new list and record the scope again`;
      return { data: { ok, commands: ok ? p.commands : [], hash: p.hash, approved: scope ? scope.probes : null }, text: ok ? p.commands.join('\n') : why, code: ok ? 0 : 3 };
    }
    if (sub === 'check' && arg) {
      const scope = showScope(c);
      const ok = inScope(scope, arg);
      return { data: { target: arg, inScope: ok, scope }, text: ok ? `${arg} is in the approved scope` : `${arg} is NOT in the approved scope: do not touch it`, code: ok ? 0 : 3 };
    }
    throw new CliError('usage: rb attack scope --words "<owner words>" --targets a,b [--until YYYY-MM-DD] | scope show | scope revoke | check <target>', 2);
  },

  explore({ cwd, positionals, flags }) {
    const [sub, slug] = positionals;
    const root = requireRepoRoot(cwd);
    if (sub === 'start' && slug) {
      const r = startExploration(root, slug, { hours: flags.hours === undefined ? undefined : flags.hours });
      return { data: r, text: exploreText(r), code: 0 };
    }
    if (sub === 'check' && slug) {
      const r = checkExploration(root, slug);
      return { data: r, text: exploreText(r), code: r.over ? 3 : 0 };
    }
    throw new CliError('usage: rb explore start <slug> [--hours 2] | check <slug>', 2);
  },

  calibration({ cwd, positionals, flags, io }) {
    const [sub, task] = positionals;
    const root = requireRepoRoot(cwd);
    if (sub === 'add' && task) {
      // --issue: the task issue keeps the history (a new container starts with no local file).
      const issue = flags.issue === undefined ? null : Number(String(flags.issue).replace(/^#/, ''));
      if (flags.issue !== undefined && !Number.isInteger(issue)) throw new CliError('--issue <n>', 2);
      const c = issue ? client(root, flags, io) : null;
      const prior = c ? entriesFromComments(ops.issueComments(c, issue), task) : [];
      const r = addIteration(root, task, { score: flags.score, cost: flags.cost, cap: flags.cap, lowerIsBetter: Boolean(flags['lower-is-better']), ref: flags.ref === undefined || flags.ref === true ? null : String(flags.ref), prior });
      if (c) ops.issueComment(c, issue, `${calibrationLine(task, r.entry)}\nCalibration ${task}, iteration ${r.iteration}: score ${r.score}, ${r.kept ? 'kept' : 'discarded'}; spent ${r.spent} of ${r.cap} USD${r.stop ? `; stopped (${r.stop})` : ''}.\n`);
      return { data: r, text: calibrationText(r), code: r.stop ? 3 : 0 };
    }
    if (sub === 'show' && task) {
      const issue = flags.issue === undefined ? null : Number(String(flags.issue).replace(/^#/, ''));
      const local = readCalibration(root, task);
      const remote = issue ? entriesFromComments(ops.issueComments(client(root, flags, io), issue), task) : [];
      const entries = remote.length > local.length ? remote : local;
      const r = { task, ...calibrationState(entries), entries };
      return { data: r, text: entries.length ? calibrationText(r) : `no calibration ${task}`, code: r.stop ? 3 : 0 };
    }
    throw new CliError('usage: rb calibration add <task> --score <n> --cost <usd> --cap <usd> [--lower-is-better] [--ref <sha>] | show <task>', 2);
  },

  permissions({ cwd, positionals, flags, io }) {
    const [sub = 'report'] = positionals;
    if (sub === 'log') {
      if (!flags.hook) throw new CliError('usage: rb permissions log --hook (reads the Claude Code hook JSON on stdin)', 2);
      // A hook never fails the session and never decides: it only records.
      try {
        let input = {};
        try { input = JSON.parse(io.stdin() || '{}') || {}; } catch { input = {}; }
        const root = mainCheckoutRoot(projectRoot(process.env.CLAUDE_PROJECT_DIR || input.cwd || cwd));
        if (existsSync(path.join(root, 'tools', 'rockbuilt', 'rb.mjs'))) logPermission(root, input);
      } catch { /* never block */ }
      return { data: { logged: true }, text: null, code: 0 };
    }
    if (sub !== 'report') throw new CliError('usage: rb permissions log --hook | report', 2);
    const r = permissionReport(mainCheckoutRoot(requireRepoRoot(cwd)));
    return { data: r, text: permissionText(r), code: 0 };
  },

  state({ cwd, flags, io }) {
    const root = projectRoot(cwd);
    const s = projectState(client(root, flags, io), { root });
    return { data: s, text: stateText(s), code: s.complete ? 0 : 3 };
  },

  escalate({ cwd, positionals, flags, io }) {
    if (!positionals[0]) throw new CliError('usage: rb escalate <issue|new> --kind human|local --title <t> --body-file <f>', 2);
    const r = escalate(client(projectRoot(cwd), flags, io), positionals[0], { kind: stringFlag(flags, 'kind', { required: true }), title: stringFlag(flags, 'title', { required: true }), body: bodyFile(cwd, flags) });
    return { data: r, text: `#${r.issue} labelled ${r.label}${r.created ? ' (new issue)' : ''}`, code: 0 };
  },

  flaky({ cwd, positionals, flags, io }) {
    const [sub, test] = positionals;
    const c = client(projectRoot(cwd), flags, io);
    if (sub === 'record') {
      const pr = stringFlag(flags, 'pr');
      const r = recordFlaky(c, { test, pr: pr === undefined ? null : Number(pr), note: stringFlag(flags, 'note') || '' });
      return { data: r, text: `flaky candidate ${test} recorded on #${r.control}`, code: 0 };
    }
    if (sub === 'list') {
      const rows = listFlaky(c);
      const text = rows.length ? rows.map((r) => `${r.count}x  ${r.test}  last ${r.last}${r.prs.length ? `  PRs ${r.prs.map((n) => `#${n}`).join(' ')}` : ''}`).join('\n') : 'No flaky candidates recorded.';
      return { data: { flaky: rows }, text, code: 0 };
    }
    throw new CliError('usage: rb flaky record <test> [--pr <n>] [--note <text>] | list', 2);
  },

  digest({ cwd, positionals, flags, io }) {
    if (positionals[0] !== 'post') throw new CliError('usage: rb digest post --file <md>', 2);
    const root = projectRoot(cwd);
    const c = client(root, flags, io);
    let protection = null;
    try { protection = ops.protection(c, defaultBranch(root)); } catch { protection = null; }
    const items = standingItems({ protection, protectionDeclined: contractInfo(root).protectionDeclined });
    const r = postDigest(c, digestWithStanding(bodyFile(cwd, flags, 'file'), items));
    return { data: { ...r, standing: items }, text: `digest posted on #${r.control}${items.length ? ` (${items.length} standing item(s))` : ''}`, code: 0 };
  },

  protect({ cwd, flags, io }) {
    const root = projectRoot(cwd);
    const c = client(root, flags, io);
    const branch = stringFlag(flags, 'branch') || defaultBranch(root);
    // Required checks, never "branches must be up to date" (strict): the merge queue merges PRs
    // that are behind the base once GitHub's test merge equals their tested step (DESIGN 8.4), and
    // strict would refuse each of them and bring back one CI run per PR. The gate enforces the
    // up-to-date rule itself. rockbuilt-e2e too when the project has E2E, so the GitHub button
    // cannot merge while E2E still runs (3d_brain #266).
    // CI: local (DESIGN 36): no Actions check exists; the gate posts the rockbuilt-local-ci status.
    const text = readContract(root).text || '';
    const contexts = ciMode(text) === 'local' ? [LOCAL_CI_CONTEXT] : ['rockbuilt-ci', ...(e2ePlan(text).has ? ['rockbuilt-e2e'] : [])];
    try {
      c.api('PUT', `{repo}/branches/${encodeURIComponent(branch)}/protection`, {
        body: { required_status_checks: { strict: false, contexts }, enforce_admins: false, required_pull_request_reviews: null, restrictions: null },
      });
    } catch (e) {
      if (e instanceof GhError && (e.status === 403 || /upgrade|pro|public/i.test(e.message))) {
        const data = { protected: false, mode: 'rb-only', branch, reason: e.message };
        return { data, text: `Branch protection is not available on this plan (${e.message}).\nGitHub Pro (USD 4/month) or a public repo enables it; that is a cost, the user decides.\nUntil then rb merge-gate is the only gate (mode rb-only).`, code: 3 };
      }
      throw e;
    }
    return { data: { protected: true, mode: 'github', branch, requiredChecks: contexts, strict: false }, text: `${branch}: ${contexts.join(' and ')} required (not "up to date": the merge queue and rb merge-gate handle that); no required reviews`, code: 0 };
  },
};
handlers.init = handlers.vendor;

function newFailuresText(rec) {
  const fresh = (rec.ratchet ? rec.ratchet.verdicts : []).filter((v) => !v.ok);
  return fresh.length ? `\nnew failures: ${fresh.map((v) => `${v.cmd} :: ${v.newFailures.join(', ')}`).join('; ')}` : '';
}

function specDirArg(cwd, arg, cmd) {
  if (!arg) throw new CliError(`usage: rb ${cmd} <spec-dir>`);
  return path.resolve(cwd, arg);
}

export async function main(argv, ioOverrides = {}) {
  const io = makeIo(ioOverrides);
  const [command, ...rest] = argv;
  const { flags, positionals } = parseArgs(rest, BOOLEAN_FLAGS);
  const name = !command || command === '--help' || command === '-h' || (flags.help && command !== 'gh') ? 'help' : command;
  const handler = Object.hasOwn(handlers, name) ? handlers[name] : null;
  if (!handler) {
    io.err(`rb: unknown command "${command}"\n\n${helpText()}`);
    return 2;
  }
  try {
    const r = handler({ cwd: io.cwd, flags, positionals, io });
    if (flags.json) io.out(json(r.data));
    else if (r.text !== null) io.out(r.text);
    return r.code;
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    if (flags.json) io.out(json({ error: e.message, status: e.status || null }));
    io.err(`rb ${name}: ${e.message}`);
    return e.exitCode;
  }
}

// Compare real paths: on macOS /var is /private/var, on Windows case and short names differ.
// A false negative here would make the script exit without doing anything.
const realOrSelf = (p) => { try { return realpathSync.native(p); } catch { return path.resolve(p); } };
const sameFile = (a, b) => { const x = realOrSelf(a); const y = realOrSelf(b); return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y; };
const isMain = Boolean(process.argv[1]) && sameFile(process.argv[1], fileURLToPath(import.meta.url));
if (isMain) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
