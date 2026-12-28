import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

import { VIEWPORT_GUARD_HELPER } from './dsa'

/**
 * Drives the emitted guard against a fake Daz window. The states are the ones
 * measured live on DS 4.24 (2026-12-28): a minimized window still reports its
 * viewport as visible, and an empty layout has zero activity layouts.
 */
interface FakeState {
  minimized?: boolean
  maximized?: boolean
  viewportVisible?: boolean
  layouts?: number
  /** Restoring the layout does not bring the viewport back. */
  restoreFails?: boolean
}

function run(state: FakeState) {
  const calls: Array<string> = []
  const viewportMgr = { visible: state.viewportVisible ?? true }
  const mainWindow = {
    minimized: state.minimized ?? false,
    maximized: state.maximized ?? false,
    showNormal() {
      calls.push('showNormal')
      this.minimized = false
    },
    showMaximized() {
      calls.push('showMaximized')
      this.minimized = false
    },
    getViewportMgr: () => viewportMgr,
    getPaneMgr: () => ({
      getNumActivityLayouts: () => state.layouts ?? 1,
      getDefaultLayout: () => 'C:/Daz/layouts/Default.dsx',
      restoreLayout(path: string) {
        calls.push(`restoreLayout ${path}`)
        if (!state.restoreFails) viewportMgr.visible = true
      },
    }),
  }
  const message = runInNewContext(`${VIEWPORT_GUARD_HELPER};dthEnsureViewport()`, {
    MainWindow: mainWindow,
    processEvents: () => {},
    print: () => {},
  }) as string
  return { message, calls }
}

describe('dthEnsureViewport', () => {
  it('leaves a healthy window alone', () => {
    expect(run({})).toEqual({ message: '', calls: [] })
  })

  it('loads the default layout when Daz has no layout at all', () => {
    expect(run({ viewportVisible: false, layouts: 0 })).toEqual({
      message: '',
      calls: ['restoreLayout C:/Daz/layouts/Default.dsx'],
    })
  })

  it('never replaces a layout the user has: it reports the missing viewport', () => {
    const { message, calls } = run({ viewportVisible: false, layouts: 2 })
    expect(calls).toEqual([])
    expect(message).toContain('no 3D viewport')
  })

  it('refuses the export when the restore did not bring the viewport back', () => {
    const { message } = run({ viewportVisible: false, layouts: 0, restoreFails: true })
    expect(message).toContain('no 3D viewport')
  })

  it('restores a minimized window, keeping it maximized if it was', () => {
    expect(run({ minimized: true })).toEqual({ message: '', calls: ['showNormal'] })
    expect(run({ minimized: true, maximized: true })).toEqual({
      message: '',
      calls: ['showMaximized'],
    })
  })

  it('does not block when a Daz build lacks the window API', () => {
    const message = runInNewContext(`${VIEWPORT_GUARD_HELPER};dthEnsureViewport()`, {
      MainWindow: {},
      processEvents: () => {},
      print: () => {},
    }) as string
    expect(message).toBe('')
  })
})
