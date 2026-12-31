// node --test scripts/codex-hooks.test.mjs
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import { checkHooks, trustHooks } from './codex-hooks.mjs'

const root = resolve('repo')
const hook = (key, extra = {}) => ({
  key,
  eventName: 'preToolUse',
  source: 'project',
  sourcePath: join(root, '.codex', 'hooks.json'),
  command: 'node "x/.agents/hooks/a.mjs"',
  currentHash: `h-${key}`,
  trustStatus: 'untrusted',
  ...extra,
})

/** A Codex that keeps trust like the real one; `deaf` accepts the write and changes nothing. */
function codex(hooks, deaf = false) {
  const writes = []
  const request = async (method, params) => {
    if (method === 'hooks/list') return { data: [{ cwd: root, hooks }] }
    writes.push(params.edits[0])
    for (const h of deaf ? [] : hooks)
      if (params.edits[0].value[h.key]?.trusted_hash === h.currentHash) h.trustStatus = 'trusted'
    return {}
  }
  return { writes, request }
}

test("trusts new and changed hooks of this repo, nobody else's", async () => {
  const c = codex([
    hook('new'),
    hook('changed', { trustStatus: 'modified' }),
    hook('done', { trustStatus: 'trusted' }),
    hook('user', { source: 'user' }),
    hook('elsewhere', { sourcePath: join(resolve('other'), '.codex', 'hooks.json') }),
    hook('foreign', { command: 'node x.mjs' }),
  ])
  await trustHooks(c.request, root)
  assert.equal(c.writes[0].mergeStrategy, 'upsert')
  assert.deepEqual(c.writes[0].value, {
    new: { trusted_hash: 'h-new' },
    changed: { trusted_hash: 'h-changed' },
  })
})

test('the check never writes, and speaks only when something is open', async () => {
  const c = codex([hook('changed', { trustStatus: 'modified' })])
  assert.match(await checkHooks(c.request, root), /pnpm setup:agents/)
  assert.equal(await checkHooks(codex([hook('done', { trustStatus: 'trusted' })]).request, root), '')
  assert.equal(c.writes.length, 0)
})

test('an untrusted folder is named, a write without effect is an error', async () => {
  assert.match(await trustHooks(codex([]).request, root), /trust the folder/)
  await assert.rejects(trustHooks(codex([hook('new')], true).request, root), /still not trusted/)
})
