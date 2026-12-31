#!/usr/bin/env node
/**
 * End-to-end test for the hooks in this folder, in the payload shape of every
 * agent they serve. Run it directly:
 *
 *   node .agents/hooks/hooks.test.mjs
 *
 * Not a vitest spec on purpose — the hooks are outside every workspace package
 * (they run as bare node from the repo root, before any package is built), so a
 * plain script is the thing a fresh clone can run with no install.
 *
 * Payloads are built with `JSON.stringify` and handed to the child on STDIN.
 * That is load-bearing: two earlier attempts at this test passed the JSON
 * through shell quoting and `node -e`, which ate the backslashes and reported a
 * WORKING hook as broken, then a BROKEN one as working. Never build a payload
 * on a command line.
 *
 * Pair it with `node .agents/hooks/inject-gotchas.mjs --audit`, which checks the
 * other failure mode: a doc edit that moves the text an anchor points at.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { MAX_CONTEXT } from './harness.mjs'

const HOOK = fileURLToPath(new URL('./inject-gotchas.mjs', import.meta.url))

/* Markers are per session id in a shared tmp dir, and Windows compares those
   paths case-insensitively — so a rerun with ids differing only in case reads
   as already-seen. Start from a clean slate. */
rmSync(join(tmpdir(), 'dth-hook-seen'), { recursive: true, force: true })

const run = (payload) => {
  const out = execFileSync('node', [HOOK, '--agent', 'claude'], { input: JSON.stringify(payload), encoding: 'utf8' })
  return out.trim() ? JSON.parse(out).hookSpecificOutput.additionalContext : null
}

let pass = 0
let fail = 0
const check = (name, got, want) => {
  const ok = want === 'fires' ? got !== null : got === null
  ok ? pass++ : fail++
  const head = got?.split('\n').find((l) => l.trim().startsWith('- '))?.slice(0, 56) ?? ''
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name.padEnd(46)} ${got ? 'fired ' : 'silent'} ${head}`)
}
const edit = (file_path, session_id) => run({ tool_name: 'Edit', tool_input: { file_path }, session_id })
const bash = (command, session_id) => run({ tool_name: 'Bash', tool_input: { command }, session_id })

/* Windows backslash paths MUST fire — this environment passes no other kind,
   and a `path` regex written only for forward slashes silently matches none of
   them. That bug shipped in the first cut of this hook. */
check('windows abs path', edit('D:\\dth\\packages\\rom\\src\\types.ts', 'w1'), 'fires')
check('posix path', edit('packages/rom/src/types.ts', 'w2'), 'fires')
check('windows rust path', edit('D:\\dth\\apps\\desktop\\src\\windows.rs', 'w3'), 'fires')
check('windows route path', edit('D:\\dth\\apps\\web\\src\\routes\\settings.tsx', 'w4'), 'fires')

check('git push', bash('git push origin HEAD', 'c1'), 'fires')
check('git push again (dedupe)', bash('git push origin HEAD', 'c1'), 'silent')
check('git push WITH token (unless)', bash('AUTH=$(printf x-access-token:x); git push https://x HEAD:b', 'c2'), 'silent')
check('smoke without SMOKE_PORT', bash('pnpm --filter @dth/web smoke', 'c3'), 'fires')
check('smoke WITH SMOKE_PORT (unless)', bash('SMOKE_PORT=4399 pnpm smoke', 'c4'), 'silent')
check('cargo update', bash('cargo update -p brotli', 'c5'), 'fires')
check('full-suite test mid-session', bash('pnpm -r test', 'c6'), 'fires')
check('full-suite typecheck mid-session', bash('pnpm -r typecheck', 'c7'), 'fires')
check('scoped per-package test', bash('pnpm --filter @dth/rom test daz-csv', 'c8'), 'silent')

check('harmless ls', bash('ls -la', 'n1'), 'silent')
check('quoted "git push" in a grep', bash('rg "git push" docs/', 'n2'), 'silent')
check('unrelated file', edit('D:\\dth\\README.md', 'n3'), 'silent')
check('PowerShell trigger under Bash', bash('Get-Content foo.ts', 'n4'), 'silent')
check(
  'PowerShell trigger under PowerShell',
  run({ tool_name: 'PowerShell', tool_input: { command: 'Get-Content foo.ts' }, session_id: 'n5' }),
  'fires',
)

/* The payload must be the REAL doc bullet, must point at its source, and must
   say that silence proves nothing — a table that reads as exhaustive teaches
   the next session that no warning means nothing to know. */
const sample = bash('cargo update', 'x1')

/* Firing is not delivering. Every check above asks only whether SOMETHING was
   injected, and that is how three triggers shipped injecting 1400 characters of
   real doc text that did not contain the fact they fired for: their anchors sat
   in prose under a `##`, the extraction ran the whole 8 KB section, and the
   truncation cut the fact off. So assert on the CONTENT, not the pulse.
   `--audit` now fails on the same thing across the whole table. */
