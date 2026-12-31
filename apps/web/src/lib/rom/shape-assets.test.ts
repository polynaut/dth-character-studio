import { beforeEach, describe, expect, it, vi } from 'vitest'

// Shapes through the real api: what lands in `.assets/assets.json`, that a scene
// which is no shape changes nothing on disk, and how old or damaged entries read.

const files = new Map<string, string>()
let figureId = 'Genesis8_1Female'

const norm = (p: string) => p.replace(/\\/g, '/')

vi.mock('@tauri-apps/api/path', () => ({ appLocalDataDir: async () => '/appdata', sep: () => '/' }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '0.0.0' }))
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => true,
  convertFileSrc: (p: string) => p,
  invoke: async (cmd: string) => {
    if (cmd !== 'scene_wearables') return null
    const figure = { id: figureId, label: figureId }
    return { items: [], figure, figures: [figure], animationFrames: 1, dials: [], error: '' }
  },
}))
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: async (p: string) => files.has(norm(p)),
  mkdir: async () => {},
  readTextFile: async (p: string) => {
    const v = files.get(norm(p))
    if (v == null) throw new Error(`ENOENT ${p}`)
    return v
  },
  writeTextFile: async (p: string, c: string) => void files.set(norm(p), c),
  copyFile: async (a: string, b: string) => void files.set(norm(b), files.get(norm(a)) ?? ''),
  remove: async (p: string) => void files.delete(norm(p)),
  rename: async (a: string, b: string) => {
    files.set(norm(b), files.get(norm(a)) ?? '')
    files.delete(norm(a))
  },
  stat: async () => ({ isDirectory: false, isFile: true, mtime: new Date(0) }),
  readDir: async () => [],
}))
vi.mock('@tauri-apps/plugin-shell', () => ({ open: async () => {} }))

const { createAsset, deleteAsset, listAssets } = await import('./api')

const PROJECT = '/games/Demo'
const REGISTRY = `${PROJECT}/.assets/assets.json`
const SCENE = '/scenes/Lara_G81.duf'
const add = (extra = {}) =>
  createAsset({
    data: { projectId: PROJECT, kind: 'shape', scenePath: SCENE, subfolder: 'shapes', ...extra },
  })
const list = () => listAssets({ data: { projectId: PROJECT } })

beforeEach(() => {
  files.clear()
  files.set(SCENE, 'scene')
  figureId = 'Genesis8_1Female'
})

describe('shape assets', () => {
  it('files a copied shape with the generation and gender of its scene', async () => {
    await add()
    expect(await list()).toMatchObject([
      {
        kind: 'shape',
        name: 'Lara_G81',
        shape: { genesis: 'G8.1', gender: 'female' },
        scenePath: `${PROJECT}/.assets/shapes/Lara_G81.duf`,
        linked: false,
      },
    ])
    expect(files.get(SCENE)).toBe('scene')
  })

  it('refuses a Genesis 9 scene without touching the disk, even as a move', async () => {
    figureId = 'Genesis9'
    await expect(add({ deleteOriginal: true })).rejects.toThrow('has to be Genesis 8 or 8.1')
    expect([...files.keys()]).toEqual([SCENE])
  })

  it('removing a shape deletes its copy, never a linked scene', async () => {
    const copied = await add()
    await deleteAsset({ data: { projectId: PROJECT, id: copied.id } })
    expect(files.has(copied.scenePath)).toBe(false)

    const linked = await add({ copy: false })
    await deleteAsset({ data: { projectId: PROJECT, id: linked.id } })
    expect(files.has(SCENE)).toBe(true)
    expect(await list()).toEqual([])
  })

  it('keeps reading older entries, and a shape without its facts as a plain scene', async () => {
    files.set(
      REGISTRY,
      JSON.stringify([
        { id: 'a', name: 'A', scenePath: '/a.duf' },
        { id: 'b', name: 'B', scenePath: '/b.hip', kind: 'houdini-project' },
        { id: 'c', name: 'C', scenePath: '/c.duf', kind: 'shape', shape: { genesis: 'G9' } },
      ]),
    )
    expect((await list()).map((a) => a.kind)).toEqual(['daz-scene', 'houdini-project', 'daz-scene'])
  })
})
