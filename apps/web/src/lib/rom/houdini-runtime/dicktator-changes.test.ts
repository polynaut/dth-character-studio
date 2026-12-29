import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Which node values Repair project settings writes on a Dicktator network. The
// real functions are lifted out of material_utils.py and run under a stock
// interpreter against fake nodes, as in export-sets.test.ts.

const SOURCE = readFileSync(new URL('./material_utils.py', import.meta.url), 'utf8')

/** One top-level `def` and its body, verbatim. */
function pyFunction(name: string): string {
  const start = SOURCE.indexOf(`\ndef ${name}(`)
  if (start < 0) throw new Error(`material_utils.py no longer defines ${name}`)
  const lines = SOURCE.slice(start + 1).split('\n')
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

case = json.loads(sys.argv[1])


class Named(object):
    def __init__(self, name, value=""):
        self._name, self._value = name, value

    def name(self):
        return self._name

    def eval(self):
        return self._value

    def evalAsString(self):
        return str(self._value)


class Node(object):
    def __init__(self, path, kind, inputs, parms):
        self._path, self._kind, self._inputs = path, kind, inputs
        self._parms = dict((k, Named(k, v)) for k, v in parms.items())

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


names = dict(("pose_asset_gen_name%d_0" % i, n) for i, n in enumerate(case["poses"]))
pose = Node("/pose", "DazToHuePoseAsset", [], dict(names, **{
    "pose_asset_gen_global_prefix": case["prefix"],
    "pose_asset_gen_calculate_from": case["calculate"],
}))
export = Node("/export", "DazToHueExport", [pose], {
    "export_gen_pose_asset_animation": case["animation"],
})


class Root(object):
    def allSubChildren(self):
        return [pose, export]


class Hou(object):
    def node(self, _path):
        return Root()


hou = Hou()
`

function changes(network: {
  poses: Array<string>
  prefix?: string
  calculate?: 0 | 1
  animation?: 0 | 1
}): Array<string> {
  const constants = SOURCE.match(/^(DICKTATOR_POSE|GOLDEN_PALACE_POSE) = .*$/gm) ?? []
  const script = [
    DRIVER,
    ...constants,
    ...['_upstream_node', '_gen_pose_names', '_is_dicktator_network', '_dicktator_changes'].map(
      pyFunction,
    ),
    'print(json.dumps([c["label"] + " " + str(v) for _p, v, c in _dicktator_changes()]))',
  ].join('\n\n')
  const input = JSON.stringify({ prefix: 'gen', calculate: 0, animation: 0, ...network })
  return JSON.parse(execFileSync(python, ['-', input], { encoding: 'utf8', input: script }))
}

const PREFIX = '/pose pose_asset_gen_global_prefix dk9'
const CALCULATE = '/pose pose_asset_gen_calculate_from 1'
const ANIMATION = '/export export_gen_pose_asset_animation 1'

const maybe = python ? describe : describe.skip

maybe('the node values a Dicktator network still needs', () => {
  it('are all three on a network filled from a studio CSV', () => {
    expect(changes({ poses: ['Fence01', 'ShaftRootBendUp'] })).toEqual([
      PREFIX,
      CALCULATE,
      ANIMATION,
    ])
  })

  it('are none once set, and none on any other network', () => {
    expect(
      changes({ poses: ['ShaftRootBendUp'], prefix: 'dk9', calculate: 1, animation: 1 }),
    ).toEqual([])
    expect(changes({ poses: ['MajoraPinch01'] })).toEqual([])
    expect(changes({ poses: [] })).toEqual([])
  })

  it('leave the node-wide two alone when Golden Palace shares the node', () => {
    expect(changes({ poses: ['ShaftRootBendUp', 'MajoraPinch01'] })).toEqual([ANIMATION])
  })

  it('keep a prefix the user typed', () => {
    expect(changes({ poses: ['ShaftRootBendUp'], prefix: 'mine' })).toEqual([CALCULATE, ANIMATION])
  })
})
