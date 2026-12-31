/**
 * The ONE place that knows how the coding agents differ. Every hook in this
 * folder reads its event and writes its answer through here, so a hook states
 * WHAT it wants to say and never which product it is talking to.
 *
 * The wiring lives in `.claude/settings.json`, `.codex/hooks.json` and
 * `.cursor/hooks.json`; each passes `--agent <name>`. The differences this
 * module absorbs (sources and dates: `.ai/agents.md`):
 *
 *  - tool names: `Bash`/`PowerShell`/`Edit`/`Write` (Claude Code), `Bash`/
 *    `apply_patch` (Codex, for every shell and every edit), `Shell`/`Write`
 *    (Cursor);
 *  - an edit's path: a field, except in Codex, where the paths are header lines
 *    inside the patch text and one call can touch several files;
 *  - the answer: `hookSpecificOutput.additionalContext`, or Cursor's flat
 *    `additional_context`;
 *  - how a finished tool call is reported as failed: exit 2 + stderr, except in
 *    Cursor, which only offers context there.
 */
import { existsSync, readFileSync } from 'node:fs'

/** Claude Code cuts a hook's context at 10,000 characters and keeps a preview;
 *  Cursor DROPS the whole text above it. Codex spills above ~2,500 tokens unless
 *  the handler raises `additionalContextLimit`, which `.codex/hooks.json` does. */
export const MAX_CONTEXT = 10_000

const AGENTS = ['claude', 'codex', 'cursor']
const SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'Shell'])
const EDIT_TOOLS = new Set(['Edit', 'Write', 'apply_patch'])

function agentName() {
  const name = process.argv[process.argv.indexOf('--agent') + 1]
  if (!process.argv.includes('--agent') || !AGENTS.includes(name)) {
    process.stderr.write(`hook needs --agent ${AGENTS.join('|')}\n`)
    process.exit(1) // never 2: a wiring mistake must not block a tool call
  }
  return name
}

function stdinJson() {
  try {
    // Cursor on Windows pipes the payload through PowerShell, which may add a BOM.
    return JSON.parse(readFileSync(0, 'utf8').replace(/^\uFEFF/, '')) ?? {}
  } catch {
    return {}
  }
}

/** The files a Codex `apply_patch` call touches, from the patch's own headers. */
function patchPaths(patch) {
  return [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+?)\s*$/gm)].map(
    (m) => m[1],
  )
}

/**
 * @returns {{ agent: string, kind: 'shell' | 'edit' | 'other', shell: string,
 *   command: string, paths: string[], session: string, cwd: string }}
 */
export function readEvent() {
  const agent = agentName()
  const payload = stdinJson()

  // Cursor also runs `.claude/settings.json` by default (its third-party import
  // setting), next to its own `.cursor/hooks.json`. Its own wiring answers in
  // its own format, so the Claude copy stays silent there.
  if (agent === 'claude' && payload.cursor_version) process.exit(0)

  const tool = String(payload.tool_name ?? '')
  const input = payload.tool_input ?? {}
  const text = String(input.command ?? '')
  const kind = SHELL_TOOLS.has(tool) ? 'shell' : EDIT_TOOLS.has(tool) ? 'edit' : 'other'

  let paths = []
  if (kind === 'edit') {
    const field = input.file_path ?? input.path
    paths = field ? [String(field)] : patchPaths(text)
  }

  const cwd = [input.workdir, input.working_directory, input.cwd, payload.cwd].find(
    (dir) => typeof dir === 'string' && dir && existsSync(dir),
  )

  return {
    agent,
    kind,
    // Only Claude Code names the shell. Codex and Cursor report one tool for
    // all of them, and both default to PowerShell on Windows.
    shell: agent === 'claude' ? tool : process.platform === 'win32' ? 'PowerShell' : 'Bash',
    command: kind === 'shell' ? text : '',
    // Windows paths arrive with backslashes; patterns are written against `/`.
    paths: paths.map((p) => p.replace(/\\/g, '/')),
    session: String(payload.session_id ?? payload.conversation_id ?? '').replace(/[^\w-]/g, ''),
    cwd: cwd ?? process.cwd(),
  }
}

/** Put `text` in front of the model without blocking anything, and exit. */
export function addContext(agent, hookEventName, text) {
  const answer =
    agent === 'cursor'
      ? { additional_context: text }
      : { hookSpecificOutput: { hookEventName, additionalContext: text } }
  // ASCII only: Cursor on Windows runs hooks through PowerShell, whose console
  // codepage would turn every em dash in the docs into garbage.
  const json = JSON.stringify(answer).replace(
    /[\u007f-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
  process.stdout.write(`${json}\n`)
  process.exit(0)
}

/** Report a tool call that already ran as failed, and exit. */
export function failToolCall(agent, text) {
  if (agent === 'cursor') addContext(agent, 'PostToolUse', `FAILED CHECK — fix this now:\n${text}`)
  process.stderr.write(text)
  process.exit(2)
}
