#!/usr/bin/env node
// Rockbuilt guard (DESIGN.md section 13). One script for Claude Code, Cursor and Codex.
// A tripwire, not a sandbox: anything it cannot parse is allowed (exit 0).
// Deny: Claude Code and Codex get exit 2 with one stderr line "rockbuilt guard: <rule>";
// Cursor gets {"permission":"deny",...} on stdout and exit 2.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Secret scan on push (rockbuilt #44): lib/secrets.mjs next to the vendored guard, or
// scripts/lib/secrets.mjs in the plugin. Missing or broken: no scan (the guard is a tripwire).
// The contract parser (lib/contract.mjs, same places) reads the AGENTS.md Autonomy lines (DESIGN 37).
async function loadLib(file) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const p of [path.join(here, 'lib', file), path.join(here, '..', 'scripts', 'lib', file)]) {
    if (!existsSync(p)) continue;
    try { return await import(pathToFileURL(p).href); } catch { /* try next */ }
  }
  return null;
}
const secretsLib = await loadLib('secrets.mjs');
const contractLib = await loadLib('contract.mjs');

// ---------- roles ----------

export const WRITE_ROLES = new Set(['implementer', 'e2e-writer']);
export const READONLY_ROLES = new Set([
  'scout', 'planner', 'task-reviewer', 'verifier', 'auditor', 'security-reviewer', 'healer',
]);
// Read-only roles that may still use Edit (transient mutation probes, DESIGN 4).
const READONLY_EDITORS = new Set(['verifier']);
const REPORT_WRITERS = new Set(['verifier', 'security-reviewer', 'planner', 'task-reviewer']);
const REPORT_WORD = { verifier: 'verifier', 'security-reviewer': 'security', planner: 'plan', 'task-reviewer': 'tasks', auditor: 'audit' };
// A report of this role only (its own word in the name), directly in .rockbuilt/reports/, never
// overwriting a file: the plan and the other reviewers' reports stay as written.
function ownReport(p, cwd, role) {
  if (!auditScratch(p, cwd, 'reports')) return false;
  const rel = path.relative(path.resolve(cwd || '.'), path.resolve(cwd || '.', p)).split(path.sep).join('/');
  const segs = rel.split('/');
  if (segs.length !== 3) return false;
  if (!new RegExp(`^[\\w.-]+-${REPORT_WORD[role]}-\\d+\\.md$`).test(segs[2])) return false;
  return !existsSync(path.resolve(cwd || '.', p));
}

// rb subcommands no subagent may run (orchestrator only).
const PRIVILEGED_RB = new Set([
  'merge-gate', 'gh', 'lock', 'control', 'digest', 'escalate', 'revert', 'protect', 'vendor', 'init', 'flaky', 'hours', 'bookkeeping', 'quality', 'queue', 'claim',
]);
// rb subcommands a read-only role may run (they only read).
const READONLY_RB = new Set(['verify-cmds', 'tasks', 'parallel', 'risk', 'doctor', 'stop', 'help', '--help', 'review-delta', 'e2e-plan', 'browser', 'ci', 'secrets']);

// "rb-implementer", "rockbuilt:rb-implementer", "implementer" -> "implementer".
export function roleOf(agentType) {
  if (typeof agentType !== 'string' || agentType.trim() === '') return null;
  const parts = agentType.trim().split(':');
  return parts[parts.length - 1].trim().toLowerCase().replace(/^rb-/, '') || null;
}

// ---------- payload normalizers ----------

const CURSOR_EVENTS = new Set([
  'preToolUse', 'beforeShellExecution', 'beforeReadFile', 'afterFileEdit', 'beforeMCPExecution',
  'postToolUse', 'afterShellExecution',
]);
export const CURSOR_PERMISSION_EVENTS = new Set(['preToolUse', 'beforeShellExecution', 'beforeReadFile', 'beforeMCPExecution']);

export function detectTool(input, envVars = process.env) {
  const forced = String(envVars?.ROCKBUILT_TOOL || '').toLowerCase();
  if (forced === 'claude' || forced === 'cursor' || forced === 'codex') return forced;
  if (!input || typeof input !== 'object') return 'claude';
  if (CURSOR_EVENTS.has(input.hook_event_name) || 'cursor_version' in input || 'workspace_roots' in input) return 'cursor';
  if (input.tool_name === 'apply_patch' || 'turn_id' in input) return 'codex';
  return 'claude';
}

// Paths named in a Codex apply_patch body.
export function patchPaths(patch) {
  if (typeof patch !== 'string') return [];
  const out = [];
  for (const m of patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File:\s*(.+?)\s*$/gm)) out.push(m[1]);
  for (const m of patch.matchAll(/^\*\*\* Move to:\s*(.+?)\s*$/gm)) out.push(m[1]);
  return out;
}

const CLAUDE_WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const CURSOR_WRITE_TOOLS = new Set(['Write', 'Edit', 'Delete', 'StrReplace', 'MultiEdit', 'EditNotebook']);

function filePathOf(ti) {
  return ti.file_path ?? ti.notebook_path ?? ti.path ?? ti.target_file ?? ti.filePath ?? null;
}

// -> { tool, kind: 'shell'|'write'|'read'|'other', command, paths, role, cwd, event }
export function normalize(input, envVars = process.env) {
  const tool = detectTool(input, envVars);
  const ti = input.tool_input && typeof input.tool_input === 'object' ? input.tool_input : {};
  const roleSource = input.agent_type ?? input.subagent_type ?? envVars?.ROCKBUILT_ROLE;
  const role = roleOf(roleSource);
  const roots = Array.isArray(input.workspace_roots) ? input.workspace_roots : [];
  let cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : roots[0] || process.cwd();
  const n = { tool, kind: 'other', command: null, paths: [], role, cwd, event: input.hook_event_name || null, name: input.tool_name || null };
  const name = input.tool_name;

  if (tool === 'cursor') {
    const ev = input.hook_event_name;
    if (ev === 'beforeShellExecution') {
      n.kind = 'shell';
      n.command = input.command;
    } else if (ev === 'beforeReadFile') {
      n.kind = 'read';
      n.paths = [input.file_path];
    } else if (ev === 'preToolUse') {
      if (name === 'Shell') {
        n.kind = 'shell';
        n.command = ti.command;
        if (typeof ti.working_directory === 'string' && ti.working_directory) n.cwd = ti.working_directory;
      } else if (name === 'Read') {
        n.kind = 'read';
        n.paths = [filePathOf(ti)];
      } else if (CURSOR_WRITE_TOOLS.has(name)) {
        n.kind = 'write';
        n.paths = [filePathOf(ti)];
      }
    }
  } else if (name === 'Bash') {
    n.kind = 'shell';
    n.command = ti.command;
  } else if (name === 'apply_patch') {
    n.kind = 'write';
    n.paths = patchPaths(ti.command ?? ti.patch ?? ti.input);
  } else if (CLAUDE_WRITE_TOOLS.has(name)) {
    n.kind = 'write';
    n.paths = [filePathOf(ti)];
  } else if (name === 'Read') {
    n.kind = 'read';
    n.paths = [filePathOf(ti)];
  } else if (name === 'Grep' || name === 'Glob') {
    n.kind = 'read';
    n.paths = [ti.path, ti.glob, ti.pattern && name === 'Glob' ? ti.pattern : null];
  }
  n.paths = n.paths.filter((p) => typeof p === 'string' && p);
  return n;
}

// ---------- shell tokenizer ----------

const REDIRECT_RE = /^(\d*)(<<<|<<-|<<|<>|>>|>\||>&|<&|&>>|&>|>|<)(\S*)$/;

// Splits a shell string into simple commands (arrays of words). Separators: ; & | && || newline
// ( ) and backticks. Quotes and backslashes are honored. Redirection operators become their own
// words ("2>&1", ">>", "<") so they can be inspected.
export function splitCommands(src) {
  const commands = [];
  let words = [];
  let word = '';
  let inWord = false;
  let expectDelim = null; // '<<' or '<<-' waiting for its delimiter word
  let heredocs = []; // [{ delim, strip, owner }]
  const pushWord = () => {
    if (inWord) {
      words.push(word);
      if (expectDelim) {
        heredocs.push({ delim: word, strip: expectDelim === '<<-', owner: words });
        expectDelim = null;
      }
    }
    word = '';
    inWord = false;
  };
  const pushCommand = () => {
    pushWord();
    if (words.length) commands.push(words);
    words = [];
  };
  // Here-document bodies are data, not commands; they are attached to the owning command as
  // `.heredoc` so a shell reading them (bash <<EOF) can still be inspected.
  const skipHeredocs = () => {
    for (const h of heredocs) {
      const body = [];
      while (i < src.length) {
        const nl = src.indexOf('\n', i);
        const line = src.slice(i, nl === -1 ? src.length : nl);
        i = nl === -1 ? src.length : nl + 1;
        if ((h.strip ? line.replace(/^\t+/, '') : line).replace(/\r$/, '') === h.delim) break;
        body.push(line);
      }
      h.owner.heredoc = (h.owner.heredoc ? `${h.owner.heredoc}\n` : '') + body.join('\n');
    }
    heredocs = [];
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'") {
      const end = src.indexOf("'", i + 1);
      const stop = end === -1 ? src.length : end;
      word += src.slice(i + 1, stop);
      inWord = true;
      i = stop + 1;
      continue;
    }
    if (ch === '"') {
      i++;
      inWord = true;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && i + 1 < src.length && '"\\$`'.includes(src[i + 1])) {
          word += src[i + 1];
          i += 2;
          continue;
        }
        word += src[i];
        i++;
      }
      i++;
      continue;
    }
    if (ch === '\\') {
      if (src[i + 1] === '\n') { i += 2; continue; }
      if (i + 1 < src.length) { word += src[i + 1]; inWord = true; }
      i += 2;
      continue;
    }
    if (ch === '<' || ch === '>' || (ch === '&' && src[i + 1] === '>')) {
      if (ch === '<' && src[i + 1] === '(') { pushCommand(); i += 2; continue; } // process substitution
      const fd = inWord && /^\d+$/.test(word) ? word : '';
      if (fd) { word = ''; inWord = false; } else pushWord();
      const m = src.slice(i).match(/^(<<<|<<-|<<|<>|>>|>\||>&|<&|&>>|&>|>|<)/);
      let op = m[1];
      i += op.length;
      if (op.endsWith('&')) {
        const t = src.slice(i).match(/^(\d+|-)/);
        if (t) { op += t[1]; i += t[1].length; }
      }
      words.push(fd + op);
      if (op === '<<' || op === '<<-') expectDelim = op;
      continue;
    }
    if (ch === '$' && src[i + 1] === '(') {
      pushCommand();
      i += 2;
      continue;
    }
    if (';&|\n\r()`'.includes(ch)) {
      pushCommand();
      i++;
      if (ch === '\n' && heredocs.length) skipHeredocs();
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      pushWord();
      i++;
      continue;
    }
    if (ch === '#' && !inWord) {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl;
      continue;
    }
    word += ch;
    inWord = true;
    i++;
  }
  pushCommand();
  return commands;
}

