import { expect, test } from '@playwright/test'

import { P, buildSeed } from './fixtures.ts'
import { DAZ6, applyReport, dazReport, playDaz, seedShape } from './shape-transfer-fixture.ts'
import { installTauriMock } from './tauri-mock.ts'

import type { Page } from '@playwright/test'
import type { TauriMockSeed } from './tauri-mock.ts'

// Shape Transfer from the character page: Daz Studio is started once, the dialog
// follows the run, and the result stays with the shape, from where it can be applied
// to a scene right away or later.

async function openCharacter(page: Page, tune: (seed: TauriMockSeed) => void = () => {}) {
  const seed = buildSeed({ activeProjectFile: P.dcsp, dazInstallFolder: DAZ6 })
  seedShape(seed)
  tune(seed)
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByText('Kira', { exact: true }).first().click()
}

const daz = (page: Page, stage: Parameters<typeof dazReport>[0]) =>
  expect.poll(() => page.evaluate(playDaz, dazReport(stage))).toBe(true)

test('a shape is transferred, and the Assets tab says so', async ({ page }) => {
  await openCharacter(page)
  await page.getByRole('button', { name: 'Shape Transfer' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('textbox', { name: 'Morph name' })).toHaveValue('Lara Croft')
  // The head morph is opt-in.
  await expect(dialog.getByRole('switch', { name: 'Create a head morph too' })).not.toBeChecked()

  await dialog.getByRole('button', { name: 'Start Daz Studio' }).click()
  await daz(page, 'waiting')
  await expect(dialog.getByText('Press Convert in Daz Studio')).toBeVisible()
  await daz(page, 'done')
  await expect(dialog.getByText('Transferred: Lara Croft Body')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Apply shape' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).last().click()

  const { launches, script } = await page.evaluate((appData) => {
    const mock = (window as any).__tauriMock
    return {
      launches: mock.calls.filter((c: any) => c.cmd === 'launch_daz_studio').map((c: any) => c.args),
      script: mock.files.get(`${appData}/shape-transfer.dsa`) as string,
    }
  }, P.appData)
  expect(launches).toEqual([
    { installFolder: DAZ6, scenePath: `${P.appData}/shape-transfer.dsa` },
  ])
  expect(script).toContain('"headMorph":false')

  const registry = await page.evaluate(
    (path) => (window as any).__tauriMock.files.get(path) as string,
    `${P.project}/.assets/assets.json`,
  )
  expect(JSON.parse(registry)[0].transfers[0].morphs[0].name).toBe('Lara Croft Body')
  await page.evaluate(() => window.history.back())
  await page.getByRole('tab', { name: 'Assets', exact: true }).click()
  await expect(page.getByText('Transferred to Genesis 9: Lara Croft Body')).toBeVisible()
})

test('measured dials become Genesis 9 dials; same-name ones only when chosen', async ({ page }) => {
  await openCharacter(page)
  await page.getByRole('button', { name: 'Shape Transfer' }).click()
  const dialog = page.getByRole('dialog')
  await expect(
    dialog.getByText('4 dials set on the shape: 2 as Genesis 9 dials, 2 in the morph'),
  ).toBeVisible()
  await dialog.getByRole('button', { name: 'Show dials' }).click()
  // The seeded Genesis 9 index has Shape Shift's Glute Width; never measured.
  await expect(dialog.getByText('same name, not measured')).toBeVisible()
  await expect(dialog.getByText('No Genesis 9 dial, so in the morph: Glute Tension.')).toBeVisible()

  // For this shape: the same-name dial becomes a Genesis 9 dial, and the shape remembers it.
  await dialog.getByRole('checkbox', { name: 'Glute Width as a Genesis 9 dial' }).check()
  await expect(
    dialog.getByText('4 dials set on the shape: 3 as Genesis 9 dials, 1 in the morph'),
  ).toBeVisible()
  // For every shape: a rule in Settings.
  await dialog.getByRole('button', { name: 'Always dial' }).first().click()
  await expect(dialog.getByText('rule in Settings')).toBeVisible()

  await dialog.getByRole('button', { name: 'Start Daz Studio' }).click()
  await daz(page, 'waiting')
  const { script, registry, settings } = await page.evaluate(
    ({ appData, project }) => {
      const files = (window as any).__tauriMock.files
      return {
        script: files.get(`${appData}/shape-transfer.dsa`) as string,
        registry: files.get(`${project}/.assets/assets.json`) as string,
        settings: files.get(`${appData}/settings.json`) as string,
      }
    },
    { appData: P.appData, project: P.project },
  )
  expect(script).toContain('"resetDials":["Pelvic Length","PBMLegsLength","Glute Width"]')
  expect(JSON.parse(registry)[0].transferChoices).toEqual({ 'Glute Width': 'dial' })
  expect(JSON.parse(settings).transferAsDial).toEqual(['Pelvic Length'])
})

test('an earlier transfer is applied to one of the scenes', async ({ page }) => {
  const seed = buildSeed({
    demo: true, // the character with a second scene
    extraScene: true,
    activeProjectFile: P.dcsp,
    dazInstallFolder: DAZ6,
  })
  seedShape(seed, ['Slim Body', 'Lara Croft Body'])
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByText('Kira', { exact: true }).first().click()
  await page.getByRole('button', { name: 'Shape Transfer' }).click()
  const dialog = page.getByRole('dialog')
  await dialog
    .getByRole('listitem')
    .filter({ hasText: 'Lara Croft Body' })
    .getByRole('button', { name: 'Apply to a scene' })
    .click()

  // What Genesis 9 gets, and what it doesn't, before anything is started.
  const row = (name: string) => dialog.getByRole('row').filter({ hasText: name })
  await expect(row('Pelvic Length')).toHaveText(/140 %\s*140 %/)
  await expect(row('Legs Length')).toHaveText(/× 0\.83\s*50 %\s*42 %/)
  await expect(row('Areola Size')).toHaveText(/→ Nipples Areolae Diameter × 0\.43\s*70 %\s*\+ 30 %/)
  await expect(row('Nipples Tip Adjust')).toContainText('not transferred')
  // A scene of the character has its anatomy already: no geograft offered.
  await expect(dialog.getByRole('checkbox', { name: /^Add / })).toHaveCount(0)

  await dialog.getByRole('combobox', { name: 'Apply to scene' }).click()
  const second = P.scene2.slice(P.scene2.lastIndexOf('/') + 1).replace('.duf', '')
  await page.getByRole('option', { name: second }).click()
  await dialog.getByRole('button', { name: 'Apply shape' }).click()
  await expect.poll(() => page.evaluate(playDaz, applyReport())).toBe(true)
  await expect(dialog.getByText(`Lara Croft Body is on ${second}`)).toBeVisible()
  await expect(dialog.getByText('not saved')).toBeVisible()
  await expect(dialog.getByText(/no such dial: Pelvic Length/)).toBeVisible()
  await expect(dialog.getByText(/add up with this one: Body Strong 50 %/)).toBeVisible()

  const script = await page.evaluate(
    (path) => (window as any).__tauriMock.files.get(path) as string,
    `${P.appData}/apply-shape.dsa`,
  )
  expect(script).toContain(P.scene2)
  await dialog.getByRole('button', { name: 'Another scene' }).click()
  await expect(dialog.getByRole('button', { name: 'Apply shape' })).toBeVisible()
})

test('a shape card puts its shape on a fresh Genesis 9', async ({ page }) => {
  const seed = buildSeed({ activeProjectFile: P.dcsp, dazInstallFolder: DAZ6 })
  seedShape(seed)
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('tab', { name: 'Assets', exact: true }).click()
  await page.getByRole('button', { name: 'Transfer to G9' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Start Daz Studio' }).click()
  await daz(page, 'done')
  await expect(dialog.getByText('on a fresh Genesis 9, or do that later')).toBeVisible()
  // No scene to pick: the target is the new one.
  await expect(dialog.getByRole('combobox', { name: 'Apply to scene' })).toHaveCount(0)
  // The shape is female: her geograft is offered, off until ticked.
  const graft = dialog.getByRole('checkbox', { name: 'Add Golden Palace' })
  await expect(graft).not.toBeChecked()
  await graft.check()
  await dialog.getByRole('button', { name: 'Apply shape' }).click()
  await expect
    .poll(() => page.evaluate(playDaz, applyReport('2a-Golden Palace Smart_Vanilla.duf')))
    .toBe(true)
  await expect(dialog.getByText('Lara Croft Body is on a new Genesis 9')).toBeVisible()
  await expect(dialog.getByText('Golden Palace is fitted too')).toBeVisible()
  await expect(dialog.getByText('scene of a new character')).toBeVisible()

  const script = await page.evaluate(
    (path) => (window as any).__tauriMock.files.get(path) as string,
    `${P.appData}/apply-shape.dsa`,
  )
  expect(script).toContain('"scenePath":""')
  expect(script).toContain('"graft":"Golden Palace"')
  await dialog.getByRole('button', { name: 'Done' }).click()
  // Applied from the card later: the earlier transfer is listed for the new target.
  await page.getByRole('button', { name: 'Transfer to G9' }).click()
  await expect(dialog.getByRole('button', { name: 'Apply to a new Genesis 9' })).toBeVisible()
  // Asked right under the list too, and the same choice as on the apply step.
  await dialog.getByRole('checkbox', { name: 'Add Golden Palace' }).check()
  await dialog.getByRole('button', { name: 'Apply to a new Genesis 9' }).click()
  await expect(dialog.getByRole('checkbox', { name: 'Add Golden Palace' })).toBeChecked()
})

test('a male shape offers Dicktator instead', async ({ page }) => {
  const seed = buildSeed({ activeProjectFile: P.dcsp, dazInstallFolder: DAZ6 })
  seedShape(seed, ['Lara Croft Body'])
  const registry = `${P.project}/.assets/assets.json`
  seed.files[registry] = seed.files[registry].replace('"female"', '"male"')
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('tab', { name: 'Assets', exact: true }).click()
  await page.getByRole('button', { name: 'Transfer to G9' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('checkbox', { name: 'Add Dicktator' })).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: 'Add Golden Palace' })).toHaveCount(0)
})

test('a cancelled conversion can be tried again', async ({ page }) => {
  await openCharacter(page)
  await page.getByRole('button', { name: 'Shape Transfer' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Start Daz Studio' }).click()
  await daz(page, 'failed')
  await expect(dialog.getByText('The shape was not transferred')).toBeVisible()
  await dialog.getByRole('button', { name: 'Try again' }).click()
  await expect(dialog.getByRole('button', { name: 'Start Daz Studio' })).toBeEnabled()
})

test('an open Daz Studio has to be closed first', async ({ page }) => {
  await openCharacter(page)
  await page.evaluate(() => ((window as any).__tauriMock.dazRunning = true))
  await page.getByRole('button', { name: 'Shape Transfer' }).click()
  const start = page.getByRole('dialog').getByRole('button', { name: 'Start Daz Studio' })
  await expect(start).toBeDisabled()
  await page.evaluate(() => ((window as any).__tauriMock.dazRunning = false))
  await expect(start).toBeEnabled()
})

test('without the utility the button is off and says why', async ({ page }) => {
  await openCharacter(page, (seed) => {
    delete seed.files[`${DAZ6}/plugins/dsp_dzshapetransfer.dll`]
  })
  const button = page.getByRole('button', { name: 'Shape Transfer' })
  await expect(button).toBeDisabled()
  await expect(button).toHaveAttribute('title', /no Shape Transfer utility/)
})

test('a shape of the other gender offers no transfer', async ({ page }) => {
  await openCharacter(page, (seed) => {
    const registry = `${P.project}/.assets/assets.json`
    seed.files[registry] = seed.files[registry].replace('"female"', '"male"')
  })
  await expect(page.getByRole('button', { name: 'Add scene' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Shape Transfer' })).toHaveCount(0)
})
