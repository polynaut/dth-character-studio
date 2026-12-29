import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// `op_rewire` — the Python half, run for real against a fake scene.
//
// The measured case (2026-12-23): a two-network project copied in from another
// project folder. Both import nodes still read the OTHER project's `.dth`, both
// PoseAsset nodes had been filled with this character's CSV (so the card said
// "another export set's CSV"), and the second export node wrote to
// `$HIP/../../_export/` — beside the characters folder, where nothing looks.
//
// Same extraction trick as `export-sets.test.ts`: `material_utils.py` imports
// `hou` at module scope, so the real functions are lifted verbatim and exec'd
// under a stock interpreter. What is FAKED is named in the driver: `hou`, the
// file system (`os.path.exists`), and the HDA's `.dth` callback — whose real
// behaviour on a configured network has not been measured in Houdini.

const MATERIAL_UTILS = new URL('./material_utils.py', import.meta.url)

function pyFunction(source: string, name: string): string {
  const start = source.indexOf(`\ndef ${name}(`)
  if (start < 0) throw new Error(`no longer defines ${name}`)
  const lines = source.slice(start + 1).split('\n')
  const out = [lines[0]]
  for (const line of lines.slice(1)) {
    if (line.trim() !== '' && !/^\s/.test(line)) break
    out.push(line)
  }
  return out.join('\n').replace(/\s+$/, '')
}

function findPython(): string {
  for (const candidate of ['python3', 'python', 'py']) {
    const probe = spawnSync(candidate, ['-c', 'import sys; print(sys.version_info[0])'], {
      encoding: 'utf8',
    })
    if (probe.status === 0 && probe.stdout.trim() === '3') return candidate
  }
  return ''
}

const python = findPython()

interface FakeNode {
  path: string
  type: string
  inputs?: Array<string>
  parms?: Record<string, string>
}

const JOB = 'D:/proj/Matt'
const HIP = `${JOB}/houdini`
const FOREIGN = 'D:/old/matt/houdini/MattDefault'

const VALUES = {
  dth: '$HIP/daz-export/primary/Matt.dth',
  fbx: '$HIP/daz-export/primary/Matt.fbx',
  abc: '$HIP/daz-export/primary/Matt.abc',
  romFbx: '$HIP/daz-export/primary/Matt_experimental_rom.fbx',
  exportDirectory: '$JOB/export/',
}

/** Two complete networks under one parent, both importing the other project's
 *  export — the shape of the measured project. */
function copiedProject(): Array<FakeNode> {
  const network = (suffix: string, name: string, exportDirectory: string): Array<FakeNode> => [
    {
      path: `/obj/DazToHue/DazToHueImport${suffix}`,
      type: 'daztohueimport',
      parms: {
        import_character_name: name,
        import_character_dtu_file: `${FOREIGN}.dth`,
        import_character_fbx_file: `${FOREIGN}.fbx`,
        import_character_alembic_file: `${FOREIGN}.abc`,
        import_character_rom_fbx_file: `${FOREIGN}_experimental_rom.fbx`,
      },
    },
    {
      path: `/obj/DazToHue/DazToHuePoseAsset${suffix}`,
      type: 'daztohueposeasset',
      inputs: [`/obj/DazToHue/DazToHueImport${suffix}`],
      parms: { pose_asset_csv_file_path: '$HIP/daz-export/primary/Other_pose_asset.csv' },
    },
    {
      path: `/obj/DazToHue/DazToHueExport${suffix}`,
      type: 'daztohueexport',
      inputs: [`/obj/DazToHue/DazToHuePoseAsset${suffix}`],
      parms: { export_directory: exportDirectory },
    },
  ]
  return [
    ...network('', 'MattDefault', '$JOB/export/'),
    ...network('1', 'MattNaked', '$HIP/../../_export/'),
  ]
}

interface RewireRun {
  result: {
    hipPath: string
    ok: boolean
    error: string
    rewired: Array<{ label: string; from: string; to: string }>
    backupPath: string
  }
  parms: Record<string, Record<string, string>>
  saved: boolean
  exportDirs: Array<string>
}

