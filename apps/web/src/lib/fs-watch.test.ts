import { beforeEach, describe, expect, it, vi } from 'vitest'

// The watch registry against a fake fs plugin: which watches a folder move
// lets go of, and which come back afterwards. (That an open watch handle
// really blocks a Windows directory rename, and that releasing it unblocks
// it, was measured in the desktop app — see withWatchesReleased.)

const fsPlugin = vi.hoisted(() => ({
  existing: new Set<string>(),
  armed: [] as Array<{ paths: Array<string>; stopped: boolean }>,
}))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/api/path', () => ({ sep: () => '/' }))
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: vi.fn(async (path: string) => fsPlugin.existing.has(path)),
  watch: vi.fn(async (paths: Array<string>) => {
    const watch = { paths, stopped: false }
    fsPlugin.armed.push(watch)
    return () => {
      watch.stopped = true
    }
  }),
}))

const { watchPaths, withWatchesReleased } = await import('./fs-watch.ts')

const live = () => fsPlugin.armed.filter((watch) => !watch.stopped).map((watch) => watch.paths[0])

beforeEach(() => {
  fsPlugin.armed.length = 0
  fsPlugin.existing = new Set(['D:/P/Lara/daz3d', 'D:/P/Lara2/daz3d', 'D:/Scripts'])
})

describe('withWatchesReleased', () => {
  it('lets go of the watches inside the folder — and only those — while the work runs', async () => {
    const stops = await Promise.all(
      ['D:/P/Lara/daz3d', 'D:/P/Lara2/daz3d', 'D:/Scripts'].map((path) =>
        watchPaths([path], () => {}),
      ),
    )
    let during: Array<string> = []
    await withWatchesReleased(String.raw`d:\p\lara`, async () => {
      during = live()
    })
    // `Lara2` shares the prefix but is another folder.
    expect(during).toEqual(['D:/P/Lara2/daz3d', 'D:/Scripts'])
    for (const stop of stops) stop?.()
  })

  it('re-arms a released watch when the folder is still there (the move failed)', async () => {
    const stop = await watchPaths(['D:/P/Lara/daz3d'], () => {})
    await expect(
      withWatchesReleased('D:/P/Lara', async () => {
        throw new Error('locked')
      }),
    ).rejects.toThrow('locked')
    expect(live()).toEqual(['D:/P/Lara/daz3d'])
    stop?.()
    expect(live()).toEqual([])
  })

  it('does not re-arm a watch whose folder moved away, nor one stopped meanwhile', async () => {
    await watchPaths(['D:/P/Lara/daz3d'], () => {})
    const stopOther = await watchPaths(['D:/P/Lara/daz3d'], () => {})
    await withWatchesReleased('D:/P/Lara', async () => {
      stopOther?.()
      fsPlugin.existing.delete('D:/P/Lara/daz3d')
    })
    expect(live()).toEqual([])
  })
})
