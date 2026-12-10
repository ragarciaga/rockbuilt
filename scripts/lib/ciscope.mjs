// rb ci-scope (DESIGN 35, rockbuilt #95 to #99): how much of the pipeline a change needs.
//
//   docs  every path is documentation or bookkeeping: secret scan only, no Setup, no Verification,
//         no E2E. A strict allowlist; anything else is code.
//   fast  a task PR into a feature branch (rb/feature-*): Setup and Verification, no E2E. The
//         feature PR, the only one that reaches the default branch, runs E2E once.
//   full  everything, E2E included when AGENTS.md has ## E2E.
//
// The workflow runs this from the BASE commit's copy of the harness, and the gate computes it from
// GitHub's file list, so a PR cannot widen its own fast path. `CI scope: full` in the AGENTS.md
// header turns the docs and fast paths off.
import { headerField } from './contract.mjs';
import { BOOKKEEPING_FILE } from './bookkeeping.mjs';
import { CliError } from './util.mjs';

export const FEATURE_BRANCH_RE = /^rb\/feature-/;

// docs/** (not docs/rockbuilt/**, the harness copy), README.md and CHANGELOG.md at the root, and
// the bookkeeping files. Markdown elsewhere can be read by the code (prompts, fixtures): code.
export function isDocsPath(p) {
  const f = String(p || '').replace(/\\/g, '/');
  if (!f) return false;
  if (BOOKKEEPING_FILE.test(f)) return true;
  if (/^docs\/rockbuilt\//i.test(f)) return false;
  if (/^docs\//.test(f)) return true;
  return /^(README|CHANGELOG)\.md$/i.test(f);
}

// AGENTS.md header `CI scope: auto | full`; auto when unset.
export function ciScopeSetting(text) {
  const raw = (headerField(text || '', 'CI scope') || '').toLowerCase();
  if (!raw || raw === 'auto') return 'auto';
  if (raw === 'full') return 'full';
  throw new CliError(`CI scope must be auto or full (AGENTS.md says "${raw}")`);
}

// { scope, e2e, reason }. files: changed paths (old and new names of a rename). base and head: the
// PR's branch names (null outside a pull request: a push to rb/queue-* or a manual run is full).
export function ciScope({ files, base = null, head = null, contract = '' }) {
  const hasE2E = /^##\s+E2E\s*$/m.test(contract || '');
  const full = (reason) => ({ scope: 'full', e2e: hasE2E, reason });
  if (ciScopeSetting(contract) === 'full') return full('CI scope: full in AGENTS.md');
  if (!base || !head) return full('not a pull request');
  const list = (files || []).filter(Boolean);
  if (!list.length) return full('no changed files read: run everything');
  if (list.every(isDocsPath)) return { scope: 'docs', e2e: false, reason: `${list.length} docs or bookkeeping file(s), no code` };
  if (FEATURE_BRANCH_RE.test(base) && /^rb\//.test(head) && !FEATURE_BRANCH_RE.test(head)) {
    return { scope: 'fast', e2e: false, reason: `task into ${base}: E2E runs on the feature PR` };
  }
  return full('code reaching the default branch');
}