// Command substitutions inside double quotes survive tokenizing as plain text.
function embeddedSubstitutions(src) {
  const found = [];
  for (const m of src.matchAll(/\$\(([^()]*)\)/g)) found.push(m[1]);
  for (const m of src.matchAll(/`([^`]*)`/g)) found.push(m[1]);
  return found;
}

// Separates redirections from words: { words, redirects: [{ op, target, output }] }.
function parseSegment(raw) {
  const words = [];
  const redirects = [];
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i].match(REDIRECT_RE);
    if (!m) { words.push(raw[i]); continue; }
    const op = m[2];
    let target = m[3] || '';
    const dup = (op === '>&' || op === '<&') && /^(\d+|-)$/.test(target);
    if (!target && !dup) { target = raw[i + 1] ?? ''; i++; }
    const output = op.includes('>') && !dup;
    redirects.push({ op, target, output });
  }
  return { words, redirects };
}

const DEV_NULL = new Set(['/dev/null', 'nul', '$null', '/dev/stdout', '/dev/stderr']);
const isDevNull = (t) => DEV_NULL.has(String(t).toLowerCase());

export function commandName(word) {
  let w = String(word || '').replace(/^\\/, '');
  w = w.replace(/\\/g, '/');
  w = w.slice(w.lastIndexOf('/') + 1).toLowerCase();
  return w.replace(/\.(exe|cmd|bat|ps1)$/, '');
}

// Words that run the rest of the line as a command.
const PREFIX_COMMANDS = new Set(['env', 'command', 'exec', 'sudo', 'nohup', 'time', 'nice', 'xargs', 'builtin', 'stdbuf', 'doas']);
const POSIX_SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish']);
const SHELL_KEYWORDS = new Set(['{', '}', '!', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', 'fi', 'done']);

// Git reads its config, its repository and the programs it runs from GIT_* variables
// (GIT_CONFIG_PARAMETERS, GIT_CONFIG_COUNT/KEY/VALUE, GIT_DIR, GIT_CONFIG_GLOBAL, ...): set in front of
// a command they are a `git -c` the guard cannot see (rockbuilt #51 review). Only these stay.
const SAFE_GIT_ENV = /^GIT_(PAGER|TERMINAL_PROMPT|COLOR|TRACE\w*)=/;

// Removes env assignments and wrapper commands. Returns { words, wrappers } or { inner, via }.
function unwrap(words) {
  let w = words;
  const wrappers = [];
  for (let guard = 0; guard < 10 && w.length; guard++) {
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0]) || SHELL_KEYWORDS.has(w[0])) {
      if (/^GIT_/.test(w[0]) && !SAFE_GIT_ENV.test(w[0])) return { words: w, wrappers, gitEnv: w[0].split('=')[0] };
      w = w.slice(1);
      continue;
    }
    const name = commandName(w[0]);
    if (PREFIX_COMMANDS.has(name)) {
      wrappers.push(name);
      w = w.slice(1);
      while (w.length && w[0].startsWith('-')) {
        const opt = w[0];
        w = w.slice(1);
        if (['-n', '-u', '-I', '-C', '-L', '-P', '-s', '-d'].includes(opt) && w.length) w = w.slice(1);
      }
      continue;
    }
    if (name === 'timeout') {
      wrappers.push(name);
      w = w.slice(1);
      while (w.length && w[0].startsWith('-')) w = w.slice(1);
      w = w.slice(1); // duration
      continue;
    }
    if (POSIX_SHELLS.has(name)) {
      const idx = w.findIndex((x, k) => k > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(x));
      if (idx !== -1 && w[idx + 1] !== undefined) return { inner: w[idx + 1], via: name };
      return { words: w, wrappers };
    }
    if (name === 'cmd') {
      const idx = w.findIndex((x, k) => k > 0 && /^\/[ck]$/i.test(x));
      if (idx !== -1) return { inner: w.slice(idx + 1).join(' '), via: name };
      return { words: w, wrappers };
    }
    if (name === 'pwsh' || name === 'powershell') {
      const idx = w.findIndex((x, k) => k > 0 && /^-(c|command)$/i.test(x));
      if (idx !== -1) return { inner: w.slice(idx + 1).join(' '), via: name };
      return { words: w, wrappers };
    }
    if (name === 'eval') return { inner: w.slice(1).join(' '), via: name };
    break;
  }
  return { words: w, wrappers };
}

// ---------- path rules ----------

// .git and .husky hold hooks and config that run with the orchestrator's credentials on its next commit or push.
const PROTECTED_DIRS = new Set(['.claude', '.cursor', '.codex', '.agents', '.github', '.rockbuilt', '.git', '.husky']);
const PROTECTED_FILES = new Set(['agents.md', 'claude.md', '.mcp.json']);

export function isEnvName(p) {
  const s = String(p || '').replace(/\\/g, '/');
  const base = s.slice(s.lastIndexOf('/') + 1).toLowerCase();
  if (!base.startsWith('.env') && !base.endsWith('.env')) return false;
  if (/\.(example|sample|template|dist)$/.test(base)) return false;
  return true;
}

function segmentsReason(segs) {
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (PROTECTED_DIRS.has(s)) return `${s}/`;
    if ((s === 'tools' || s === 'docs') && segs[i + 1] === 'rockbuilt') return `${s}/rockbuilt/`;
  }
  const last = segs[segs.length - 1] || '';
  if (PROTECTED_FILES.has(last)) return last === 'agents.md' ? 'AGENTS.md' : last === 'claude.md' ? 'CLAUDE.md' : last;
  if (last.startsWith('.env') || last.endsWith('.env')) return '.env*';
  return null;
}

function splitSegs(p) {
  return p.replace(/\\/g, '/').split('/').filter((s) => s && s !== '.').map((s) => s.toLowerCase());
}

function lexicalReason(filePath, cwd) {
  let p = filePath.replace(/\\/g, '/');
  const base = (cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
  // Judge the path relative to the project so a project living under ~/.claude is not blocked.
  if (base && p.toLowerCase().startsWith(base.toLowerCase() + '/')) p = p.slice(base.length + 1);
  return segmentsReason(splitSegs(p));
}

// Resolves symlinks through the nearest existing ancestor.
function realResolve(abs) {
  let cur = abs;
  const rest = [];
  for (let k = 0; k < 64; k++) {
    if (existsSync(cur)) {
      try {
        return path.join(realpathSync(cur), ...rest);
      } catch {
        return null;
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    rest.unshift(path.basename(cur));
    cur = parent;
  }
  return null;
}

function realReason(filePath, cwd) {
  try {
    const abs = path.resolve(cwd || process.cwd(), filePath);
    const real = realResolve(abs);
    if (!real) return null;
    const realBase = realResolve(path.resolve(cwd || process.cwd()));
    if (realBase) {
      const rel = path.relative(realBase, real);
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return segmentsReason(splitSegs(rel));
      if (rel === '') return null;
    }
    return segmentsReason(splitSegs(real));
  } catch {
    return null;
  }
}

// Reason when a subagent may not write this path, else null. Symlinks are resolved.
export function protectedPathReason(filePath, cwd) {
  if (typeof filePath !== 'string' || !filePath) return null;
  return lexicalReason(filePath, cwd) || realReason(filePath, cwd);
}

// Text mentions of protected paths (for shell commands and inline code).
const MENTION_RES = [
  /(^|[^\w.-])\.(claude|cursor|codex|agents|github|rockbuilt)(?![\w.-])/i,
  /(^|[^\w.-])(agents|claude)\.md(?![\w.-])/i,
  /(^|[^\w.-])(tools|docs)\/rockbuilt(?![\w.-])/i,
  /\.mcp\.json(?![\w.-])/i,
  /(^|[^\w.-])\.env(?![\w-])/i,
];
export function mentionsProtected(text) {
  const t = String(text || '').replace(/\\/g, '/');
  return MENTION_RES.some((re) => re.test(t));
}

// Text mentions of a secret env file (".env", ".env.local"; not ".env.example").
const ENV_MENTION_RE = /(^|[^\w.-])\.env(\.(?!example\b|sample\b|template\b|dist\b)[\w.-]+)?(?![\w-])/i;
export function mentionsEnvFile(text) {
  return ENV_MENTION_RE.test(String(text || ''));
}

// ---------- git / gh / rb parsing ----------

const GIT_OPTS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env', '--super-prefix']);
const PUSH_OPTS_WITH_VALUE = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--repo']);

export function parseGit(words) {
  let cPath = null;
  const globals = [];
  let i = 1;
  while (i < words.length) {
    const w = words[i];
    if (GIT_OPTS_WITH_VALUE.has(w)) {
      globals.push(w);
      if (w === '-C') cPath = cPath ? path.join(cPath, words[i + 1] || '') : words[i + 1];
      i += 2;
      continue;
    }
    if (w.startsWith('-')) { globals.push(w); i++; continue; }
    break;
  }
  return { sub: words[i] ? words[i].toLowerCase() : null, args: words.slice(i + 1), cPath, globals };
}

function ghPositionals(words) {
  const out = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w === '-R' || w === '--repo' || w === '-X' || w === '--method') { i++; continue; }
    if (w.startsWith('-')) continue;
    out.push(w.toLowerCase());
  }
  return out;
}

export function isGhMerge(words) {
  const pos = ghPositionals(words);
  if (pos[0] === 'pr' && pos[1] === 'merge') return true;
  if (pos[0] === 'api' && pos.some((p) => /pulls\/\d+\/merge\b/.test(p))) return true;
  return false;
}

function normalizeBranch(ref) {
  let r = ref.trim();
  // git resolves a short destination by its ref rules: `heads/main` and `refs/heads/main` are main.
  if (r.startsWith('refs/')) r = r.slice('refs/'.length);
  if (r.startsWith('heads/')) r = r.slice('heads/'.length);
  return r;
}

// Returns null when allowed, or a denial reason.
export function checkPush(args, ctx) {
  const positionals = [];
  let force = false;
  let all = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { positionals.push(...args.slice(i + 1)); break; }
    if (PUSH_OPTS_WITH_VALUE.has(a)) { i++; continue; }
    if (a === '--force' || a === '--force-with-lease' || a.startsWith('--force-with-lease=') || a === '--force-if-includes') { force = true; continue; }
    if (a === '--all' || a === '--mirror' || a === '--branches') { all = true; continue; }
    if (a.startsWith('--')) continue;
    if (a.startsWith('-')) {
      if (a.slice(1).includes('f')) force = true;
      continue;
    }
    positionals.push(a);
  }
  if (force) return 'force push is not allowed';
  const refspecs = positionals.slice(1);
  if (refspecs.some((r) => r.startsWith('+'))) return 'force push (+refspec) is not allowed';
  if (all) return 'git push --all/--mirror is not allowed (it would push the default branch)';
  // A wildcard refspec (`refs/heads/*:refs/heads/*`) can update the default branch without naming
  // it (rockbuilt #51): push one named branch.
  if (refspecs.some((r) => r.includes('*'))) return 'a wildcard refspec is not allowed: push one named branch (git push -u origin <branch>)';
  // `:` alone is the matching refspec (every branch with the same name on the remote, main too).
  if (refspecs.some((r) => r === ':' || r === '+:')) return 'the matching refspec (:) would push the default branch too: push one named branch';
  // A source that starts with `-` is an option smuggled into the commands the hook runs.
  if (refspecs.some((r) => r.startsWith('-'))) return 'a refspec may not start with -';
  // Without a refspec, the repository's push config decides: `push.default=matching` or a
  // configured `remote.<name>.push` can send the default branch too.
  if (refspecs.length === 0 && typeof ctx.pushConfig === 'function') {
    const pc = ctx.pushConfig(positionals[0] || null) || {};
    if (pc.mirror) return 'this remote is a mirror (remote.<name>.mirror): a push would overwrite every branch, the default one included';
    if (pc.pushDefault === 'matching') return 'push.default=matching would push every matching branch, the default one included: name the branch (git push -u origin <branch>)';
    if (pc.remotePush) return `remote push refspec configured (${pc.remotePush}): name the branch (git push -u origin <branch>)`;
  }

  const defaults = ctx.defaultBranches().map((b) => b.toLowerCase());
  const destinations = [];
  if (refspecs.length === 0) {
    destinations.push(ctx.currentBranch());
  } else {
    for (const spec of refspecs) {
      const colon = spec.indexOf(':');
      const src = colon === -1 ? spec : spec.slice(0, colon);
      const dst = colon === -1 ? spec : spec.slice(colon + 1);
      if (colon === -1 && (src === 'HEAD' || src === '@')) destinations.push(ctx.currentBranch());
      else destinations.push(dst);
    }
  }
  for (const d of destinations) {
    if (!d) continue; // unknown current branch: no opinion
    const branch = normalizeBranch(d).toLowerCase();
    if (defaults.includes(branch)) return `push to the default branch (${branch}) is not allowed; open a PR`;
  }
  // Commits no remote has yet must not carry secret-shaped literals: CI's gitleaks scans every
  // commit, and a later fix commit does not clear an earlier one (rockbuilt #44).
  const sources = refspecs.length ? refspecs.map((r) => (r.indexOf(':') === -1 ? r : r.slice(0, r.indexOf(':'))) || 'HEAD') : ['HEAD'];
  for (const src of sources) {
    const hits = typeof ctx.secretScan === 'function' ? ctx.secretScan(src) : null;
    if (hits && hits.length) return `secret-shaped literal in a commit that is not pushed yet: ${hits.slice(0, 5).map((f) => `${f.file}:${f.line} (${f.rule}, ${f.commit})`).join('; ')}. gitleaks in CI scans every commit: build the value from parts (or add a gitleaks:allow comment when it is public), then rewrite only the unpushed commits (git reset --soft @{u} when the branch is already on origin, or git reset --soft origin/<default> when it is not, and commit again) before pushing`;
  }
  return null;
}

// rb invocation in a segment: `rb <sub>` or `node .../rb.mjs <sub>`. Returns the subcommand or null.
function rbSubcommand(w) {
  let i;
  if (commandName(w[0]) === 'rb') i = 1;
  else if (commandName(w[0]) === 'node') {
    const k = w.findIndex((x, j) => j > 0 && /(^|[\\/])rb\.mjs$/i.test(x));
    if (k === -1) return null;
    i = k + 1;
  } else return null;
  while (i < w.length && w[i].startsWith('-')) i++;
  return w[i] ? w[i].toLowerCase() : '';
}

const PRIVILEGED_RB_TEXT = new RegExp(
  `(^|[^\\w-])rb(\\.mjs)?['"]?\\s+(--\\S+\\s+)*(${[...PRIVILEGED_RB].join('|')})(?![\\w-])`, 'i',
);
// "git"/"gh" as a command word anywhere (also git.exe); not .github, git-foo, src/git/.
const GIT_WORD_RE = /(^|[^\w.-])(git|gh)(\.exe)?(?![\w./\\-])/i;

// ---------- orchestrator-only commands (DESIGN 37) ----------

// AGENTS.md `Orchestrator-only commands:` prefixes, as words. `file` is the name of the script a
// prefix runs (its first word after the first with a / or a script extension), or null.
const isPathWord = (w) => /\//.test(w) || /\.(c|m)?[jt]sx?$|\.(py|sh|rb|pl)$/i.test(w);
function prefixWords(prefixes) {
  return (prefixes || []).map((p) => {
    const words = splitCommands(String(p))[0] || [];
    const pathWord = words.slice(1).find(isPathWord);
    return { text: String(p).trim().replace(/\s+/g, ' '), words, path: Boolean(pathWord), file: pathWord ? normTok(pathWord).split('/').pop() : null };
  }).filter((p) => p.words.length);
}
// Interpreters that run a file named as an argument, and the package tools and runners.
const RUN_INTERPRETERS = new Set(['node', 'nodejs', 'bun', 'deno', 'tsx', 'ts-node', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'python', 'python3', 'perl', 'ruby', 'source', '.']);
const PKG_RUNNERS = new Set(['npx', 'bunx', 'pnpx']);
const PKG_TOOLS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
// Backslashes to /, no "./" in front, no "//" or "/./" inside.
function normTok(x) {
  let t = String(x).replace(/\\/g, '/');
  for (let k = 0; k < 10 && /\/\.\/|\/\//.test(t); k++) t = t.replace(/\/\.\//g, '/').replace(/\/{2,}/g, '/');
  return t.replace(/^(\.\/)+/, '');
}
// Brace expansion, as the shell does it before anything runs: `a{b,}c` -> abc, ac (at most 64).
function expandBraces(w, n = 0) {
  const i = w.indexOf('{');
  if (i === -1 || n > 6) return [w];
  const parts = [];
  let d = 0;
  let start = i + 1;
  let j = i;
  for (; j < w.length; j++) {
    if (w[j] === '{') d++;
    else if (w[j] === '}') { d--; if (d === 0) break; } else if (w[j] === ',' && d === 1) { parts.push(w.slice(start, j)); start = j + 1; }
  }
  if (j >= w.length) return [w];
  if (!parts.length) return expandBraces(w.slice(j + 1), n + 1).map((r) => w.slice(0, j + 1) + r);
  parts.push(w.slice(start, j));
  const out = [];
  for (const p of parts) {
    for (const r of expandBraces(w.slice(0, i) + p + w.slice(j + 1), n + 1)) {
      out.push(r);
      if (out.length >= 64) return out;
    }
  }
  return out;
}
// A word with glob characters matches when the shell could expand it to the wanted word.
function globRe(g) {
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '[') {
      const end = g.indexOf(']', i + 2);
      if (end === -1) { re += '\\['; continue; }
      re += `[${g.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
      i = end;
    } else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
function compMatch(a, b) {
  return expandBraces(a).some((x) => {
    if (x === b) return true;
    if (!/[*?[]/.test(x)) return false;
    try { return globRe(x).test(b); } catch { return true; }
  });
}
// Path words match on their last components (`/abs/scripts/x.mjs`, `scripts/./x.mjs`), and on the
// file name alone when the command is an interpreter (`cd scripts && node x.mjs`).
function pathMatches(word, want, byName) {
  const B = normTok(want).split('/').filter(Boolean);
  if (!B.length) return false;
  return expandBraces(normTok(word)).some((alt) => {
    const A = normTok(alt).split('/').filter(Boolean);
    if (!A.length) return false;
    if (byName && compMatch(A[A.length - 1], B[B.length - 1])) return true;
    if (A.length < B.length) return false;
    return A.slice(A.length - B.length).every((x, i) => x === '**' || compMatch(x, B[i]));
  });
}
function tokenMatches(word, want, i, interp) {
  if (i === 0) return commandName(word) === commandName(want);
  if (isPathWord(want)) return pathMatches(word, want, interp);
  return compMatch(normTok(word), normTok(want));
}
// The prefix this simple command (already unwrapped) starts with, token by token, or null.
function orchestratorOnlyPrefix(words, prefixes) {
  const interp = words.length > 0 && RUN_INTERPRETERS.has(commandName(words[0]));
  for (const p of prefixes) {
    if (words.length >= p.words.length && p.words.every((t, i) => tokenMatches(words[i], t, i, interp))) return p.text;
  }
  return null;
}

// Text fallback for what the tokenizer cannot follow (`npm --silent run x`, `yarn x`, a here-string
// or a pipe into a shell, `node -e` importing the script, a wrapper the guard does not know). When
// the line mentions a prefix (its text, its last word when that is a name, or the file name of a
// script prefix, brace and glob aware), every command on it must be on this allowlist of commands
// that never run the script; anything else is refused, wrappers and runners included.
// No pagers: less and more run LESSOPEN and `!` commands.
const PLAIN_READERS = new Set(['cat', 'head', 'tail', 'wc', 'diff', 'stat', 'file', 'ls', 'cd', 'echo', 'nl', 'grep', 'egrep', 'fgrep']);
// They read or import the project's files and tests, not the script as a program.
const CHECKERS = new Set(['eslint', 'prettier', 'tsc', 'vitest', 'jest']);
const SED_PRINT = /^(\d+|\$|\/[^/]*\/)(,(\d+|\$|\/[^/]*\/|\+\d+))?p$/;
const SED_FLAGS = new Set(['-n', '--quiet', '--silent', '-E', '-r', '--regexp-extended', '-s', '--separate', '-u', '--unbuffered', '-z', '--null-data', '--posix', '--debug', '--sandbox']);
// sed only as a print: every -e/--expression value and the first bare script are `<range>p`.
function sedPrintOnly(args) {
  const scripts = [];
  const files = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-e' || a === '--expression' || /^-[nErsuz]+e$/.test(a)) {
      if (i + 1 >= args.length) return false;
      scripts.push(args[++i]);
    } else if (a.startsWith('--expression=')) scripts.push(a.slice('--expression='.length));
    else if (/^-e./.test(a)) scripts.push(a.slice(2));
    else if (SED_FLAGS.has(a) || /^-[nErsuz]+$/.test(a)) continue;
    else if (a.startsWith('-')) return false; // -i, -f, --file, --in-place, anything unknown
    else files.push(a);
  }
  if (!scripts.length) {
    if (!files.length) return false;
    scripts.push(files.shift());
  }
  return scripts.every((s) => s.split(/[;\n]/).every((x) => !x.trim() || SED_PRINT.test(x.trim())));
}
// awk only with an inline program that starts nothing: no option but -v and -F (their values
// skipped; no -W, which takes gawk's source= and exec), and no system(, |, > or @ (gawk's
// indirect calls) in the program.
function awkSafe(args) {
  let prog = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-v' || a === '-F') { i++; continue; }
    if (/^-[vF]./.test(a)) continue;
    if (a === '--') { prog = args[i + 1] ?? null; break; }
    if (a.startsWith('-')) return false;
    prog = a;
    break;
  }
  return prog !== null && !/system\s*\(|[|>@]/.test(prog);
}
// Options that make a checker (or npm/npx) load a module of the caller's choice.
const MODULE_OPTIONS = new Set(['-c', '--config', '-f', '--format', '--plugin', '--rulesdir', '--resolve-plugins-relative-to', '--globalsetup', '--setupfiles', '--setupfilesaftereach', '--setupfilesafterenv', '--reporter', '--reporters', '--environment', '--testenvironment', '--transform', '--node-options', '-r', '--require', '--import', '--loader']);
const loadsModule = (args) => args.some((a) => MODULE_OPTIONS.has(a.split('=')[0].toLowerCase()));
function nonRunner(w) {
  const name = commandName(w[0]);
  const args = w.slice(1);
  if (PLAIN_READERS.has(name)) return true;
  if (CHECKERS.has(name)) return !loadsModule(args);
  if (name === 'rg') return !args.some((a) => a === '--pre' || a.startsWith('--pre='));
  if (name === 'find') return !args.some((a) => FIND_BAD.has(a.toLowerCase()));
  if (name === 'git') {
    const g = parseGit(w);
    if (g.globals.length || !['status', 'log', 'show', 'diff', 'blame', 'grep'].includes(g.sub)) return false;
    return !g.args.some((a) => /^--(ext-diff|output|open-files-in-pager)/.test(a) || (g.sub === 'grep' && /^-[A-Za-z]*O/.test(a)));
  }
  if (PKG_RUNNERS.has(name)) {
    const t = args.find((a) => !a.startsWith('-'));
    return Boolean(t) && CHECKERS.has(commandName(t)) && !loadsModule(args);
  }
  if (name === 'npm' || name === 'pnpm') {
    const pos = args.filter((a) => !a.startsWith('-'));
    return pos[0] === 'exec' && Boolean(pos[1]) && CHECKERS.has(commandName(pos[1])) && !loadsModule(args);
  }
  if (name === 'sed') return sedPrintOnly(args);
  if (name === 'awk' || name === 'gawk') return awkSafe(args);
  return false;
}
// Every command on the line is on the allowlist, with no wrapper, no variable set in front of it
// (LESSOPEN, NODE_OPTIONS and the like make a reader run a program) and no output to a file (a
// script written now could run on the next line, where the guard no longer sees the name).
function onlyNonRunners(src) {
  for (const raw of splitCommands(src)) {
    const seg = parseSegment(raw);
    if (seg.redirects.some((r) => r.output && !isDevNull(r.target))) return false;
    if (!seg.words.length) continue;
    if (/^[A-Za-z_]\w*=/.test(seg.words[0])) return false;
    const u = unwrap(seg.words);
    if (u.inner !== undefined || u.wrappers.length) return false;
    if (u.words.length && !nonRunner(u.words)) return false;
  }
  return true;
}
function lineWords(src, depth = 0) {
  const out = [];
  for (const raw of splitCommands(src)) {
    out.push(...raw);
    if (raw.heredoc && depth < 3) out.push(...lineWords(raw.heredoc, depth + 1));
  }
  return out;
}
const escapeRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordIn = (flat, w) => new RegExp(`(^|[^\\w:.-])${escapeRe(w)}(?![\\w:.-])`).test(flat);
function mentions(p, flat, words) {
  if (wordIn(flat, p.text)) return true;
  const last = normTok(p.words[p.words.length - 1]);
  if (p.words.length > 1 && /[:/.-]/.test(last)) {
    if (wordIn(flat, last)) return true;
    // A script name is never a file, so only braces expand it (`db:aplica{r,}`), not globs.
    if (words.some((w) => /\{/.test(w) && expandBraces(normTok(w)).includes(last))) return true;
  }
  if (p.file) {
    if (wordIn(flat, p.file)) return true;
    if (words.some((w) => expandBraces(normTok(w)).some((x) => compMatch(x.split('/').pop(), p.file)))) return true;
  }
  return false;
}
function mentionedPrefix(src, prefixes) {
  if (!prefixes.length) return null;
  const flat = normTok(src.replace(/['"\\]/g, '').replace(/\s+/g, ' '));
  const words = lineWords(src);
  for (const p of prefixes) if (mentions(p, flat, words) && !onlyNonRunners(src)) return p.text;
  return null;
}

// A script or file name built at run time (`npm run db:$X`, `node $F`) cannot be compared by text.
// Raw words keep quotes and whole `$( )` / backtick substitutions; substitutions are scanned too.
function rawCommands(src, out = [], depth = 0) {
  let words = [];
  let w = '';
  const push = () => { if (w) words.push(w); w = ''; };
  const end = () => { push(); if (words.length) out.push(words); words = []; };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "'") {
      const e = src.indexOf("'", i + 1);
      const s = e === -1 ? src.length : e;
      w += src.slice(i, s + 1);
      i = s + 1;
    } else if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      w += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === '\\') {
      w += src.slice(i, i + 2);
      i += 2;
    } else if (c === '`' || (c === '$' && src[i + 1] === '(')) {
      let j;
      let inner;
      if (c === '`') {
        j = src.indexOf('`', i + 1);
        if (j === -1) j = src.length;
        inner = src.slice(i + 1, j);
      } else {
        let d = 0;
        for (j = i + 1; j < src.length; j++) {
          if (src[j] === '(') d++;
          else if (src[j] === ')' && --d === 0) break;
        }
        inner = src.slice(i + 2, j);
      }
      w += src.slice(i, j + 1);
      i = j + 1;
      if (depth < 4) rawCommands(inner, out, depth + 1);
    } else if (c === ' ' || c === '\t') { push(); i++; } else if (';&|\n()'.includes(c)) { end(); i++; } else { w += c; i++; }
  }
  end();
  return out;
}
const unquote = (w) => String(w).replace(/["']/g, '');
const isDyn = (w) => /[$`]/.test(unquote(w));
const LEAD_WORDS = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '{', '!']);
// Index of the command word: past keywords, assignments and wrapper commands.
function commandIndex(words) {
  let k = 0;
  while (k < words.length && (LEAD_WORDS.has(words[k]) || /^[A-Za-z_]\w*=/.test(words[k]) || PREFIX_COMMANDS.has(commandName(unquote(words[k]))))) k++;
  return k;
}
// A literal pattern cannot name the script: its last component has a dot or a glob and cannot
// expand to the file name (`scripts/*.test.mjs` never is db-aplicar.mjs; `scripts` may hold it).
const cannotName = (pat, file) => {
  const lc = normTok(unquote(pat)).split('/').pop();
  return Boolean(lc) && !isDyn(pat) && /[.*?[]/.test(lc) && !compMatch(lc, file);
};
function dynFileSafe(word, file, loops) {
  const d = unquote(word);
  if (!file) return false;
  const sub = d.match(/^\$\((.*)\)$/s) || d.match(/^`(.*)`$/s);
  if (sub) {
    // Only a listing narrowed by patterns: git ls-files <pats>, ls <pats>, find ... -name <pat>.
    const t = (splitCommands(sub[1])[0] || []).map(unquote);
    const cmd = commandName(t[0]);
    let pats = [];
    if (cmd === 'git' && t[1] === 'ls-files') pats = t.slice(2).filter((a) => !a.startsWith('-'));
    else if (cmd === 'ls') pats = t.slice(1).filter((a) => !a.startsWith('-'));
    else if (cmd === 'find') pats = t.flatMap((a, k) => (/^-i?name$/.test(a) && t[k + 1] ? [t[k + 1]] : []));
    return pats.length > 0 && pats.every((x) => cannotName(x, file));
  }
  const lc = d.split('/').pop();
  if (lc && !/[$`]/.test(lc)) return !compMatch(lc, file);
  const v = d.match(/^\$\{?(\w+)\}?$/);
  if (v && loops.has(v[1])) return loops.get(v[1]).length > 0 && loops.get(v[1]).every((x) => cannotName(x, file));
  return false;
}
const INLINE_CODE_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c', '-pe', '-ne', '-E']);
const INTERP_VALUE_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '-C', '--conditions', '--env-file', '--input-type', '--cpu-prof-dir']);
const PKG_VALUE_FLAGS = new Set(['--prefix', '-C', '--dir', '--cwd', '--workspace', '-w', '--filter', '-F', '--cache', '--userconfig']);
function dynamicPrefix(src, prefixes) {
  const pkg = prefixes.find((p) => PKG_TOOLS.has(commandName(p.words[0])));
  const interp = prefixes.find((p) => RUN_INTERPRETERS.has(commandName(p.words[0])));
  if (!pkg && !interp) return null;
  const cmds = rawCommands(src);
  const loops = new Map();
  for (const w of cmds) if (w[0] === 'for' && w[2] === 'in') loops.set(w[1], w.slice(3));
  for (const words of cmds) {
    const k = commandIndex(words);
    if (k >= words.length) continue;
    const name = commandName(unquote(words[k]));
    // The next word that is not an option (skipping the values of options that take one).
    const nextArg = (from, valueFlags) => {
      for (let i = from; i < words.length; i++) {
        const a = unquote(words[i]);
        if (a === '--') continue;
        if (a.startsWith('-')) {
          if (valueFlags.has(a)) i++;
          continue;
        }
        return i;
      }
      return -1;
    };
    if (pkg && PKG_TOOLS.has(name)) {
      const c = nextArg(k + 1, PKG_VALUE_FLAGS);
      if (c !== -1) {
        if (isDyn(words[c])) return pkg.text;
        if (['run', 'run-script'].includes(unquote(words[c]))) {
          const s = nextArg(c + 1, PKG_VALUE_FLAGS);
          if (s !== -1 && isDyn(words[s])) return pkg.text;
        }
      }
    }
    if (interp && RUN_INTERPRETERS.has(name) && !['sh', 'bash', 'zsh', 'dash', 'ksh', 'source', '.'].includes(name)) {
      let f = -1;
      for (let i = k + 1; i < words.length; i++) {
        const a = unquote(words[i]);
        if (INLINE_CODE_FLAGS.has(a)) break; // inline code: import( and require( are the text check's
        if (a.startsWith('-')) { if (INTERP_VALUE_FLAGS.has(a)) i++; continue; }
        f = i;
        break;
      }
      if (f !== -1 && isDyn(words[f]) && !dynFileSafe(words[f], interp.file, loops)) return interp.text;
    }
  }
  return null;
}
const orchestratorOnlyReason = (prefix) => `${prefix} is orchestrator-only in this project (AGENTS.md Orchestrator-only commands); subagents may not run it`;

// ---------- per-segment rules ----------

const INTERPRETERS = new Set([
  'node', 'nodejs', 'python', 'python3', 'python2', 'py', 'perl', 'ruby', 'deno', 'bun', 'php',
  'pwsh', 'powershell', 'cmd', 'osascript', 'lua', 'tclsh', 'awk', 'gawk',
]);
const INLINE_FLAGS = /^(-e|-p|-c|-pe|-ne|-E|--eval|--print|-command|-encodedcommand|-ec|\/c|\/k|eval)$/i;

// The first argument names a file of the project (relative, inside the working directory, not a
// harness or settings path) and no argument is an inline-code flag or an option before it.
const HARNESS_PATHS = /^(tools\/rockbuilt|\.claude|\.cursor|\.codex|\.agents|\.git|\.github|\.rockbuilt|hooks|node_modules)(\/|$)/i;
function projectScript(args, ctx) {
  if (!args.length || args.some((a) => INLINE_FLAGS.test(a))) return false;
  const file = String(args[0]).replace(/\\/g, '/');
  if (file.startsWith('-') || file.startsWith('/') || /^[A-Za-z]:/.test(file) || file.split('/').includes('..')) return false;
  // Normalized (no "./", no "//"), and resolved inside the session's project (a cd elsewhere does not count).
  const rel = file.split('/').filter((x) => x && x !== '.').join('/');
  if (!rel || HARNESS_PATHS.test(rel) || !/\.(c|m)?[jt]s$|\.py$/i.test(rel)) return false;
  return typeof ctx.projectFile === 'function' ? ctx.projectFile(rel) : false;
}

// Commands that read a file named as an argument.
const ENV_READERS = new Set([
  'cat', 'less', 'more', 'head', 'tail', 'type', 'bat', 'nl', 'od', 'xxd', 'hexdump', 'strings',
  'sed', 'awk', 'gawk', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'cut', 'sort', 'uniq', 'base64',
  'source', '.', 'cp', 'scp', 'rsync', 'curl', 'wget', 'get-content', 'gc', 'select-string', 'sls',
  'diff', 'cmp', 'vim', 'vi', 'nano', 'emacs', 'code', 'tac', 'column', 'jq', 'yq', 'dotenv',
  'openssl', 'gpg', 'zip', 'tar', 'gzip', 'xargs', 'tee', 'paste', 'fold', 'rev', 'mv', 'ln',
]);

function envReadReason(seg) {
  const { words, redirects } = seg;
  for (const r of redirects) if (!r.output && r.op.startsWith('<') && !r.op.startsWith('<<') && isEnvName(r.target)) return 'reading .env files is not allowed';
  if (!words.length) return null;
  const name = commandName(words[0]);
  const args = words.slice(1);
  if (ENV_READERS.has(name)) {
    let sources = args.filter((a) => !a.startsWith('-') || /[=@]/.test(a));
    if (name === 'cp' || name === 'mv' || name === 'scp' || name === 'rsync' || name === 'ln') sources = sources.slice(0, -1);
    if (sources.some((a) => isEnvName(a) || /[=@]\S*\.env/i.test(a) && isEnvName(a.split(/[=@]/).pop()))) {
      return 'reading .env files is not allowed';
    }
  }
  if (INTERPRETERS.has(name) && args.some((a) => INLINE_FLAGS.test(a)) && mentionsEnvFile(args.join(' '))) {
    return 'reading .env files through an interpreter is not allowed';
  }
  return null;
}

function devNullOnly(redirects) {
  return redirects.every((r) => !r.output || isDevNull(r.target));
}

const FIND_BAD = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fprint0', '-fprintf', '-fls']);
const SIMPLE_READ = new Set([
  'ls', 'cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'pwd', 'echo', 'true', 'false', 'test',
  '[', 'cut', 'diff', 'basename', 'dirname', 'realpath', 'stat', 'file', 'cd', 'tr', 'nl', 'dir',
]);
const READ_GIT = new Set(['status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'merge-base', 'blame', 'grep']);

function restoreReason(args, ctx) {
  const paths = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { paths.push(...args.slice(i + 1)); break; }
    if (a === '-s' || a === '--source') { i++; continue; }
    if (/^(--worktree|-W|--staged|-S|--source=.+|--quiet|-q)$/.test(a)) continue;
    if (a.startsWith('-')) return `git restore ${a} is not allowed`;
    paths.push(a);
  }
  if (paths.length !== 1) return 'git restore takes exactly one tracked file for the verifier';
  const p = paths[0];
  if (p === '.' || p === '..' || /[*?[\]]/.test(p) || p.startsWith(':') || /[\\/]$/.test(p)) {
    return 'git restore of a directory, a glob or a pathspec is not allowed';
  }
  try {
    if (statSync(path.resolve(ctx.cwd, p)).isDirectory()) return 'git restore of a directory is not allowed';
  } catch { /* missing or unreadable: git decides */ }
  return null;
}