function rewire(
  nodes: ReadonlyArray<FakeNode>,
  options: {
    dryRun?: boolean
    job?: string
    existing?: Array<string>
    /** `.dth` contents by path — what the faked `open` serves. */
    dth?: Record<string, unknown>
    namesFrom?: string
  } = {},
): RewireRun {
  const dir = mkdtempSync(join(tmpdir(), 'dth-rewire-'))
  const mu = readFileSync(MATERIAL_UTILS, 'utf8')
  const rulePath = join(dir, 'rule.py')
  const inputPath = join(dir, 'input.json')
  const driverPath = join(dir, 'drive.py')
  writeFileSync(
    rulePath,
    [
      pyFunction(mu, '_norm_path'),
      pyFunction(mu, '_looks_absolute'),
      pyFunction(mu, '_collapse_ref'),
      pyFunction(mu, '_import_nodes_in'),
      pyFunction(mu, '_upstream_node'),
      pyFunction(mu, '_upstream_import_node'),
      pyFunction(mu, '_import_parm_text'),
      pyFunction(mu, '_own_import_node'),
      pyFunction(mu, '_scene_export_dirs'),
      pyFunction(mu, '_norm_abs'),
      pyFunction(mu, '_under'),
      pyFunction(mu, '_expand'),
      pyFunction(mu, '_dth_names_by_label'),
      pyFunction(mu, '_shape_name_map'),
      pyFunction(mu, '_translate_shape_names'),
      pyFunction(mu, '_network_nodes_of'),
      pyFunction(mu, 'op_rewire'),
    ].join('\n\n\n'),
    'utf8',
  )
  writeFileSync(
    inputPath,
    JSON.stringify({
      nodes,
      hip: HIP,
      job: options.job ?? JOB,
      existing: options.existing ?? [`${HIP}/daz-export/primary/Matt.dth`],
      dth: options.dth ?? {},
      request: {
        dryRun: Boolean(options.dryRun),
        targets: [
          {
            hipPath: `${HIP}/Copied.hiplc`,
            jobDir: JOB,
            exportRoot: `${HIP}/daz-export`,
            finalExportDir: `${JOB}/export`,
            values: VALUES,
            namesFrom: options.namesFrom ?? '',
          },
        ],
      },
    }),
    'utf8',
  )
  writeFileSync(
    driverPath,
    `import io, json, os, re, sys

with io.open(sys.argv[2], "r", encoding="utf-8") as handle:
    data = json.load(handle)
ENV = {"HIP": data["hip"], "JOB": data["job"]}
EXISTING = set(p.replace("\\\\", "/").lower() for p in data["existing"])
os.path.exists = lambda p: p.replace("\\\\", "/").lower() in EXISTING
STATE = {"saved": False}
DTH = dict((k.lower(), v) for k, v in data["dth"].items())


def open(path, *args, **kwargs):
    # The .dth files of the fake scene: served from the test's own table, and
    # missing ones fail exactly like a missing file.
    key = path.replace("\\\\", "/").lower()
    if key not in DTH:
        raise IOError(path)
    return io.StringIO(json.dumps(DTH[key]))


def expand(value):
    # Longest name first is not needed: only $HIP/ and $JOB/ prefixes are used.
    for name, root in ENV.items():
        if value.startswith("$" + name + "/") or value == "$" + name:
            return root + value[len(name) + 1:]
    return value


class Parm(object):
    def __init__(self, node, name):
        self._node = node
        self._name = name

    def unexpandedString(self):
        return self._node._spec["parms"][self._name]

    def evalAsString(self):
        return expand(self.unexpandedString())

    def set(self, value):
        self._node._spec["parms"][self._name] = value

    def name(self):
        return self._name


class Type(object):
    def __init__(self, name):
        self._name = name

    def name(self):
        return self._name


class Node(object):
    def __init__(self, spec, scene):
        spec.setdefault("parms", {})
        self._spec = spec
        self._scene = scene

    def path(self):
        return self._spec["path"]

    def type(self):
        return Type(self._spec["type"])

    def parm(self, name):
        return Parm(self, name) if name in self._spec["parms"] else None

    def parent(self):
        return self._scene.get(self._spec["path"].rsplit("/", 1)[0])

    def children(self):
        prefix = self._spec["path"] + "/"
        return [
            n
            for p, n in sorted(self._scene.items())
            if p.startswith(prefix) and "/" not in p[len(prefix):]
        ]

    def inputs(self):
        return [self._scene.get(p) for p in (self._spec.get("inputs") or [])]


class Root(object):
    def __init__(self, order):
        self._order = order

    def allSubChildren(self):
        return self._order


class HipFile(object):
    def save(self, path):
        STATE["saved"] = True


class Hou(object):
    Error = Exception
    hipFile = HipFile()

    def __init__(self, scene, order):
        self._scene = scene
        self._order = order

    def node(self, path):
        return self._scene.get(path) or Root(self._order)

    def expandString(self, value):
        return expand(value)


scene = {}
for spec in data["nodes"]:
    scene[spec["path"]] = Node(spec, scene)
for spec in list(data["nodes"]):
    parts = spec["path"].split("/")
    for i in range(2, len(parts)):
        head = "/".join(parts[:i])
        if head and head not in scene:
            scene[head] = Node({"path": head, "type": "subnet"}, scene)
order = [scene[spec["path"]] for spec in data["nodes"]]
hou = Hou(scene, order)

with io.open(sys.argv[1], "r", encoding="utf-8") as handle:
    exec(handle.read(), globals())

REWIRE_IMPORT_PARMS = (
    ("import_character_dtu_file", "dth"),
    ("import_character_fbx_file", "fbx"),
    ("import_character_alembic_file", "abc"),
    ("import_character_rom_fbx_file", "romFbx"),
)


def _load(path):
    pass


def _scene_job():
    return ENV["JOB"]


def _ref_roots():
    return [("$HIP", ENV["HIP"]), ("$JOB", ENV["JOB"])]


def _backup(path):
    return path + ".bak"


def _text_parms(node):
    # FAKED: the real one asks each parm's template whether it is a plain
    # string (not a file reference, not expression-driven). Here every parm
    # that is not one of the path parms counts.
    out = []
    for name, value in sorted(node._spec["parms"].items()):
        if name.endswith("_file") or name.endswith("_path") or name == "export_directory":
            continue
        if value:
            out.append((Parm(node, name), value))
    return out


def fire_import_callback(node):
    # What the HDA's own routine is KNOWN to do (measured off its script): fill
    # the siblings from the .dth, and overwrite the character name with the
    # payload's figure name. Absolute spellings, as a file picker would write.
    dth = node.parm("import_character_dtu_file").evalAsString()
    base = dth[: -len(".dth")]
    node.parm("import_character_fbx_file").set(base + ".fbx")
    node.parm("import_character_alembic_file").set(base + ".abc")
    node.parm("import_character_name").set("Matt")
    return True


report = op_rewire(data["request"])
sys.stdout.write(
    json.dumps(
        {
            "result": report["rewire"][0],
            "parms": dict((s["path"], s["parms"]) for s in data["nodes"]),
            "saved": STATE["saved"],
            "exportDirs": _scene_export_dirs(),
        }
    )
)
`,
    'utf8',
  )
  return JSON.parse(
    execFileSync(python, [driverPath, rulePath, inputPath], { encoding: 'utf8' }),
  ) as RewireRun
}

