import { expect, test } from '@playwright/test'

import { P, buildSeed } from './fixtures.ts'
import { installTauriMock } from './tauri-mock.ts'

import type { Page } from '@playwright/test'
import type { TauriMockSeed } from './tauri-mock.ts'

// Tools → Refresh assets offering the OTHER half of the pipeline: DazToHue's own
// "Refresh Assets", run across every linked Houdini project, when the DTH
// release changed since the studio last looked.
//
// Nothing here impersonates that shelf tool — there is no Houdini and no shelf —
// so what these specs hold down is the studio's half: WHEN the offer appears,
// which projects it asks for, and that a run which did not fully succeed leaves
// the release outstanding instead of marking it handled.

const HOUDINI_INSTALL = 'C:/Program Files/Side Effects Software/Houdini 22.0.368'
const HOUDINI_DOCS = 'C:/Users/dev/Documents/houdini22.0'
/** The release the demo project's fixtures are generated against. */
const ACTIVE_DTH = '2.4.3'
/** The store the app keeps of what it has refreshed, and under which release. */
const STORE = `${P.appData}/houdini-refresh.json`
/** Where `_backup` writes the demo character's linked project — the ROLLING
 *  copy a run replaces, which is what the fat warning is about. */
const BACKUP = `${P.charFolder}/houdini/backup/Kira_dthbak.hip`

/**
 * A machine where the sweep CAN run (hython resolvable), with the studio's
 * record of the DTH release seeded to `lastSeen` — '' for a first-ever look.
 */
function seedFor(lastSeen: string, projects: Record<string, unknown> = {}): TauriMockSeed {
  const seed = buildSeed({ demo: true, activeProjectFile: P.dcsp })
  const settingsPath = `${P.appData}/settings.json`
  seed.files[settingsPath] = JSON.stringify({
    ...JSON.parse(seed.files[settingsPath] ?? '{}'),
    houdiniInstallFolder: HOUDINI_INSTALL,
    houdiniDocsFolder: HOUDINI_DOCS,
  })
  seed.files[`${HOUDINI_INSTALL}/bin/hython.exe`] = 'hython-exe-fixture'
  seed.files[STORE] = JSON.stringify({ version: 1, lastSeenDthVersion: lastSeen, projects })
  return seed
}

async function runStudioRefresh(page: Page, seed: TauriMockSeed) {
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('link', { name: /Tools/ }).click()
  await page.getByRole('tab', { name: /Refresh assets/ }).click()
  await page.getByRole('button', { name: /^Refresh assets$/ }).click()
  return page.getByRole('dialog', { name: 'Also refresh the DazToHue assets in Houdini?' })
}

/** The last material-utility request the studio wrote (the fake's own record —
 *  the studio deletes the request file as soon as the run returns). */
function lastRequest(page: Page) {
  return page.evaluate(() => {
    const seen = (window as any).__tauriMock.materialRequests as Array<Record<string, unknown>>
    return seen[seen.length - 1]
  })
}

function readStore(page: Page) {
  return page.evaluate((path) => {
    const text = ((window as any).__tauriMock.files as Map<string, string>).get(path)
    return text ? JSON.parse(text) : null
  }, STORE)
}

