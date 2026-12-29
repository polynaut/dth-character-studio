import { expect, test } from '@playwright/test'

import { P, buildSeed } from './fixtures.ts'
import { installTauriMock } from './tauri-mock.ts'

// The path rule itself, not a copy of it — this seed has to land exactly where
// the app stats, and both the folder name and the `_ROM` suffix have moved
// before (the folder was the hidden `.ROM_Animations` until runtime v48). Taken
// from the import-FREE leaf module that exists for this: dsa.ts, which
// re-exports it, drags in csv.ts's Vite `?raw` templates that Playwright's
// node-side loader cannot resolve.
import { romAnimationPath } from '../../../packages/rom/src/rom-animation.ts'

import type { Page } from '@playwright/test'

// A scene card's open menu, and the TWO things a freshness verdict used to take
// away from it. Both rows are unconditional on that verdict now, and each test
// below pins one of the two directions it used to swing.
//
// - Read STALE, it hid the OPEN row (swapped for "Open and Generate"). Staleness
//   is cheap to earn: the test dates the generated ROM script, which every
//   character save rewrites, so editing anything at all stales every saved
//   animation of that character — and a primary scene whose ROM had been built
//   and exported ended up offering only to build it again, a Daz run of many
//   minutes, with no way to open the file sitting right there.
// - Read CURRENT, it hid the REBUILD row, behind a Ctrl-held escape hatch nobody
//   finds. That reading has no ground truth outside our own writes: a Perforce
//   sync that writes `rom-animations/` after the scenes marks every animation
//   current, and the rebuild vanished from every scene in the tree.
//
// Stale is not wrong; it is "not from the current definition", which is the
// user's call. It picks the open row's TOOLTIP and gates nothing.

const DS4 = 'C:/Program Files/DAZ 3D/DAZStudio4'
/** Where the primary scene's saved ROM animation lives. */
const ROM = romAnimationPath(P.scene)

const callsNamed = (page: Page, cmd: string) =>
  page.evaluate(
    (name) =>
      ((window as any).__tauriMock.calls as Array<{ cmd: string; args: any }>)
        .filter((c) => c.cmd === name)
        .map((c) => c.args),
    cmd,
  )

/** Open the demo character with a saved ROM animation on disk, `stale` deciding
 *  whether it predates the scene it was built from. */
async function openCharacter(page: Page, { stale }: { stale: boolean }) {
  const seed = buildSeed({ demo: true, activeProjectFile: P.dcsp, dazInstallFolder: DS4 })
  seed.files[ROM] = 'duf-fixture'
  await page.addInitScript(installTauriMock, seed)
  if (stale) {
    // Every file in the fake world shares one mtime, which reads as current.
    // Age THIS one and the freshness test (rom >= scene) fails, exactly as a
    // character save does in the real app by re-writing the ROM script.
    await page.addInitScript((romPath: string) => {
      const mock = (window as any).__tauriMock
      mock.setMtime(romPath, mock.mtimeMs - 60_000)
    }, ROM)
  }
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await expect(page.getByText(/custom ROM frames/)).toBeVisible()
  await page.getByRole('button', { name: /Open in Daz/ }).first().click()
}

test('a STALE ROM animation is still offered — with the rebuild under it', async ({ page }) => {
  await openCharacter(page, { stale: true })

  const open = page.getByRole('button', { name: /Open last ROM/ })
  await expect(open).toBeVisible()
  // …and its tooltip says why it might not be what you want, rather than the
  // row hiding itself (an inline hint line once — dropped, it made the menu
  // wide). Read title OR data-tooltip: TooltipHost rewrites a hovered
  // control's title into data-tooltip (see override.smoke.ts).
  await expect
    .poll(async () => (await open.getAttribute('title')) ?? (await open.getAttribute('data-tooltip')))
    .toMatch(/earlier run/)
  // The rebuild is the other entry now, not a replacement for this one.
  await expect(page.getByRole('button', { name: /Generate new ROM/ })).toBeVisible()

  // Opening it opens THAT file — the ROM animation, not the source scene.
  await open.click()
  await expect
    .poll(() => callsNamed(page, 'launch_daz_studio'))
    .toEqual([{ installFolder: DS4, scenePath: ROM }])
})

test('a CURRENT one is offered unmarked — with the rebuild still under it', async ({ page }) => {
  await openCharacter(page, { stale: false })

  const open = page.getByRole('button', { name: /Open last ROM/ })
  await expect(open).toBeVisible()
  // title OR data-tooltip — same TooltipHost caveat as the stale test above.
  await expect
    .poll(async () => `${await open.getAttribute('title')}${await open.getAttribute('data-tooltip')}`)
    .not.toMatch(/earlier run/)
  // THE REGRESSION THIS FILE EXISTS FOR: the rebuild used to hide right here,
  // on "nothing to refresh", and this is the reading a synced tree gives every
  // animation it holds (see the header). It is unconditional now.
  await expect(page.getByRole('button', { name: /Generate new ROM/ })).toBeVisible()
})

