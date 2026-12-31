// Shape Transfer and Apply shape: start Daz Studio with a script made for this
// one run, then follow the result file the script keeps rewriting. No Runner
// jobs: the user presses Convert in Daz's own dialog, or goes on in the scene.
/* oxlint-disable no-await-in-loop -- one ordered poll */
import { exists, readTextFile, remove, rename } from '@tauri-apps/plugin-fs'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { z } from 'zod'

import { newId } from '@dth/rom'
import * as storage from '../storage'
import {
  GENITALIA_GRAFT,
  appliedDials,
  applyResultSchema,
  applyShapeScript,
  dialValues,
  shapeDials,
} from '../apply-shape.ts'
import {
  morphNameProblem,
  parseRunResult,
  shapeTransferScript,
  transferMorphNames,
  transferMorphPath,
  transferName,
  transferResultSchema,
  withTransfer,
} from '../shape-transfer.ts'
import { activeDazInstallFolder, joinPath, projectPath } from './core'

import type { ApplyResult } from '../apply-shape.ts'
import type { TransferResult, TransferStage } from '../shape-transfer.ts'

const POLL_MS = 1000
/** Daz Studio shows up in the process list within a second or two; this only
 *  bounds a start that never happens. */
const START_TIMEOUT_MS = 60_000

/** Daz Studio 6 loads only plugins named `dsp_*`, so this file in the active
 *  installation says both "Daz Studio 6" and "has the utility". */
const PLUGIN = 'plugins/dsp_dzshapetransfer.dll'

export interface ShapeTransferSetup {
  /** Why this machine can't transfer, or '' when it can. */
  problem: string
  /** Settings → Daz scripts: the morphs to reset unless a shape has its own list. */
  resetMorphs: Array<string>
}

export async function fetchShapeTransferSetup(): Promise<ShapeTransferSetup> {
  const settings = await storage.getSettings()
  return { problem: await setupProblem(settings), resetMorphs: settings.prepareTransferMorphs }
}

async function setupProblem(settings: storage.StudioSettings): Promise<string> {
  if (!isTauri()) return 'Shape Transfer needs the desktop app.'
  const install = settings.dazInstallFolder.trim()
  if (!install) return 'No Daz Studio installation is active yet.'
  if (!settings.dazLibraryFolder.trim()) return '“My DAZ 3D Library” is not set yet.'
  if (await exists(joinPath(install, PLUGIN)).catch(() => false)) return ''
  return (await storage.detectDazFlavor(install)) === 'ds4'
    ? 'Shape Transfer needs Daz Studio 6, but Daz Studio 4 is the active installation.'
    : 'The active Daz Studio has no Shape Transfer utility. It comes with Daz Premier.'
}

/** Whether the Daz Studio a transfer would start is open already. The script has
 *  to run in a fresh one: a running instance may hold unsaved work. */
export async function transferDazRunning(): Promise<boolean> {
  return z
    .boolean()
    .parse(
      await invoke('daz_studio_running', { installFolder: await activeDazInstallFolder() }),
    )
}

/** The morphs of an earlier transfer that a new one of this name would replace. */
export async function existingTransferMorphs(
  morphName: string,
  headMorph: boolean,
): Promise<Array<string>> {
  const library = (await storage.getSettings()).dazLibraryFolder
  const names = transferMorphNames(morphName, headMorph)
  const there = await Promise.all(names.map((name) => exists(transferMorphPath(library, name))))
  return names.filter((_, i) => there[i])
}

const transferInput = z.object({
  projectId: z.string().min(1),
  /** The shape asset to transfer. */
  assetId: z.string().min(1),
  morphName: z.string().trim(),
  headMorph: z.boolean(),
  resetMorphs: z.array(z.string()),
})

/**
 * Run one transfer to its end and return what the script reported, `failed`
 * included. Throws when the run could not start or broke off, and with an
 * `AbortError` when `signal` stops the waiting; Daz Studio is left alone then.
 */
export async function runShapeTransfer({
  data,
  signal,
  onStage,
}: {
  data: unknown
  signal: AbortSignal
  onStage: (stage: TransferStage) => void
}): Promise<TransferResult> {
  const input = transferInput.parse(data)
  const nameProblem = morphNameProblem(input.morphName)
  if (nameProblem) throw new Error(nameProblem)
  const settings = await storage.getSettings()
  const problem = await setupProblem(settings)
  if (problem) throw new Error(problem)
  const base = await projectPath(input.projectId)
  const shape = (await storage.listAssets(base)).find((a) => a.id === input.assetId && a.shape)
  if (!shape) throw new Error('This shape is not in the project any more.')
  if (!(await exists(shape.scenePath))) throw new Error(`${shape.scenePath} is missing.`)
  if (await transferDazRunning()) throw new Error('Close Daz Studio first.')

  // The list stays with the shape only where it differs, so a later change in
  // Settings still reaches every shape that never had its own.
  const own = JSON.stringify(input.resetMorphs) !== JSON.stringify(settings.prepareTransferMorphs)
  await storage.updateAsset(base, shape.id, { resetMorphs: own ? input.resetMorphs : undefined })

  const libraryDir = settings.dazLibraryFolder.trim().replaceAll('\\', '/')
  try {
    const result = await runInDaz({
      name: 'shape-transfer',
      schema: transferResultSchema,
      closed: 'Daz Studio was closed before the transfer finished.',
      installFolder: settings.dazInstallFolder.trim(),
      script: (run) =>
        shapeTransferScript({
          ...run,
          scenePath: shape.scenePath.replaceAll('\\', '/'),
          libraryDir,
          morphName: input.morphName,
          headMorph: input.headMorph,
          resetMorphs: input.resetMorphs,
        }),
      signal,
      onStage,
    })
    if (result.stage === 'done') {
      const { morphs, resetDials, proportionHeight } = result
      await storage.updateAsset(base, shape.id, {
        transfers: withTransfer(shape.transfers ?? [], {
          at: new Date().toISOString(),
          morphs,
          resetDials,
          proportionHeight,
        }),
      })
    }
    return result
  } catch (e) {
    // Not after "Stop waiting": Daz Studio is still at work then.
    if (!signal.aborted) await restoreOldMorphs(libraryDir, input.morphName)
    throw e
  }
}

