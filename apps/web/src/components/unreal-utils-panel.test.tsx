// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const state = {
  engineAssociation: '5.7',
  dthPresent: false,
  installedPlugins: [] as Array<string>,
  /** 0 = no bridge in the project. The real command always sends the field
   *  (zod defaults it), and the drawer reads it to tell a CURRENT bridge from
   *  a stale one — the one installed row it still pre-ticks. */
  bridgeVersion: 0,
  /** The compiled plugin: its Version, and what its binaries were built for. */
  interactVersion: 0,
  interactBuildId: '',
}
const unrealProjectState = vi.fn(async (_: { data: { uprojectPath: string } }) => ({ ...state }))
// `buildId` on every entry — the native scan always sends the field, and a mock
// that omits it types itself without one, so a per-test override could not
// express a build id at all (measured: TS2353 on the first test that tried).
const scanUnrealPlugins = vi.fn(async () => [
  {
    name: 'DazToUnreal',
    path: 'D:/bridge/UE_5.7/Plugins/DazToUnreal',
    engineVersion: '5.7',
    sourceFolder: 'D:/bridge',
    buildId: '',
  },
  {
    name: 'DazToUnreal',
    path: 'D:/bridge/UE_5.6/Plugins/DazToUnreal',
    engineVersion: '5.6',
    sourceFolder: 'D:/bridge',
    buildId: '',
  },
  {
    name: 'AnyTool',
    path: 'D:/any/AnyTool',
    engineVersion: '',
    sourceFolder: 'D:/any',
    buildId: '',
  },
])
/** The reported shape: an `any engine` build (its folder writes the version
 *  with underscores, so nothing reads as a version) whose BINARIES are 5.7. */
const KAWAII = {
  name: 'KawaiiPhysics',
  path: 'X:/plugins/KawaiiPhysics_5_7_1_v1.19.1__recompiled/Plugins/KawaiiPhysics',
  engineVersion: '',
  sourceFolder: 'X:/plugins',
  buildId: '47537391',
}
const installUnrealDthContent = vi.fn(
  async (_: { data: { uprojectPath: string; overwrite: boolean } }) => 12,
)
const installUnrealPlugin = vi.fn(
  async (_: { data: { pluginPath: string; uprojectPath: string; overwrite: boolean } }) => 5,
)
const installUnrealBridge = vi.fn(async (_: { data: { uprojectPath: string } }) => 3)
const installUnrealInteract = vi.fn(
  async (_: { data: { uprojectPath: string } }): Promise<number | null> => 3,
)
const cancelUnrealInteractBuild = vi.fn(async (_: { data: { uprojectPath: string } }) => true)
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}))
vi.mock('sonner', () => ({ toast }))
const installUnrealImporterPipeline = vi.fn(async (_: { data: { uprojectPath: string } }) => 1)
const unrealImporterPipelineState = vi.fn(async (): Promise<string> => 'installed')
const detectUnrealEngines = vi.fn(async () => ({
  installs: [
    { version: '5.7', path: 'D:/UE_5.7', name: 'Unreal Engine 5.7', exists: true, buildId: '47537391' },
    { version: '5.6', path: 'D:/UE_5.6', name: 'Unreal Engine 5.6', exists: true, buildId: '43139311' },
  ],
}))
vi.mock('#/lib/rom/api.ts', () => ({
  unrealProjectState: (args: { data: { uprojectPath: string } }) => unrealProjectState(args),
  scanUnrealPlugins: () => scanUnrealPlugins(),
  installUnrealDthContent: (args: { data: { uprojectPath: string; overwrite: boolean } }) =>
    installUnrealDthContent(args),
  installUnrealPlugin: (args: {
    data: { pluginPath: string; uprojectPath: string; overwrite: boolean }
  }) => installUnrealPlugin(args),
  installUnrealBridge: (args: { data: { uprojectPath: string } }) => installUnrealBridge(args),
  installUnrealInteract: (args: { data: { uprojectPath: string } }) => installUnrealInteract(args),
  cancelUnrealInteractBuild: (args: { data: { uprojectPath: string } }) =>
    cancelUnrealInteractBuild(args),
  installUnrealImporterPipeline: (args: { data: { uprojectPath: string } }) =>
    installUnrealImporterPipeline(args),
  unrealImporterPipelineState: () => unrealImporterPipelineState(),
  detectUnrealEngines: () => detectUnrealEngines(),
}))