/** The two exports of the measured pair: the old one names shapes by label
 *  with the spaces removed, the new one by Daz asset name. */
const material = (name: string, label: string) => ({ 'Asset Name': name, 'Asset Label': label })
const OLD_DTH = {
  Materials: [
    material('WorkerUniformOverall', 'Worker Uniform Overall'),
    material('WorkerUniformOverall', 'Worker Uniform Overall'),
    material('ButtonL(2)', 'Button L (2)'),
    material('DicktatorG9', 'DicktatorG9'),
    material('DicktatorG9Shell', 'DicktatorG9_Shell'),
    material('Puller', 'Puller'),
    material('OnlyInOld', 'Gone'),
  ],
}
const NEW_DTH = {
  Materials: [
    material('Overall_9751', 'Worker Uniform Overall'),
    material('Button_L_1', 'Button L (2)'),
    material('G9Dicktator_8666', 'DicktatorG9'),
    material('DicktatorG9_Shell', 'DicktatorG9_Shell'),
    material('Puller', 'Puller'),
  ],
}
const DTH_FILES = {
  [`${FOREIGN}.dth`]: OLD_DTH,
  [`${HIP}/daz-export/primary/Matt.dth`]: NEW_DTH,
}
const PREDELETE =
  '@path=/DicktatorG9Shell.Shape/DicktatorG9Shell.Shape Eye_Left @path=/DicktatorG9.Shape/DicktatorG9.Shape ' +
  '@path=/ButtonL(2).Shape/ButtonL(2).Shape @path=/Puller.Shape/Puller.Shape @name=OnlyInOld.Shape'