/**
 * Start the active Daz Studio with a script made for this one run and follow
 * the result file it keeps rewriting, until that says `done` or `failed`.
 */
async function runInDaz<T extends { runId: string; stage: string }>({
  name,
  schema,
  closed,
  installFolder,
  script,
  signal,
  onStage,
}: {
  /** File name of the script and its result in the app-data folder. */
  name: string
  schema: z.ZodType<T>
  /** The error when Daz Studio goes away before the end. */
  closed: string
  installFolder: string
  script: (run: { runId: string; resultPath: string }) => string
  signal: AbortSignal
  onStage?: (stage: T['stage']) => void
}): Promise<T> {
  const runId = newId()
  const resultPath = await storage.dataPath(`${name}.json`)
  const scriptPath = await storage.dataPath(`${name}.dsa`)
  if (await exists(resultPath)) await remove(resultPath)
  await storage.writeTextFileAtomic(
    scriptPath,
    script({ runId, resultPath: resultPath.replaceAll('\\', '/') }),
  )
  // `launch_daz_studio`, not `run_daz_script`: that one hands the script to
  // whichever Daz is running, and this one is made for the active installation.
  z.string().parse(
    await invoke('launch_daz_studio', { installFolder, scenePath: scriptPath }),
  )

  const launched = Date.now()
  let seen = false
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    signal.throwIfAborted()
    const running = await transferDazRunning()
    // Read AFTER asking: a Daz that finished and closed in between has written it.
    const text = await readTextFile(resultPath).catch(() => '')
    const result = parseRunResult(schema, text, runId)
    if (result) onStage?.(result.stage)
    if (result?.stage === 'failed' || result?.stage === 'done') return result
    seen ||= running
    if (!running && (seen || Date.now() - launched > START_TIMEOUT_MS))
      throw new Error(seen ? closed : 'Daz Studio did not start.')
  }
}

const applyInput = z.object({
  projectId: z.string().min(1),
  assetId: z.string().min(1),
  /** Which of the shape's transfers, by its name. */
  transfer: z.string(),
  /** The Genesis 9 scene to put it on; '' for a fresh Genesis 9 in a new scene. */
  scenePath: z.string(),
  /** A fresh Genesis 9 only: fit the shape's gender's genital geograft too. */
  addGraft: z.boolean().default(false),
})

/**
 * Open a scene in Daz Studio, or a new one with a fresh Genesis 9, and put a
 * transferred shape on its Genesis 9. The scene stays open there and is NOT
 * saved. Errors and `signal` as in {@link runShapeTransfer}.
 */
export async function applyShape({
  data,
  signal,
}: {
  data: unknown
  signal: AbortSignal
}): Promise<ApplyResult> {
  const input = applyInput.parse(data)
  const settings = await storage.getSettings()
  const problem = await setupProblem(settings)
  if (problem) throw new Error(problem)
  const asset = (await storage.listAssets(await projectPath(input.projectId))).find(
    (a) => a.id === input.assetId,
  )
  const transfer = asset?.transfers?.find((t) => transferName(t) === input.transfer)
  if (!asset?.shape || !transfer) throw new Error('This shape is not in the project any more.')
  const scene = input.scenePath ? [input.scenePath] : []
  for (const file of [...scene, ...transfer.morphs.map((m) => m.file)])
    if (!(await exists(file))) throw new Error(`${file} is missing.`)
  if (await transferDazRunning()) throw new Error('Close Daz Studio first.')

  const { gender } = asset.shape
  const dials = appliedDials(transfer, gender)
  return runInDaz({
    name: 'apply-shape',
    schema: applyResultSchema,
    closed: 'Daz Studio was closed before the shape was on the figure.',
    installFolder: settings.dazInstallFolder.trim(),
    script: (run) =>
      applyShapeScript({
        ...run,
        scenePath: input.scenePath.replaceAll('\\', '/'),
        shape: shapeDials(transfer),
        dials: dialValues(dials),
        graft: input.addGraft && !input.scenePath ? GENITALIA_GRAFT[gender] : '',
      }),
    signal,
  })
}

/** The script sets morphs of the same name aside for the run and settles them at
 *  its end. A Daz Studio that crashed or was killed never got there. */
async function restoreOldMorphs(libraryDir: string, morphName: string): Promise<void> {
  for (const name of transferMorphNames(morphName, true)) {
    const file = transferMorphPath(libraryDir, name)
    if (await exists(`${file}.dthprev`)) await rename(`${file}.dthprev`, file)
  }
}
