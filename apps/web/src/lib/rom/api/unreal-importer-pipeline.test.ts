import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The import mapping against real files: which one it reads its starting point
// from, which ones it writes, and when it refuses.

let root = ''

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  invoke: async (command: string) =>
    command === 'unreal_engine_installs'
      ? [{ version: '5.8', path: `${root}/UE_5.8`, buildId: '' }]
      : { engineAssociation: '5.8', dthPresent: true, installedPlugins: [], bridgeVersion: 0 },
}))
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: async (path: string) => existsSync(path),
  mkdir: async (path: string) => void mkdirSync(path, { recursive: true }),
  readTextFile: async (path: string) => readFileSync(path, 'utf8'),
  stat: async (path: string) => ({ readonly: (statSync(path).mode & 0o200) === 0 }),
}))
vi.mock('../storage', () => ({
  writeTextFileAtomic: async (path: string, text: string) => {
    writeFileSync(`${path}.tmp`, text)
    renameSync(`${path}.tmp`, path)
  },
}))

import { installUnrealImporterPipeline, unrealImporterPipelineState } from './unreal'

const HEADER = '[/Script/InterchangeEngine.InterchangeProjectSettings]'
const value = (from: string) => `(PipelineStacks=(("Assets", (Pipelines=("/I/${from}.X")))))`
const ini = (from: string) => `${HEADER}\nContentImportSettings=${value(from)}\n`

function put(relative: string, text: string): string {
  const path = join(root, relative)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
const call = () => ({ data: { uprojectPath: `${root}/Game/Game.uproject` } })
const read = (relative: string) => readFileSync(join(root, relative), 'utf8')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dth-unreal-ini-')).replaceAll(sep, '/')
  put('UE_5.8/Engine/Config/BaseEngine.ini', ini('engine'))
  put('Game/Config/DefaultEngine.ini', '[URL]\nPort=7777\n')
})

describe('installing the DTH importer pipeline', () => {
  it('starts from the engine’s defaults when the project has none, and is then present', async () => {
    expect(await unrealImporterPipelineState(call())).toBe('missing')
    expect(await installUnrealImporterPipeline(call())).toBe(1)
    const written = read('Game/Config/DefaultEngine.ini')
    expect(written).toContain('[URL]\nPort=7777\n')
    expect(written).toContain('/I/engine.X')
    expect(await unrealImporterPipelineState(call())).toBe('installed')
  })

  it('keeps the project’s own import settings', async () => {
    put('Game/Config/DefaultEngine.ini', ini('mine'))
    await installUnrealImporterPipeline(call())
    expect(read('Game/Config/DefaultEngine.ini')).toContain('/I/mine.X')
    expect(read('Game/Config/DefaultEngine.ini')).not.toContain('/I/engine.X')
  })

  it('also maps a local file that would override the project’s mapping', async () => {
    await installUnrealImporterPipeline(call())
    put('Game/Saved/Config/WindowsEditor/Engine.ini', ini('local'))
    expect(await unrealImporterPipelineState(call())).toBe('missing')
    expect(await installUnrealImporterPipeline(call())).toBe(1)
    expect(read('Game/Saved/Config/WindowsEditor/Engine.ini')).toContain('/I/local.X')
    expect(await unrealImporterPipelineState(call())).toBe('installed')
  })

  it('tells a mapping stored only on this computer apart, and moves it into the project', async () => {
    await installUnrealImporterPipeline(call())
    put('Game/Saved/Config/WindowsEditor/Engine.ini', read('Game/Config/DefaultEngine.ini'))
    put('Game/Config/DefaultEngine.ini', '[URL]\n')
    expect(await unrealImporterPipelineState(call())).toBe('local')
    expect(await installUnrealImporterPipeline(call())).toBe(1)
    expect(await unrealImporterPipelineState(call())).toBe('installed')
  })

  it('refuses a read-only file, and leaves it as it was', async () => {
    const path = join(root, 'Game/Config/DefaultEngine.ini')
    chmodSync(path, 0o444)
    await expect(installUnrealImporterPipeline(call())).rejects.toThrow(/read-only/)
    expect(readFileSync(path, 'utf8')).toBe('[URL]\nPort=7777\n')
    chmodSync(path, 0o666)
    rmSync(root, { recursive: true })
  })
})
