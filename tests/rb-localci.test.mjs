// CI: local (DESIGN 36): rb merge-gate runs the checks itself in a clean worktree of the PR head.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { ciMode, ciModeDeclared } from '../scripts/lib/localci.mjs';
import { ROOT, cleanup, commitAll, fakeGh, gitInit, rbJson, read, sh, tmp, withEnv, write } from './rb-helpers.mjs';

after(cleanup);

const agents = ({ mode = 'local', verify = 'node -e "process.exit(0)"', e2e = null } = {}) => `# App\n\nDocs language: en\nProject type: web\nDefault branch: main\nAutonomy: auto\n${mode ? `CI: ${mode}\n` : ''}\n## Verification\n\`\`\`bash\n${verify}\n\`\`\`\n${e2e ? `\n## E2E\n\`\`\`bash\n${e2e}\n\`\`\`\n` : ''}\n## Setup\n\`\`\`bash\nnode -e "require('fs').writeFileSync('setup-ran.txt','1')"\n\`\`\`\n`;

// A bare origin at .../git/acme/app (so the slug reads acme/app), main plus rb/T1-feature with
// one commit, and a clone to run rb in. Returns the clone, the base and head SHAs.
function world({ contract = agents(), branchFiles = { 'src/feature.test.js': 'export const t = 1;\n' } } = {}) {
  const top = tmp('rb-localci-');
  const bare = path.join(top, 'git', 'acme', 'app');
  mkdirSync(bare, { recursive: true });
  sh(bare, 'git', ['init', '-q', '--bare', '-b', 'main']);
  const seedDir = path.join(top, 'seed');
  mkdirSync(seedDir);
  gitInit(seedDir);
  write(seedDir, 'AGENTS.md', contract);
  write(seedDir, 'src/app.js', 'export const a = 1;\n');
  const base = commitAll(seedDir, 'base');
  // Forward slashes, so the slug reads acme/app on Windows too.
  const originUrl = bare.split(path.sep).join('/');
  sh(seedDir, 'git', ['remote', 'add', 'origin', originUrl]);
  sh(seedDir, 'git', ['push', '-q', 'origin', 'main']);
  sh(seedDir, 'git', ['checkout', '-q', '-b', 'rb/T1-feature']);
  for (const [f, t] of Object.entries(branchFiles)) write(seedDir, f, t);
  const head = commitAll(seedDir, 'feature');
  sh(seedDir, 'git', ['push', '-q', 'origin', 'rb/T1-feature']);
  const root = path.join(top, 'clone');
  sh(top, 'git', ['clone', '-q', originUrl, root]);
  sh(root, 'git', ['config', 'user.email', 't@example.com']);
  sh(root, 'git', ['config', 'user.name', 'Test']);
  return { root, base, head, contract };
}

function seed(gh, { base, head, contract, files = [{ filename: 'src/feature.test.js', status: 'added', additions: 1, deletions: 0, patch: '@@\n+export const t = 1;' }], tier = 'A', checks = [] }) {
  const s = gh.state;
  const line = (stage) => `<!-- rockbuilt:status stage=${stage} task=T1 outcome=pass head=${head} -->`;
  const lines = [line('rb-verifier'), ...(tier !== 'A' ? [line('rb-auditor')] : []), ...(tier === 'C' ? [line('rb-security-reviewer')] : [])];
  s.issues[3] = { number: 3, title: 'T1: feature', body: '<!-- rockbuilt:task T1 spec=docs/specs/01-x -->', state: 'open', labels: ['rb:task', 'rb:in-progress', 'rb:pr-open'] };
  s.issues[10] = { number: 10, title: 'feat: T1', body: `Closes #3\n\n${lines.join('\n')}\n<!-- rockbuilt:tier ${tier} -->\n`, state: 'open', labels: [`rb:tier-${tier.toLowerCase()}`, 'rb:pr-open'], isPr: true };
  s.pulls[10] = { number: 10, head: 'rb/T1-feature', base: 'main', headSha: head, baseSha: base, mergeable: true };
  s.files[10] = files;
  s.checkRuns[head] = checks;
  s.contents[`${base}:AGENTS.md`] = contract;
  s.nextNumber = 20;
  s.comments[3] = lines.map((b, i) => ({ id: 1000 + i, body: b, user: { login: 'rb-bot' }, author_association: 'OWNER', created_at: '2026-12-15T00:00:00Z' }));
}

