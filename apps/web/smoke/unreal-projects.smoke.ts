// Playwright drives a real browser: every action below is ORDERED by
// definition — a cursor glide is frames in sequence, a scroll-settle loop
// converges by re-measuring after each nudge. `Promise.all` over these is not a
// faster version of the same thing, it is a different (broken) script.
/* oxlint-disable no-await-in-loop */
import { expect, test } from '@playwright/test'

import { P, UPROJECT, buildSeed } from './fixtures.ts'
import { installTauriMock } from './tauri-mock.ts'
import { UNREAL_BRIDGE_VERSION } from '../src/lib/rom/unreal-jobs.ts'

// The project window's Unreal-projects footer bar: unlinking a project pauses
// on a confirm dialog (the same recipe as removing a Daz scene / Houdini
// project from a character) — links only, the files always stay on disk.

test('unreal unlink pauses on a confirm dialog', async ({ page }) => {
  await page.addInitScript(
    installTauriMock,
    buildSeed({ activeProjectFile: P.dcsp, unrealProjects: [UPROJECT] }),
  )
  await page.goto('/')
  await expect(page.getByText('DemoGame', { exact: true })).toBeVisible()

  // Cancel keeps the link.
  await page.getByRole('button', { name: 'Unlink DemoGame' }).click()
  await expect(page.getByRole('dialog', { name: 'Unlink Unreal project?' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('DemoGame', { exact: true })).toBeVisible()

  // Confirm actually unlinks.
  await page.getByRole('button', { name: 'Unlink DemoGame' }).click()
  await page.getByRole('button', { name: 'Unlink', exact: true }).click()
  await expect(page.getByText('Unlinked Unreal project')).toBeVisible()
  await expect(page.getByText('DemoGame', { exact: true })).toHaveCount(0)
})

test('the Utils drawer offers DTH content + the engine-matched plugin builds', async ({
  page,
}) => {
  const bridge = 'D:/Unreal Plugins/DazToUnrealBridge'
  const ue57 = 'C:/Program Files/Epic Games/UE_5.7'
  const seed = buildSeed({
    activeProjectFile: P.dcsp,
    unrealEngineInstalls: [{ version: '5.7', path: ue57 }],
    unrealProjects: [UPROJECT], // seeded with EngineAssociation 5.7
    unrealPluginFolders: [bridge],
    unrealPlugins: [
      {
        name: 'DazToUnreal',
        path: `${bridge}/UE_5.7/Plugins/DazToUnreal`,
        engineVersion: '5.7',
        sourceFolder: bridge,
      },
      // The other build in the multi-build root — must NOT be offered.
      {
        name: 'DazToUnreal',
        path: `${bridge}/UE_5.6/Plugins/DazToUnreal`,
        engineVersion: '5.6',
        sourceFolder: bridge,
      },
    ],
  })
  // The importer pipeline is added to the engine's own defaults.
  seed.files[`${ue57}/Engine/Config/BaseEngine.ini`] = `[/Script/InterchangeEngine.InterchangeProjectSettings]
ContentImportSettings=(PipelineStacks=(("Assets", (Pipelines=("/I/A.A")))))
`
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await expect(page.getByText('DemoGame', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Utils for DemoGame' }).click()
  const dialog = page.getByRole('dialog', { name: /Unreal project utils/ })
  await expect(dialog).toBeVisible()
  // The engine is read from the .uproject; the project holds NONE of the three,
  // so every offered item is pre-checked, and only the 5.7 build of the bridge
  // plugin is offered (one row, not two). Four rows: DTH content, the studio's
  // own DTHCharacterStudioRunner and DTHCharacterStudioInteract, that one build.
  await expect(dialog.getByText('Unreal Engine 5.7')).toBeVisible()
  const boxes = dialog.getByRole('checkbox')
  await expect(boxes).toHaveCount(4)
  for (const i of [0, 1, 3]) await expect(boxes.nth(i)).toBeChecked()
  // The C++ plugin compiles on install, so it is opt-in.
  await expect(boxes.nth(2)).not.toBeChecked()
  await boxes.nth(2).check()

  // The importer pipeline is a project setting with its own check and button;
  // once written, the check reads it back and the button goes away.
  const pipeline = dialog.getByRole('button', { name: 'Install DTH importer pipeline' })
  await pipeline.click()
  await expect(page.getByText(/DTH importer pipeline installed/)).toBeVisible()
  await expect(pipeline).toHaveCount(0)

  await dialog.getByRole('button', { name: 'Install', exact: true }).click()
  // Success toast names every install; the drawer closes.
  await expect(page.getByText(/Installed into DemoGame/)).toBeVisible()
  await expect(page.getByText(/DTH content \(7 files\)/)).toBeVisible()
  await expect(page.getByText(/DazToUnreal \(3 files\)/)).toBeVisible()
  // The bridge is written by the FS layer, not by a native install command —
  // the one item whose whole install path runs above the mocked boundary.
  await expect(page.getByText(/DTH Character Studio Runner \(3 files\)/)).toBeVisible()
  await expect(page.getByText(/DTH Character Studio Interact \(48 files\)/)).toBeVisible()
  await expect(dialog).toHaveCount(0)
})

test('a running compile of the contact plugin can be stopped from the drawer', async ({ page }) => {
  // The stretch the component tests mock away: the fake's wire answers (`null`
  // for a stopped compile, `true` for the stop) through the zod parse into the
  // drawer.
  const ue57 = 'C:/Program Files/Epic Games/UE_5.7'
  const seed = buildSeed({
    activeProjectFile: P.dcsp,
    unrealEngineInstalls: [{ version: '5.7', path: ue57 }],
    unrealProjects: [UPROJECT],
  })
  seed.unrealInteractCompileHangs = true
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('button', { name: 'Utils for DemoGame' }).click()
  const dialog = page.getByRole('dialog', { name: /Unreal project utils/ })
  const boxes = dialog.getByRole('checkbox')
  await expect(boxes).toHaveCount(3)
  await boxes.nth(2).check()
  await dialog.getByRole('button', { name: 'Install', exact: true }).click()

  await dialog.getByRole('button', { name: 'Stop compiling' }).click()
  await expect(page.getByText(/Compiling was stopped/)).toBeVisible()
  // What ran before the compile is in the project; the plugin is not, and its
  // row is still ticked for the next try.
  await expect(page.getByText(/DTH content \(7 files\)/)).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Install', exact: true })).toBeEnabled()
  await expect(boxes.nth(2)).toBeChecked()
  await expect(boxes.nth(0)).not.toBeChecked()
  const mock = await page.evaluate(() => (window as any).__tauriMock)
  expect(mock.calls.filter((c: { cmd: string }) => c.cmd === 'cancel_unreal_interact_build')).toEqual([
    { cmd: 'cancel_unreal_interact_build', args: { uprojectPath: UPROJECT } },
  ])
  expect(mock.unhandled).toEqual([])
})

test('the Install tab judges plugin builds by BuildId, not by their folder name', async ({
  page,
}) => {
  // The whole path, unmocked above the native boundary: the fake's wire shape →
  // the zod schema → `buildUnrealScan` → the drawer. The component tests can't
  // prove this stretch — they mock `detectUnrealEngines` — and it is precisely
  // where the check was inert once already (a mapper that named its fields
  // dropped `buildId` on the way to the UI). See `.ai/gotchas.md`.
  const plugins = 'D:/Unreal Plugins'
  const ue57 = 'C:/Program Files/Epic Games/UE_5.7'
  const seed = buildSeed({
    activeProjectFile: P.dcsp,
    unrealProjects: [UPROJECT], // seeded with EngineAssociation 5.7
    unrealPluginFolders: [plugins],
    unrealEngineInstalls: [{ version: '5.7', path: ue57, buildId: '47537391' }],
    unrealPlugins: [
      // Underscore-versioned folders: NEITHER reads as a version, so the label
      // says `any engine` for both and only the BuildId separates them.
      {
        name: 'KawaiiPhysics',
        path: `${plugins}/KawaiiPhysics_5_8_0/Plugins/KawaiiPhysics`,
        engineVersion: '',
        sourceFolder: plugins,
        buildId: '55116800',
      },
      // Two builds of ONE plugin, and the alphabetically first is the wrong
      // one — offering it and hiding the other is the bug this ranking fixes.
      {
        name: 'DazToUnreal',
        path: `${plugins}/DazToUnreal_5_8/Plugins/DazToUnreal`,
        engineVersion: '',
        sourceFolder: plugins,
        buildId: '55116800',
      },
      {
        name: 'DazToUnreal',
        path: `${plugins}/DazToUnreal_5_7/Plugins/DazToUnreal`,
        engineVersion: '',
        sourceFolder: plugins,
        buildId: '47537391',
      },
    ],
  })
  seed.files[`${ue57}/Engine/Build/Build.version`] = '{}'

  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await expect(page.getByText('DemoGame', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Utils for DemoGame' }).click()
  const dialog = page.getByRole('dialog', { name: /Unreal project utils/ })
  await expect(dialog).toBeVisible()

  // KawaiiPhysics has only a 5.8 build: listed, marked, and NOT pre-checked —
  // a warning, never a refusal.
  const kawaii = dialog.locator('li').filter({ hasText: 'KawaiiPhysics' })
  await expect(kawaii.getByText('built for another engine build')).toBeVisible()
  await expect(kawaii.getByRole('checkbox')).not.toBeChecked()

  // DazToUnreal has both: exactly one row, unmarked and pre-checked, because
  // the 5.7-matching build won the pick.
  const bridge = dialog.locator('li').filter({ hasText: 'DazToUnreal' })
  await expect(bridge).toHaveCount(1)
  await expect(bridge.getByText('built for another engine build')).toHaveCount(0)
  await expect(bridge.getByRole('checkbox')).toBeChecked()
})

test('a project holding an OLD bridge is flagged on its card', async ({ page }) => {
  // The studio ships that plugin, so a project keeps whatever was installed the
  // day it was installed — and an out-of-date bridge imports with older rules
  // or refuses the job outright. The card says so; Utils → Install is the fix,
  // and the mark opens it.
  const seed = buildSeed({ activeProjectFile: P.dcsp, unrealProjects: [UPROJECT] })
  const dir = UPROJECT.replace(/\/[^/]*$/, '')
  seed.files[`${dir}/Plugins/DTHCharacterStudioRunner/DTHCharacterStudioRunner.uplugin`] = JSON.stringify({
    Version: 0.5,
  })
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await expect(page.getByText('DemoGame', { exact: true })).toBeVisible()
  const mark = page.getByLabel(/Needs attention: bridge plugin out of date/)
  await expect(mark).toBeVisible()
  // The mark IS the way in — clicking it opens the drawer that fixes it, with
  // the stale bridge re-ticked despite being installed.
  await mark.click()
  const drawer = page.getByRole('dialog', { name: /Unreal project utils/ })
  const bridge = drawer.locator('li').filter({ hasText: 'DTH Character Studio Runner' })
  await expect(bridge.getByText('out of date — a check re-installs it')).toBeVisible()
  await expect(bridge.getByRole('checkbox')).toBeChecked()
})

test('a project with the CURRENT bridge — and one with none — are not flagged', async ({
  page,
}) => {
  // 0 is "no bridge", which is not "out of date": different message, different
  // fix, and crying wolf on a project nobody has installed into is noise.
  const seed = buildSeed({ activeProjectFile: P.dcsp, unrealProjects: [UPROJECT] })
  const dir = UPROJECT.replace(/\/[^/]*$/, '')
  seed.files[`${dir}/Plugins/DTHCharacterStudioRunner/DTHCharacterStudioRunner.uplugin`] = JSON.stringify({
    Version: UNREAL_BRIDGE_VERSION,
  })
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await expect(page.getByText('DemoGame', { exact: true })).toBeVisible()
  await expect(page.getByLabel(/bridge plugin out of date/)).toHaveCount(0)
  // The card DOES mark this project — it has no DTH content — but for the other
  // reason, and with the other fix. One mark, two messages.
  await expect(page.getByLabel(/Needs attention: DTH content not installed/)).toBeVisible()
  // …and the drawer it opens leaves the CURRENT bridge alone: installed and not
  // stale is not "missing".
  await page.getByLabel(/Needs attention: DTH content not installed/).click()
  const drawer = page.getByRole('dialog', { name: /Unreal project utils/ })
  const bridge = drawer.locator('li').filter({ hasText: 'DTH Character Studio Runner' })
  await expect(bridge.getByRole('checkbox')).not.toBeChecked()
  await expect(drawer.locator('li').filter({ hasText: 'DTH content' }).getByRole('checkbox')).toBeChecked()
})