const PREDELETE_NEW =
  '@path=/DicktatorG9_Shell.Shape/DicktatorG9_Shell.Shape Eye_Left @path=/G9Dicktator_8666.Shape/G9Dicktator_8666.Shape ' +
  '@path=/Button_L_1.Shape/Button_L_1.Shape @path=/Puller.Shape/Puller.Shape @name=OnlyInOld.Shape'

/** {@link copiedProject} with shape names stored as text in the second network. */
function withShapeNames(nodes: Array<FakeNode>): Array<FakeNode> {
  return [
    ...nodes.map((n) =>
      n.path === '/obj/DazToHue/DazToHueImport1'
        ? { ...n, parms: { ...n.parms, import_alembic_predelete_geometry: PREDELETE } }
        : n,
    ),
    {
      path: '/obj/DazToHue/DazToHueSkin1',
      type: 'daztohueskin',
      inputs: ['/obj/DazToHue/DazToHueImport1'],
      parms: {
        skin_skinned_shape_group1: '@name=ButtonL(2).Shape @name=WorkerUniformOverall.Shape',
        // A texture-like name that merely STARTS with a shape name stays.
        note: 'DicktatorG9_DK_TM and WorkerUniformOverallExtra',
      },
    },
  ]
}

describe.skipIf(!python)('op_rewire — shape names the old export spelled differently', () => {
  it("translates them in the rewired network's text parms, through the asset label", () => {
    const run = rewire(withShapeNames(copiedProject()), { dth: DTH_FILES })
    expect(run.result.error).toBe('')
    expect(run.result.ok).toBe(true)
    expect(run.parms['/obj/DazToHue/DazToHueImport1'].import_alembic_predelete_geometry).toBe(PREDELETE_NEW)
    expect(run.parms['/obj/DazToHue/DazToHueSkin1'].skin_skinned_shape_group1).toBe(
      '@name=Button_L_1.Shape @name=Overall_9751.Shape',
    )
    // Whole names only.
    expect(run.parms['/obj/DazToHue/DazToHueSkin1'].note).toBe(
      'DicktatorG9_DK_TM and WorkerUniformOverallExtra',
    )
    // The export-set name is never a shape list.
    expect(run.parms['/obj/DazToHue/DazToHueImport1'].import_character_name).toBe('MattNaked')
    // Reported as the names replaced, not the whole parm text.
    expect(run.result.rewired).toContainEqual({
      label: '/obj/DazToHue/DazToHueSkin1 skin_skinned_shape_group1',
      from: 'ButtonL(2), WorkerUniformOverall',
      to: 'Button_L_1, Overall_9751',
    })
  })

  it('a dry run lists the same translations and writes none', () => {
    const run = rewire(withShapeNames(copiedProject()), { dth: DTH_FILES, dryRun: true })
    expect(run.result.rewired.filter((r) => r.label.includes('predelete') || r.label.includes('shape_group'))).toHaveLength(2)
    expect(run.parms['/obj/DazToHue/DazToHueImport1'].import_alembic_predelete_geometry).toBe(PREDELETE)
    expect(run.saved).toBe(false)
  })

  it('a project already repointed by hand takes the old names from a picked .dth', () => {
    // The measured follow-up: the imports already read this character's
    // export, so nothing in the file names the old one any more.
    const first = rewire(copiedProject(), { dth: {} })
    const repointed = withShapeNames(
      copiedProject().map((n) => ({ ...n, parms: first.parms[n.path] })),
    )
    const idle = rewire(repointed, { dth: DTH_FILES })
    expect(idle.result.rewired).toEqual([])

    const run = rewire(repointed, { dth: DTH_FILES, namesFrom: `${FOREIGN}.dth` })
    expect(run.result.ok).toBe(true)
    expect(run.parms['/obj/DazToHue/DazToHueImport1'].import_alembic_predelete_geometry).toBe(PREDELETE_NEW)
    expect(run.result.rewired).toHaveLength(2)
    expect(run.saved).toBe(true)
  })

  it('an unreadable old .dth translates nothing and fails nothing', () => {
    const run = rewire(withShapeNames(copiedProject()), { dth: {} })
    expect(run.result.ok).toBe(true)
    expect(run.parms['/obj/DazToHue/DazToHueImport1'].import_alembic_predelete_geometry).toBe(PREDELETE)
  })
})

