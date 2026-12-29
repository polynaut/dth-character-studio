import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The whole material_utils.py under a stock Python, with a stub `hou` whose
// shelf tool records the progress file each time it runs. What no fake can say
// is how long the real steps take; this pins which steps are written, and when.

const PY = fileURLToPath(new URL('./material_utils.py', import.meta.url))

const python =
  ['python3', 'python', 'py'].find((candidate) => {
    const probe = spawnSync(candidate, ['-c', 'import sys; print(sys.version_info[0])'], {
      encoding: 'utf8',
    })
    return probe.status === 0 && probe.stdout.trim() === '3'
  }) ?? ''
if (!python && !process.env.CI) {
  console.warn('[refresh-progress] no python3 on PATH — the refresh progress was NOT tested')
}

const HOU_STUB = `
import os
from unittest.mock import MagicMock

# Everything the refresh does not touch (folder types, parm templates).
def __getattr__(name): return MagicMock()

TOOL_SCRIPT = """
import os
with open(os.environ["PROGRESS"]) as r, open(os.environ["SEEN"], "a") as w:
    print(r.read(), file=w)
if hou.hipFile.path == "bad.hip":
    raise RuntimeError("boom")
"""

class _Tool:
    def label(self): return "Refresh Assets"
    def name(self): return "daztohue_refresh"
    def script(self): return TOOL_SCRIPT

class shelves:
    @staticmethod
    def tools(): return {"t": _Tool()} if os.environ["TOOL"] else {}
    @staticmethod
    def shelves(): return {}

class hipFile:
    path = ""
    @classmethod
    def load(cls, path, *args, **kwargs): cls.path = path
    @staticmethod
    def hasUnsavedChanges(): return False

class LoadWarning(Exception): pass
`

function run(hips: Array<string>, { tool = true, progress = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dth-refresh-'))
  const at = (name: string) => join(dir, name)
  writeFileSync(at('hou.py'), HOU_STUB)
  writeFileSync(at('seen.txt'), '')
  writeFileSync(
    at('request.json'),
    JSON.stringify({
      op: 'refresh',
      dryRun: true,
      targets: hips.map((hipPath) => ({ hipPath })),
      ...(progress ? { progressPath: at('progress.json') } : {}),
    }),
  )
  if (!progress) writeFileSync(at('progress.json'), 'untouched')
  execFileSync(python, [PY, at('request.json'), at('report.json')], {
    env: {
      ...process.env,
      PYTHONPATH: dirname(at('hou.py')),
      PYTHONDONTWRITEBYTECODE: '1',
      PROGRESS: at('progress.json'),
      SEEN: at('seen.txt'),
      TOOL: tool ? '1' : '',
    },
  })
  const read = (name: string) => readFileSync(at(name), 'utf8')
  return {
    seen: read('seen.txt').trim().split('\n'),
    last: read('progress.json'),
    ok: (JSON.parse(read('report.json')).refresh as Array<{ ok: boolean }>).map((r) => r.ok),
  }
}

describe.skipIf(!python && !process.env.CI)('op_refresh progress', () => {
  it('counts hython being up, then each project opened and done, failures included', () => {
    const { seen, last, ok } = run(['a.hip', 'bad.hip', 'c.hip'])
    expect(ok).toEqual([true, false, true])
    expect(seen.map((line) => JSON.parse(line))).toEqual([
      { step: 2, steps: 7 },
      { step: 4, steps: 7 },
      { step: 6, steps: 7 },
    ])
    expect(JSON.parse(last)).toEqual({ step: 7, steps: 7 })
  })

  it('still reaches the end when the shelf tool is missing', () => {
    const { last, ok } = run(['a.hip', 'b.hip'], { tool: false })
    expect(ok).toEqual([false, false])
    expect(JSON.parse(last)).toEqual({ step: 5, steps: 5 })
  })

  it('writes nothing when no progress was asked for', () => {
    expect(run(['a.hip'], { progress: false }).last).toBe('untouched')
  })
})