async function locked(root, gh) {
  const r = await rbJson(root, ['lock', 'acquire', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.equal(r.code, 0, r.err);
}

const rules = (r) => (r.json.reasons || []).map((x) => x.rule);
const localComment = (gh) => (gh.state.comments[10] || []).map((c) => c.body).find((b) => /rockbuilt:local-ci/.test(b));

test('ciMode: the CI header, actions when missing or unknown', () => {
  assert.equal(ciMode('# A\nCI: local\n'), 'local');
  assert.equal(ciMode('# A\nCI: Runner   # Railway\n'), 'runner');
  assert.equal(ciMode('# A\nCI: actions\n'), 'actions');
  assert.equal(ciMode('# A\nCI scope: full\n'), 'actions', 'CI scope is another header');
  assert.equal(ciMode('# A\nCI: banana\n'), 'actions', 'unknown reads as the strict mode');
  assert.equal(ciMode(null), 'actions');
  assert.equal(ciModeDeclared('# A\nCI scope: full\n'), false);
  assert.equal(ciModeDeclared('# A\nCI: local\n'), true);
});

test('CI: local: the gate runs Setup and Verification on the exact head, records them on the PR, then merges', async () => {
  const w = world();
  const gh = fakeGh();
  seed(gh, w);
  await locked(w.root, gh);
  const dry = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1', '--dry-run'], { ghRunner: gh.runner });
  assert.equal(dry.code, 0, JSON.stringify(dry.json.reasons));
  assert.equal(dry.json.ci.mode, 'local');
  assert.equal(localComment(gh), undefined, 'a dry run runs nothing');
  const r = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.equal(r.code, 0, JSON.stringify(r.json.reasons));
  assert.equal(r.json.merged, true);
  assert.equal(gh.state.merges[0].sha, w.head);
  const c = localComment(gh);
  assert.match(c, new RegExp(`rockbuilt:local-ci head=${w.head} result=pass scope=full`));
  assert.match(c, /\| Setup \|/);
  assert.match(c, /\| Verification \|/);
  assert.match(gh.state.comments[10].at(-1).body, /CI run locally by the gate \(full\)/);
  assert.equal(sh(w.root, 'git', ['worktree', 'list']).split('\n').length, 1, 'the worktree is removed');
});

test('CI: local: a red Verification refuses the merge and leaves the failure on the PR', async () => {
  const contract = agents({ verify: 'node -e "console.log(\'boom\'); process.exit(3)"' });
  const w = world({ contract });
  const gh = fakeGh();
  seed(gh, w);
  await locked(w.root, gh);
  const r = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.equal(r.json.merged, false);
  assert.deepEqual(rules(r), ['local-ci']);
  assert.equal(gh.state.merges.length, 0);
  const c = localComment(gh);
  assert.match(c, /result=fail/);
  assert.match(c, /exit 3/);
  assert.match(c, /boom/);
});

test('CI: local: commands come from AGENTS.md at the base, never from the PR', async () => {
  // The PR rewrites its own Verification to something that passes; the base one fails.
  const base = agents({ verify: 'node -e "process.exit(4)"' });
  const w = world({ contract: base, branchFiles: { 'AGENTS.md': agents({ verify: 'node -e "process.exit(0)"' }) } });
  const gh = fakeGh();
  seed(gh, { ...w, contract: base });
  await locked(w.root, gh);
  const r = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.equal(r.json.merged, false);
  assert.deepEqual(rules(r), ['local-ci']);
  assert.match(localComment(gh) || '', /exit 4/);
});

test('CI: local: a secret in any commit of the PR refuses it, even when a later commit removed it', async () => {
  const key = ['AKIA', 'Z7Q2', 'XK4M', 'PL6W', 'R3TB'].join('');
  const w = world({ branchFiles: { 'src/feature.test.js': `const k = "${key}";\n` } });
  sh(w.root, 'git', ['fetch', '-q', 'origin']);
  // remove it in a second commit on the branch, pushed to origin
  const top = path.dirname(w.root);
  const seedDir = path.join(top, 'seed');
  write(seedDir, 'src/feature.test.js', 'export const t = 1;\n');
  const head = commitAll(seedDir, 'remove');
  sh(seedDir, 'git', ['push', '-q', 'origin', 'rb/T1-feature']);
  const gh = fakeGh();
  seed(gh, { ...w, head });
  await locked(w.root, gh);
  const r = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.equal(r.json.merged, false);
  assert.deepEqual(rules(r), ['local-ci']);
  assert.match(r.json.reasons[0].detail, /secret-shaped/);
});

test('CI: local: a head that moved on GitHub after the evaluation is not verified or merged', async () => {
  const w = world();
  const gh = fakeGh();
  seed(gh, { ...w, head: 'c'.repeat(40) });
  await locked(w.root, gh);
  const r = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.equal(r.json.merged, false);
  assert.match(r.json.reasons.map((x) => x.detail).join(' '), /not the evaluated head/);
});

test('CI: local: a level 3 PR waits for the owner; with --human-approved the gate still runs the checks', async () => {
  const w = world();
  const gh = fakeGh();
  seed(gh, { ...w, tier: 'C' });
  await locked(w.root, gh);
  const r = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1', '--dry-run'], { ghRunner: gh.runner });
  assert.ok(rules(r).includes('local-ci-owner'), JSON.stringify(r.json.reasons));
  const h = await rbJson(w.root, ['merge-gate', '10', '--human-approved'], { ghRunner: gh.runner });
  assert.equal(h.json.merged, true, JSON.stringify(h.json.reasons));
  assert.match(localComment(gh), /result=pass/);
});

test('CI: local: when GitHub Actions ran rockbuilt-ci on the head, its result decides', async () => {
  const w = world();
  const gh = fakeGh();
  seed(gh, { ...w, checks: [{ name: 'rockbuilt-ci', status: 'completed', conclusion: 'failure', started_at: '2026-12-15T00:00:00Z' }] });
  await locked(w.root, gh);
  const r = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.equal(r.json.merged, false);
  assert.ok(rules(r).includes('ci'));
  assert.equal(localComment(gh), undefined);
});

test('CI: local: a docs-only PR gets the secret scan only; E2E runs when the scope is full', async () => {
  const w = world({ contract: agents({ verify: 'node -e "process.exit(9)"' }), branchFiles: { 'docs/notes.md': '# Notes\n' } });
  const gh = fakeGh();
  seed(gh, { ...w, files: [{ filename: 'docs/notes.md', status: 'added', additions: 1, deletions: 0, patch: '@@\n+# Notes' }] });
  await locked(w.root, gh);
  const r = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.equal(r.json.merged, true, JSON.stringify(r.json.reasons));
  assert.match(localComment(gh), /scope=docs/);

  const w2 = world({ contract: agents({ e2e: 'node -e "require(\'fs\').writeFileSync(\'e2e-ran.txt\',\'1\'); process.exit(5)"' }) });
  const gh2 = fakeGh();
  seed(gh2, w2);
  await locked(w2.root, gh2);
  const r2 = await rbJson(w2.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh2.runner });
  assert.equal(r2.json.merged, false);
  assert.match(localComment(gh2), /\| E2E \|[^\n]*exit 5/);
});

test('CI: actions (or no header) is unchanged: no check run, no merge, nothing runs locally', async () => {
  const w = world({ contract: agents({ mode: null }) });
  const gh = fakeGh();
  seed(gh, w);
  await locked(w.root, gh);
  const r = await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.equal(r.json.merged, false);
  assert.ok(rules(r).includes('ci'));
  assert.equal(localComment(gh), undefined);
});

test('rb ci-local runs the checks and records them without merging', async () => {
  const w = world();
  const gh = fakeGh();
  seed(gh, w);
  const r = await rbJson(w.root, ['ci-local', '10'], { ghRunner: gh.runner });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.ran, true);
  assert.equal(r.json.ok, true);
  assert.equal(gh.state.merges.length, 0);
  assert.match(localComment(gh), /result=pass/);
});