function readonlySegmentReason(seg, role, ctx) {
  const { words, redirects } = seg;
  if (!devNullOnly(redirects)) return `output redirection is not allowed for ${role} (read-only role)`;
  if (!words.length) return null;
  const u = unwrap(words);
  if (u.inner !== undefined) return `${u.via} is not allowed for ${role} (read-only role)`;
  if (u.wrappers.some((x) => x === 'sudo' || x === 'doas')) return `sudo is not allowed for ${role}`;
  const w = u.words;
  if (!w.length) return null;
  const name = commandName(w[0]);
  const args = w.slice(1);
  const lower = args.map((a) => a.toLowerCase());

  if (SIMPLE_READ.has(name)) return null;
  if (name === 'rg') return lower.some((a) => a === '--pre' || a.startsWith('--pre=') || a === '--search-zip' || a === '-z') ? 'rg --pre is not allowed' : null;
  if (name === 'find') return lower.some((a) => FIND_BAD.has(a)) ? 'find with -exec/-delete/-fprint is not allowed' : null;
  if (name === 'sort') return lower.some((a) => a === '-o' || a.startsWith('--output') || /^-[a-z]*o/.test(a)) ? 'sort -o is not allowed' : null;
  if (name === 'git') {
    const g = parseGit(w);
    if (g.globals.some((x) => x === '-c' || x === '--config-env' || x.startsWith('--exec-path') || x.startsWith('--config-env='))) {
      return `git -c is not allowed for ${role}`;
    }
    if (g.sub === 'restore' && role === 'verifier') return restoreReason(g.args, ctx);
    if (!g.sub || !READ_GIT.has(g.sub)) return `git ${g.sub || ''} is not allowed for ${role} (read-only git only)`.replace('  ', ' ');
    const ga = g.args.map((a) => a.toLowerCase());
    if (ga.some((a) => a.startsWith('--output') || a === '--ext-diff')) return `git ${g.sub} --output/--ext-diff is not allowed`;
    if (g.sub === 'grep' && g.args.some((a) => /^-[A-Za-z]*O/.test(a) || a.startsWith('--open-files-in-pager'))) {
      return 'git grep --open-files-in-pager is not allowed';
    }
    return null;
  }
  if (name === 'npm') {
    const pos = args.filter((a) => !a.startsWith('-'));
    if (pos[0] === 'test' || pos[0] === 't') return null;
    if ((pos[0] === 'run' || pos[0] === 'run-script') && pos[1] && pos[1].startsWith('test')) return null;
    if (pos[0] === 'audit' && pos[1] !== 'fix' && !lower.includes('--fix')) return null;
  }
  if (name === 'npx') {
    const pos = args.filter((a) => a !== '--no-install' && a !== '--no');
    if (pos[0] === 'playwright' && pos[1] === 'test') return null;
  }
  if (name === 'node' && args[0] === '--test') {
    if (lower.some((a) => /^(-e|-p|--eval|--print|-r|--require|--import|--loader|--experimental-loader)(=|$)/.test(a))) {
      return 'node --test with code-loading flags is not allowed';
    }
    // Reports and scratch files are written by agents: never run them (independent review of 1.3.0).
    if (args.slice(1).some((a) => /(^|[\\/])\.rockbuilt([\\/]|$)/i.test(a))) return 'node --test on files under .rockbuilt/ is not allowed';
    return null;
  }
  if (name === 'pytest') return null;
  const rbSub = rbSubcommand(w);
  if (rbSub !== null && READONLY_RB.has(rbSub)) {
    if (rbSub === 'stop' && args.filter((a) => !a.startsWith('-')).pop() !== 'status') return 'rb stop is read-only status only';
    return null;
  }
  if (ctx.contractCommand(seg.text)) return null;
  // PLAN-1.0 F9 (3d_brain on 0.9.0; still true in 1.2.0): the auditor and the verifier run the
  // project's own program with arguments to observe a criterion (`node src/cli.js data.json
  // 2026-10`). A plain interpreter on a file of the project, outside the harness, with no inline
  // code flag, is allowed; redirections and pipes are refused by the rules above and below.
  if (['node', 'nodejs', 'python', 'python3', 'deno', 'bun'].includes(name) && !/\b(NODE_OPTIONS|NODE_PATH|PYTHON[A-Z_]*|DENO_[A-Z_]+|BUN_[A-Z_]+|LD_PRELOAD)\s*=/.test(seg.text) && projectScript(args, ctx)) return null;
  if (INTERPRETERS.has(name) || POSIX_SHELLS.has(name)) return `interpreter ${name} is not allowed for ${role} (read-only role)`;
  if (name === 'tee') return `tee is not allowed for ${role} (read-only role)`;
  return `${name} is not on the read-only allowlist for ${role}`;
}

