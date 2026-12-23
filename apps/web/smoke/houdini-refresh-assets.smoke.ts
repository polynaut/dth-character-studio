import { expect, test } from '@playwright/test'

import { P, buildSeed } from './fixtures.ts'
import { installTauriMock } from './tauri-mock.ts'

import type { Page } from '@playwright/test'
import type { TauriMockSeed } from './tauri-mock.ts'

// The General tab's "Refresh assets": the studio running the DazToHue shelf's
// OWN tool against a project, the way a user would from inside Houdini.
//
// Nothing here impersonates that tool — there is no Houdini and no shelf — so
// what these specs assert is the studio's half: that every readable project is
// offered (no check gates this one, because none can), what the request asks
// for, and that the report says only what was actually observed.

const HOUDINI_INSTALL = 'C:/Program Files/Side Effects Software/Houdini 22.0.368'
const HOUDINI_DOCS = 'C:/Users/dev/Documents/houdini22.0'
/** Where the fake's `_backup` lands for the demo character's linked project. */
const BACKUP = `${P.charFolder}/houdini/backup/Kira_dthbak.hip`

/** A readable project with the `$JOB` the studio expects — so the tab's three
 *  CHECKS are all quiet and only the refresh action is on offer. */
function healthySeed(): TauriMockSeed {
  const seed = buildSeed({ demo: true, activeProjectFile: P.dcsp })
  const settingsPath = `${P.appData}/settings.json`
  seed.files[settingsPath] = JSON.stringify({
    ...JSON.parse(seed.files[settingsPath] ?? '{}'),
    houdiniInstallFolder: HOUDINI_INSTALL,
    houdiniDocsFolder: HOUDINI_DOCS,
  })
  seed.files[`${HOUDINI_INSTALL}/bin/hython.exe`] = 'hython-exe-fixture'
  seed.materialScan = { [P.houdini]: [] }
  seed.materialJob = { [P.houdini]: P.charFolder }
  return seed
}

/** A project copied in from another one: both networks still import the old
 *  project's export, the PoseAssets carry this character's CSV, and one export
 *  node writes beside the characters folder. Measured on a real project. */
function copiedInSeed(): TauriMockSeed {
  const seed = healthySeed()
  const foreign = 'd:/other-project/matt/houdini/mattdefault.dth'
  const csv = `${P.exportDir}/primary/kira_pose_asset.csv`.toLowerCase()
  seed.materialImports = { [P.houdini]: [foreign] }
  seed.materialPoseAssets = {
    [P.houdini]: [
      { dth: foreign, csv },
      { dth: foreign, csv },
    ],
  }
  seed.materialExportDirs = {
    [P.houdini]: [`${P.charFolder}/export`.toLowerCase(), 'd:/dth projects/demo/_export'],
  }
  return seed
}

