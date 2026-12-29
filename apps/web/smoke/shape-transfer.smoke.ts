import { expect, test } from '@playwright/test'

import { P, buildSeed } from './fixtures.ts'
import { DAZ6, dazReport, playDaz, seedShape } from './shape-transfer-fixture.ts'
import { installTauriMock } from './tauri-mock.ts'

import type { Page } from '@playwright/test'
import type { TauriMockSeed } from './tauri-mock.ts'

// Shape Transfer from the character page: Daz Studio is started once, the dialog
// follows the run, and the result stays with the shape.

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
  await expect(dialog.getByText('Pelvic Length: 140 %')).toBeVisible()
  await dialog.getByRole('button', { name: 'Done' }).click()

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
  expect(JSON.parse(registry)[0].transfer.morphs[0].name).toBe('Lara Croft Body')
  await page.evaluate(() => window.history.back())
  await page.getByRole('tab', { name: 'Assets', exact: true }).click()
  await expect(page.getByText('Transferred to Genesis 9: Lara Croft Body')).toBeVisible()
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