describe.skipIf(!python)('op_rewire — a project copied in from another one', () => {
  it('rewires BOTH networks: imports, PoseAsset CSVs and the stray export directory', () => {
    const run = rewire(copiedProject())
    expect(run.result.ok).toBe(true)
    expect(run.saved).toBe(true)
    expect(run.result.backupPath).not.toBe('')

    for (const suffix of ['', '1']) {
      const imp = run.parms[`/obj/DazToHue/DazToHueImport${suffix}`]
      expect(imp.import_character_dtu_file).toBe(VALUES.dth)
      // The studio's portable spelling wins over what the callback filled in.
      expect(imp.import_character_fbx_file).toBe(VALUES.fbx)
      expect(imp.import_character_alembic_file).toBe(VALUES.abc)
      expect(imp.import_character_rom_fbx_file).toBe(VALUES.romFbx)
      expect(run.parms[`/obj/DazToHue/DazToHuePoseAsset${suffix}`].pose_asset_csv_file_path).toBe(
        '$HIP/daz-export/primary/Matt_pose_asset.csv',
      )
      expect(run.parms[`/obj/DazToHue/DazToHueExport${suffix}`].export_directory).toBe('$JOB/export/')
    }
    // The export-set names survive the HDA callback, which renames to the
    // figure — or both networks would write into one `export/Matt` folder.
    expect(run.parms['/obj/DazToHue/DazToHueImport'].import_character_name).toBe('MattDefault')
    expect(run.parms['/obj/DazToHue/DazToHueImport1'].import_character_name).toBe('MattNaked')

    // 4 import parms + 1 CSV per network, + the ONE export directory that
    // differed (the first network's was already right and is not reported).
    expect(run.result.rewired).toHaveLength(11)
    expect(run.result.rewired.filter((r) => r.label.endsWith(' export_directory'))).toEqual([
      {
        label: '/obj/DazToHue/DazToHueExport1 export_directory',
        from: '$HIP/../../_export/',
        to: '$JOB/export/',
      },
    ])
    expect(run.exportDirs).toEqual(['d:/proj/matt/export', 'd:/proj/matt/export'])
  })

  it('a dry run reports the same eleven writes and touches nothing', () => {
    const before = copiedProject()
    const run = rewire(before, { dryRun: true })
    expect(run.result.ok).toBe(true)
    expect(run.result.rewired).toHaveLength(11)
    expect(run.saved).toBe(false)
    expect(run.result.backupPath).toBe('')
    expect(run.parms).toEqual(Object.fromEntries(copiedProject().map((n) => [n.path, n.parms])))
    // The scan's view of the untouched scene: the second directory is the one
    // that lands beside the characters folder.
    expect(run.exportDirs).toEqual(['d:/proj/matt/export', 'd:/proj/_export'])
  })

  it('leaves a project that already reads this character alone', () => {
    const done = rewire(copiedProject())
    const nodes = copiedProject().map((n) => ({ ...n, parms: done.parms[n.path] }))
    const again = rewire(nodes)
    expect(again.result.ok).toBe(true)
    expect(again.result.rewired).toEqual([])
    expect(again.saved).toBe(false)
  })

  it('refuses when the scene to rewire to has not been exported — nothing is written', () => {
    const run = rewire(copiedProject(), { existing: [] })
    expect(run.result.ok).toBe(false)
    expect(run.result.error).toContain('Export the Daz scene first')
    expect(run.result.rewired).toEqual([])
    expect(run.saved).toBe(false)
    expect(run.parms['/obj/DazToHue/DazToHueImport'].import_character_dtu_file).toBe(`${FOREIGN}.dth`)
  })

  it('refuses on a $JOB that is not the character folder', () => {
    const run = rewire(copiedProject(), { job: 'D:/old/matt' })
    expect(run.result.ok).toBe(false)
    expect(run.result.error).toContain('$JOB')
    expect(run.saved).toBe(false)
  })
})