import { UnrealUtilsPanel } from './unreal-utils-panel'
import { UNREAL_INTERACT_VERSION } from '#/lib/rom/unreal-interact'
import { UNREAL_BRIDGE_VERSION } from '#/lib/rom/unreal-jobs'

const UPROJECT = 'C:/UE/Game/Game.uproject'

describe('UnrealUtilsPanel', () => {
  it('pre-checks the MISSING items — content, bridge, and the builds matching the engine', async () => {
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    await waitFor(() => expect(screen.getByText('DTH content')).toBeTruthy())

    // A drawer with an Install tab, not the old modal.
    expect(screen.getByRole('tab', { name: 'Install' })).toBeTruthy()
    // Engine read from the .uproject; the 5.6 build is filtered out — ONE
    // DazToUnreal row (the 5.7 build), plus the any-engine tool, plus the
    // studio's own three entries. Nothing is installed in this project, so
    // every row but the opt-in C++ plugin starts ticked.
    expect(screen.getByText('Unreal Engine 5.7')).toBeTruthy()
    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox')
    expect(boxes).toHaveLength(5)
    expect(boxes.map((box) => box.checked)).toEqual([true, true, false, true, true])
    expect(screen.getByText('Plugins/DTHCharacterStudioRunner')).toBeTruthy()
    expect(screen.getByText('Plugins/DTHCharacterStudioInteract')).toBeTruthy()
    expect(screen.getByText('DazToUnreal')).toBeTruthy()
    expect(screen.getByText('AnyTool')).toBeTruthy()
    // The scanned builds must not claim the app's own rows.
    expect(screen.getAllByText('built in')).toHaveLength(2)
  })

  it('installs the checked items with overwrite and reports back', async () => {
    const onClose = vi.fn()
    const onInstalled = vi.fn()
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={onClose} onInstalled={onInstalled} />)
    await waitFor(() => expect(screen.getByText('DTH content')).toBeTruthy())

    // Uncheck the any-engine tool — only DTH content, the bridge + DazToUnreal install.
    const anyTool = screen.getByText('AnyTool').closest('label')!
    fireEvent.click(anyTool.querySelector('input')!)
    fireEvent.click(screen.getByRole('button', { name: /Install$/ }))

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(installUnrealDthContent).toHaveBeenCalledTimes(1)
    expect(installUnrealDthContent.mock.calls[0][0].data).toEqual({
      uprojectPath: UPROJECT,
      overwrite: true,
    })
    expect(installUnrealPlugin).toHaveBeenCalledTimes(1)
    expect(installUnrealPlugin.mock.calls[0][0].data).toEqual({
      pluginPath: 'D:/bridge/UE_5.7/Plugins/DazToUnreal',
      uprojectPath: UPROJECT,
      overwrite: true,
    })
    expect(installUnrealInteract).not.toHaveBeenCalled()
    expect(onInstalled).toHaveBeenCalledWith(true)
  })

  it('compiles the C++ contact plugin only when ticked', async () => {
    const onClose = vi.fn()
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={onClose} onInstalled={() => {}} />)
    const row = (await screen.findByText('Plugins/DTHCharacterStudioInteract')).closest('label')!
    expect(row.textContent).toContain('compiles C++')
    fireEvent.click(row.querySelector('input')!)
    fireEvent.click(screen.getByRole('button', { name: /Install$/ }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(installUnrealInteract.mock.calls[0][0].data).toEqual({ uprojectPath: UPROJECT })
  })

  it('stops the compile on request, and with it the rest of the run', async () => {
    const onClose = vi.fn()
    const onInstalled = vi.fn()
    // The compile runs until it is told to stop, then answers "stopped".
    let answer: (files: number | null) => void = () => {}
    installUnrealInteract.mockImplementationOnce(
      () => new Promise<number | null>((resolve) => (answer = resolve)),
    )
    cancelUnrealInteractBuild.mockImplementationOnce(async () => {
      answer(null)
      return true
    })
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={onClose} onInstalled={onInstalled} />)
    const row = (await screen.findByText('Plugins/DTHCharacterStudioInteract')).closest('label')!
    fireEvent.click(row.querySelector('input')!)
    // Nothing to stop before the run, and nothing while the copies before
    // the compile run.
    expect(screen.queryByRole('button', { name: 'Stop compiling' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Install$/ }))

    fireEvent.click(await screen.findByRole('button', { name: 'Stop compiling' }))
    await waitFor(() => expect(toast.info).toHaveBeenCalledTimes(1))
    expect(cancelUnrealInteractBuild.mock.calls[0][0].data).toEqual({ uprojectPath: UPROJECT })
    // What ran before the compile is installed and reported; the two plugin
    // builds behind it never started.
    const text = toast.info.mock.calls[0][0] as string
    expect(text).toContain('Compiling was stopped')
    expect(text).toContain('DTH content (12 files)')
    expect(text).toContain('2 more items were not started')
    expect(installUnrealPlugin).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(onInstalled).toHaveBeenCalledWith(true)
    // The drawer stays, with what the stop kept from installing still ticked.
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('button', { name: /Install$/ })).toBeTruthy())
    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox')
    expect(boxes.map((box) => box.checked)).toEqual([false, false, true, true, true])
  })

  it('goes on with the run when there was no compile left to stop', async () => {
    const onClose = vi.fn()
    let answer: (files: number | null) => void = () => {}
    installUnrealInteract.mockImplementationOnce(
      () => new Promise<number | null>((resolve) => (answer = resolve)),
    )
    // Too late: the compile had finished and the copy into the project ran.
    cancelUnrealInteractBuild.mockResolvedValueOnce(false)
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={onClose} onInstalled={() => {}} />)
    const row = (await screen.findByText('Plugins/DTHCharacterStudioInteract')).closest('label')!
    fireEvent.click(row.querySelector('input')!)
    fireEvent.click(screen.getByRole('button', { name: /Install$/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Stop compiling' }))
    await waitFor(() => expect(cancelUnrealInteractBuild).toHaveBeenCalledTimes(1))
    answer(48)
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(installUnrealPlugin).toHaveBeenCalledTimes(2)
    expect(toast.info).not.toHaveBeenCalled()
    expect(toast.success.mock.calls[0][0]).toContain('DTH Character Studio Interact (48 files)')
  })

  it('pre-ticks an outdated contact plugin', async () => {
    unrealProjectState.mockResolvedValueOnce({
      ...state,
      engineAssociation: '5.7',
      dthPresent: true,
      installedPlugins: ['DTHCharacterStudioInteract'],
      bridgeVersion: 0,
      interactVersion: UNREAL_INTERACT_VERSION - 1,
      interactBuildId: '47537391',
    })
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    const row = (await screen.findByText('Plugins/DTHCharacterStudioInteract')).closest('label')!
    expect(row.querySelector('input')!.checked).toBe(true)
    expect(row.textContent).toContain('out of date')
  })

  it('pre-ticks a current contact plugin whose binaries are for another engine build', async () => {
    // The project moved from 5.6 to 5.7: the Version still matches, and Unreal
    // refuses the binaries. Only the BuildId says so.
    unrealProjectState.mockResolvedValueOnce({
      ...state,
      engineAssociation: '5.7',
      dthPresent: true,
      installedPlugins: ['DTHCharacterStudioInteract'],
      bridgeVersion: 0,
      interactVersion: UNREAL_INTERACT_VERSION,
      interactBuildId: '43139311',
    })
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    const row = (await screen.findByText('Plugins/DTHCharacterStudioInteract')).closest('label')!
    expect(row.querySelector('input')!.checked).toBe(true)
    expect(row.textContent).toContain('compiled for another engine build')
  })

  it('leaves a current contact plugin for this engine build alone', async () => {
    unrealProjectState.mockResolvedValueOnce({
      ...state,
      engineAssociation: '5.7',
      dthPresent: true,
      installedPlugins: ['DTHCharacterStudioInteract'],
      bridgeVersion: 0,
      interactVersion: UNREAL_INTERACT_VERSION,
      interactBuildId: '47537391',
    })
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    const row = (await screen.findByText('Plugins/DTHCharacterStudioInteract')).closest('label')!
    expect(row.querySelector('input')!.checked).toBe(false)
    expect(row.textContent).toContain('installed — a check overwrites it')
  })

  it('leaves an already-installed item unticked — and installs it when ticked', async () => {
    // The studio's own plugin is an ITEM, not a side effect of sending a
    // character: it lands in the user's `Plugins/` only because they ticked it.
    // A project that already has the CURRENT copy is not missing it, so the
    // drawer says so and leaves the row off — re-installing is a deliberate
    // tick, never the default.
    unrealProjectState.mockResolvedValueOnce({
      ...state,
      engineAssociation: '5.7',
      dthPresent: false,
      installedPlugins: ['DTHCharacterStudioRunner'],
      bridgeVersion: UNREAL_BRIDGE_VERSION,
    })
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    await waitFor(() => expect(screen.getByText('Plugins/DTHCharacterStudioRunner')).toBeTruthy())

    const row = screen.getByText('Plugins/DTHCharacterStudioRunner').closest('label')!
    expect(row.textContent).toContain('Plugins/DTHCharacterStudioRunner')
    // Marked as OURS: every other row is a plugin the user downloaded and
    // pointed the studio at, and this one arrives out of the app itself.
    expect(row.textContent).toContain('built in')
    expect(row.textContent).toContain('installed — a check overwrites it')
    expect(row.querySelector('input')!.checked).toBe(false)

    // Ticking it is what installs it.
    fireEvent.click(row.querySelector('input')!)
    fireEvent.click(screen.getByRole('button', { name: /Install$/ }))
    await waitFor(() => expect(installUnrealBridge).toHaveBeenCalledTimes(1))
    expect(installUnrealBridge.mock.calls[0][0].data).toEqual({ uprojectPath: UPROJECT })
  })

  it('lists every build UNCHECKED when the engine association is a source-build GUID', async () => {
    unrealProjectState.mockResolvedValueOnce({
      ...state,
      engineAssociation: '{1AC42E62-5A4F-2D31-A3C4-9DA2BBBB78A2}',
      dthPresent: false,
      installedPlugins: [],
      bridgeVersion: 0,
    })
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    await waitFor(() => expect(screen.getByText('DTH content')).toBeTruthy())

    expect(screen.getByText(/Engine version unknown/)).toBeTruthy()
    // ALL builds listed (both DazToUnreal builds + AnyTool + the studio's two).
    // Interact is not: it is compiled with the project's engine, and the
    // studio found none for a source build…
    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox')
    expect(boxes).toHaveLength(5)
    expect(screen.queryByText('Plugins/DTHCharacterStudioInteract')).toBeNull()
    // …but only the engine-independent pair starts checked: DTH content and the
    // bridge carry no binaries, so an unknown engine cannot make them wrong.
    expect(boxes.filter((box) => box.checked)).toHaveLength(2)
  })

  it('marks and unchecks a build whose binaries are for another engine build', async () => {
    // The reported failure, in the dialog it actually happened in: the engine
    // is looked up by the version the `.uproject` associates (5.7 here), and a
    // break there would silently answer "cannot tell" for every build, with
    // nothing to see.
    scanUnrealPlugins.mockResolvedValueOnce([{ ...KAWAII, buildId: '55116800' }])
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    await waitFor(() => expect(screen.getByText('KawaiiPhysics')).toBeTruthy())

    expect(screen.getByText(/built for another engine build/)).toBeTruthy()
    const kawaii = screen.getByText('KawaiiPhysics').closest('label')!.querySelector('input')!
    expect(kawaii.checked).toBe(false)
    // DTH content and the bridge are engine-independent and stay ticked.
    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox')
    expect(boxes.filter((box) => box.checked)).toHaveLength(2)
  })

  it('offers the build that FITS when two of them look identical by label', async () => {
    // Two `any engine` builds of one plugin — the underscore-versioned folders
    // the reporter had. Offering one per name is right (one install target),
    // but picking the alphabetically first one meant offering the unloadable
    // build and hiding the good one. The BuildId decides.
    scanUnrealPlugins.mockResolvedValueOnce([
      { ...KAWAII, path: 'X:/plugins/KawaiiPhysics_5_8_0/Plugins/KawaiiPhysics', buildId: '55116800' },
      { ...KAWAII, path: 'X:/plugins/KawaiiPhysics_5_7_1/Plugins/KawaiiPhysics', buildId: '47537391' },
    ])
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    await waitFor(() => expect(screen.getByText('KawaiiPhysics')).toBeTruthy())

    // ONE row, no warning on it, and pre-checked — it is the 5.7-matching build.
    expect(screen.getAllByText('KawaiiPhysics')).toHaveLength(1)
    expect(screen.queryByText(/built for another engine build/)).toBeNull()
    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox')
    expect(boxes).toHaveLength(4)
    expect(boxes.map((box) => box.checked)).toEqual([true, true, false, true])

    fireEvent.click(screen.getByRole('button', { name: /Install$/ }))
    await waitFor(() => expect(installUnrealPlugin).toHaveBeenCalledTimes(1))
    expect(installUnrealPlugin.mock.calls[0][0].data.pluginPath).toBe(
      'X:/plugins/KawaiiPhysics_5_7_1/Plugins/KawaiiPhysics',
    )
  })

  it('stays open and re-probes when an install fails (the checklist must tell the truth)', async () => {
    const onClose = vi.fn()
    installUnrealPlugin.mockRejectedValue(new Error('locked'))
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={onClose} onInstalled={() => {}} />)
    await waitFor(() => expect(screen.getByText('DTH content')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: /Install$/ }))
    // A failed item keeps the dialog open, and the state is re-read from disk.
    await waitFor(() => expect(unrealProjectState).toHaveBeenCalledTimes(2))
    expect(onClose).not.toHaveBeenCalled()
    // Only the FAILED items stay checked for the retry — the DTH content and
    // bridge that succeeded are unchecked, so a second Install redoes just what
    // went wrong.
    await waitFor(() => {
      const boxes = screen.getAllByRole<HTMLInputElement>('checkbox')
      expect(boxes.map((box) => box.checked)).toEqual([false, false, false, true, true])
    })
  })

  it('pre-ticks an installed-but-STALE bridge (present is not the same as current)', async () => {
    // The card's amber mark says "re-install it" and points at this drawer —
    // arriving to find the very row it meant left unticked (because it IS
    // installed) would make the fix look like it wasn't offered.
    unrealProjectState.mockResolvedValueOnce({
      ...state,
      engineAssociation: '5.7',
      dthPresent: true,
      installedPlugins: ['DTHCharacterStudioRunner'],
      bridgeVersion: UNREAL_BRIDGE_VERSION - 1,
    })
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    await waitFor(() => expect(screen.getByText('Plugins/DTHCharacterStudioRunner')).toBeTruthy())

    const bridge = screen.getByText('Plugins/DTHCharacterStudioRunner').closest('label')!
    expect(bridge.textContent).toContain('out of date — a check re-installs it')
    expect(bridge.querySelector('input')!.checked).toBe(true)
    // …while the DTH content, installed and with nothing to say it is stale,
    // stays off.
    const content = screen.getByText('DTH content').closest('label')!
    expect(content.querySelector('input')!.checked).toBe(false)
  })

  it('ticks nothing (and says so) when the project already has everything', async () => {
    unrealProjectState.mockResolvedValueOnce({
      ...state,
      engineAssociation: '5.7',
      dthPresent: true,
      installedPlugins: ['DTHCharacterStudioRunner', 'DazToUnreal', 'AnyTool'],
      bridgeVersion: UNREAL_BRIDGE_VERSION,
    })
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    await waitFor(() => expect(screen.getByText('DTH content')).toBeTruthy())

    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox')
    expect(boxes.filter((box) => box.checked)).toHaveLength(0)
    // An empty checklist must not read as "the drawer couldn't work out what I
    // need" — it says which it is, and Install is off until something is ticked.
    expect(screen.getByText(/Everything is already installed/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Install$/ })).toHaveProperty('disabled', true)
  })

  it('offers the importer pipeline only while the project lacks it', async () => {
    unrealImporterPipelineState.mockResolvedValueOnce('missing')
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    const button = await screen.findByRole('button', { name: 'Install DTH importer pipeline' })
    expect(screen.getByText('not installed')).toBeTruthy()

    fireEvent.click(button)
    // Re-checked after the install, and the offer is gone.
    await waitFor(() => expect(screen.getByText('installed')).toBeTruthy())
    expect(installUnrealImporterPipeline.mock.calls[0][0].data).toEqual({ uprojectPath: UPROJECT })
    expect(screen.queryByRole('button', { name: 'Install DTH importer pipeline' })).toBeNull()
    // It is a setting, not one of the copied items.
    expect(installUnrealDthContent).not.toHaveBeenCalled()
  })

  it('still offers it when only this computer has it', async () => {
    unrealImporterPipelineState.mockResolvedValueOnce('local')
    render(<UnrealUtilsPanel open uprojectPath={UPROJECT} onClose={() => {}} onInstalled={() => {}} />)
    expect(await screen.findByText('works on this computer')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Install DTH importer pipeline' })).toBeTruthy()
  })
})