test('CI: local: the gate posts the rockbuilt-local-ci status; rb protect requires it instead of the Actions checks', async () => {
  const w = world();
  const gh = fakeGh();
  seed(gh, w);
  await locked(w.root, gh);
  await rbJson(w.root, ['merge-gate', '10', '--run', 'run-1'], { ghRunner: gh.runner });
  assert.deepEqual(gh.state.statuses[w.head].map((x) => [x.context, x.state]), [['rockbuilt-local-ci', 'success']]);
  const p = await rbJson(w.root, ['protect'], { ghRunner: gh.runner });
  assert.equal(p.code, 0, p.err);
  assert.deepEqual(gh.state.protection.contexts, ['rockbuilt-local-ci']);
  const d = await rbJson(w.root, ['doctor'], { ghRunner: gh.runner });
  const ci = (d.json.checks || []).find((x) => x.name === 'CI mode');
  assert.ok(ci, JSON.stringify(d.json.checks?.map((x) => x.name)));
  assert.equal(ci.status, 'PASS');
  assert.equal(d.json.checks.find((x) => x.name === 'CI runner'), undefined, 'no runner check in local mode');
});

test('rb vendor in CI: local does not install the Actions workflow and warns when one is left', async () => {
  const w = world();
  const r = await rbJson(w.root, ['vendor', '--from', ROOT]);
  assert.equal(r.code, 0, r.err);
  assert.equal(existsSync(path.join(w.root, '.github', 'workflows', 'rockbuilt-ci.yml')), false);
  write(w.root, '.github/workflows/rockbuilt-ci.yml', 'name: rockbuilt-ci\n');
  const again = await rbJson(w.root, ['vendor', '--from', ROOT]);
  assert.match(again.json.warnings.join('\n'), /CI: local/);
  assert.equal(read(w.root, '.github/workflows/rockbuilt-ci.yml'), 'name: rockbuilt-ci\n', 'never overwritten or deleted');
});