const SAFE_READERS = new Set(['cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'ls', 'wc', 'diff', 'find', 'stat', 'file', 'cd']);
const WRITERS = new Set(['cp', 'mv', 'tee', 'touch', 'ln', 'rm', 'mkdir', 'install', 'rsync', 'dd', 'truncate', 'chmod', 'sed', 'perl']);

function writeRoleSegmentReason(seg, role, ctx) {
  const { words, redirects } = seg;
  for (const r of redirects) {
    if (r.output && !isDevNull(r.target) && protectedPathReason(r.target, ctx.cwd)) {
      return `shell writes to ${protectedPathReason(r.target, ctx.cwd)} are not allowed for ${role}`;
    }
  }
  if (!words.length) return null;
  const u = unwrap(words);
  const w = u.words || words;
  const name = commandName(w[0]);
  const rbSub = rbSubcommand(w);
  if (rbSub !== null && !PRIVILEGED_RB.has(rbSub) && !redirects.some((r) => r.output && !isDevNull(r.target))) return null;
  const mentions = words.some((x) => mentionsProtected(x)) || redirects.some((r) => mentionsProtected(r.target));
  if (mentions) {
    const pureRead = SAFE_READERS.has(name) && devNullOnly(redirects) && !(name === 'find' && w.some((x) => FIND_BAD.has(x.toLowerCase())));
    if (!pureRead) return `${role} may not touch protected paths from the shell (.claude/, .cursor/, .codex/, .agents/, .github/, AGENTS.md, CLAUDE.md, tools/rockbuilt/, .env*)`;
  }
  if (WRITERS.has(name)) {
    for (const a of w.slice(1)) {
      if (a.startsWith('-')) continue;
      const why = protectedPathReason(a, ctx.cwd);
      if (why) return `shell writes to ${why} are not allowed for ${role}`;
    }
  }
  return null;
}

// Deploy and cloud CLIs spend money or change live systems: a tier C decision for the human (DESIGN 14).
// Values: subcommands that stay allowed (local or read-only); null means the whole CLI is denied.
const COST_CLIS = new Map([
  ['vercel', new Set(['dev', 'whoami', 'help', 'ls', 'list', 'inspect', 'logs', '--version', '-v', '--help', '-h'])],
  ['netlify', new Set(['dev', 'status', 'help', 'build', 'serve', '--version', '--help'])],
  ['fly', new Set(['status', 'logs', 'version', 'help', 'auth'])],
  ['flyctl', new Set(['status', 'logs', 'version', 'help', 'auth'])],
  ['wrangler', new Set(['dev', 'whoami', 'help', 'tail', '--version', '--help'])],
  ['supabase', new Set(['start', 'stop', 'status', 'init', 'help', 'migration', 'gen', 'test', '--version', '--help'])],
  ['railway', new Set(['status', 'logs', 'help', 'whoami', '--version'])],
  ['heroku', null], ['aws', null], ['gcloud', null], ['az', null], ['doctl', null], ['firebase', new Set(['emulators:start', 'emulators:exec', 'help', '--version'])],
  ['terraform', new Set(['fmt', 'validate', 'init', 'plan', 'version', 'show', 'output'])],
  ['pulumi', new Set(['preview', 'version', 'about', 'whoami'])],
]);
const RUNNERS = new Set(['npx', 'bunx', 'pnpx']);
// CLIs judged by their arguments: a denied pattern on the joined arguments.
const COST_ARG_RULES = new Map([
  ['prisma', /^(db\s+(push|execute|seed)|migrate\s+(deploy|reset|resolve))\b/],
  ['drizzle-kit', /^(push|migrate|drop)\b/],
  ['stripe', /^(?!(--version|-v|--help|-h|help|listen|login|version)\b)/],
  ['twilio', /^(?!(--version|--help|help)\b)/],
]);
const PKG_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const PKG_SUBCOMMANDS = new Set(['install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'update', 'up', 'test', 't', 'run', 'run-script', 'exec', 'x', 'dlx', 'init', 'create', 'list', 'ls', 'outdated', 'audit', 'why', 'pack', 'publish', 'link', 'config', 'cache', 'version', 'view', 'info', 'help', 'start', 'build', 'dev', 'install-test', 'it']);

function readScripts(cwd) {
  try { return JSON.parse(readFileSync(path.join(cwd || '.', 'package.json'), 'utf8')).scripts || {}; } catch { return {}; }
}

function costCliReason(w, cwd, depth = 0) {
  let words = w;
  let name = commandName(words[0]);
  // npx vercel, bunx vercel, pnpm dlx/exec vercel, yarn dlx/exec vercel, yarn vercel, npm exec vercel,
  // node node_modules/.bin/vercel
  if (RUNNERS.has(name)) words = words.slice(1);
  else if ((name === 'pnpm' || name === 'yarn' || name === 'bun') && (words[1] === 'dlx' || words[1] === 'exec' || words[1] === 'x')) words = words.slice(2);
  else if (name === 'npm' && (words[1] === 'exec' || words[1] === 'x')) words = words.slice(2);
  else if (name === 'node' && words[1] && /(^|[\\/])node_modules[\\/]\.bin[\\/]/.test(words[1])) words = words.slice(1);
  else if (PKG_MANAGERS.has(name)) {
    // npm run <script>, pnpm <script>, yarn <script or bin>: judge what the script runs.
    const rest = words.slice(1).filter((x) => !/^-/.test(x));
    let script = null;
    if (rest[0] === 'run' || rest[0] === 'run-script') script = rest[1];
    else if (name !== 'npm' && rest[0] && !PKG_SUBCOMMANDS.has(rest[0])) script = rest[0];
    else if (rest[0] === 'start' || rest[0] === 'test' || rest[0] === 't') script = rest[0] === 't' ? 'test' : rest[0];
    if (!script) return null;
    const body = readScripts(cwd)[script];
    if (typeof body !== 'string') {
      // yarn vercel / pnpm vercel with no such script runs the binary.
      return name !== 'npm' ? costCliReason([script, ...rest.slice(1)], cwd, depth + 1) : null;
    }
    if (depth > 3) return null;
    for (const seg of splitCommands(body)) {
      const r = costCliReason(seg.filter((x) => typeof x === 'string'), cwd, depth + 1);
      if (r) return `script "${script}" runs ${r}`;
    }
    return null;
  }
  words = words.filter((x, i) => i === 0 || !/^-(y|-yes|-package=.*)$/.test(x));
  while (words.length && /^-/.test(words[0])) words = words.slice(1);
  if (!words.length) return null;
  name = commandName(words[0]).replace(/@.*$/, '');
  if (COST_ARG_RULES.has(name)) {
    const args = words.slice(1).join(' ');
    return COST_ARG_RULES.get(name).test(args) ? `${name} ${args}`.trim() + ' changes live data or spends money: escalate it to the human (tier C)' : null;
  }
  if (!COST_CLIS.has(name)) return null;
  const allowed = COST_CLIS.get(name);
  const sub = words.slice(1).find((x) => !/^-/.test(x) || x === '--version' || x === '-v' || x === '--help' || x === '-h');
  if (allowed && sub && allowed.has(sub) && !words.some((x) => /^--prod(uction)?$|^--linked$|^--project-ref/.test(x))) return null;
  return `${name} ${sub || ''}`.trim() + ' can deploy, spend money or change live systems: escalate it to the human (tier C)';
}

// Stop only a process you started, by its PID. Kill by name (pkill, killall, a pgrep list piped or
// substituted into kill, fuser -k, kill-port) or by group (kill 0, kill -1, negative pids) also hits
// other agents' processes and the shell itself (3d_brain #37; 0.10.0 review).
const BY_PORT = /^(?:[^|;&`$]*;\s*|[^|;&`$]*&&\s*)?(?:lsof\s+(?:-t\s*-i|-ti)\s*:?\d+(?:\s+-s\S+)?\s*\|\s*xargs\s+(?:-r\s+)?kill(?:\s+-\w+)?|kill(?:\s+-\w+)?\s+\$\(\s*lsof\s+(?:-t\s*-i|-ti)\s*:?\d+\s*\))\s*(?:2>\/dev\/null)?\s*(?:\|\|\s*true)?\s*$/;
let topCommand = '';
const KILL_HINT = 'stop only the process you started, with kill <pid> (or the port\'s pid from lsof -ti:<port>)';
function killReason(w, name) {
  if (name === 'busybox' && w[1]) return killReason(w.slice(1), commandName(w[1]));
  if (['pkill', 'killall', 'killall5', 'kill-port', 'fkill'].includes(name)) return `${name} is not allowed: ${KILL_HINT}`;
  if ((name === 'npx' || name === 'pnpx') && w.slice(1).some((x) => /^(kill-port|fkill(-cli)?)(@|$)/.test(x))) return `kill-port is not allowed: ${KILL_HINT}`;
  if (name === 'fuser' && w.some((x) => /^-[A-Za-z]*k/.test(x))) return `fuser -k is not allowed: ${KILL_HINT}`;
  if (name !== 'kill') return null;
  const args = w.slice(1);
  if (args.some((x) => /^-(l|L|-list|-table)$/.test(x))) return null;
  const pids = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { pids.push(...args.slice(i + 1)); break; }
    if (!pids.length && (a === '-s' || a === '-n')) { i++; continue; }
    if (!pids.length && /^-([A-Za-z]+|\d+)$/.test(a) && i === 0) continue; // the signal (-9, -TERM)
    pids.push(a);
  }
  // The pid list may come from the port the process listens on: `lsof -ti:<port> | xargs kill` or
  // `kill $(lsof -ti:<port>)`. Any other source (pgrep, ps | grep) is kill by name.
  if (!pids.length || pids.some((p) => /^\$\(|^`/.test(p))) return BY_PORT.test(topCommand) ? null : `kill with a pid list from another command is allowed only from lsof -ti:<port>: ${KILL_HINT}`;
  for (const p of pids) {
    if (/^%\d*$/.test(p) || /^\d+$/.test(p) && Number(p) > 0) continue;
    if (/^"?\$\{?[A-Za-z_][A-Za-z0-9_]*\}?"?$/.test(p)) continue; // kill $PID (from $! or lsof)
    return `kill ${p} is not allowed: ${KILL_HINT}`;
  }
  return null;
}

// Rules for everyone (main session included) on one segment.
// Git config and hooks run with the session's credentials: no file write may reach a repository's
// .git directory or the user's git config, for any role, main session included (0.11.1 review:
// `gpg.program` in ~/.gitconfig ran inside the push scan).
function gitConfigPathReason(p, cwd) {
  if (typeof p !== 'string' || !p) return null;
  const home = os.homedir();
  const abs = path.resolve(cwd || '.', p.replace(/^~(?=$|[\\/])/, home)).replace(/\\/g, '/');
  const lower = abs.toLowerCase();
  const h = home.replace(/\\/g, '/').toLowerCase();
  const check = (x) => {
    if (/(^|\/)\.git(\/|$)/.test(x)) return 'a .git directory';
    if (x === `${h}/.gitconfig` || x.startsWith(`${h}/.config/git/`) || x === `${h}/.config/git` || x === '/etc/gitconfig') return 'git config';
    return null;
  };
  const direct = check(lower);
  if (direct) return direct;
  // Through a symlink: resolve the nearest existing ancestor.
  try {
    let d = abs;
    const rest = [];
    while (d && !existsSync(d)) { rest.unshift(path.basename(d)); const up = path.dirname(d); if (up === d) break; d = up; }
    const real = path.join(realpathSync(d), ...rest).replace(/\\/g, '/').toLowerCase();
    if (real !== lower) return check(real);
  } catch { /* unreadable: lexical answer stands */ }
  return null;
}

function everyoneSegmentReason(seg, role, ctx) {
  for (const r of seg.redirects || []) {
    const why = r.output ? gitConfigPathReason(r.target, ctx.cwd) : null;
    if (why) return `shell writes to ${why} are not allowed`;
  }
  if (seg.words && WRITERS.has(commandName(seg.words[0]))) {
    const name = commandName(seg.words[0]);
    const args = seg.words.slice(1);
    const plain = args.filter((a) => !a.startsWith('-'));
    let targets = plain;
    // Only what the command writes: the destination of cp, mv, ln, install, rsync; files edited in
    // place by sed or perl; everything for the others.
    if (['cp', 'mv', 'ln', 'install', 'rsync'].includes(name)) {
      const t = args.findIndex((a) => a === '-t' || a === '--target-directory');
      targets = t !== -1 ? [args[t + 1]] : args.find((a) => /^--target-directory=/.test(a)) ? [args.find((a) => /^--target-directory=/.test(a)).split('=')[1]] : plain.slice(-1);
    } else if (name === 'sed' || name === 'perl') {
      targets = args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place')) ? plain : [];
    }
    for (const a of targets) {
      const why = gitConfigPathReason(a, ctx.cwd);
      // Recovering a broken git state by hand stays possible: lock files, rebase and merge state.
      const recovery = name === 'rm' && /\.git\/(.*\.lock|rebase-(merge|apply)\/?|MERGE_\w+|CHERRY_PICK_HEAD|REVERT_HEAD|AUTO_MERGE)$/.test(a.replace(/\\/g, '/'));
      if (why && !recovery) return `shell writes to ${why} are not allowed`;
    }
  }
  // Inline code (python -c, node -e, awk '...', perl -e) that names a .git directory or the git
  // config: it can write there without any redirect the guard could see.
  if (seg.words && INTERPRETERS.has(commandName(seg.words[0])) && seg.words.slice(1).some((a) => /(^|[^\w])\.git[\/\\]|\.gitconfig\b|\.config[\/\\]git\b/.test(a))) {
    return 'inline code that names a .git directory or the git config is not allowed: use git commands';
  }
  const env = envReadReason(seg);
  if (env) return env;
  const w = seg.words;
  if (!w.length) return null;
  const cost = costCliReason(w, ctx.cwd);
  if (cost) return cost;
  const name = commandName(w[0]);
  // Kill by name matches other agents' processes in other worktrees and the shell itself
  // (`pkill -f vite` matched its own command line: exit 144, 3d_brain twice despite LESSONS).
  const kr = killReason(w, name);
  if (kr) return kr;
  if (name === 'git') {
    const g = parseGit(w);
    // Everyone: no per-command config (-c alias.x='!cmd', core.sshCommand, core.hooksPath) and no
    // config writes. Either turns git into a way around every other rule (aliases that push to
    // main or deploy, hooks that run on the next commit).
    if (g.globals.some((x) => x === '-c' || x === '--config-env' || x.startsWith('--config-env=') || x.startsWith('--exec-path'))) {
      return 'git -c / --config-env / --exec-path is not allowed: run plain git commands';
    }
    if (g.sub === 'config') {
      const ga = g.args.map((a) => a.toLowerCase());
      const readOnly = ga.some((a) => /^--(get|get-all|get-regexp|get-urlmatch|list)$/.test(a) || a === '-l');
      if (!readOnly) return 'git config writes are not allowed (read with --get or --list)';
    }
    if (g.sub === 'remote' && g.args.some((a) => /^--mirror/.test(a))) return 'a mirror remote is not allowed: a push to it overwrites every branch';
    if (g.sub === 'clone' && g.args.some((a) => a === '-c' || a === '--config' || /^--config=/.test(a) || /^-c./.test(a))) return 'git clone --config is not allowed: it is a git -c the guard cannot see';
    if (g.sub === 'push') {
      // Another repository's push through --git-dir / --work-tree is not this checkout's branch.
      if (g.globals.some((x) => /^--(git-dir|work-tree|namespace)(=|$)/.test(x))) return 'git --git-dir / --work-tree / --namespace is not allowed with push: cd into the repository and push a named branch';
      const dir = g.cPath ? path.resolve(ctx.cwd, g.cPath) : ctx.cwd;
      return checkPush(g.args, ctx.at(dir));
    }
  }
  if (role) {
    if (name === 'gh' && isGhMerge(w)) return 'subagents may not merge; merges go through rb merge-gate';
    const sub = rbSubcommand(w);
    if (sub && PRIVILEGED_RB.has(sub)) return `rb ${sub} is orchestrator-only; subagents may not run it`;
    if (sub === 'baseline' && w.some((x) => x === '--accept')) return 'rb baseline --accept is a human decision';
  }
  return null;
}

// ---------- shell decision ----------

// A shell variable or alias standing for rb, git or gh hides the real command from the permission
// rules, which match literal commands in unattended runs (eval cycle-queue-merge, 0.9.0: the
// orchestrator wrote `R="node tools/rockbuilt/rb.mjs"; $R ...`). Everyone, main session included.
const ALIAS_RE = /(?:^|[\s;&|(])(?:alias\s+[A-Za-z_][\w-]*|[A-Za-z_]\w*)=(["']?)(?:node\s+\S*rb\.mjs|git|gh)\b/;

function checkCommandString(src, role, ctx, depth = 0) {
  if (depth > 5 || typeof src !== 'string') return null;
  if (depth === 0) topCommand = src.trim();
  const isWrite = role && WRITE_ROLES.has(role);
  const isRead = role && READONLY_ROLES.has(role);
  // A push line that also sets git's environment some other way (set -a, sourcing a file, printf -v,
  // read, an indirect export) can redirect the push; the guard cannot follow those, so the line is
  // refused as a whole (0.11.1 review).
  if (depth === 0 && /\bgit\b[^\n;&|]*\bpush\b/.test(src)) {
    const unsafeGit = [...src.matchAll(/\bGIT_[A-Z0-9_]+/g)].some((m) => !/^GIT_(PAGER|TERMINAL_PROMPT|COLOR|TRACE\w*)$/.test(m[0]));
    if (unsafeGit || /\bset\s+(-[a-zA-Z]*a|-o\s+allexport)\b|(^|[;&|(]\s*)(source|\.)\s+\S|\bexport\s+["']?\$/.test(src)) return 'a push line may not change git\'s environment (GIT_* variables, set -a, source): push on its own line';
  }
  if (depth === 0 && ALIAS_RE.test(src)) return 'write every rb, git or gh command out in full, no shell variable or alias standing for it: unattended runs allow only commands that literally match the permission list';

  if (depth === 0 && role) {
    if (isWrite) {
      const m = src.match(GIT_WORD_RE);
      if (m) return `${m[2].toLowerCase()} is not allowed for ${role} (no git, no gh)`;
    }
    if (PRIVILEGED_RB_TEXT.test(src)) return 'privileged rb subcommands are orchestrator-only; subagents may not run them';
    if (isRead && ctx.contractCommand(src.trim())) {
      // A declared Verification/E2E command runs as written; still apply the everyone rules below.
      ctx = ctx.withContractWhole();
    }
  }

  let cur = ctx;
  for (const raw of splitCommands(src)) {
    const seg = parseSegment(raw);
    seg.text = raw.join(' ');
    if (commandName(seg.words[0]) === 'cd' && seg.words[1]) cur = cur.at(path.resolve(cur.cwd, seg.words[1]));
    const u = unwrap(seg.words);
    if (u.gitEnv) return `setting ${u.gitEnv} in front of a command is not allowed: it changes what git reads and runs`;
    {
      const n0 = commandName(u.words && u.words[0]);
      if (['export', 'declare', 'typeset', 'set', 'setenv'].includes(n0) && u.words.slice(1).some((x) => /^(-\w+\s*)?GIT_/.test(x) && !SAFE_GIT_ENV.test(x))) return `exporting a GIT_* variable is not allowed: it changes what git reads and runs`;
    }
    if (u.inner !== undefined) {
      if (isRead && !cur.contractWhole) return `${u.via} is not allowed for ${role} (read-only role)`;
      const r = checkCommandString(u.inner, role, cur, depth + 1);
      if (r) return r;
      continue;
    }
    if (raw.heredoc && u.words.length) {
      const hName = commandName(u.words[0]);
      if (POSIX_SHELLS.has(hName)) {
        const r = checkCommandString(raw.heredoc, role, cur, depth + 1);
        if (r) return r;
      } else if (INTERPRETERS.has(hName) && mentionsEnvFile(raw.heredoc)) {
        return 'reading .env files through an interpreter is not allowed';
      }
    }
    if (role) {
      const pre = orchestratorOnlyPrefix(u.words, cur.orchestratorOnly());
      if (pre) return orchestratorOnlyReason(pre);
    }
    // Token-level twin of the GIT_WORD_RE text check: quotes or escapes spliced into the word
    // (g''it, g\\it) survive the text regex but not the tokenizer (3d_brain T10, 2026-10-14).
    const gitWord = isWrite ? u.words.find((x) => ['git', 'gh'].includes(commandName(x))) : null;
    if (gitWord) return `${commandName(gitWord)} is not allowed for ${role} (no git, no gh)`;
    const inner = { words: u.words, redirects: seg.redirects, text: seg.text };
    let reason = everyoneSegmentReason(inner, role, cur);
    if (!reason && isWrite) reason = writeRoleSegmentReason(inner, role, cur);
    if (!reason && isRead && !cur.contractWhole) reason = readonlySegmentReason(seg, role, cur);
    if (reason) return reason;
  }
  // Text fallback (DESIGN 37), after the token check gave its plainer message. It runs also for a
  // declared Verification command run as written: the contract never lifts this rule.
  if (depth === 0 && role) {
    const named = mentionedPrefix(src, ctx.orchestratorOnly());
    if (named) return `${orchestratorOnlyReason(named)} (a line that names it may run only reads and checkers: cat, grep, sed -n, git log, eslint, tsc; no wrapper, no output to a file)`;
    const dyn = dynamicPrefix(src, ctx.orchestratorOnly());
    if (dyn) return `${orchestratorOnlyReason(dyn)} (a script or file name built from a variable or a substitution is refused while it is declared)`;
  }
  for (const sub of embeddedSubstitutions(src)) {
    const reason = checkCommandString(sub, role, cur, depth + 1);
    if (reason) return reason;
  }
  return null;
}

// ---------- write and read decisions ----------

function e2eWriterAllowed(p, cwd) {
  const rel = p.replace(/\\/g, '/');
  const base = (cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const r = base && rel.toLowerCase().startsWith(base.toLowerCase() + '/') ? rel.slice(base.length + 1) : rel;
  const segs = splitSegs(r);
  if (segs.includes('..')) return false;
  if (path.isAbsolute(r) && !(base && rel.toLowerCase().startsWith(base.toLowerCase()))) return false;
  return segs[0] === 'e2e' || (segs.length === 1 && /^playwright\.config\.[cm]?[jt]s$/.test(segs[0]));
}

// The blind auditor may write throwaway checks only under .rockbuilt/audit/ (DESIGN 4).
function auditScratch(p, cwd, sub = 'audit') {
  const rel = p.replace(/\\/g, '/');
  const base = (cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const r = base && rel.toLowerCase().startsWith(base.toLowerCase() + '/') ? rel.slice(base.length + 1) : rel;
  if (path.isAbsolute(r)) return false;
  const segs = splitSegs(r);
  if (segs.includes('..')) return false;
  if (!(segs[0] === '.rockbuilt' && segs[1] === sub && segs.length > 2)) return false;
  // Resolve symlinks: the real path must stay inside .rockbuilt/audit.
  try {
    const expected = path.join(realpathSync(cwd || '.'), '.rockbuilt', sub);
    if (!existsSync(expected)) return true; // not created yet: the lexical check above holds
    const realBase = realpathSync(expected);
    const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
    if (!same(realBase, expected)) return false; // .rockbuilt/audit itself is a symlink elsewhere
    let probe = path.resolve(cwd || '.', r);
    while (!existsSync(probe)) probe = path.dirname(probe);
    const real = realpathSync(probe);
    const r2 = process.platform === 'win32' ? real.toLowerCase() : real;
    const b2 = process.platform === 'win32' ? realBase.toLowerCase() : realBase;
    return r2 === b2 || r2.startsWith(b2 + path.sep);
  } catch {
    return true; // audit dir not created yet: the lexical check above already holds
  }
}

function checkWrite(n) {
  const { role, paths, cwd } = n;
  for (const p of paths || []) {
    const why = gitConfigPathReason(p, cwd);
    if (why) return `writing to ${why} is not allowed (it runs with your git credentials)`;
  }
  if (!role) return null;
  if (role === 'auditor') {
    return paths.every((p) => auditScratch(p, cwd) || ownReport(p, cwd, role)) ? null : 'rb-auditor may only write throwaway checks under .rockbuilt/audit/ and its report as .rockbuilt/reports/<task>-audit-<n>.md';
  }
  // PLAN-1.0 F1: reviewers and the planner write their full report to .rockbuilt/reports/ and
  // return a short summary; the orchestrator publishes from the file.
  if (REPORT_WRITERS.has(role) && n.name === 'Write') {
    return paths.every((p) => ownReport(p, cwd, role)) ? null : `${role} may only Write a new report .rockbuilt/reports/<task>-${REPORT_WORD[role]}-<n>.md`;
  }
  if (READONLY_ROLES.has(role) && !READONLY_EDITORS.has(role)) return `writing files is not allowed for ${role} (read-only role)`;
  // The verifier only patches existing files for a transient mutation probe; it never creates files.
  if (role === 'verifier' && n.name && !['Edit', 'MultiEdit', 'StrReplace'].includes(n.name)) return 'rb-verifier may only Edit an existing file for a transient mutation probe';
  for (const p of paths) {
    const prot = protectedPathReason(p, cwd);
    if (prot) return `subagents may not edit ${prot} (orchestrator-owned)`;
    if (role === 'e2e-writer' && !e2eWriterAllowed(p, cwd)) return 'rb-e2e-writer may only write under e2e/ (and playwright.config.*)';
  }
  return null;
}

function checkRead(n) {
  for (const p of n.paths) if (isEnvName(p)) return 'reading .env files is not allowed';
  // The auditor stays blind: plans, implementer and other reviewers' reports are not for it.
  if (n.role === 'auditor') {
    for (const p of n.paths) {
      const rel = String(p).replace(/\\/g, '/');
      if (/(^|\/)\.rockbuilt\/(plans|reports)\//i.test(rel) && !/-audit-\d+\.md$/i.test(rel)) return 'rb-auditor is blind: plans and other reports are not for it';
    }
  }
  return null;
}

// ---------- environment lookups (injectable) ----------

function runGit(dir, args) {
  try {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', timeout: 3000, windowsHide: true });
    if (r.status !== 0) return null;
    return r.stdout.trim();
  } catch {
    return null;
  }
}

// AGENTS.md (fallback CLAUDE.md) at the nearest ancestor, stopping at the repo root.
function contractText(dir) {
  let cur = path.resolve(dir);
  for (let k = 0; k < 40; k++) {
    for (const f of ['AGENTS.md', 'CLAUDE.md']) {
      try {
        return readFileSync(path.join(cur, f), 'utf8');
      } catch { /* try next */ }
    }
    if (existsSync(path.join(cur, '.git'))) return null;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
  return null;
}

export function sectionCommands(text, section) {
  if (typeof text !== 'string') return [];
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${section}\\s*$`, 'i').test(l.trim()));
  if (start === -1) return [];
  const out = [];
  let inFence = false;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^##\s/.test(l) && !inFence) break;
    if (/^\s*```/.test(l)) {
      if (inFence) break;
      inFence = true;
      continue;
    }
    if (inFence && l.trim() && !l.trim().startsWith('#')) out.push(l.trim());
  }
  return out;
}

export const realEnv = {
  currentBranch(dir) {
    const b = runGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (b && b !== 'HEAD') return b;
    return runGit(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  },
  // Only the session's project and its worktrees (same git common dir): a `git -C` or `cd` into
  // some other repository is not scanned, so its config never runs in this hook (rockbuilt #52).
  pushConfig(dir, remote) {
    const name = remote && /^[\w.-]+$/.test(remote) ? remote : 'origin';
    return { pushDefault: (runGit(dir, ['config', '--get', 'push.default']) || '').toLowerCase() || null, remotePush: runGit(dir, ['config', '--get-all', `remote.${name}.push`]) || null, mirror: (runGit(dir, ['config', '--get', `remote.${name}.mirror`]) || '').toLowerCase() === 'true' };
  },
  secretScan(dir, ref, projectDir) {
    if (!secretsLib) return null;
    const common = (d) => runGit(d, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const here = common(dir);
    const home = common(projectDir || dir);
    if (!here || !home || path.resolve(here).toLowerCase() !== path.resolve(home).toLowerCase()) return null;
    try { const r = secretsLib.scanBranch(dir, { ref }); return r ? r.findings : null; } catch { return null; }
  },
  defaultBranches(dir) {
    const m = (contractText(dir) || '').match(/^Default branch:\s*([^\s#]+)/m);
    if (m) return [m[1]];
    const ref = runGit(dir, ['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
    if (ref) return [ref.replace(/^refs\/remotes\/origin\//, '')];
    return ['main', 'master'];
  },
  // AGENTS.md `Orchestrator-only commands:` (DESIGN 37). No contract parser: none (tripwire).
  orchestratorOnly(dir) {
    if (!contractLib || typeof contractLib.parseAutonomy !== 'function') return [];
    return contractLib.parseAutonomy(contractText(dir) || '').orchestratorOnlyCommands || [];
  },
  // Commands declared in the contract that read-only roles may run verbatim.
  contractCommands(dir) {
    const text = contractText(dir);
    return [...sectionCommands(text, 'Verification'), ...sectionCommands(text, 'E2E')];
  },
};
export const realGitEnv = realEnv; // v0.2 name

const squash = (s) => String(s || '').trim().replace(/\s+/g, ' ');

function makeCtx(cwd, env) {
  const memo = new Map();
  const cached = (key, fn) => {
    if (!memo.has(key)) memo.set(key, fn());
    return memo.get(key);
  };
  const build = (dir, contractWhole) => ({
    cwd: dir,
    contractWhole,
    at: (d) => build(d, contractWhole),
    withContractWhole: () => build(dir, true),
    currentBranch: () => cached(`cur:${dir}`, () => env.currentBranch(dir)),
    defaultBranches: () => cached(`def:${dir}`, () => env.defaultBranches(dir) || ['main', 'master']),
    secretScan: (ref) => (typeof env.secretScan === 'function' ? env.secretScan(dir, ref, cwd) : null),
    pushConfig: (remote) => (typeof env.pushConfig === 'function' ? env.pushConfig(dir, remote) : null),
    projectFile: (rel) => {
      try {
        const abs = path.resolve(dir, rel);
        const root = realpathSync(cwd || '.');
        const real = realpathSync(abs);
        const inside = (a, b) => (process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() : a).startsWith((process.platform === 'win32' || process.platform === 'darwin' ? b.toLowerCase() : b) + path.sep);
        if (!inside(real, root)) return false;
        const relReal = path.relative(root, real).split(path.sep).join('/');
        return !HARNESS_PATHS.test(relReal) && statSync(real).isFile();
      } catch { return false; }
    },
    orchestratorOnly: () => cached(`only:${cwd}`, () => prefixWords(typeof env.orchestratorOnly === 'function' ? env.orchestratorOnly(cwd) : [])),
    contractCommand: (text) => {
      if (typeof env.contractCommands !== 'function') return false;
      const cmds = cached(`contract:${cwd}`, () => (env.contractCommands(cwd) || []).map(squash));
      return cmds.includes(squash(text));
    },
  });
  return build(cwd, false);
}

// ---------- entry points ----------

export function decide(input, env = realEnv, envVars = process.env) {
  if (!input || typeof input !== 'object') return { deny: false, reason: null };
  const n = normalize(input, envVars);
  let reason = null;
  if (n.kind === 'shell') reason = checkCommandString(n.command, n.role, makeCtx(n.cwd, env));
  else if (n.kind === 'write') reason = checkWrite(n);
  else if (n.kind === 'read') reason = checkRead(n);
  return reason ? { deny: true, reason, tool: n.tool, event: n.event } : { deny: false, reason: null, tool: n.tool, event: n.event };
}

// What the process prints and its exit code, per tool.
export function render(result) {
  const msg = `rockbuilt guard: ${result.reason}`;
  if (result.tool === 'cursor') {
    if (result.deny) {
      const out = result.event === 'beforeReadFile'
        ? { permission: 'deny', user_message: msg }
        : { permission: 'deny', user_message: msg, agent_message: msg };
      return { code: 2, stdout: `${JSON.stringify(out)}\n`, stderr: '' };
    }
    if (CURSOR_PERMISSION_EVENTS.has(result.event)) return { code: 0, stdout: '{"permission":"allow"}\n', stderr: '' };
    return { code: 0, stdout: '', stderr: '' };
  }
  if (result.deny) return { code: 2, stdout: '', stderr: `${msg}\n` };
  return { code: 0, stdout: '', stderr: '' };
}

function main() {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    process.exit(0);
  }
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    process.exit(0);
  }
  let out;
  try {
    out = render(decide(input));
  } catch {
    process.exit(0);
  }
  if (out.stdout) process.stdout.write(out.stdout);
  if (out.stderr) process.stderr.write(out.stderr);
  process.exitCode = out.code;
}

// Compare real paths: on macOS /var is /private/var, on Windows case and short names differ.
// A false negative here would make the script exit without doing anything.
const realOrSelf = (p) => { try { return realpathSync.native(p); } catch { return path.resolve(p); } };
const sameFile = (a, b) => { const x = realOrSelf(a); const y = realOrSelf(b); return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y; };
const isMain = Boolean(process.argv[1]) && sameFile(process.argv[1], fileURLToPath(import.meta.url));
if (isMain) main();