test('a changed DTH release offers the linked projects, and a clean run records it', async ({
  page,
}) => {
  const offer = await runStudioRefresh(page, seedFor('2.3.0'))

  // Offered because the studio recorded a DIFFERENT release last time — and the
  // one linked project has never been swept, which the offer says plainly
  // rather than dressing up as a verdict.
  await expect(offer.getByText('Kira.hip')).toBeVisible()
  await expect(offer.getByText(/was 2\.3\.0/)).toBeVisible()
  // The column header is what makes the row's bare "never" honest: it reads
  // "last refreshed BY THE STUDIO", which is the absence of a verdict, not one.
  await expect(offer.getByText('Last refreshed by the studio')).toBeVisible()
  await expect(offer.getByText('never', { exact: true })).toBeVisible()

  await offer.getByRole('button', { name: /^Refresh 1 project$/ }).click()
  await expect(page.getByText('1 project refreshed and saved.')).toBeVisible()

  // It ran DazToHue's own tool, on exactly the linked project.
  const request = await lastRequest(page)
  expect(request.op).toBe('refresh')
  expect(request.dryRun).toBe(false)
  expect(request.targets).toEqual([{ hipPath: P.houdini }])

  // The clean run stamps the project AND marks the release handled, so a later
  // refresh has nothing left to say.
  await expect.poll(async () => (await readStore(page))?.lastSeenDthVersion).toBe(ACTIVE_DTH)
  const store = await readStore(page)
  expect(store.projects[P.houdini.toLowerCase()].dthVersion).toBe(ACTIVE_DTH)
})

test('a first-ever look records the release but offers nothing', async ({ page }) => {
  const offer = await runStudioRefresh(page, seedFor(''))

  // "I have never looked" is not "it changed" — an offer here would be a guess
  // dressed as a finding. The release is recorded so the NEXT change fires.
  await expect(page.getByText(/Refreshed 1 character|No characters to refresh/)).toBeVisible()
  await expect(offer).toBeHidden()
  await expect.poll(async () => (await readStore(page))?.lastSeenDthVersion).toBe(ACTIVE_DTH)
})

test('a project already refreshed under the active release is not offered again', async ({
  page,
}) => {
  const seed = seedFor('2.3.0', {
    [P.houdini.toLowerCase()]: { dthVersion: ACTIVE_DTH, refreshedAt: '2026-08-19T00:00:00.000Z' },
  })
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('link', { name: /Tools/ }).click()
  await page.getByRole('tab', { name: /Refresh assets/ }).click()
  await page.getByRole('button', { name: /^Refresh assets$/ }).click()

  // The release changed, but every linked project is already on it — nothing to
  // run, so nothing is asked.
  await expect(
    page.getByRole('dialog', { name: 'Also refresh the DazToHue assets in Houdini?' }),
  ).toBeHidden()
  await expect.poll(async () => (await readStore(page))?.lastSeenDthVersion).toBe(ACTIVE_DTH)
})

test('a failed run leaves the release outstanding so the next refresh re-offers it', async ({
  page,
}) => {
  const seed = seedFor('2.3.0')
  seed.materialRefresh = {
    [P.houdini]: {
      ok: false,
      error: 'No "Refresh Assets" tool was found on the DazToHue shelf.',
      availableTools: ['DazToHue'],
    },
  }
  const offer = await runStudioRefresh(page, seed)
  await offer.getByRole('button', { name: /^Refresh 1 project$/ }).click()

  await expect(page.getByText('1 of 1 projects failed — see the report.')).toBeVisible()
  // The one failure a user can act on, so it is a diagnosis and not a wall.
  await expect(offer.getByText(/On the DazToHue shelf hython could see: DazToHue\./)).toBeVisible()

  // NOT marked handled: the common cause of this failure (DazToHue not installed
  // for this Houdini) is one the user fixes and then expects to retry.
  const store = await readStore(page)
  expect(store.lastSeenDthVersion).toBe('2.3.0')
  expect(store.projects).toEqual({})
})

test('a dry run runs the tool, saves nothing, and claims nothing', async ({ page }) => {
  const offer = await runStudioRefresh(page, seedFor('2.3.0'))
  await offer.getByRole('button', { name: 'Dry run' }).click()

  // The honest wording: this executes third-party code, so "not saved" is the
  // promise — not the other dry runs' "nothing was written".
  await expect(offer.getByText('Dry run — no project file was saved')).toBeVisible()
  expect(await lastRequest(page)).toMatchObject({ op: 'refresh', dryRun: true })

  // A dry run leaves the file on its old definitions, so it stamps nothing.
  const store = await readStore(page)
  expect(store.lastSeenDthVersion).toBe('2.3.0')
  expect(store.projects).toEqual({})
})

