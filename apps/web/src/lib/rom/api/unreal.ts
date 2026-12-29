import { exists, mkdir, readTextFile, stat } from '@tauri-apps/plugin-fs'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { z } from 'zod'

import {
  contentImportSettings,
  hasDazToHuePipelines,
  setContentImportSettings,
  withDazToHuePipelines,
} from '#/lib/unreal-importer-pipeline.ts'
import {
  EMPTY_UNREAL_SCAN,
  buildUnrealScan,
  engineVersionFromAssociation,
} from '#/lib/unreal-install.ts'
import {
  unrealEngineInstallSchema,
  unrealPluginSourceSchema,
  unrealProjectStateSchema,
} from './native-types.ts'
import * as storage from '../storage'

import type { UnrealEngineScan, UnrealPluginSource } from '#/lib/unreal-install.ts'
import type { UnrealProjectState } from './native-types.ts'
import type { ImporterPipelineState } from '#/lib/unreal-importer-pipeline.ts'

// Unreal Engine: which engines this machine has, which plugin builds the
// configured source folders hold, what a linked project already carries, and
// installing. The registry + folder scanning is native
// (`unreal_install.rs`); the matching rules live in `lib/unreal-install.ts`.
// This module is only the I/O.

/**
 * Every launcher-installed Unreal Engine on this machine, newest first.
 *
 * Best-effort: no Unreal, no registry key, or a non-Windows build all come
 * back empty, which the UI shows as "nothing detected". A missing Unreal is
 * not an error; the Daz/Houdini halves work without it.
 */
export async function detectUnrealEngines(): Promise<UnrealEngineScan> {
  if (!isTauri()) return EMPTY_UNREAL_SCAN
  let installs
  try {
    // Never a bare invoke<T>() cast — pinned by contracts/unreal-installs.json.
    installs = z.array(unrealEngineInstallSchema).parse(await invoke('unreal_engine_installs'))
  } catch {
    return EMPTY_UNREAL_SCAN
  }
  // The registry is what Epic BELIEVES; the folder is what is there. Measured
  // on this project's own dev machine: an uninstalled 4.0 still had its key.
  const existing = new Set<string>()
  await Promise.all(
    installs.map(async (install) => {
      try {
        if (await exists(install.path)) existing.add(install.path)
      } catch {
        // unreadable — treated as absent, and the UI says so
      }
    }),
  )
  return buildUnrealScan(installs, existing)
}

const scanInput = z.object({
  /** Folders to scan; omitted = the saved `unrealPluginFolders` setting (what
   *  the install dialog wants). The Settings panel passes its UNSAVED list so
   *  the preview reflects what the user is editing, not what is on disk. */
  folders: z.array(z.string()).optional(),
})

/** Every plugin build under the given (or configured) source folders. */
export async function scanUnrealPlugins({ data }: { data: unknown } = { data: {} }): Promise<
  Array<UnrealPluginSource>
> {
  const { folders } = scanInput.parse(data)
  if (!isTauri()) return []
  const list = folders ?? (await storage.getSettings()).unrealPluginFolders
  const cleaned = list.map((f) => f.trim()).filter(Boolean)
  if (cleaned.length === 0) return []
  // Pinned by contracts/unreal-plugins.json.
  return z.array(unrealPluginSourceSchema).parse(await invoke('scan_unreal_plugins', { folders: cleaned }))
}

const projectStateInput = z.object({
  /** The linked `.uproject` file (absolute). */
  uprojectPath: z.string().min(1),
})

/** What the linked project is and already carries — the install dialog's one
 *  probe (engine association + DTH content + installed plugin folders). */
export async function unrealProjectState({ data }: { data: unknown }): Promise<UnrealProjectState> {
  const { uprojectPath } = projectStateInput.parse(data)
  if (!isTauri()) throw new Error('Reading an Unreal project needs the desktop app.')
  // Pinned by contracts/unreal-project-state.json.
  return unrealProjectStateSchema.parse(await invoke('unreal_project_state', { uprojectPath }))
}

const installPluginInput = z.object({
  /** The plugin build's folder (holds the `.uplugin`). */
  pluginPath: z.string().min(1),
  /** The linked `.uproject` file (absolute). */
  uprojectPath: z.string().min(1),
  /** Copy over an existing `Plugins/<name>` — the dialog's semantics: a
   *  checked item means "make it this build". */
  overwrite: z.boolean().default(true),
})

/** Install one plugin build into the project's `Plugins/<name>`. Returns files
 *  copied. */
export async function installUnrealPlugin({ data }: { data: unknown }): Promise<number> {
  const { pluginPath, uprojectPath, overwrite } = installPluginInput.parse(data)
  if (!isTauri()) throw new Error('Installing a plugin needs the desktop app.')
  // zod-parsed, not a bare invoke<T>() cast (primitive shape — no fixture needed).
  return z.number().parse(
    await invoke('install_unreal_plugin', { request: { pluginPath, uprojectPath, overwrite } }),
  )
}

