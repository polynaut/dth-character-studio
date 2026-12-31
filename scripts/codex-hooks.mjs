#!/usr/bin/env node
// Codex skips a repo's hooks until they are trusted on this machine, and again
// whenever their entry in `.codex/hooks.json` changes.
//
//   node scripts/codex-hooks.mjs           trust this repo's hooks (pnpm setup:agents)
//   node scripts/codex-hooks.mjs --check   only say so when they are not (postinstall)
//
// The install deliberately does NOT trust anything. This repo is public: trust
// is written to the user's own Codex profile and outlives the checkout, so
// installing a stranger's branch must not grant it. Somebody has to ask for it.
//
// It talks to Codex's own app-server, which knows its config file and the hash.
// Neither mode ever fails an install.

import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const samePath = (a, b) =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b

/** This checkout's own hooks: from its `.codex/hooks.json`, starting a script in `.agents/hooks/`. */
async function ownHooks(request, root) {
  const file = resolve(root, '.codex', 'hooks.json')
  const { data } = await request('hooks/list', { cwds: [resolve(root)] })
  return data
    .flatMap((entry) => entry.hooks)
    .filter(
      (h) =>
        h.source === 'project' &&
        samePath(resolve(h.sourcePath), file) &&
        h.command?.includes('/.agents/hooks/'),
    )
}

const open = (hooks) => hooks.filter((h) => h.trustStatus !== 'trusted')

/** @returns {Promise<string>} a hint, or '' when there is nothing to do */
export async function checkHooks(request, root = ROOT) {
  const hooks = await ownHooks(request, root)
  if (hooks.length && !open(hooks).length) return ''
  return 'Codex skips the hooks of this repo until you trust them. If you use Codex here, run: pnpm setup:agents'
}

/** @returns {Promise<string>} what was done */
export async function trustHooks(request, root = ROOT) {
  const hooks = await ownHooks(request, root)
  if (!hooks.length)
    return 'Codex does not load the hooks of this folder yet. Open Codex here once, trust the folder, then run this again.'
  const pending = open(hooks)
  if (!pending.length) return `Codex already trusts all ${hooks.length} hooks of this repo.`
  await request('config/batchWrite', {
    edits: [
      {
        keyPath: 'hooks.state',
        mergeStrategy: 'upsert',
        value: Object.fromEntries(pending.map((h) => [h.key, { trusted_hash: h.currentHash }])),
      },
    ],
    reloadUserConfig: true,
  })
  const left = open(await ownHooks(request, root)).length
  if (left) throw new Error(`${left} hooks are still not trusted`)
  return `Codex now trusts these hooks:\n${pending.map((h) => `  ${h.eventName}: ${h.command}`).join('\n')}`
}

/** Runs `work(request)` against a `codex app-server`. */
async function withCodex(work, timeoutMs) {
  // Through a shell: on Windows `codex` is a .cmd.
  const child = spawn('codex app-server', {
    shell: true,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const waiting = new Map()
  let id = 0
  let rest = ''
  let timer
  const ended = new Promise((_, fail) => {
    child.on('error', fail)
    child.on('close', () => fail(new Error('Codex is not installed, or too old')))
    timer = setTimeout(() => fail(new Error('Codex did not answer in time')), timeoutMs)
  })
  child.stdin.on('error', () => {})
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n')
    rest = lines.pop()
    for (const line of lines) {
      let message
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      const call = waiting.get(message.id)
      if (!call || message.method) continue
      waiting.delete(message.id)
      if (message.error) call.fail(new Error(message.error.message))
      else call.done(message.result)
    }
  })
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`)
  const request = (method, params) =>
    new Promise((done, fail) => {
      waiting.set(++id, { done, fail })
      send({ id, method, params })
    })
  const talk = async () => {
    await request('initialize', { clientInfo: { name: 'repo-setup', version: '1' } })
    send({ method: 'initialized' })
    return work(request)
  }
  try {
    return await Promise.race([talk(), ended])
  } finally {
    clearTimeout(timer)
    ended.catch(() => {})
    // End of input stops the server; a kill would only reach the shell around it.
    child.stdin.end()
    child.stdout.destroy()
    child.unref()
  }
}

const isMain = process.argv[1] && samePath(resolve(process.argv[1]), fileURLToPath(import.meta.url))
if (isMain && process.argv.includes('--check')) {
  // No Codex, an old one, a slow one: not this install's business.
  if (!process.env.CI) {
    const hint = await withCodex(checkHooks, 8000).catch(() => '')
    if (hint) console.log(hint)
  }
} else if (isMain) {
  try {
    console.log(await withCodex(trustHooks, 20000))
  } catch (error) {
    console.error(`Hooks not trusted: ${error.message}. You can still do it by hand: enter /hooks in the Codex CLI.`)
    process.exitCode = 1
  }
}