for (const [name, button] of [
  ['a dry run', 'Dry run'],
  ['a real run', /^Refresh 1 project$/],
] as const) {
  test(`${name} shows its progress in the button that started it`, async ({ page }) => {
    const seed = seedFor('2.3.0')
    seed.materialRefreshProgress = { step: 2, steps: 4 }
    const offer = await runStudioRefresh(page, seed)
    await offer.getByRole('button', { name: button }).click()

    const progress = page.locator('[data-slot="button-progress"]')
    await expect(offer.getByRole('button', { name: button }).locator(progress)).toHaveAttribute(
      'data-percent',
      '50',
    )
    await expect(progress).toHaveCount(1)

    await page.evaluate(() => (window as any).__tauriMock.releaseHeld())
    await expect(progress).toHaveCount(0)
    // The run's own files are gone, the progress file included.
    const left = await page.evaluate(() =>
      [...((window as any).__tauriMock.files as Map<string, string>).keys()].filter((p) =>
        p.includes('/material-util-'),
      ),
    )
    expect(left).toEqual([])
  })
}

test('dismissing writes nothing, so the offer returns on the next refresh', async ({ page }) => {
  const offer = await runStudioRefresh(page, seedFor('2.3.0'))
  await offer.getByRole('button', { name: 'Not now' }).click()
  await expect(offer).toBeHidden()

  const store = await readStore(page)
  expect(store.lastSeenDthVersion).toBe('2.3.0')

  await page.getByRole('button', { name: /^Refresh assets$/ }).click()
  await expect(
    page.getByRole('dialog', { name: 'Also refresh the DazToHue assets in Houdini?' }),
  ).toBeVisible()
})

// --- the existing-backup warning -------------------------------------------
//
// `_backup` keeps ONE rolling copy per project, so saving a project overwrites
// whatever is beside it — including the copy somebody kept to get a project back
// onto an older DazToHue release. These hold down that the loss is named and
// gated, and — the part that is easy to get wrong — that it happens ONLY where
// the run actually replaces the copy.

/** What the fake world holds at this path, or undefined. */
function fileAt(page: Page, path: string) {
  return page.evaluate(
    (p) => ((window as any).__tauriMock.files as Map<string, string>).get(p),
    path,
  )
}

/** Every Refresh Assets copy beside the demo project, by path. */
function refreshCopies(page: Page): Promise<Array<string>> {
  return page.evaluate(
    (dir) =>
      [...((window as any).__tauriMock.files as Map<string, string>).keys()].filter((p) =>
        p.startsWith(`${dir}/Kira_dthbak_refresh_`),
      ),
    BACKUP.replace(/\/[^/]*$/, ''),
  )
}

test('a real run keeps every older backup — a new copy per refresh, nothing to warn about', async ({
  page,
}) => {
  // Remo's rule (2026-12-05): a refresh always backs up and never loses a copy,
  // so the dialog has nothing to warn about and nothing to ask.
  const seed = seedFor('2.3.0')
  const OLDER = `${BACKUP.replace(/\/[^/]*$/, '')}/Kira_dthbak_refresh_20260801-090000-000000.hip`
  seed.files[BACKUP] = 'an-older-rolling-backup'
  seed.files[OLDER] = 'an-older-refresh-backup'
  const offer = await runStudioRefresh(page, seed)

  await expect(offer.getByText(/may replace/)).toHaveCount(0)
  await expect(offer.getByText('backup at risk', { exact: true })).toHaveCount(0)
  await expect(offer.getByRole('switch')).toHaveCount(0)
  await offer.getByRole('button', { name: /^Refresh 1 project$/ }).click()
  await expect(page.getByText('1 project refreshed and saved.')).toBeVisible()

  // Nothing older was touched, and the run added its own copy beside them.
  expect(await fileAt(page, BACKUP)).toBe('an-older-rolling-backup')
  expect(await fileAt(page, OLDER)).toBe('an-older-refresh-backup')
  expect((await refreshCopies(page)).length).toBe(2)
})