/** An ini file's text, or null when it isn't there. Unreal also writes UTF-16
 *  ini files; those read as garbage here and must not be written back. */
async function readIni(path: string): Promise<string | null> {
  if (!(await exists(path))) return null
  const text = await readTextFile(path)
  if (/[\0\uFFFD]/.test(text)) throw new Error(`${path} is not a UTF-8 text file.`)
  return text
}

/** The project's shared config, and the per-machine files that override it.
 *  (Unreal's own Project Settings page can store the mapping in the latter.) */
function importSettingsFiles(uprojectPath: string): { project: string; local: Array<string> } {
  const dir = uprojectPath.replace(/[\\/][^\\/]*$/, '')
  return {
    project: `${dir}/Config/DefaultEngine.ini`,
    local: ['WindowsEditor', 'MacEditor'].map((name) => `${dir}/Saved/Config/${name}/Engine.ini`),
  }
}

/** The local files that set their own import settings without DazToHue, and so
 *  would switch the project's mapping off again on this machine. */
async function localOverrides(files: ReadonlyArray<string>) {
  const read = await Promise.all(
    files.map(async (path) => {
      const ini = await readIni(path)
      const value = ini === null ? null : contentImportSettings(ini)
      return { path, ini, value }
    }),
  )
  return read.flatMap(({ path, ini, value }) =>
    ini !== null && value !== null && !hasDazToHuePipelines(value) ? [{ path, ini, value }] : [],
  )
}

/** Whether the project maps `.dth` files to the DazToHue pipelines, and where. */
export async function unrealImporterPipelineState({
  data,
}: {
  data: unknown
}): Promise<ImporterPipelineState> {
  const { uprojectPath } = projectStateInput.parse(data)
  if (!isTauri()) return 'missing'
  const files = importSettingsFiles(uprojectPath)
  const [project, ...local] = await Promise.all(
    [files.project, ...files.local].map(async (path) =>
      contentImportSettings((await readIni(path)) ?? ''),
    ),
  )
  const localValues = local.filter((value) => value !== null)
  const localWorks = localValues.length > 0 && localValues.every(hasDazToHuePipelines)
  if (project !== null && hasDazToHuePipelines(project)) {
    // A local file without the mapping wins over the project's.
    return localValues.length === 0 || localWorks ? 'installed' : 'missing'
  }
  return localWorks ? 'local' : 'missing'
}

/**
 * Map `.dth` files to the DazToHue pipelines in the project's
 * `Config/DefaultEngine.ini`. Starts from the project's own import settings, or
 * from its ENGINE's defaults when it has none. Returns the files written.
 */
export async function installUnrealImporterPipeline({ data }: { data: unknown }): Promise<number> {
  const { uprojectPath } = projectStateInput.parse(data)
  if (!isTauri()) throw new Error('Changing an Unreal project needs the desktop app.')
  const files = importSettingsFiles(uprojectPath)
  const ini = (await readIni(files.project)) ?? ''
  const own = contentImportSettings(ini)
  const writes = (await localOverrides(files.local)).map((file) => ({
    path: file.path,
    text: setContentImportSettings(file.ini, withDazToHuePipelines(file.value)),
  }))
  if (own === null || !hasDazToHuePipelines(own)) {
    const base = own ?? (await engineImportSettings(uprojectPath))
    writes.push({
      path: files.project,
      text: setContentImportSettings(ini, withDazToHuePipelines(base)),
    })
  }
  // Checked for all of them before the first write. The atomic write replaces
  // the file, which would quietly defeat source control's read-only flag.
  await Promise.all(
    writes.map(async ({ path }) => {
      if ((await exists(path)) && (await stat(path)).readonly) {
        throw new Error(`${path} is read-only — check it out of source control first.`)
      }
    }),
  )
  await mkdir(files.project.replace(/\/[^/]*$/, ''), { recursive: true })
  await Promise.all(writes.map(({ path, text }) => storage.writeTextFileAtomic(path, text)))
  return writes.length
}

/** The default import settings of the engine this project uses. */
async function engineImportSettings(uprojectPath: string): Promise<string> {
  const [state, engines] = await Promise.all([
    unrealProjectState({ data: { uprojectPath } }),
    detectUnrealEngines(),
  ])
  const version = engineVersionFromAssociation(state.engineAssociation)
  const engine = engines.installs.find((e) => e.exists && e.version === version)
  if (!engine) {
    throw new Error(
      'This project’s Unreal Engine was not found, so its default import settings can’t be read. Set the mapping by hand in Project Settings → Interchange.',
    )
  }
  const value = contentImportSettings(
    (await readIni(`${engine.path}/Engine/Config/BaseEngine.ini`)) ?? '',
  )
  if (value === null) throw new Error(`No import settings found in ${engine.name}.`)
  return value
}
