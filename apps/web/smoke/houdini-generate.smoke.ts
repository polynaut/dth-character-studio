import { expect, test } from '@playwright/test'

import { P, buildSeed } from './fixtures.ts'
import { installTauriMock } from './tauri-mock.ts'

import type { Page } from '@playwright/test'

// `exact: true` throughout: the dialog's own InfoPopup trigger is a button named
// "Generate Houdini project — more information", which a substring match (the
// Playwright default) resolves alongside the real Generate button.

// Generate project, through the real dialog: which Daz scene the new network
// imports, and where Houdini is told to write.
//
// Everything worth asserting reaches the native layer in ONE argument —
// `prefillJson`, the values hython stamps onto the fresh network — so these
// specs read it back out of the recorded call rather than pretending to run
// Houdini.

const commandCalls = (page: Page, cmd: string) =>
  page.evaluate(
    (c) =>
      ((window as any).__tauriMock.calls as Array<{ cmd: string; args: any }>)
        .filter((call) => call.cmd === c)
        .map((call) => call.args),
    cmd,
  )

/** The prefill the studio sent with the last Generate. */
async function lastPrefill(page: Page): Promise<Record<string, string>> {
  const calls = await commandCalls(page, 'create_houdini_project')
  expect(calls.length).toBeGreaterThan(0)
  return JSON.parse(calls[calls.length - 1].request.prefillJson) as Record<string, string>
}

/** Generate runs hython, so the fixture needs an installation and its
 *  VERSION-MATCHED documents folder — the api layer refuses without both. */
const HOUDINI_INSTALL = 'C:/Program Files/Side Effects Software/Houdini 22.0.368'
const HOUDINI_DOCS = 'C:/Users/You/Documents/houdini22.0'

async function openGenerateDialog(
  page: Page,
  opts: { extraScene?: boolean; noProjects?: boolean } = {},
) {
  const seed = buildSeed({
    activeProjectFile: P.dcsp,
    demo: true,
    extraScene: opts.extraScene,
    // Generate is offered only once a Daz export is on disk.
    landedExports: true,
  })
  const settingsPath = `${P.appData}/settings.json`
  seed.files[settingsPath] = JSON.stringify({
    ...JSON.parse(seed.files[settingsPath] ?? '{}'),
    houdiniInstallFolder: HOUDINI_INSTALL,
    houdiniDocsFolder: HOUDINI_DOCS,
  })
  if (opts.noProjects) {
    // The FIRST-project state: the demo character links one Houdini project,
    // so a character with none has to be built by hand.
    const charPath = `${P.charFolder}/Kira.json`
    const char = JSON.parse(seed.files[charPath] ?? '{}') as Record<string, unknown>
    char.houdiniProjects = []
    seed.files[charPath] = JSON.stringify(char, null, 2)
  }
  seed.files[`${HOUDINI_INSTALL}/bin/hython.exe`] = 'hython-exe-fixture'
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await expect(page.getByText(/custom ROM frames/)).toBeVisible()
  await page.getByRole('button', { name: 'Generate project' }).click()
  return page.getByRole('dialog')
}

test('without a Daz export on disk, Generate project is off and says why', async ({ page }) => {
  // A project generated before the first export comes out wired but unloaded,
  // so the button waits for the export instead of offering that.
  await page.addInitScript(installTauriMock, buildSeed({ activeProjectFile: P.dcsp, demo: true }))
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await expect(page.getByText(/custom ROM frames/)).toBeVisible()
  const generate = page.getByRole('button', { name: 'Generate project' })
  await expect(generate).toBeDisabled()
  // A disabled kit button lets the pointer pass through, so the tooltip host
  // has to find it by its rect — a real hover in a real engine is the only
  // thing that proves the reason is actually readable.
  // Retried as a whole: the page may still be scrolling the button into view,
  // and a scroll rightly hides a tooltip — the next move brings it back.
  await expect(async () => {
    await generate.scrollIntoViewIfNeeded()
    const box = await generate.boundingBox()
    if (!box) throw new Error('Generate project has no box')
    await page.mouse.move(box.x + box.width / 2 - 2, box.y + box.height / 2)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.getByRole('tooltip')).toHaveText(
      'Export the Daz scene first with DTH Export',
      { timeout: 1500 },
    )
  }).toPass()
})

test('a single-scene character is not asked which scene — there is only one', async ({ page }) => {
  const dialog = await openGenerateDialog(page)

  await expect(dialog.getByLabel('Daz scene to import')).toHaveCount(0)
  // …but it SAYS which scene it is for. Without the picker there was nothing
  // naming the scene at all, and a generated project's whole identity is which
  // export set it imports.
  await expect(dialog).toContainText('KiraDefault_G9_GP')
  await expect(dialog).toContainText('(primary)')
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // And so does the confirmation, after the dialog is gone — with the timeline
  // AND the playbar range the saved scene reported back (the fifth report
  // segment, set from the Alembic file's own frames): the claim is the scene's
  // own answer, and this pins that the "<start>-<end>" wire form actually
  // parses into the confirmation instead of silently reading as "no range".
  await expect(
    page.getByText(/Houdini project generated for KiraDefault_G9_GP/),
  ).toBeVisible()
  await expect(
    page.getByText(/timeline at 30 fps, frames 0 – 981/),
  ).toBeVisible()

  const prefill = await lastPrefill(page)
  // The fixture's scenes sit directly in `daz3d/`, so each export subfolder is
  // the scene's own stem rather than the `primary/` of the standard layout.
  expect(prefill.dth).toBe('$HIP/daz-export/KiraDefault_G9_GP/Kira.dth')
  expect(await commandCalls(page, 'create_houdini_project')).toHaveLength(1)
})

