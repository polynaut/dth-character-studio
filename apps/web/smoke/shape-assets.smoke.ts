import { expect, test } from '@playwright/test'

import { P, buildSeed } from './fixtures.ts'
import { installTauriMock } from './tauri-mock.ts'

import type { Page } from '@playwright/test'

// The project's Assets tab: always there (Attachments stays opt-in), and its
// first kind of asset is a shape — a Genesis 8 / 8.1 Daz scene.

const PICKED = 'D:/Daz Scenes/LaraCroft_G81.duf'

async function openAssets(page: Page, figureId: string) {
  const seed = buildSeed({ activeProjectFile: P.dcsp, dialogPath: PICKED })
  seed.files[PICKED] = 'scene'
  seed.sceneFigure = { id: figureId, label: figureId }
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('tab', { name: 'Assets', exact: true }).click()
}

test('a Genesis 8.1 scene becomes a shape on the Assets tab', async ({ page }) => {
  await openAssets(page, 'Genesis8_1Female')
  await expect(page.getByRole('tab')).toHaveText(['Characters', 'Assets', 'Notes', 'Operations'])
  await expect(page.getByText('No shapes yet.')).toBeVisible()

  await page.getByRole('button', { name: 'Add shape' }).click()
  const panel = page.getByRole('dialog')
  await panel.getByRole('button', { name: 'Choose Daz scene…' }).click()
  await expect(panel.getByText('Genesis 8.1 · Female')).toBeVisible()
  await panel.getByRole('button', { name: 'Add shape' }).click()

  await expect(page.getByText('1 shape', { exact: true })).toBeVisible()
  await expect(page.getByRole('tabpanel').getByText('Genesis 8.1 · Female')).toBeVisible()
  const registry = await page.evaluate(
    (p) => (window as any).__tauriMock.files.get(p) as string,
    `${P.project}/.assets/assets.json`,
  )
  expect(JSON.parse(registry)).toMatchObject([
    {
      kind: 'shape',
      shape: { genesis: 'G8.1', gender: 'female' },
      scenePath: `${P.project}/.assets/shapes/LaraCroft_G81.duf`,
    },
  ])
})

test('a Genesis 9 scene is refused with the reason', async ({ page }) => {
  await openAssets(page, 'Genesis9')
  await page.getByRole('button', { name: 'Add shape' }).click()
  const panel = page.getByRole('dialog')
  await panel.getByRole('button', { name: 'Choose Daz scene…' }).click()
  await expect(panel.getByText('A shape has to be Genesis 8 or 8.1.')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Add shape' })).toBeDisabled()
})