test('a project copied in from another one is flagged in the drawer and can be rewired', async ({
  page,
}) => {
  // The card said "Needs attention" while this tab said "Nothing to fix —
  // every check already passes": no row owned what the card counted.
  await page.addInitScript(installTauriMock, copiedInSeed())
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await page.getByText(/custom ROM frames/).waitFor()
  await page.getByRole('button', { name: /^Utils/ }).click()
  const drawer = page.getByRole('dialog')

  await expect(drawer.getByText('Network wiring')).toBeVisible()
  await expect(drawer.getByText('3 to rewire')).toBeVisible()
  await expect(drawer.getByText(/imports a Daz export outside this character's/)).toBeVisible()
  await expect(drawer.getByText(/2 PoseAsset nodes read another export set's CSV/)).toBeVisible()
  await expect(drawer.getByText(/writes to d:\/dth projects\/demo\/_export/)).toBeVisible()
  await expect(drawer.getByText('1 of 4 checks need fixing')).toBeVisible()
  await expect(drawer.getByText('Nothing to fix — every check already passes.')).toHaveCount(0)

  await drawer.getByRole('button', { name: 'Rewire to this character' }).click()
  const confirm = page.getByRole('dialog', { name: 'Rewire this project to the character?' })
  await confirm.getByRole('button', { name: 'Dry run' }).click()
  await expect(confirm.getByText('Dry run — nothing was written')).toBeVisible()
  await expect(confirm.getByText('1 parameter would change')).toBeVisible()

  // What the Python is asked: this character's roots, and values anchored on
  // the project's own variables.
  expect(await lastRequest(page)).toMatchObject({
    op: 'rewire',
    dryRun: true,
    targets: [
      {
        hipPath: P.houdini,
        jobDir: P.charFolder,
        exportRoot: P.exportDir,
        finalExportDir: `${P.charFolder}/export`,
        values: { exportDirectory: '$JOB/export/' },
      },
    ],
  })

  await confirm.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('Rewired 1 parameter to this character.')).toBeVisible()
  expect(await lastRequest(page)).toMatchObject({ op: 'rewire', dryRun: false })
})

test('a project repointed by hand can still have its shape names translated from an older export', async ({
  page,
}) => {
  // Nothing in such a project names the old export any more, so no check
  // flags it — the old names need a source the user picks.
  const seed = healthySeed()
  const OLD = 'D:/other-project/matt/houdini/MattDefault.dth'
  seed.dialogPath = OLD
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await page.getByText(/custom ROM frames/).waitFor()
  await page.getByRole('button', { name: /^Utils/ }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByText('Nothing to fix — every check already passes.')).toBeVisible()

  await drawer.getByRole('button', { name: 'Rewire to this character' }).click()
  const confirm = page.getByRole('dialog', { name: 'Rewire this project to the character?' })
  // Nothing to rewire and no source picked: there is nothing a run could do.
  await expect(confirm.getByRole('button', { name: 'Dry run' })).toBeDisabled()

  await confirm.getByRole('button', { name: 'Browse…' }).click()
  await confirm.getByRole('button', { name: 'Dry run' }).click()
  await expect(confirm.getByText('Dry run — nothing was written')).toBeVisible()
  expect(await lastRequest(page)).toMatchObject({
    op: 'rewire',
    dryRun: true,
    targets: [{ hipPath: P.houdini, namesFrom: OLD }],
  })
})

test('Rewire is held back while $JOB is wrong — the new paths are anchored on it', async ({ page }) => {
  const seed = copiedInSeed()
  seed.materialJob = { [P.houdini]: 'D:/other-project/matt' }
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await page.getByText(/custom ROM frames/).waitFor()
  await page.getByRole('button', { name: /^Utils/ }).click()
  const drawer = page.getByRole('dialog')

  await expect(drawer.getByText('Network wiring')).toBeVisible()
  await expect(drawer.getByRole('button', { name: 'Rewire to this character' })).toBeDisabled()
  await expect(drawer.getByText('2 of 4 checks need fixing')).toBeVisible()
})

/** Open the drawer (it opens on General) and get to the refresh confirm modal. */
async function openRefresh(page: Page, seed: TauriMockSeed) {
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await page.getByText(/custom ROM frames/).waitFor()
  await page.getByRole('button', { name: /^Utils/ }).click()
  const drawer = page.getByRole('dialog')
  // The scan landed and found nothing to fix — the refresh is offered anyway.
  await expect(drawer.getByText('Nothing to fix — every check already passes.')).toBeVisible()

  await drawer.getByRole('button', { name: 'Refresh assets' }).click()
  return {
    drawer,
    confirm: page.getByRole('dialog', { name: 'Refresh the DazToHue assets?' }),
  }
}

/**
 * The last material-utility request the studio wrote.
 *
 * Read from the fake's own record, not from its filesystem: the studio deletes
 * the request file as soon as the run returns.
 */
async function lastRequest(page: Page) {
  return page.evaluate(() => {
    const seen = (window as any).__tauriMock.materialRequests as Array<Record<string, unknown>>
    return seen[seen.length - 1]
  })
}

test('a run asks for every readable project and reports the tool that ran', async ({ page }) => {
  const { drawer, confirm } = await openRefresh(page, healthySeed())
  await expect(confirm.getByText('Kira.hip')).toBeVisible()

  await confirm.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('1 project refreshed and saved.')).toBeVisible()

  // The op and its targets come off the request file the real Python reads.
  const request = await lastRequest(page)
  expect(request.op).toBe('refresh')
  expect(request.dryRun).toBe(false)
  expect(request.targets).toEqual([{ hipPath: P.houdini }])

  // Reported by what happened: the tool that ran, and that the scene came back
  // modified — never a claim about WHAT the third-party tool changed. The modal
  // closed on success, so the report is the drawer's.
  await expect(drawer.getByText(/Refresh Assets.*ran/)).toBeVisible()
  await expect(drawer.getByText(/reported changes and was saved/)).toBeVisible()
})

test('a project the shelf tool was not found for names what WAS on the shelf', async ({ page }) => {
  const seed = healthySeed()
  seed.materialRefresh = {
    [P.houdini]: {
      ok: false,
      error: 'No "Refresh Assets" tool was found on the DazToHue shelf.',
      availableTools: ['DazToHue', 'Open Documentation'],
    },
  }
  const { confirm } = await openRefresh(page, seed)
  await confirm.getByRole('button', { name: 'Run', exact: true }).click()

  await expect(page.getByText('1 of 1 projects failed — see below.')).toBeVisible()
  // The one failure the user can act on, so it is a diagnosis and not a wall.
  await expect(
    confirm.getByText(/On the DazToHue shelf hython could see: DazToHue, Open Documentation\./),
  ).toBeVisible()
})

test('a dry run runs the tool and saves nothing', async ({ page }) => {
  const { confirm } = await openRefresh(page, healthySeed())
  await confirm.getByRole('button', { name: 'Dry run' }).click()

  // The honest wording: this executes third-party code, so "not saved" is the
  // promise — not the other dry runs' "nothing was written".
  await expect(confirm.getByText('Dry run — no project file was saved')).toBeVisible()
  expect(await lastRequest(page)).toMatchObject({ op: 'refresh', dryRun: true })

  const files = await page.evaluate(
    () => [...(window as any).__tauriMock.files.keys()] as Array<string>,
  )
  expect(files).not.toContain(BACKUP)
})

test('a project that reported no change is not re-saved', async ({ page }) => {
  const seed = healthySeed()
  seed.materialRefresh = { [P.houdini]: { changed: false } }
  const { confirm } = await openRefresh(page, seed)
  await confirm.getByRole('button', { name: 'Run', exact: true }).click()

  await expect(
    page.getByText('Refreshed — no project reported a change, so nothing was re-saved.'),
  ).toBeVisible()
  const files = await page.evaluate(
    () => [...(window as any).__tauriMock.files.keys()] as Array<string>,
  )
  expect(files).not.toContain(BACKUP)
})

test('a project hython could not read gets no "every check passes" verdict', async ({ page }) => {
  // Houdini configured, but its hython is gone (an update replaced that build):
  // the scan fails, so there are no checks — and the footer must not claim any.
  const seed = healthySeed()
  delete seed.files[`${HOUDINI_INSTALL}/bin/hython.exe`]
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await page.getByText(/custom ROM frames/).waitFor()
  await page.getByRole('button', { name: /^Utils/ }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByText(/hython was not found/)).toBeVisible()
  await expect(drawer.getByText('The checks could not run — see the error above.')).toBeVisible()
  await expect(drawer.getByText('Nothing to fix — every check already passes.')).toHaveCount(0)
})

test('a run here is recorded exactly like a Tools sweep, so the sweep skips the project', async ({
  page,
}) => {
  // The release the demo fixtures are generated against, and the store the
  // Tools sweep reads — the drawer must write the same record into it.
  const ACTIVE_DTH = '2.4.3'
  const STORE = `${P.appData}/houdini-refresh.json`
  const seed = healthySeed()
  seed.files[STORE] = JSON.stringify({ version: 1, lastSeenDthVersion: '2.3.0', projects: {} })
  const { confirm } = await openRefresh(page, seed)
  await confirm.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('1 project refreshed and saved.')).toBeVisible()

  const readStore = () =>
    page.evaluate((path) => {
      const text = ((window as any).__tauriMock.files as Map<string, string>).get(path)
      return text ? JSON.parse(text) : null
    }, STORE)
  // Stamped on the active release — and, because it was the only linked
  // project, the release now counts as handled: no sweep is left to offer.
  await expect.poll(async () => (await readStore())?.lastSeenDthVersion).toBe(ACTIVE_DTH)
  expect((await readStore()).projects[P.houdini.toLowerCase()].dthVersion).toBe(ACTIVE_DTH)
})