test('a project the tool leaves unchanged gets no new copy', async ({ page }) => {
  const seed = seedFor('2.3.0')
  seed.materialRefresh = { [P.houdini]: { changed: false } }
  const offer = await runStudioRefresh(page, seed)
  await offer.getByRole('button', { name: /^Refresh 1 project$/ }).click()

  await expect(
    page.getByText('Refreshed — no project reported a change, so nothing was re-saved.'),
  ).toBeVisible()
  expect(await refreshCopies(page)).toEqual([])
})

test('a run that fails writes no copy', async ({ page }) => {
  const seed = seedFor('2.3.0')
  seed.materialRefresh = {
    [P.houdini]: {
      ok: false,
      error: 'No "Refresh Assets" tool was found on the DazToHue shelf.',
      availableTools: ['DazToHue'],
    },
  }
  const offer = await runStudioRefresh(page, seed)
  await offer.getByRole('button', { name: /^Refresh 1 project$/ }).click()

  await expect(page.getByText('1 of 1 projects failed — see the report.')).toBeVisible()
  expect(await refreshCopies(page)).toEqual([])
})

test('undoing a run restores the copy it took, and stops counting the project as refreshed', async ({
  page,
}) => {
  const offer = await runStudioRefresh(page, seedFor('2.3.0'))
  await offer.getByRole('button', { name: /^Refresh 1 project$/ }).click()
  await expect(page.getByText('1 project refreshed and saved.')).toBeVisible()
  await expect
    .poll(async () => (await readStore(page))?.projects[P.houdini.toLowerCase()]?.dthVersion)
    .toBe(ACTIVE_DTH)

  // The timestamped copy passes the restore gate (isStudioBackup + the Rust check).
  await offer.getByRole('button', { name: /Undo this run/ }).click()
  await expect(offer.getByText('Restored to the state before this run.')).toBeVisible()
  await expect.poll(async () => (await readStore(page))?.projects).toEqual({})
})

test('a dry run writes no copy', async ({ page }) => {
  const offer = await runStudioRefresh(page, seedFor('2.3.0'))
  await offer.getByRole('button', { name: 'Dry run' }).click()

  await expect(offer.getByText('Dry run — no project file was saved')).toBeVisible()
  expect(await refreshCopies(page)).toEqual([])
})

/**
 * The trim's whole premise: the caveats did not go away, they went one click
 * away. That is only true if they can actually be READ — and the popup is a
 * portaled, absolutely-positioned panel the page cannot be scrolled to reach,
 * so content taller than the room under the "i" is not "one click away", it is
 * gone. It was: 664px of it in a 900px window, with the paragraph that says to
 * close Houdini first sitting 57px below the fold. Hence the viewport
 * assertion rather than a visibility one — `toBeVisible` passed the whole time.
 */
test('the caveats are one click away, and on screen when they get there', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 })
  const offer = await runStudioRefresh(page, seedFor('2.3.0'))
  await offer.getByRole('button', { name: /more information/i }).click()

  // The popup portals ABOVE the dialog (z-[60]), so it is not inside `offer`.
  const popup = page.getByRole('dialog').filter({ hasText: /rather than doing the refresh/ })
  await expect(popup).toBeInViewport({ ratio: 1 })
  // …and the paragraph the panel had to scroll to reach is reachable: the
  // content scrolls INSIDE the popup, which is what `toBeVisible` alone could
  // never tell apart from "rendered 282px below the window".
  const last = page.getByText(/Close the projects in Houdini first/)
  await last.scrollIntoViewIfNeeded()
  await expect(last).toBeInViewport({ ratio: 1 })
})
