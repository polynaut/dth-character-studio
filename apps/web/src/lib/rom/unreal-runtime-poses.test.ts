import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The bridge's re-import refreshes the set's pose assets and textures with the mesh. The real
// `dth_runner.py` runs under a stock interpreter against a fake `unreal`. What
// this cannot show is Unreal's half (that the rebuilt poses move the bones):
// that was measured in UE 5.8 on 2026-12-29.

const BRIDGE = fileURLToPath(new URL('./unreal-runtime/dth_runner.py', import.meta.url))

const python =
  ['python3', 'python', 'py'].find((candidate) => {
    const probe = spawnSync(candidate, ['-c', 'import sys; print(sys.version_info[0])'], {
      encoding: 'utf8',
    })
    return probe.status === 0 && probe.stdout.trim() === '3'
  }) ?? ''

const DRIVER = `import importlib.util, json, sys
from unittest.mock import MagicMock

case = json.loads(sys.argv[2])
log = []


class AnimSequence(object):
    pass


class PoseAsset(object):
    def __init__(self, path, names):
        self.path, self.names = path, list(names)

    def get_path_name(self):
        return self.path + "." + self.path.rsplit("/", 1)[1]

    def get_skeleton(self):
        return "skeleton"

    def get_pose_names(self):
        return list(self.names)

    def update_pose_from_animation(self, animation):
        log.append("rebuilt")

    def rename_pose(self, old, new):
        if new in self.names:
            return
        self.names[self.names.index(old)] = new


poses = {path: PoseAsset(path, case["current"]) for path in case["poseAssets"]}
unreal = MagicMock()
unreal.AnimSequence = AnimSequence
textures = {}
for path, source in case["textures"].items():
    textures[path] = MagicMock()
    textures[path].get_editor_property.return_value.get_first_filename.return_value = source
unreal.TopLevelAssetPath.side_effect = lambda package, name: name
unreal.AssetRegistryHelpers.get_asset_registry().get_assets_by_class.side_effect = lambda kind: [
    MagicMock(package_name=path, asset_name=path.rsplit("/", 1)[1])
    for path in (poses if kind == "PoseAsset" else textures)
]
unreal.EditorAssetLibrary.does_asset_exist.return_value = True
unreal.EditorAssetLibrary.load_asset.side_effect = lambda path: poses.get(path) or textures.get(path, "mesh")
unreal.EditorAssetLibrary.delete_directory.side_effect = lambda path: log.append("deleted " + path)
unreal.InterchangeManager.get_interchange_manager_scripted().import_asset.return_value = [AnimSequence()]
unreal.DazToHueImporterFunctionLibrary.convert_pose_asset_to_additive.return_value = True
sys.modules["unreal"] = unreal

spec = importlib.util.spec_from_file_location("bridge", sys.argv[1])
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)
result = bridge._run({"version": bridge.JOB_VERSION, "imports": [{
    "dth": case["dth"], "destination": "/Game/Characters/Lara", "existing": True,
    "character": "Lara", "files": ["SKM_Lara.fbx"],
}]})
print(json.dumps({"result": result, "log": log, "names": {p: a.names for p, a in poses.items()}}))
`

const PA = '/Game/Characters/Lara/PoseAssets/PA_LaraGEN'

function send(options: { poseAssets?: Array<string>; current?: Array<string>; declared?: boolean; textures?: (dir: string) => Record<string, string> }) {
  const dir = mkdtempSync(join(tmpdir(), 'dth-unreal-poses-'))
  const names = join(dir, 'names.txt')
  writeFileSync(names, 'rest\nup\ndown\n', 'utf8')
  const dth = join(dir, 'DTH_Lara.dth')
  const declared = [{ file: 'ANM_LaraGenPoseAsset.fbx', names, type: 'GEN' }]
  writeFileSync(
    dth,
    JSON.stringify({
      character_name: 'Lara',
      pose_assets: options.declared === false ? [] : declared,
    }),
    'utf8',
  )
  mkdirSync(join(dir, 'Textures', 'Generated'), { recursive: true })
  writeFileSync(join(dir, 'Textures', 'Generated', 'T_Skin_Colour_UV0.tga'), '')
  const driver = join(dir, 'drive.py')
  writeFileSync(driver, DRIVER, 'utf8')
  const input = {
    dth,
    poseAssets: options.poseAssets ?? [PA],
    current: options.current ?? ['rest', 'up', 'down'],
    textures: options.textures?.(dir) ?? {},
  }
  return JSON.parse(
    execFileSync(python, [driver, BRIDGE, JSON.stringify(input)], { encoding: 'utf8' }),
  ) as {
    result: { state: string; error: string; imports: Array<{ assets: Array<string> }> }
    log: Array<string>
    names: Record<string, Array<string>>
  }
}

describe.skipIf(!python)('the bridge refreshes pose assets with the mesh', () => {
  it('rebuilds the one in the character folder and cleans up after itself', () => {
    const { result, log } = send({ poseAssets: [PA, '/Game/Old/PA_LaraGEN'] })
    expect(result).toMatchObject({ state: 'done', error: '' })
    expect(result.imports[0]?.assets).toEqual(['/Game/Characters/Lara/SKM_Lara', PA])
    expect(log).toEqual(['rebuilt', 'deleted /Game/Characters/Lara/PoseAssets/DTHStudioTemp'])
  })

  it('takes the export’s names, also when an old name moved to another pose', () => {
    expect(send({ current: ['rest', 'down', 'up'] }).names[PA]).toEqual(['rest', 'up', 'down'])
  })

  it('keeps the refreshed mesh and names the pose asset it could not find', () => {
    const { result, log } = send({ poseAssets: [] })
    expect(result.state).toBe('done')
    expect(result.imports[0]?.assets).toEqual(['/Game/Characters/Lara/SKM_Lara'])
    expect(result.error).toContain('PA_LaraGEN was not found in this project')
    expect(log).toEqual([])
  })

  it('reports a pose count that does not match the names', () => {
    const { result, log } = send({ current: ['rest', 'up'] })
    expect(result.error).toContain('2 poses for 3 names')
    expect(log.at(-1)).toContain('deleted')
  })

  it('refreshes this set’s textures wherever they are, never a namesake of another character', () => {
    const { result } = send({
      declared: false,
      textures: (dir) => ({
        '/Game/Shared/T_Skin_Colour_UV0': join(dir, 'Textures', 'Generated', 'T_Skin_Colour_UV0.tga'),
        '/Game/Characters/Lara/T_Skin_Colour_UV0': 'D:/Other/Textures/Generated/T_Skin_Colour_UV0.tga',
      }),
    })
    expect(result.error).toBe('')
    expect(result.imports[0]?.assets).toEqual([
      '/Game/Characters/Lara/SKM_Lara',
      '/Game/Shared/T_Skin_Colour_UV0',
    ])
  })

  it('leaves a set without pose assets alone', () => {
    const { result, log } = send({ declared: false })
    expect(result).toMatchObject({ state: 'done', error: '' })
    expect(log).toEqual([])
  })
})
