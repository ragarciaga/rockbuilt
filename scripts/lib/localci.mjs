// CI: local (DESIGN 36). rb merge-gate runs the project's checks itself, in a clean worktree of the
// exact PR head, instead of reading a GitHub Actions check run. For projects that choose not to
// spend Actions minutes and run no runner of their own: the session (in the cloud, or on the
// owner's machine) does the work, and code, not an agent, decides from the exit codes.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { headerField, sectionCommands } from './contract.mjs';
import { evaluateRatchet, lastLines, parseRunnerOutput } from './baseline.mjs';
import { scanBranch, findingsText } from './secrets.mjs';
import { git } from './util.mjs';

export const LOCAL_CI_CONTEXT = 'rockbuilt-local-ci';
export const CI_MODES = ['actions', 'local', 'runner'];

// The `CI:` header of AGENTS.md. Missing means actions (projects from before 1.7.0). A value the
// harness does not know also reads as actions: the mode that asks GitHub for proof is the strict one.
export function ciMode(contractText) {
  const v = String(headerField(contractText, 'CI') || '').toLowerCase().split(/[\s(]/)[0];
  return CI_MODES.includes(v) ? v : 'actions';
}

export function ciModeDeclared(contractText) {
  return CI_MODES.includes(String(headerField(contractText, 'CI') || '').toLowerCase().split(/[\s(]/)[0]);
}

const SESSION_SECRETS = /^(GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|RB_GH_[A-Z_]*)$/;
const MINUTES = Number(process.env.RB_LOCAL_CI_TIMEOUT_MIN || 45);

function runOne(cmd, cwd) {
  const started = Date.now();
  const env = { ...process.env, CI: 'true' };
  delete env.NODE_TEST_CONTEXT;
  // The PR's code runs here: it gets none of the session's credentials, as a fork PR in Actions.
  for (const k of Object.keys(env)) if (SESSION_SECRETS.test(k)) delete env[k];
  const r = spawnSync(cmd, { cwd, env, shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: MINUTES * 60 * 1000 });
  const output = `${r.stdout || ''}\n${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}`;
  const parsed = parseRunnerOutput(output);
  const timedOut = Boolean(r.error && /ETIMEDOUT/.test(String(r.error.code || r.error.message)));
  return { cmd, exitCode: typeof r.status === 'number' ? r.status : 1, durationMs: Date.now() - started, summary: timedOut ? `timed out after ${MINUTES} min` : lastLines(output, 8), failingTests: parsed.failingTests, runner: parsed.runner, counts: parsed.counts };
}

function knownAt(root, sha) {
  const r = git(root, ['show', `${sha}:docs/rockbuilt/known-failures.json`]);
  if (!r.ok) return null;
  try {
    const j = JSON.parse(r.stdout);
    return j && typeof j.commands === 'object' && j.commands ? j : null;
  } catch {
    return { commands: {} };
  }
}

// Runs the checks for one PR head. `contract` is AGENTS.md at the PR base (a PR never chooses its
// own commands); `scope` comes from rb ci-scope on GitHub's file list (docs: secret scan only).
// Returns { ok, head, scope, e2e, steps: [{ section, cmd, exitCode, durationMs, summary }],
// secrets: { commits, findings }, detail }.
export function localVerify(root, { headRef, head, baseSha, contract, scope = 'full', e2e = false, log = () => {} }) {
  const out = { ok: false, head, scope, e2e, steps: [], secrets: null, detail: '' };
  if (!/^[A-Za-z0-9._/-]+$/.test(String(headRef || '')) || !/^[0-9a-f]{7,40}$/i.test(String(head || '')) || !/^[0-9a-f]{7,40}$/i.test(String(baseSha || ''))) {
    out.detail = 'invalid head ref or SHA';
    return out;
  }
  // Fetch exactly what GitHub has for the PR, into a ref of our own, and check it is the head
  // the gate evaluated: a push in between means the checks would describe other code.
  const ref = 'refs/rockbuilt/local-ci';
  const f = git(root, ['fetch', '--no-tags', '--quiet', 'origin', `+refs/heads/${headRef}:${ref}`]);
  if (!f.ok) { out.detail = `could not fetch ${headRef}: ${(f.stderr || '').trim().split('\n')[0]}`; return out; }
  const got = git(root, ['rev-parse', ref]).stdout.trim();
  if (!got.startsWith(head) && !head.startsWith(got)) { out.detail = `${headRef} is at ${got.slice(0, 7)} on GitHub, not the evaluated head ${String(head).slice(0, 7)}: run the gate again`; return out; }
  if (!git(root, ['cat-file', '-e', `${baseSha}^{commit}`]).ok) git(root, ['fetch', '--no-tags', '--quiet', 'origin', baseSha]);

  // Secrets first: every commit of the PR, as gitleaks does in Actions.
  const s = scanBranch(root, { base: baseSha, ref, includePushed: true });
  out.secrets = s ? { commits: s.commits, findings: s.findings } : null;
  if (!s) { out.detail = 'secret scan could not read the commits'; return out; }
  if (s.findings.length) { out.detail = `secret-shaped literals: ${findingsText(s.findings)}`; return out; }
  if (scope === 'docs') {
    out.ok = true;
    out.detail = `docs scope: secret scan of ${s.commits} commit(s) only`;
    return out;
  }

  const dir = mkdtempSync(path.join(os.tmpdir(), 'rb-local-ci-'));
  const wt = git(root, ['worktree', 'add', '--detach', '--force', dir, got]);
  if (!wt.ok) { rmSync(dir, { recursive: true, force: true }); out.detail = `could not create a worktree: ${(wt.stderr || '').trim().split('\n')[0]}`; return out; }
  try {
    const sections = [['Setup', sectionCommands(contract, 'Setup') || []], ['Verification', sectionCommands(contract, 'Verification') || []]];
    if (e2e) sections.push(['E2E', sectionCommands(contract, 'E2E') || []]);
    if (!sections[1][1].length) { out.detail = 'no commands under ## Verification in AGENTS.md at the base'; return out; }
    const known = knownAt(root, baseSha);
    for (const [section, cmds] of sections) {
      const results = [];
      for (const cmd of cmds) {
        log(`local CI, ${section}: ${cmd}`);
        const r = runOne(cmd, dir);
        results.push(r);
        out.steps.push({ section, cmd, exitCode: r.exitCode, durationMs: r.durationMs, summary: r.summary });
        if (r.exitCode !== 0 && section !== 'Verification') { out.detail = `${section} failed: ${cmd} (exit ${r.exitCode})`; return out; }
      }
      if (section === 'Verification') {
        // The same ratchet CI applies (rb baseline --check): known failures recorded on the
        // default branch may stay red, nothing new may.
        const ok = known ? evaluateRatchet(results, known).green : results.every((r) => r.exitCode === 0);
        if (!ok) { const bad = results.find((r) => r.exitCode !== 0); out.detail = `Verification failed: ${bad ? `${bad.cmd} (exit ${bad.exitCode})` : 'new failures'}`; return out; }
      }
    }
    out.ok = true;
    out.detail = `${out.steps.length} command(s) passed${e2e ? ', E2E included' : ''}; secret scan of ${s.commits} commit(s) clean`;
    return out;
  } finally {
    git(root, ['worktree', 'remove', '--force', dir]);
    rmSync(dir, { recursive: true, force: true });
    git(root, ['worktree', 'prune']);
  }
}

// The PR comment that records what ran. The marker carries the head and the result so a later
// reader (rb-retro, the owner) can tie it to a commit.
export function localCiComment(r) {
  const rows = r.steps.map((s) => `| ${s.section} | \`${s.cmd.replace(/\|/g, '\\|')}\` | ${s.exitCode === 0 ? 'pass' : `exit ${s.exitCode}`} | ${(s.durationMs / 1000).toFixed(0)} s |`);
  const failed = r.steps.find((s) => s.exitCode !== 0);
  return [
    `<!-- rockbuilt:local-ci head=${r.head} result=${r.ok ? 'pass' : 'fail'} scope=${r.scope} -->`,
    `**Local CI (\`CI: local\`)** on \`${String(r.head).slice(0, 7)}\`, scope ${r.scope}: ${r.ok ? 'passed' : 'failed'}. ${r.detail}`,
    ...(rows.length ? ['', '| Section | Command | Result | Time |', '|---|---|---|---|', ...rows] : []),
    ...(failed ? ['', 'Last lines of the failure:', '```', String(failed.summary || '').slice(-3000), '```'] : []),
    '',
    'Run by `rb merge-gate` in a clean worktree of this head, with the commands from AGENTS.md on the base branch.',
  ].join('\n');
}