test('rb vendor --ci writes the owner\'s choice in the header and follows it at once', async () => {
  const root = tmp('rb-vendor-ci-');
  gitInit(root);
  const r = await rbJson(root, ['vendor', '--from', ROOT, '--ci', 'local']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'AGENTS.md'), /^CI: local$/m);
  assert.equal(existsSync(path.join(root, '.github', 'workflows', 'rockbuilt-ci.yml')), false);
  const back = await rbJson(root, ['vendor', '--from', ROOT, '--ci', 'actions']);
  assert.match(read(root, 'AGENTS.md'), /^CI: actions$/m);
  assert.equal(existsSync(path.join(root, '.github', 'workflows', 'rockbuilt-ci.yml')), true);
  assert.ok(back.json.customized.includes('CI: actions'));
  const bad = await rbJson(root, ['vendor', '--from', ROOT, '--ci', 'jenkins']);
  assert.notEqual(bad.code, 0);
});

test('rb ci wait in CI: local returns at once: there is no Actions run to wait for', async () => {
  const w = world();
  const gh = fakeGh();
  seed(gh, w);
  const r = await rbJson(w.root, ['ci', 'wait', w.head, '--timeout', '5'], { ghRunner: gh.runner });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.local, true);
});

test('CI: local: the PR code runs without the session\'s GitHub or Claude tokens', async () => {
  const w = world({ contract: agents({ verify: 'node -e "process.exit(process.env.GH_TOKEN || process.env.ANTHROPIC_API_KEY ? 7 : 0)"' }) });
  const gh = fakeGh();
  seed(gh, w);
  const r = await withEnv({ GH_TOKEN: 'ghp_fake', ANTHROPIC_API_KEY: 'sk-fake' }, () => rbJson(w.root, ['ci-local', '10'], { ghRunner: gh.runner }));
  assert.equal(r.json.ok, true, localComment(gh));
});