test('no saved animation at all — only the scene and the build', async ({ page }) => {
  const seed = buildSeed({ demo: true, activeProjectFile: P.dcsp, dazInstallFolder: DS4 })
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await expect(page.getByText(/custom ROM frames/)).toBeVisible()
  await page.getByRole('button', { name: /Open in Daz/ }).first().click()

  await expect(page.getByRole('button', { name: /Open scene/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Open last ROM/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Generate new ROM/ })).toBeVisible()
})

const SCRIPTS_ROOT = `${P.dazLib}/Scripts/DTH-Character-Studio`

/** Open the demo character, ready to build a ROM; `files` joins the seed. */
async function openForBuild(page: Page, files: Record<string, string> = {}) {
  const seed = buildSeed({ demo: true, activeProjectFile: P.dcsp, dazInstallFolder: DS4 })
  seed.files[`${SCRIPTS_ROOT}/Demo/Kira/.Build_ROM_Animation.dsa`] = '// rom-build fixture'
  Object.assign(seed.files, files)
  await page.addInitScript(installTauriMock, seed)
  await page.goto('/')
  await page.getByRole('link', { name: /Kira/ }).click()
  await expect(page.getByText(/custom ROM frames/)).toBeVisible()
  await page.getByRole('button', { name: /Open in Daz/ }).first().click()
}

test('a ROM build handed to a CLOSING Daz starts a fresh one once it is gone', async ({ page }) => {
  await openForBuild(page)
  // Up in the process list, but nothing in it takes the job any more.
  await page.evaluate((folder) => {
    const mock = (window as any).__tauriMock
    mock.dazRunning = true
    mock.dazRunningFolder = folder
  }, DS4)
  await page.getByRole('button', { name: /Generate new ROM/ }).click()

  const modal = page.getByRole('dialog')
  await expect(modal.getByText(/didn’t pick the ROM build up/)).toBeVisible({ timeout: 20_000 })
  expect(await callsNamed(page, 'launch_daz_studio')).toEqual([])

  await page.evaluate(() => {
    ;(window as any).__tauriMock.dazRunning = false
  })
  await expect.poll(async () => (await callsNamed(page, 'launch_daz_studio')).length).toBe(1)
})

test('a build Daz was closed on does not block the next one', async ({ page }) => {
  await openForBuild(page, {
    [`${SCRIPTS_ROOT}/running_dth_exporter_jobs.json`]: JSON.stringify({
      version: 1,
      type: 'bulk-export',
      progress: 0,
      jobs: [{ scenePath: P.scene, scriptPath: 'x.dsa', status: 'running' }],
    }),
  })
  await page.getByRole('button', { name: /Generate new ROM/ }).click()
  await expect.poll(async () => (await callsNamed(page, 'launch_daz_studio')).length).toBe(1)
})

test('the built ROM opens once the batch is finished, not when the file lands', async ({ page }) => {
  const PENDING = `${SCRIPTS_ROOT}/dth_exporter_jobs.json`
  const RUNNING = `${SCRIPTS_ROOT}/running_dth_exporter_jobs.json`
  await openForBuild(page)
  await page.evaluate((folder) => {
    const mock = (window as any).__tauriMock
    mock.dazRunning = true
    mock.dazRunningFolder = folder
  }, DS4)
  await page.getByRole('button', { name: /Generate new ROM/ }).click()
  await expect
    .poll(() => page.evaluate((p) => (window as any).__tauriMock.files.has(p), PENDING))
    .toBe(true)

  // The Runner claims the batch and its script saves the ROM; the row is done,
  // the batch is not.
  await page.evaluate(
    ({ pending, running, rom }) => {
      const mock = (window as any).__tauriMock
      const job = JSON.parse(mock.files.get(pending))
      mock.files.delete(pending)
      mock.files.set(running, JSON.stringify(job))
      mock.files.set(rom, 'duf-fixture')
      mock.setMtime(rom, Date.now() + 60_000)
    },
    { pending: PENDING, running: RUNNING, rom: ROM },
  )
  // Longer than one 3 s poll tick, so the early open would have happened.
  await page.waitForTimeout(4_000)
  await expect(page.getByText(/working through an export batch/)).toHaveCount(0)

  await page.evaluate((running) => {
    const mock = (window as any).__tauriMock
    mock.files.set(running, JSON.stringify({ ...JSON.parse(mock.files.get(running)), progress: 100 }))
  }, RUNNING)
  // The open-scene job for the ROM file goes out.
  await expect
    .poll(() => page.evaluate((p) => (window as any).__tauriMock.files.get(p) ?? '', PENDING), {
      timeout: 10_000,
    })
    .toContain(ROM)
})
