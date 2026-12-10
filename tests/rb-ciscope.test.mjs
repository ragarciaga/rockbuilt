// rb ci-scope (DESIGN 35, rockbuilt #95 to #99): docs, fast or full, decided from the base.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { ciScope, ciScopeSetting, isDocsPath } from '../scripts/lib/ciscope.mjs';
import { cleanup, commitAll, rb, repoWith, sh, write } from './rb-helpers.mjs';

after(cleanup);

const agents = (header = '', e2e = 'npm run test:e2e') => `# App\n\nDocs language: en\n${header}\n\n## Verification\n\`\`\`bash\nnode -e "0"\n\`\`\`\n${e2e ? `\n## E2E\n\`\`\`bash\n${e2e}\n\`\`\`\n` : ''}`;

test('ci-scope: the docs allowlist is strict (no harness copy, no markdown the code may read)', () => {
  for (const p of ['docs/specs/01-x/requirements.md', 'docs/progress.md', 'docs/research/a.md', '.claude/LESSONS.md', 'README.md', 'CHANGELOG.md', 'docs/specs/01-x/tasks.md']) assert.ok(isDocsPath(p), p);
  for (const p of ['docs/rockbuilt/GUIA.md', 'AGENTS.md', 'CLAUDE.md', '.claude/settings.json', 'src/prompts/score.md', 'programs/teca.md', 'package.json', '.github/workflows/rockbuilt-ci.yml', 'tools/rockbuilt/rb.mjs', 'e2e/a.spec.ts', 'sub/README.md']) assert.ok(!isDocsPath(p), p);
});

test('ci-scope: docs, fast for a task into a feature branch, full otherwise; CI scope: full turns it off', () => {
  const c = agents();
  assert.deepEqual(ciScope({ files: ['docs/progress.md'], base: 'main', head: 'rb/bookkeeping-2026-12-10', contract: c }).scope, 'docs');
  assert.equal(ciScope({ files: ['docs/progress.md'], base: 'main', head: 'rb/bookkeeping-2026-12-10', contract: c }).e2e, false);
  const fast = ciScope({ files: ['src/a.ts'], base: 'rb/feature-02-db', head: 'rb/T3-x', contract: c });
  assert.deepEqual([fast.scope, fast.e2e], ['fast', false]);
  const feature = ciScope({ files: ['src/a.ts'], base: 'main', head: 'rb/feature-02-db', contract: c });
  assert.deepEqual([feature.scope, feature.e2e], ['full', true], 'the feature PR runs E2E');
  assert.deepEqual([ciScope({ files: ['src/a.ts'], base: 'main', head: 'rb/T3-x', contract: c }).scope], ['full']);
  assert.equal(ciScope({ files: ['src/a.ts', 'docs/a.md'], base: 'main', head: 'rb/T3-x', contract: agents('', null) }).e2e, false, 'no ## E2E, nothing to run');
  assert.equal(ciScope({ files: [], base: 'main', head: 'rb/T3-x', contract: c }).scope, 'full', 'nothing read: full');
  assert.equal(ciScope({ files: ['src/a.ts'], base: null, head: null, contract: c }).scope, 'full', 'push or manual run');
  assert.equal(ciScope({ files: ['docs/a.md'], base: 'main', head: 'rb/T3-x', contract: agents('CI scope: full') }).scope, 'full');
  assert.equal(ciScope({ files: ['src/a.ts'], base: 'rb/feature-1', head: 'rb/feature-2', contract: c }).scope, 'full', 'a feature branch is never a task');
  assert.equal(ciScopeSetting(agents('CI scope: auto')), 'auto');
  assert.throws(() => ciScopeSetting(agents('CI scope: fast')), /auto or full/);
});

test('ci-scope CLI: reads the diff and the rules at the base ref, so a PR cannot loosen its own scope', async () => {
  const root = repoWith({ 'AGENTS.md': agents('E2E shards: 2'), 'src/a.js': 'export const a = 1;\n' });
  sh(root, 'git', ['branch', 'base']);
  sh(root, 'git', ['checkout', '-q', '-b', 'rb/T1-x']);
  write(root, 'src/a.js', 'export const a = 2;\n');
  write(root, 'AGENTS.md', agents('CI scope: auto', null));
  commitAll(root, 'task');
  let r = await rb(root, ['ci-scope', '--base-ref', 'base', '--base', 'main', '--head', 'rb/T1-x']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^scope=full\ne2e=true\ntotal=2\nshards=\[1,2\]\nreason=/, 'E2E and shards from the base AGENTS.md, not the head');
  r = await rb(root, ['ci-scope', '--base-ref', 'base', '--base', 'rb/feature-01-x', '--head', 'rb/T1-x']);
  assert.match(r.out, /^scope=fast\ne2e=false\ntotal=1\nshards=\[1\]/);
  sh(root, 'git', ['checkout', '-q', 'base']);
  sh(root, 'git', ['checkout', '-q', '-b', 'rb/bookkeeping-2026-12-10']);
  write(root, 'docs/progress.md', 'state\n');
  commitAll(root, 'bookkeeping');
  r = await rb(root, ['ci-scope', '--base-ref', 'base', '--base', 'main', '--head', 'rb/bookkeeping-2026-12-10']);
  assert.match(r.out, /^scope=docs\ne2e=false/);
  r = await rb(root, ['ci-scope']);
  assert.match(r.out, /^scope=full\ne2e=true\ntotal=2/, 'no base: full, rules from the checkout');
  assert.equal((await rb(root, ['ci-scope', '--base-ref', 'nope', '--base', 'main', '--head', 'x'])).code, 1);
});