test('the FIRST project is asked too — the primary is the default, not a decision', async ({
  page,
}) => {
  const dialog = await openGenerateDialog(page, { extraScene: true, noProjects: true })

  // TWO scenes are linked and no Houdini project is yet. This case used to skip
  // the picker and wire the primary silently — a choice made on the user's
  // behalf that nothing on screen admitted to, and that surfaced only as five
  // import paths aimed at the wrong scene inside the finished network.
  await expect(dialog.getByLabel('Daz scene to import')).toBeVisible()
  // The primary is still where it STARTS, so nothing got slower for the case
  // the old shortcut was built for: open, press Generate, and the project is
  // wired to the primary exactly as before.
  await expect(dialog.getByText(/wired to/)).toContainText('KiraDefault_G9_GP')
  await expect(dialog.getByText(/wired to/)).toContainText('(primary)')
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const prefill = await lastPrefill(page)
  expect(prefill.dth).toBe('$HIP/daz-export/KiraDefault_G9_GP/Kira.dth')
  expect(prefill.dth).not.toContain('KiraSummertide')
})

test('…and the pick is honoured on that first project', async ({ page }) => {
  // The half that makes showing the picker worth it: a character whose FIRST
  // project is for an outfit scene. Under the old rule this was unreachable —
  // the only ways to it were generating a throwaway project first, or re-aiming
  // five paths by hand in Houdini.
  const dialog = await openGenerateDialog(page, { extraScene: true, noProjects: true })

  await dialog.getByLabel('Daz scene to import').click()
  await page.getByRole('option', { name: /KiraSummertide/ }).click()
  await expect(dialog.getByText(/wired to/)).toContainText('KiraSummertide')
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const prefill = await lastPrefill(page)
  expect(prefill.dth).toBe('$HIP/daz-export/KiraSummertide_G9_GP/Kira_KiraSummertide_G9_GP.dth')
  expect(prefill.dth).not.toContain('KiraDefault')
})

test('the chosen scene decides the import paths', async ({ page }) => {
  const dialog = await openGenerateDialog(page, { extraScene: true })

  // Two scenes linked, so the picker appears, defaulting to the primary. (The
  // demo character already links a project; that no longer decides anything —
  // the two first-project specs above cover the other side.)
  const picker = dialog.getByLabel('Daz scene to import')
  await expect(picker).toBeVisible()
  // Before the pick, the summary line names the DEFAULT — the primary.
  await expect(dialog.getByText(/wired to/)).toContainText('KiraDefault_G9_GP')
  await expect(dialog.getByText(/wired to/)).toContainText('(primary)')
  await picker.click()
  await page.getByRole('option', { name: /KiraSummertide/ }).click()
  // …and it FOLLOWS the pick. This is the only path where the line can be
  // wrong: the two no-picker specs have nothing to choose, so they pass just
  // as happily against a line hardcoded to `character.scenePath` (measured —
  // that mutation left the whole file green).
  await expect(dialog.getByText(/wired to/)).toContainText('KiraSummertide')
  await expect(dialog.getByText(/wired to/)).not.toContainText('(primary)')
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // THE claim this feature is for: "which one did I just make?" is a question
  // only a multi-scene character can ask, and the confirmation outlives the
  // dialog that could have answered it. Asserting it in the single-scene spec
  // proves nothing — there, the chosen scene IS the primary.
  await expect(page.getByText(/Houdini project generated for KiraSummertide/)).toBeVisible()
  await expect(page.getByText(/Houdini project generated for KiraDefault/)).toHaveCount(0)

  // Every import path is the OUTFIT scene's export set — before the picker
  // existed these all came out as the primary's, and re-aiming them was five
  // hand edits inside Houdini.
  const prefill = await lastPrefill(page)
  const dir = '$HIP/daz-export/KiraSummertide_G9_GP'
  expect(prefill.dth).toBe(`${dir}/Kira_KiraSummertide_G9_GP.dth`)
  expect(prefill.abc).toBe(`${dir}/Kira_KiraSummertide_G9_GP.abc`)
  expect(prefill.csv).toBe(`${dir}/Kira_KiraSummertide_G9_GP_pose_asset.csv`)
  // …and NOT the primary's, which is what a project got before the picker.
  expect(prefill.dth).not.toContain('KiraDefault')
})

test('Houdini is told to write into the character export folder, not daz-export', async ({
  page,
}) => {
  // The two are different ends of the pipeline: `daz-export` holds the
  // Daz→Houdini intermediates the imports READ (large, regenerable, not backed
  // up), while `export/` is what Houdini produces for Unreal. Until v0.68 this
  // parm carried the export ROOT, quietly aiming Houdini's output into the
  // throwaway tree.
  const dialog = await openGenerateDialog(page)
  await dialog.getByRole('button', { name: 'Generate', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const prefill = await lastPrefill(page)
  // Trailing slash is load-bearing — the HDA concatenates it with the name.
  expect(prefill.exportDirectory).toBe('$JOB/export/')
  expect(prefill.exportDirectory).not.toContain('daz-export')
})
