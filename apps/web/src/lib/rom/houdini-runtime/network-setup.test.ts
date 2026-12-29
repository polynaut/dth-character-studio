import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// What 456.py sets up on a network before each export: it presses "Update
// Reference Skeleton Parameters" and ticks the Dicktator pose animation. The
// real functions are lifted out of the file and run under a stock interpreter
// against fake nodes, as in export-sets.test.ts: 456.py needs `hou` to import.
// What this cannot show is the HDA's half (that the call refreshes the copy).

const RUNTIME_456 = new URL('./456.py', import.meta.url)

/** One top-level `def` and its body, verbatim. */
function pyFunction(source: string, name: string): string {
  const start = source.indexOf(`\ndef ${name}(`)
  if (start < 0) throw new Error(`456.py no longer defines ${name}`)
  const lines = source.slice(start + 1).split('\n')
  const end = lines.findIndex((line, i) => i > 0 && /^\S/.test(line))
  return lines.slice(0, end < 0 ? undefined : end).join('\n')
}

const python =
  ['python3', 'python', 'py'].find((candidate) => {
    const probe = spawnSync(candidate, ['-c', 'import sys; print(sys.version_info[0])'], {
      encoding: 'utf8',
    })
    return probe.status === 0 && probe.stdout.trim() === '3'
  }) ?? ''

const DRIVER = `import json, sys

case = json.loads(sys.argv[2])
calls = []


class Named(object):
    def __init__(self, name, value=""):
        self._name, self._value = name, value

    def name(self):
        return self._name

    def evalAsString(self):
        return self._value

    def set(self, value):
        self._value = "on" if value else "off"


class Module(object):
    def do_update_skeleton_reference_parms(self, kwargs):
        if case.get("fails"):
            raise RuntimeError("boom")
        calls.append([kwargs["node"].path(), hou.current.path()])


class Node(object):
    def __init__(self, path, kind, inputs=(), parms=None):
        self._path, self._kind, self._inputs = path, kind, inputs
        self._parms = dict((k, Named(k, v)) for k, v in (parms or {}).items())

    def path(self):
        return self._path

    def type(self):
        return Named(self._kind)

    def inputs(self):
        return self._inputs

    def parms(self):
        return list(self._parms.values())

    def parm(self, name):
        return self._parms.get(name)

    def hdaModule(self):
        return Module()


class Hou(object):
    current = None

    def setPwd(self, node):
        self.current = node


hou = Hou()
with open(sys.argv[1], "r", encoding="utf-8") as handle:
    exec(handle.read(), globals())

source = Node("/import", "daztohueimport")
if case.get("parms") is not None:
    source = Node("/pose", "mrpdean::daztohueposeasset::1.0", [source], case["parms"])
export = Node("/export", "daztohueexport", [Node("/between", "null", [source])], {
    "export_gen_pose_asset_animation": case.get("toggle", "off"),
})
ticked = enable_dicktator_pose_animation(export) is not None
problem = update_reference_skeleton(export)
print(json.dumps({
    "calls": calls,
    "problem": problem,
    "ticked": ticked,
    "toggle": export.parm("export_gen_pose_asset_animation").evalAsString(),
}))
`

function update(network: {
  parms?: Record<string, string>
  toggle?: 'on' | 'off'
  fails?: boolean
}): {
  calls: Array<[string, string]>
  problem: string
  ticked: boolean
  toggle: string
} {
  const dir = mkdtempSync(join(tmpdir(), 'dth-reference-skeleton-'))
  const source = readFileSync(RUNTIME_456, 'utf8')
  const rulePath = join(dir, 'rule.py')
  const driverPath = join(dir, 'drive.py')
  writeFileSync(
    rulePath,
    [
      'upstream_node',
      'has_reference_skeleton',
      'update_reference_skeleton',
      'is_dicktator_network',
      'enable_dicktator_pose_animation',
    ]
      .map((name) => pyFunction(source, name))
      .join('\n\n'),
    'utf8',
  )
  writeFileSync(driverPath, DRIVER, 'utf8')
  const out = execFileSync(python, [driverPath, rulePath, JSON.stringify(network)], {
    encoding: 'utf8',
  })
  return JSON.parse(out.trim().split('\n').at(-1) ?? '') as ReturnType<typeof update>
}

// CI must not skip quietly (see export-sets.test.ts).
if (process.env.CI) {
  it('CI has a python3 to run 456.py under', () => {
    expect(python).not.toBe('')
  })
}

const maybe = python ? describe : describe.skip

maybe('the reference skeleton is refreshed before an export', () => {
  it('updates the PoseAsset node wired into the export, with it as the current node', () => {
    const { calls, problem } = update({ parms: { pose_asset_gen_file54: '$HIP/ref.fbx' } })
    expect(calls).toEqual([['/pose', '/pose']])
    expect(problem).toBe('')
  })

  it('counts an FBM reference as well', () => {
    expect(update({ parms: { pose_asset_fbm_file1: 'D:/ref.fbx' } }).calls).toHaveLength(1)
  })

  it('leaves a character without a reference skeleton alone', () => {
    expect(update({ parms: { pose_asset_gen_file1: '', other: 'x' } })).toMatchObject({
      calls: [],
      problem: '',
    })
    expect(update({})).toMatchObject({ calls: [], problem: '' })
  })

  it('reports a failure instead of stopping the export', () => {
    const { problem } = update({ parms: { pose_asset_gen_file1: 'a.fbx' }, fails: true })
    expect(problem).toContain('RuntimeError: boom')
    expect(problem).toContain('/pose')
  })
})

maybe('the Dicktator pose animation is exported without ticking it by hand', () => {
  const dicktator = { pose_asset_gen_global_prefix: 'dk9' }

  it('ticks it on a Dicktator network, and hands the parm back to untick', () => {
    expect(update({ parms: dicktator })).toMatchObject({ ticked: true, toggle: 'on' })
  })

  it('knows a network by its poses: a studio CSV leaves the prefix on `gen`', () => {
    expect(
      update({
        parms: { pose_asset_gen_global_prefix: 'gen', pose_asset_gen_name1_0: 'ShaftRootBendUp' },
      }),
    ).toMatchObject({ ticked: true, toggle: 'on' })
  })

  it('leaves it to the user on any other network', () => {
    expect(update({ parms: { pose_asset_gen_global_prefix: 'gp' } })).toMatchObject({
      ticked: false,
      toggle: 'off',
    })
    expect(update({})).toMatchObject({ ticked: false, toggle: 'off' })
  })

  it('does not hand back a tick the user made themselves', () => {
    expect(update({ parms: dicktator, toggle: 'on' })).toMatchObject({ ticked: false, toggle: 'on' })
  })
})
