#!/usr/bin/env node
/**
 * Session start (Codex, Cursor): put the two documents that apply to EVERY task
 * into context — `.ai/philosophy.md`, then `.ai/working-rules.md`.
 *
 * `.ai/*` is read-on-demand, and "on demand" means the agent decides, which is
 * exactly the failure these rules exist to fix. The text is read from the docs
 * at run time, so editing the docs is the only place to change a rule.
 *
 * Claude Code does not run this: `CLAUDE.md` imports the same two files, which
 * is not subject to the 10,000-character cap on hook output. The hook was: its
 * payload had grown to 15 KB, and a session received a 2 KB preview of it
 * (measured 2026-12-31). `hooks.test.mjs` pins the size for that reason.
 */
import { readFileSync } from 'node:fs'

import { addContext, readEvent } from './harness.mjs'

const { agent } = readEvent()

const read = (rel) => {
  try {
    return readFileSync(new URL(rel, import.meta.url), 'utf8').trimEnd()
  } catch {
    return '' // doc moved or renamed — never break a session over it
  }
}

const text = [read('../../.ai/philosophy.md'), read('../../.ai/working-rules.md')]
  .filter(Boolean)
  .join('\n\n')

if (text) addContext(agent, 'SessionStart', text)