const contains = (name, got, want) => {
  const ok = (got ?? '').includes(want)
  ok ? pass++ : fail++
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name.padEnd(46)} ${ok ? '' : `missing: ${want}`}`)
}
contains('extracts real doc text', sample, 'alloc-no-stdlib')
contains('carries the coverage caveat', sample, 'SILENCE IS NOT EVIDENCE')
contains('points at the source doc', sample, '.ai/gotchas-desktop.md')

/* Heading-anchored facts: the ones the section walk can overshoot. */
contains('heading-anchored fact survives the cut', edit('D:\\dth\\apps\\desktop\\src\\windows.rs', 'x2'), 'native title')
/* Re-anchored away from the doc's line wrap (it used to span the break) — assert
   the bullet still arrives, not merely that the shorter phrase resolves. */
contains(
  'wrap-independent anchor still delivers',
  edit('D:\\dth\\apps\\desktop\\src\\unreal_install.rs', 'x2b'),
  'no 5.8 key',
)
contains('…and the one 5 KB into its section', edit('D:\\dth\\apps\\desktop\\src\\daz.rs', 'x3'), 'launch_daz_studio')
contains('…and the frame-math invariant', edit('D:\\dth\\packages\\rom\\src\\frames.ts', 'x4'), 'Frame numbers are never stored')

/* Both literal `note` copies became anchors — assert the text is the doc's. */
contains('smoke note comes from testing.md', bash('pnpm smoke', 'x5'), 'reuseExistingServer')
contains('…and points there', bash('pnpm smoke', 'x6'), '.ai/testing.md')
contains('schema ritual comes from AGENTS.md', edit('packages/rom/src/types.ts', 'x7'), 'CHARACTER_SCHEMA_VERSION')

contains('skill edit names the sync', edit('D:\\dth\\.agents\\skills\\grill\\SKILL.md', 'x7b'), 'pnpm sync:agents')

/* `main` as a whole ref, not as a substring of a branch name. */
check('push to a branch merely NAMED …main…', bash('git push origin HEAD:fix/main-menu', 'x8'), 'fires') // token-push
const mainish = bash('git push origin HEAD:fix/main-menu', 'x9')
const realMain = bash('git push origin main', 'xa')
for (const [n, v] of [
  ['…does not fire the PR-only rule', !(mainish ?? '').includes('PR-only')],
  ['…while a real push to main does', (realMain ?? '').includes('PR-only')],
]) {
  v ? pass++ : fail++
  console.log(`${v ? 'ok  ' : 'FAIL'}  ${n}`)
}

/* ---- the other agents --------------------------------------------------------
 * Same hooks, other payloads. The shapes below are the documented ones (sources
 * in `.ai/agents.md`). A renamed tool or field is invisible at run time: the
 * hook just stays silent, which looks exactly like "nothing matched". */
const hook = (name, agent, payload, prefix = '') => {
  const file = fileURLToPath(new URL(`./${name}.mjs`, import.meta.url))
  const r = spawnSync('node', [file, '--agent', agent], {
    input: prefix + JSON.stringify(payload),
    encoding: 'utf8',
  })
  return { ...r, json: r.stdout.trim() ? JSON.parse(r.stdout) : null }
}
const ok = (name, condition) => {
  condition ? pass++ : fail++
  console.log(`${condition ? 'ok  ' : 'FAIL'}  ${name}`)
}
const nested = (r) => r.json?.hookSpecificOutput?.additionalContext ?? ''
const flat = (r) => r.json?.additional_context ?? ''

const patch = (...files) =>
  `*** Begin Patch\n${files.map((f) => `*** Update File: ${f}\n@@\n-a\n+b\n`).join('')}*** End Patch\n`
const codexEdit = (session_id, ...files) =>
  hook('inject-gotchas', 'codex', { session_id, tool_name: 'apply_patch', tool_input: { command: patch(...files) } })

ok('codex: shell command', nested(hook('inject-gotchas', 'codex', { session_id: 'k1', tool_name: 'Bash', tool_input: { command: 'cargo update' } })).includes('alloc-no-stdlib'))
ok('codex: patch path', nested(codexEdit('k2', 'packages/rom/src/types.ts')).includes('CHARACTER_SCHEMA_VERSION'))
ok('codex: second file of a patch', nested(codexEdit('k3', 'README.md', 'packages/rom/src/types.ts')).includes('CHARACTER_SCHEMA_VERSION'))
ok('codex: patch TEXT is not a command', codexEdit('k4', 'docs/git push.md').json === null)

const cursor = { cursor_version: '3.35.19', workspace_roots: ['/x'] }
const cursorShell = { ...cursor, conversation_id: 'u1', tool_name: 'Shell', tool_input: { command: 'cargo update' } }
ok('cursor: shell command, flat answer', flat(hook('inject-gotchas', 'cursor', cursorShell)).includes('alloc-no-stdlib'))
ok('answers are plain ASCII', /^[\x00-\x7f]*$/.test(hook('inject-agent-context', 'cursor', {}).stdout))
ok('cursor: once per conversation', hook('inject-gotchas', 'cursor', cursorShell).json === null)
ok('cursor: edit', flat(hook('inject-gotchas', 'cursor', { ...cursor, conversation_id: 'u2', tool_name: 'Write', tool_input: { file_path: 'D:\\dth\\packages\\rom\\src\\types.ts' } })).includes('CHARACTER_SCHEMA_VERSION'))
ok('cursor: BOM in front of the payload', flat(hook('inject-gotchas', 'cursor', { ...cursorShell, conversation_id: 'u3' }, '\uFEFF')).includes('alloc-no-stdlib'))
ok('cursor running the Claude wiring stays silent', hook('inject-gotchas', 'claude', { ...cursorShell, conversation_id: 'u4' }).json === null)

const noAgent = spawnSync('node', [HOOK], { input: '{}', encoding: 'utf8' })
ok('missing --agent complains but never blocks', noAgent.status === 1 && noAgent.stderr.includes('--agent'))

/* Above MAX_CONTEXT Claude Code truncates and Cursor drops everything, so the
   size is part of the contract. The start text sits close to it on purpose. */
for (const agent of ['codex', 'cursor']) {
  const r = hook('inject-agent-context', agent, {})
  const text = agent === 'cursor' ? flat(r) : nested(r)
  ok(`${agent}: start text is complete`, text.includes('Epistemic Honesty') && text.includes('`gh pr list` BEFORE'))
  ok(`${agent}: start text fits (${text.length} of ${MAX_CONTEXT})`, text.length <= MAX_CONTEXT)
}
const many = [
  'packages/rom/src/types.ts', 'packages/rom/src/frames.ts', 'packages/rom/src/dsa.ts', 'packages/rom/src/generate.ts',
  'apps/desktop/src/daz.rs', 'apps/desktop/src/windows.rs', 'apps/desktop/src/unreal_install.rs', 'apps/web/src/routes/settings.tsx',
]
const big = nested(codexEdit('k5', ...many))
ok(`many facts at once still fit (${big.length})`, big.length <= MAX_CONTEXT && big.includes('SILENCE IS NOT EVIDENCE'))
ok('…and the ones cut are named', big.includes('more facts apply'))

/* The push check, in a scratch repo so the result does not depend on the branch
   this happens to run on. */
const repo = mkdtempSync(join(tmpdir(), 'dth-hook-repo-'))
const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args])
git('init', '-q', '-b', 'main')
git('commit', '-q', '--allow-empty', '-m', 'x')
git('switch', '-q', '-c', 'feature/x')
const shellTool = { claude: 'Bash', codex: 'Bash', cursor: 'Shell' }
const upstream = (agent, command) =>
  hook('check-branch-upstream', agent, { ...(agent === 'cursor' ? cursor : {}), cwd: repo, tool_name: shellTool[agent], tool_input: { command } })
for (const agent of ['claude', 'codex']) {
  const r = upstream(agent, 'git push origin HEAD')
  ok(`${agent}: untracked push fails`, r.status === 2 && r.stderr.includes('NO upstream tracking'))
  ok(`${agent}: new branch is only a note`, nested(upstream(agent, 'git switch -c feature/x')).includes('no upstream tracking yet'))
}
const pushed = upstream('cursor', 'git push origin HEAD')
ok('cursor: untracked push is reported as context', pushed.status === 0 && flat(pushed).includes('NO upstream tracking'))
ok('other commands cost nothing', upstream('claude', 'git status').json === null)
rmSync(repo, { recursive: true, force: true })

console.log(`\n${pass} passed, ${fail} failed`)
process.exitCode = fail ? 1 : 0
