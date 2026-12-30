import { z } from 'zod'
import {
  activeSceneOverrides,
  characterSchema,
  flattenRom,
  genderSchema,
  genesisVersionSchema,
  mergeSceneOverride,
  presetFrameCount,
  romTimeline,
} from '@dth/rom'

import * as api from '#/lib/rom/api.ts'
import { characterSaveBlocker, saveBlockerMessage } from '#/lib/character-save-blockers.ts'
import { dirOf, normalizePath, normalizePathLower } from '#/lib/path.ts'
import { dazCloseProblemText } from '#/lib/rom/daz-close-wait.ts'
import { DTH_FPS, sameFolder } from '#/lib/rom/houdini-defaults.ts'
import {
  exportRunController,
  exportRunOutcomes,
  liveExportRun,
} from '#/lib/rom/export-run/controller.ts'
import { isUnrealOnlyRun, launchExportRun, planExportRun } from '#/lib/rom/export-run/start.ts'
import { GUIDE_URL, OVERVIEW_TOPIC, guidePages, searchGuide } from './guide.ts'
import { exportRunningFor as exportRunOnScreen, openEditorFor, openEditorIn } from './open-editor.ts'

import type { Character } from '@dth/rom'
import type { HoudiniProjectProblem } from '#/lib/rom/houdini-validate.ts'

// THE tool table of the studio's MCP server — the one place a tool's name,
// description, input schema and behaviour are defined. `apps/desktop/src/mcp.rs`
// only forwards `tools/list` and `tools/call` here (via lib/mcp/bridge.ts), so
// there is no second copy on the Rust side to drift.
//
// Every tool is a thin wrapper over the SAME `api/` functions the routes call:
// an agent gets the studio's own behaviour (validation, save + generate, the
// frame math), never a parallel implementation of it.
//
// A tool that removes files asks first, the way the app's dialogs do: it
// refuses until the call carries the matching confirm flag, and the refusal
// names what would be lost.
//
// An export run is driven by the character's run controller
// (lib/rom/export-run/controller.ts) — the same object the character page's
// export button renders from. `start_export` arms a run on it, `stop_export`
// asks it to stop, and `get_export_status` reads it WITHOUT creating one:
// creating a controller adopts a run a reload left behind, which a question
// must never do.

/** A run of this character is live in this window — on its page, or driven
 *  with no page at all. */
function exportRunningFor(projectId: string, characterId: string): boolean {
  return exportRunOnScreen(projectId, characterId) || liveExportRun(projectId, characterId) !== null
}

/** The run this window is driving for a character, as a caller without a
 *  screen reads it — null when there is none. */
function liveRunReport(projectId: string, characterId: string) {
  const run = liveExportRun(projectId, characterId)
  if (!run) return null
  const view = run.getSnapshot()
  const leg =
    view.pending === true && !view.progress
      ? 'daz-waiting'
      : view.progress
        ? 'daz'
        : view.houdini
          ? 'houdini'
          : view.unrealRun && view.unrealRun.state !== 'finished'
            ? 'unreal'
            : 'between-legs'
  return {
    leg,
    status: view.pipeline?.status ?? '',
    percent: view.pipeline?.percent ?? 0,
    tasks: (view.pipeline?.tasks ?? []).map((task) => ({
      kind: task.kind,
      label: task.label,
      ...(task.detail ? { detail: task.detail } : {}),
      ...(task.context ? { where: task.context } : {}),
      status: task.status,
    })),
    interrupting: view.interrupting || view.interrupted || view.progress?.interrupted === true,
    ...(view.dazClosing
      ? {
          waitingForDazToClose: {
            waiting:
              'Daz Studio was running but did not pick the job up, so it is probably still closing. The studio waits for it to exit and then starts a fresh one by itself; nothing to do.',
            starting: 'The studio started a fresh Daz Studio and waits for it to pick the job up.',
            stalled:
              'Daz Studio was started several times and never picked the job up. Ask the user to start it by hand (the job stays queued and runs on launch), or call stop_export.',
          }[view.dazClosing.phase],
          ...(view.dazClosing.problem
            ? { waitingProblem: dazCloseProblemText(view.dazClosing.problem, 'export') }
            : {}),
        }
      : {}),
  }
}

/** What a tool may ask of the window it runs in. Injected, so the table stays
 *  testable without a router. */
export interface ToolContext {
  /** Re-run the route loaders, so the window shows what a tool changed. */
  invalidate: () => void
  /** Show a character's page (or, without `characterId`, the project page). */
  navigate: (to: { projectId: string; characterId?: string }) => Promise<void>
  /** The project folder THIS window is showing ('' = a Home window). */
  activeProjectDir: () => Promise<string>
}

interface ToolAnnotations {
  /** The tool changes nothing. */
  readOnlyHint?: boolean
  /** The tool may overwrite or remove something. */
  destructiveHint?: boolean
  /** Calling it twice with the same arguments changes nothing more. */
  idempotentHint?: boolean
}

interface Tool<S extends z.ZodType = z.ZodType> {
  name: string
  title: string
  description: string
  input: S
  annotations: ToolAnnotations
  run: (args: z.output<S>, context: ToolContext) => Promise<unknown>
}

/** Keeps each tool's `run` argument typed from its own schema. */
function tool<S extends z.ZodType>(definition: Tool<S>): Tool {
  return definition
}

// --- shared inputs ---------------------------------------------------------------

const projectArg = z
  .string()
  .min(1)
  .describe(
    'Absolute path of the project FOLDER (the folder holding the .dcsp file). The .dcsp path itself is accepted too.',
  )

const characterArg = z
  .string()
  .min(1)
  .describe("The character's id, or its exact name (case-insensitive).")

const scope = z.object({ project: projectArg, character: characterArg })

/** A project argument → the folder path the api layer keys on, in the app's
 *  own spelling (forward slashes): the path becomes a route param and a cache
 *  key, and a second spelling of one folder is a second project to both. */
function projectDir(project: string): string {
  const path = normalizePath(project.trim())
  return path.toLowerCase().endsWith('.dcsp') ? dirOf(path) : path
}

/** The project's record, or a failure an agent can act on. */
async function requireProject(projectId: string) {
  const info = await api.fetchProject({ data: { projectId } })
  if (!info) throw new Error(`No project at “${projectId}” — pass the folder holding the .dcsp file.`)
  return info
}

/** Resolve a character reference (id, else exact name) to its definition. */
async function resolveCharacter(project: string, ref: string): Promise<Character> {
  const projectId = projectDir(project)
  const byId = await api.fetchCharacter({ data: { projectId, id: ref } })
  if (byId) return byId
  const { characters } = await api.fetchCharactersWithProblems({ data: { projectId } })
  const wanted = ref.trim().toLowerCase()
  const named = characters.filter((c) => c.name.trim().toLowerCase() === wanted)
  if (named.length === 1) return named[0]
  if (named.length > 1) {
    throw new Error(
      `${named.length} characters are named “${ref}” — pass the id instead: ${named.map((c) => c.id).join(', ')}`,
    )
  }
  const known = characters.map((c) => `${c.name} (${c.id})`).join(', ')
  throw new Error(`No character “${ref}” in this project. It has: ${known || 'no characters'}`)
}

/** The fields worth showing in a list — the full definition is `get_character`. */
function summary(character: Character) {
  return {
    id: character.id,
    name: character.name,
    genesis: character.genesis,
    gender: character.gender,
    scenePath: character.scenePath,
    extraScenes: character.extraScenes,
    houdiniProjects: character.houdiniProjects,
    exportPath: character.exportPath,
    updatedAt: character.updatedAt,
  }
}

/**
 * RFC 7386 JSON Merge Patch: objects merge key by key, `null` removes a key,
 * everything else (arrays included) REPLACES the target value.
 */
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch
  const base: Record<string, unknown> =
    target !== null && typeof target === 'object' && !Array.isArray(target)
      ? { ...(target as Record<string, unknown>) }
      : {}
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === null) delete base[key]
    else base[key] = mergePatch(base[key], value)
  }
  return base
}

/** Save + regenerate, the way the editor's Save button does, and report it. */
async function generateReport(
  projectId: string,
  id: string,
  includeContent: boolean,
  previousName?: string,
) {
  const result = await api.generateCharacterFiles({ data: { projectId, id, previousName } })
  return {
    outDir: result.outDir,
    scriptsDir: result.scriptsDir,
    scriptsError: result.scriptsError,
    files: result.files.map((file) => ({
      fileName: file.fileName,
      target: file.target,
      bytes: file.content.length,
      ...(includeContent ? { content: file.content } : {}),
    })),
    // The api generates NOTHING for a scene-less character, and reports that as
    // an empty success — which reads as "generated" to a caller that cannot
    // see the locked editor.
    ...(result.files.length === 0 && !result.scriptsError
      ? {
          note: 'Nothing was generated: the character has no Daz scene linked. Set scenePath with update_character first.',
        }
      : {}),
  }
}

// --- the tools -------------------------------------------------------------------

/** Which `repair_houdini_project` action answers a finding — null for the
 *  ones no repair owns (an unreadable project, a texture no library holds). */
const REPAIR_FOR: Partial<Record<HoudiniProjectProblem['code'], string>> = {
  'job-unknown': 'project-settings',
  'job-differs': 'project-settings',
  'fps-differs': 'project-settings',
  'timeline-differs': 'project-settings',
  'dicktator-differs': 'project-settings',
  'broken-refs': 'paths-portable',
  'hip-relative': 'paths-portable',
  'blank-parms': 'fill-network',
  'foreign-imports': 'rewire',
  'csv-mismatch': 'rewire',
  'export-dir-differs': 'rewire',
}

/** The section of the hython report each repair action fills. */
const REPORT_SECTION = {
  'project-settings': 'defaults',
  'paths-portable': 'repath',
  'fill-network': 'prefill',
  rewire: 'rewire',
  'refresh-assets': 'refresh',
} as const

const TOOLS: Array<Tool> = [
  tool({
    name: 'studio_info',
    title: 'Studio info',
    description:
      "What this DTH Character Studio is set up with: the app version, the machine's tool paths (Daz library, DTH release, Houdini, Unreal plugin folders), the recently opened projects, and the project the answering window is showing. Start here — every other tool needs a project folder, and the recents list is where to find one.",
    input: z.object({}),
    annotations: { readOnlyHint: true },
    run: async (_args, context) => {
      const [version, settings, recents, windowProject] = await Promise.all([
        api.fetchAppVersion(),
        api.fetchSettings(),
        api.fetchRecents(),
        context.activeProjectDir(),
      ])
      // The access token is a secret and the server's own switch is noise.
      const { mcpToken: _token, mcpEnabled: _enabled, mcpPort: _port, ...paths } = settings
      return {
        version,
        windowProject: windowProject || null,
        recentProjects: recents.map((recent) => ({
          name: recent.name,
          project: dirOf(recent.path),
          dcspFile: recent.path,
          lastOpenedAt: recent.lastOpenedAt,
        })),
        settings: paths,
      }
    },
  }),

  tool({
    name: 'list_characters',
    title: 'List characters',
    description:
      "A project's settings and its characters (id, name, Genesis generation, gender, linked Daz scenes and Houdini projects, export folder). Also lists definitions the studio could not read, with the reason.",
    input: z.object({ project: projectArg }),
    annotations: { readOnlyHint: true },
    run: async ({ project }) => {
      const projectId = projectDir(project)
      const [info, scan] = await Promise.all([
        api.fetchProject({ data: { projectId } }),
        api.fetchCharactersWithProblems({ data: { projectId } }),
      ])
      return {
        project: info,
        characters: scan.characters.map(summary),
        problems: scan.problems,
      }
    },
  }),

  tool({
    name: 'get_character',
    title: 'Get character',
    description:
      'The full definition of one character: identity, linked scenes and their per-scene overrides, and the eight ROM sections (RET, JCM, FAC, EXP, GEN, PHY, FBM, MISC) with their groups, poses and morphs. This is the document update_character patches. It holds NO frame numbers — those are computed; ask get_rom_frames.',
    input: scope,
    annotations: { readOnlyHint: true },
    run: ({ project, character }) => resolveCharacter(project, character),
  }),

  tool({
    name: 'get_rom_frames',
    title: 'Get ROM frames',
    description:
      "The character's ROM timeline, computed the way generation computes it: the frame blocks in order (the measured preset ROMs, then each custom section) and the frame of every custom pose. Frames are 0-based and are the same numbers in the Daz script and the Houdini PoseAsset CSV. Poses INSIDE a preset block are not itemised here — they are rows of the generated PoseAsset CSV (generate_character_files with includeContent). Pass `scene` for a linked extra scene that overrides the ROM; without it this is the base ROM. Fails, rather than guess, when a preset ROM's pose asset cannot be measured.",
    input: scope.extend({
      scene: z
        .string()
        .optional()
        .describe('A linked extra scene (.duf path) whose ROM override to apply.'),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ project, character, scene }) => {
      const base = await resolveCharacter(project, character)
      let effective = base
      if (scene !== undefined) {
        const wanted = normalizePathLower(scene)
        const override = activeSceneOverrides(base).find(
          (o) => normalizePathLower(o.scenePath) === wanted,
        )
        const linked = [base.scenePath, ...base.extraScenes].some(
          (path) => normalizePathLower(path) === wanted,
        )
        if (!linked) throw new Error(`That scene is not linked to “${base.name}”: ${scene}`)
        // A linked scene without an active override simply runs the base ROM.
        if (override) effective = mergeSceneOverride(base, override)
      }
      const presetFrames = await api.resolvePresetFrames(effective)
      const segments = romTimeline(effective.sections, effective.gender, presetFrames)
      const customStart = presetFrameCount(effective.sections, effective.gender, presetFrames)
      const poses = flattenRom(effective.sections).map((flat) => ({
        frame: customStart + flat.frame,
        section: flat.section,
        group: flat.group.label,
        suffix: flat.group.suffix,
        name: flat.name,
        morphs: flat.morphs.map((morph) => ({
          node: morph.node,
          prop: morph.prop,
          value: morph.value,
        })),
      }))
      return {
        character: { id: base.id, name: base.name },
        scene: scene ?? null,
        totalFrames: segments.reduce((last, segment) => Math.max(last, segment.end + 1), 0),
        presetFrames,
        segments,
        customPoses: poses,
      }
    },
  }),

  tool({
    name: 'get_export_status',
    title: 'Get export status',
    description:
      "Where a character's exports stand. From disk: per linked scene whether it changed since its last export and whether a Daz export exists; the Daz job files currently waiting or claimed; the findings of the last ROM run. From this app window: `run` — the export run it is driving for this character right now (which leg, the status line, percent, one task per scene / Houdini network / Unreal import), or null — and `said`, what that run or the last one reported (the finish report, warnings, refusals). Read-only — it does not start, adopt or stop a run.",
    input: scope,
    annotations: { readOnlyHint: true },
    run: async ({ project, character }) => {
      const projectId = projectDir(project)
      const { id } = await resolveCharacter(project, character)
      const [scenes, jobFiles, lastRomRun] = await Promise.all([
        api.fetchExecuteScenes({ data: { projectId, id } }),
        api.fetchExporterJobFiles(),
        // `ingest: false`: reading the stored copy only. Ingesting deletes the
        // Daz-written file, which a status question must never do.
        api.fetchRomRunLog({ data: { projectId, id, ingest: false } }),
      ])
      return {
        scenes,
        jobFiles,
        lastRomRun,
        run: liveRunReport(projectId, id),
        said: exportRunOutcomes(projectId, id).map((one) => ({
          at: new Date(one.atMs).toISOString(),
          kind: one.kind,
          title: one.title,
          ...(one.body ? { body: one.body } : {}),
        })),
      }
    },
  }),

  tool({
    name: 'create_character',
    title: 'Create character',
    description:
      'Create a character in a project, optionally linked to a Daz scene (.duf) — the scene is what its scripts are generated for. Returns the new definition summary.',
    input: z.object({
      project: projectArg,
      name: z.string().min(1),
      genesis: genesisVersionSchema,
      gender: genderSchema,
      scenePath: z.string().optional().describe('Absolute path of the Daz scene (.duf).'),
      relFolder: z
        .string()
        .optional()
        .describe(
          "Folder of the character under the project's characters root; omit for one named after the character (what the app creates).",
        ),
    }),
    annotations: {},
    run: async ({ project, ...input }, context) => {
      const projectId = projectDir(project)
      // The app always creates a character in a folder of its own. Without one
      // the definition lands loose in the characters root and shares that
      // folder's scenes/houdini/export subfolders with every other loose one
      // (measured in the first live run: `<project>/McpLara.json`).
      const created = await api.createCharacter({
        data: { projectId, ...input, relFolder: input.relFolder ?? input.name },
      })
      let generation: Awaited<ReturnType<typeof generateReport>> | { error: string }
      try {
        generation = await generateReport(projectId, created.id, false)
      } catch (e) {
        // The character exists; only its files are missing — same split the
        // editor makes between a failed save and a failed generate.
        generation = { error: e instanceof Error ? e.message : String(e) }
      }
      context.invalidate()
      return { character: summary(created), generation }
    },
  }),

  tool({
    name: 'update_character',
    title: 'Update character',
    description:
      "Change a character's definition and regenerate its Daz scripts and PoseAsset CSV — the editor's Save, from outside. `patch` is a JSON Merge Patch (RFC 7386) against the document get_character returns: objects merge, `null` removes a key, and an ARRAY REPLACES the whole array — to change one pose, send its section's complete `groups` array. The result is validated exactly like a Save in the app and refused with the reason when invalid. Refused while the character is open in the app with unsaved edits. Cannot rename (`name`) or re-key (`id`) a character — use rename_character.",
    input: scope.extend({
      patch: z
        .record(z.string(), z.unknown())
        .describe('JSON Merge Patch for the character definition.'),
    }),
    annotations: { destructiveHint: true, idempotentHint: true },
    run: async ({ project, character, patch }, context) => {
      const projectId = projectDir(project)
      const current = await resolveCharacter(project, character)
      for (const locked of ['id', 'name', 'schemaVersion'] as const) {
        if (locked in patch && patch[locked] !== current[locked]) {
          throw new Error(
            locked === 'name'
              ? 'A rename moves the character folder and clears its exports — use rename_character.'
              : `“${locked}” cannot be changed.`,
          )
        }
      }
      const editor = openEditorFor(projectId, current.id)
      if (editor?.isBusy()) {
        throw new Error(
          `“${current.name}” is open in the app with unsaved changes (or a save in progress). Save or discard them there first — writing now would be overwritten by the next Save.`,
        )
      }
      const parsed = characterSchema.safeParse(mergePatch(current, patch))
      if (!parsed.success) {
        throw new Error(`The patched definition is not valid:\n${z.prettifyError(parsed.error)}`)
      }
      const blocker = characterSaveBlocker(parsed.data)
      if (blocker) {
        const detail =
          blocker.kind === 'rom'
            ? blocker.errors.map((error) => `- ${error.section}: ${error.message}`).join('\n')
            : ''
        throw new Error([saveBlockerMessage(blocker), detail].filter(Boolean).join('\n'))
      }
      const saved = await api.saveCharacter({ data: { projectId, character: parsed.data } })
      // The definition is on disk from here on: hand it to the open editor
      // before generating, so a generate failure cannot leave the page showing
      // (and later re-saving) the definition from before this call.
      editor?.adopt(saved)
      let generation: Awaited<ReturnType<typeof generateReport>> | { error: string }
      try {
        generation = await generateReport(projectId, saved.id, false)
      } catch (e) {
        generation = { error: e instanceof Error ? e.message : String(e) }
      }
      context.invalidate()
      return { saved: true, character: summary(saved), generation }
    },
  }),

  tool({
    name: 'rename_character',
    title: 'Rename character',
    description:
      "Rename a character — the title rename of the app. Moves its folder, renames its generated scripts, and then deals with what the OLD name still owns: its export sets are DELETED (they name the character inside and cannot be renamed; re-export afterwards) and its linked Houdini projects are repointed to the new name. When there are export files to lose the call is refused with what they are, until repeated with `confirmClearExports: true`. Refused while the character has unsaved edits in the app or an export run in progress. Repointing runs Houdini once per linked project and can take a minute.",
    input: scope.extend({
      newName: z.string().trim().min(1),
      confirmClearExports: z
        .boolean()
        .default(false)
        .describe('Accept that the export files of the old name are deleted.'),
    }),
    annotations: { destructiveHint: true },
    run: async ({ project, character, newName, confirmClearExports }, context) => {
      const projectId = projectDir(project)
      const current = await resolveCharacter(project, character)
      if (newName === current.name) return { renamed: false, character: summary(current) }
      if (exportRunningFor(projectId, current.id)) {
        throw new Error(
          'A DTH Export run of this character is in progress — rename it once the run has finished.',
        )
      }
      const editor = openEditorFor(projectId, current.id)
      if (editor?.isBusy()) {
        throw new Error(
          `“${current.name}” is open in the app with unsaved changes (or a save in progress). Save or discard them there first.`,
        )
      }
      // Read what the rename costs while the old name's files are still where
      // this can find them — the same order the app's dialog keeps.
      const impact = await api.fetchCharacterRenameImpact({ data: { projectId, id: current.id } })
      if (impact.wipes && !confirmClearExports) {
        const lost = impact.targets
          .filter((target) => target.files > 0)
          .map((target) => `- ${target.path}: ${target.files} files, ${target.bytes} bytes`)
        throw new Error(
          [
            `Renaming “${current.name}” deletes its exported files (they carry the old name inside and are not renamed):`,
            ...lost,
            impact.houdiniBlocked
              ? `Its Houdini projects can NOT be repointed: ${impact.houdiniBlocked}`
              : '',
            'Repeat the call with confirmClearExports: true to go ahead.',
          ]
            .filter(Boolean)
            .join('\n'),
        )
      }
      const parsed = characterSchema.safeParse({ ...current, name: newName })
      if (!parsed.success) {
        throw new Error(`That name is not valid:\n${z.prettifyError(parsed.error)}`)
      }
      const saved = await api.saveCharacter({ data: { projectId, character: parsed.data } })
      editor?.adopt(saved)
      let generation: Awaited<ReturnType<typeof generateReport>> | { error: string }
      try {
        generation = await generateReport(projectId, saved.id, false, current.name)
      } catch (e) {
        generation = { error: e instanceof Error ? e.message : String(e) }
      }
      // The rename is on disk; nothing below can fail it. Each problem comes
      // back as a warning naming its own manual fallback.
      let cleanup: Awaited<ReturnType<typeof api.applyCharacterRenameCleanup>> | { error: string }
      const repointing = impact.houdiniProjects.length > 0 && !impact.houdiniBlocked
      if (impact.wipes || repointing) {
        try {
          cleanup = await api.applyCharacterRenameCleanup({
            data: {
              projectId,
              id: saved.id,
              previousName: current.name,
              previousFolder: impact.folderAbs,
            },
          })
        } catch (e) {
          cleanup = { error: e instanceof Error ? e.message : String(e) }
        }
      } else {
        cleanup = { wiped: [], houdiniUpdated: [], referencesUpdated: 0, namesUpdated: 0, warnings: [] }
      }
      context.invalidate()
      return {
        renamed: true,
        previousName: current.name,
        character: summary(saved),
        generation,
        cleanup,
        ...(impact.houdiniBlocked && impact.houdiniProjects.length > 0
          ? { houdiniNotRepointed: impact.houdiniBlocked }
          : {}),
      }
    },
  }),

  tool({
    name: 'delete_character',
    title: 'Delete character',
    description:
      "Permanently delete a character: its definition, its folder, its generated scripts and its exports. There is no undo. By default the character's Daz-scenes subfolder and its Houdini subfolder are KEPT (they hold the user's own scenes and .hip projects) — pass `deleteDazScenes` / `deleteHoudiniProjects` to remove them too. Needs `confirm: true`. Refused while the character has unsaved edits in the app or an export run in progress.",
    input: scope.extend({
      confirm: z.literal(true).describe('Must be true: the delete cannot be undone.'),
      deleteDazScenes: z.boolean().default(false),
      deleteHoudiniProjects: z.boolean().default(false),
    }),
    annotations: { destructiveHint: true },
    run: async ({ project, character, deleteDazScenes, deleteHoudiniProjects }, context) => {
      const projectId = projectDir(project)
      const current = await resolveCharacter(project, character)
      if (exportRunningFor(projectId, current.id)) {
        throw new Error(
          'A DTH Export run of this character is in progress — delete it once the run has finished.',
        )
      }
      const editor = openEditorFor(projectId, current.id)
      if (editor?.isBusy()) {
        throw new Error(
          `“${current.name}” is open in the app with unsaved changes (or a save in progress). Save or discard them there first.`,
        )
      }
      // Leave the page BEFORE its character goes: a mounted editor of a deleted
      // character would re-create it on its next Save.
      if (editor) await context.navigate({ projectId })
      await api.deleteCharacter({
        data: {
          projectId,
          id: current.id,
          keepDaz: !deleteDazScenes,
          keepHoudini: !deleteHoudiniProjects,
        },
      })
      context.invalidate()
      return {
        deleted: summary(current),
        kept: {
          dazScenes: !deleteDazScenes,
          houdiniProjects: !deleteHoudiniProjects,
        },
      }
    },
  }),

  tool({
    name: 'update_project_settings',
    title: 'Update project settings',
    description:
      "Change a project's settings (Settings → Project in the app): the subfolder names used inside each character folder (`dazSubdir`, `houdiniSubdir`, `exportSubdir`), `createHoudiniSubdir`, the opt-ins `assetsEnabled` / `dazProductsEnabled`, `houdiniPathStyle`, and `charactersSubdir`. Only the fields given change; list_characters shows the current values. Changing `charactersSubdir` PHYSICALLY MOVES every character folder to the new root and repoints the paths inside them, so it needs `confirmMoveCharacters: true` and is refused while a character of the project has unsaved edits in the app.",
    input: z.object({
      project: projectArg,
      settings: z
        .object({
          dazSubdir: z.string(),
          houdiniSubdir: z.string(),
          exportSubdir: z.string(),
          createHoudiniSubdir: z.boolean(),
          assetsEnabled: z.boolean(),
          dazProductsEnabled: z.boolean(),
          charactersSubdir: z.string().describe("'' = directly in the project folder."),
          houdiniPathStyle: z.enum(['hip', 'absolute']),
        })
        .partial()
        .strict(),
      confirmMoveCharacters: z.boolean().default(false),
    }),
    annotations: { destructiveHint: true, idempotentHint: true },
    run: async ({ project, settings, confirmMoveCharacters }, context) => {
      const projectId = projectDir(project)
      const before = await requireProject(projectId)
      const moves =
        settings.charactersSubdir !== undefined &&
        normalizePath(settings.charactersSubdir) !== normalizePath(before.charactersSubdir)
      if (moves) {
        if (!confirmMoveCharacters) {
          throw new Error(
            `Changing charactersSubdir from “${before.charactersSubdir}” to “${settings.charactersSubdir}” moves every character folder of the project. Repeat the call with confirmMoveCharacters: true to go ahead.`,
          )
        }
        // An open editor holds paths into the folder that is about to move; its
        // next Save would write the old ones back.
        const editor = openEditorIn(projectId)
        if (editor?.isBusy()) {
          throw new Error(
            'A character of this project is open in the app with unsaved changes (or a save in progress). Save or discard them there first.',
          )
        }
        if (editor) await context.navigate({ projectId })
      }
      const saved = await api.saveProjectSettings({
        data: {
          projectId,
          dazSubdir: before.dazSubdir,
          houdiniSubdir: before.houdiniSubdir,
          exportSubdir: before.exportSubdir,
          createHoudiniSubdir: before.createHoudiniSubdir,
          assetsEnabled: before.assetsEnabled,
          dazProductsEnabled: before.dazProductsEnabled,
          charactersSubdir: before.charactersSubdir,
          houdiniPathStyle: before.houdiniPathStyle,
          ...settings,
        },
      })
      context.invalidate()
      return { project: saved, movedCharacters: moves }
    },
  }),

  tool({
    name: 'rename_project',
    title: 'Rename project',
    description:
      "Rename a project: its name, its .dcsp file and its folder of generated scripts in the Daz library. The project FOLDER keeps its name and place, so the `project` path stays valid. Returns the new .dcsp path.",
    input: z.object({ project: projectArg, newName: z.string().trim().min(1) }),
    annotations: { destructiveHint: true, idempotentHint: true },
    run: async ({ project, newName }, context) => {
      const projectId = projectDir(project)
      let warning = ''
      try {
        await api.renameProject({ data: { projectId, name: newName } })
      } catch (e) {
        // renameProject throws AFTER a completed rename when only the scripts
        // folder could not follow — tell the two apart by what is on disk now.
        warning = e instanceof Error ? e.message : String(e)
      }
      const after = await api.fetchProject({ data: { projectId } })
      if (after?.name !== newName) throw new Error(warning || 'The project was not renamed.')
      context.invalidate()
      return { project: after, ...(warning ? { warning } : {}) }
    },
  }),

  tool({
    name: 'generate_character_files',
    title: 'Generate character files',
    description:
      "(Re)write a character's generated files from its saved definition: the Daz scripts into the Daz library and the PoseAsset CSV into the project. With `includeContent`, also returns each file's text (the CSV lists every pose row with its frame; the scripts are large).",
    input: scope.extend({ includeContent: z.boolean().default(false) }),
    annotations: { idempotentHint: true },
    run: async ({ project, character, includeContent }, context) => {
      const projectId = projectDir(project)
      const { id } = await resolveCharacter(project, character)
      const report = await generateReport(projectId, id, includeContent)
      context.invalidate()
      return report
    },
  }),

  tool({
    name: 'start_export',
    title: 'Start a DTH Export run',
    description:
      'Start a DTH Export run of a character — the same run the app’s “DTH Export” panel starts: Daz Studio builds the ROM and exports the chosen scenes, then each chosen Houdini project runs its DazToHue export, then the result is handed to the chosen Unreal projects. It launches Daz Studio / Houdini on this machine and runs for minutes; the call returns as soon as the run is armed. The project must be open in a studio window (open_project) — that window drives the run. Follow it with get_export_status (its `run` field) and stop it with stop_export. Everything but project and character is optional: scenes default to the ones the mode has outstanding work for, Houdini projects to the linked ones that import those scenes, and nothing is sent to Unreal unless unrealProjects names a project. Pass dryRun: true to get the resolved plan without starting anything. Refused while the character has unsaved changes in the app, while a run or a job file is already live, or when the Daz Runner plugin is missing.',
    input: z.object({
      project: projectArg,
      character: characterArg,
      mode: z
        .enum(['rom-export', 'export-only', 'rom-only', 'hair-only', 'houdini-only'])
        .default('rom-export')
        .describe(
          'What Daz does: rom-export = build the ROM and export (the default); export-only = export the saved ROM animation; rom-only = build the ROM, export nothing; hair-only = export the hair items only; houdini-only = skip Daz and run Houdini on the last Daz export.',
        ),
      scenes: z
        .array(z.string().min(1))
        .optional()
        .describe('Linked Daz scenes (.duf paths) to run. Omit for the scenes with outstanding work.'),
      houdiniProjects: z
        .array(z.string().min(1))
        .optional()
        .describe('Linked Houdini projects (.hip paths) to export. Omit for the ones importing the chosen scenes.'),
      houdiniMode: z
        .enum(['export-selected', 'skip'])
        .optional()
        .describe('skip = run no Houdini; with unrealProjects that re-sends the last export as it is on disk.'),
      unrealProjects: z
        .array(z.string().min(1))
        .optional()
        .describe('Linked Unreal projects (.uproject paths) to hand the export to. Omit to send nothing.'),
      dryRun: z.boolean().default(false).describe('Resolve and return the plan; start nothing.'),
    }),
    annotations: {},
    run: async ({ project, character, dryRun, ...request }, context) => {
      const projectId = projectDir(project)
      const current = await resolveCharacter(project, character)
      const info = await requireProject(projectId)
      const plan = await planExportRun(projectId, current, info.unrealProjects, request)
      if (!plan.ok) throw new Error(plan.message)
      const { selection } = plan
      const planned = {
        mode: selection.mode,
        scenes: selection.scenes,
        houdiniMode: selection.houdiniMode,
        houdiniProjects: selection.houdiniProjects,
        unrealProjects: selection.unrealProjects,
        unrealSets: selection.unrealSets,
      }
      if (dryRun) return { started: false, dryRun: true, plan: planned, notes: plan.notes }

      // The run is driven by the window that answers this call, so it has to
      // be the project's own window: that is where its character pages render
      // from the same controller. Started from a Home window, the run would be
      // invisible there — and the project's window, opened later, would take
      // the same job file for a run of its own that a reload left behind.
      const shown = await context.activeProjectDir()
      if (normalizePathLower(shown) !== normalizePathLower(projectId)) {
        throw new Error(
          'That project is not open in a studio window. Call open_project with its .dcsp file first, then try again.',
        )
      }
      // The app's own gates, in the order its button and panel apply them.
      const editor = openEditorFor(projectId, current.id)
      if (editor?.isBusy()) {
        throw new Error(
          `“${current.name}” is open in the app with unsaved changes (or a save in progress) — the export runs the generated scripts on disk. Save or discard them there first.`,
        )
      }
      if (!current.scenePath) throw new Error('No primary Daz scene is linked — link one before exporting.')
      if (selection.mode !== 'rom-only' && !current.exportPath.trim()) {
        throw new Error(
          'This character has no export directory (it has no folder of its own) — move it into a folder first.',
        )
      }
      if (liveExportRun(projectId, current.id)) {
        throw new Error(
          'An export run of this character is already in progress — read it with get_export_status, or stop it with stop_export.',
        )
      }
      const usesDaz = !isUnrealOnlyRun(selection) && selection.mode !== 'houdini-only'
      if (usesDaz) {
        // The Runner is ONE resource: a job file already waiting or being
        // worked belongs to another run, and a new handoff would replace it.
        const jobFiles = await api.fetchExporterJobFiles()
        const live = jobFiles.filter((file) => file.kind === 'pending' || file.mayBeLive)
        if (live.length > 0) {
          throw new Error(
            `A Daz job file is already ${live[0].kind === 'pending' ? 'waiting for Daz Studio' : 'being worked by Daz Studio'} (${live[0].fileName}) — wait for that run, or clear it in the app first.`,
          )
        }
        const gate = await api.fetchExportRunnerGate().catch(() => ({ blocked: false as const }))
        if (gate.blocked) {
          throw new Error(
            gate.reason === 'no-install-folder'
              ? 'No Daz Studio install is configured — set it in the app’s Settings first.'
              : gate.reason === 'not-installed'
                ? 'The DTH Runner plugin is not installed in Daz Studio — install it from the app’s Settings → General first.'
                : `The DTH Runner plugin in Daz Studio (${gate.installedVersion}) is older than the bundled one (${gate.bundledVersion}) — update it in the app’s Settings → General first.`,
          )
        }
      }

      const run = exportRunController(projectId, current.id, current.name)
      // The task rows name each Houdini project's networks from the stored
      // scans — the panel reads them when it opens; nothing opened here.
      await run.loadHipSets()
      const launch = await launchExportRun(run, selection)
      if (launch.outcome === 'refused') {
        throw new Error([launch.message, launch.description].filter(Boolean).join('\n'))
      }
      return {
        started: true,
        firstLeg: launch.leg,
        ...(launch.leg === 'daz'
          ? { daz: launch.dazWasRunning ? 'handed to the running Daz Studio' : 'Daz Studio was started' }
          : {}),
        plan: planned,
        notes: plan.notes,
        next: 'The run continues on its own. Poll get_export_status: `run` is the live run (null once it is over) and `said` carries its finish report.',
      }
    },
  }),

  tool({
    name: 'stop_export',
    title: 'Stop a DTH Export run',
    description:
      'Stop the export run of a character that this app window is driving. A job Daz Studio has not picked up yet is aborted (the job file is deleted, nothing runs). A run that is being worked is interrupted: it stops at its next safe point — the step in progress finishes first — and the Houdini projects and Unreal sends still queued never start. An import already handed to the Unreal editor cannot be stopped from here. Returns what was done; the run’s own report follows in get_export_status.',
    input: scope,
    annotations: { destructiveHint: true },
    run: async ({ project, character }) => {
      const projectId = projectDir(project)
      const current = await resolveCharacter(project, character)
      const run = liveExportRun(projectId, current.id)
      if (!run) {
        throw new Error(
          'No export run of this character is being driven by this app window. If one is running (get_export_status shows a job file), it was started in another window or before a restart — open the character with show_character so the window picks it up, then stop it.',
        )
      }
      const view = run.getSnapshot()
      if (view.pending === true && !view.progress && !view.houdini) {
        const result = await run.abort()
        if (!result.ok) throw new Error(result.message)
        return { stopped: 'aborted', message: result.message }
      }
      if (view.progress || view.houdini) {
        const result = await run.interrupt()
        if (!result.ok) throw new Error(result.message)
        return { stopped: 'interrupting', message: result.message }
      }
      if (view.unrealRun && view.unrealRun.state !== 'finished') {
        throw new Error(
          'The export legs are done and the import is in the Unreal editor’s hands — it cannot be stopped from the studio.',
        )
      }
      throw new Error('The run is between steps — ask again in a moment.')
    },
  }),

  tool({
    name: 'get_houdini_project_status',
    title: 'Houdini project status',
    description:
      "What the studio's checks say about a character's linked Houdini projects (.hip / .hiplc) — the same findings the project card and the Utils drawer's General tab show: $JOB, timeline FPS and frame range, broken or non-portable references, blank DazToHue parameters, missing baker textures, and a network that reads or writes ANOTHER character's files (a project copied in from elsewhere). Each project comes with what the scan read out of it (its $JOB, the .dth files its import nodes load, its PoseAsset CSVs, its export directories) and, per problem, the repair_houdini_project action that fixes it. By default this only reads the stored scan and starts nothing: a project with `scanned: false` has never been scanned or was saved since. Pass rescan: true to scan those now — that runs hython (Houdini's Python) on this machine and takes tens of seconds per project.",
    input: scope.extend({
      rescan: z
        .boolean()
        .default(false)
        .describe('Scan the projects the store has no current answer for (runs hython).'),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ project, character, rescan }) => {
      const projectId = projectDir(project)
      const { id, name } = await resolveCharacter(project, character)
      const reports = await api.fetchHoudiniProjectReports({ data: { projectId, id, rescan } })
      return {
        character: { id, name },
        characterFolder: reports.characterFolder,
        dazExportRoot: reports.exportRoot,
        finalExportDir: reports.finalExportDir,
        projects: reports.projects.map(({ hipPath, scan, problems }) => ({
          hipPath,
          scanned: scan !== null,
          // Unscanned is "unknown", never "healthy" — the card may stay quiet
          // about it, an agent asked on purpose must not read it as a pass.
          ok: scan === null ? null : problems.length === 0,
          problems: problems.map((problem) => ({
            ...problem,
            repair: REPAIR_FOR[problem.code] ?? null,
          })),
          ...(scan?.ok
            ? {
                job: scan.job,
                fps: scan.fps,
                timeline: scan.timeline,
                imports: scan.imports,
                poseAssets: scan.poseAssets,
                exportDirs: scan.exportDirs,
                exportSets: scan.exportSets,
                materialNodes: scan.nodes.length,
              }
            : {}),
        })),
      }
    },
  }),

  tool({
    name: 'repair_houdini_project',
    title: 'Repair a Houdini project',
    description:
      "Run one of the Utils drawer's General-tab repairs on ONE linked Houdini project. It opens the .hip in hython (tens of seconds) and — unless it is a dry run — SAVES it, after writing a backup beside it (`backupPath` in the result). dryRun defaults to TRUE: the result then lists exactly what a real run would write and nothing is changed; pass dryRun: false to write. Close the project in Houdini first — a save from an open session afterwards would overwrite the repair. Actions: project-settings = set $JOB to the character folder, the timeline to 30 fps and the frame range to the imported Alembic's, and on a Dicktator 9 network the node values its controls need in Unreal. paths-portable = store references relative to $HIP / $JOB / the Daz library and rebuild broken DazToHue import paths. fill-network = fill BLANK DazToHue parameters (never overwrites a set one). rewire = for a project copied from another character: point its import nodes at THIS character's Daz export, its PoseAsset CSV and export directory at this character, and translate shape names an older export spelled differently (overwrites set parameters — that is its purpose). refresh-assets = run DazToHue's own Refresh Assets shelf tool, updating the project's embedded DazToHue assets to the installed release (its dry run still executes the tool, it only skips the save). paths-portable, fill-network and rewire need the project's $JOB to be right first and a current scan (get_houdini_project_status with rescan: true); run project-settings before them when $JOB is flagged.",
    input: scope.extend({
      hipPath: z
        .string()
        .min(1)
        .describe('The linked Houdini project to repair — a hipPath from get_houdini_project_status.'),
      action: z.enum(['project-settings', 'paths-portable', 'fill-network', 'rewire', 'refresh-assets']),
      dryRun: z
        .boolean()
        .default(true)
        .describe('true (default) = report what would change, write nothing. false = write.'),
      scenePath: z
        .string()
        .optional()
        .describe(
          'rewire only: the linked Daz scene (.duf) whose export the import nodes are pointed at. Omit for the primary scene.',
        ),
      namesFrom: z
        .string()
        .optional()
        .describe(
          'rewire only: the .dth file of the OLDER export the project was built on, to translate stored shape names from — needed only when the imports were already repointed by hand.',
        ),
    }),
    annotations: { destructiveHint: true },
    run: async ({ project, character, hipPath, action, dryRun, scenePath, namesFrom }, context) => {
      const projectId = projectDir(project)
      const definition = await resolveCharacter(project, character)
      const { id } = definition
      const wanted = normalizePathLower(hipPath)
      const found = definition.houdiniProjects.find((hip) => normalizePathLower(hip) === wanted)
      if (!found) {
        throw new Error(
          `That Houdini project is not linked to “${definition.name}”: ${hipPath}. Linked: ${definition.houdiniProjects.join(', ') || 'none'}`,
        )
      }
      // The definition's own spelling — the scan store and the hython report key on it.
      const linked: string = found
      if (action !== 'rewire' && (scenePath !== undefined || namesFrom !== undefined)) {
        throw new Error('scenePath and namesFrom only apply to the rewire action.')
      }
      if (scenePath !== undefined) {
        const scene = normalizePathLower(scenePath)
        const scenes = [definition.scenePath, ...definition.extraScenes].filter((s) => s.trim())
        if (!scenes.some((s) => normalizePathLower(s) === scene)) {
          throw new Error(
            `That scene is not linked to “${definition.name}”: ${scenePath}. Linked: ${scenes.join(', ') || 'none'}`,
          )
        }
      }
      // A run started while an export drives the same files would race it.
      if (!dryRun && exportRunningFor(projectId, id)) {
        throw new Error('A DTH Export run is live for this character — wait for it or stop_export first.')
      }

      const reports = await api.fetchHoudiniProjectReports({ data: { projectId, id } })
      const jobDir = reports.characterFolder
      const target = [{ hipPath: linked, jobDir }]
      // The gate the drawer puts on these three buttons. The written values
      // are anchored on $JOB, so a wrong one stores paths that resolve into
      // another folder while looking right in the parameter field — and only
      // a CURRENT scan can say what $JOB is.
      if (action === 'paths-portable' || action === 'fill-network' || action === 'rewire') {
        const scan = reports.projects.find((p) => normalizePathLower(p.hipPath) === wanted)?.scan
        if (!scan) {
          throw new Error(
            `No current scan of this project — run get_houdini_project_status with rescan: true first (${action} is gated on what the scan says $JOB is).`,
          )
        }
        if (!scan.ok) throw new Error(`The project could not be read: ${scan.error}`)
        if (scan.job.trim() === '' || !sameFolder(scan.job, jobDir)) {
          throw new Error(
            `$JOB is ${scan.job.trim() ? `“${scan.job}”` : 'not set'}, not the character folder (${jobDir}) — run the project-settings action first, then rescan.`,
          )
        }
      }

      const report = await runRepair()
      if (!dryRun) context.invalidate()
      return {
        action,
        hipPath: linked,
        dryRun,
        ok: report.ok,
        error: report.error,
        results: report[REPORT_SECTION[action]],
        ...(dryRun
          ? { next: 'Nothing was written. Call again with dryRun: false to apply exactly this.' }
          : {
              next: 'The stored scan is now out of date — get_houdini_project_status with rescan: true shows the result.',
            }),
      }

      function runRepair() {
        switch (action) {
          case 'project-settings':
            return api.repairHoudiniDefaults({ data: { targets: target, dryRun } })
          case 'paths-portable':
            return api.repathHoudiniReferences({
              data: { targets: target, projectId, characterId: id, dryRun },
            })
          case 'fill-network':
            return api.prefillHoudiniNetwork({ data: { projectId, id, hipPaths: [linked], dryRun } })
          case 'rewire':
            return api.rewireHoudiniNetwork({
              data: { projectId, id, hipPaths: [linked], scenePath, namesFrom, dryRun },
            })
          case 'refresh-assets':
            return api.runHoudiniAssetRefresh({ data: { hipPaths: [linked], dryRun } })
        }
      }
    },
  }),

  tool({
    name: 'generate_houdini_project',
    title: 'Generate a Houdini project',
    description:
      "Create a new Houdini project (.hiplc) for a character and link it — the Houdini card's Generate project, from outside. The project lands in the character's Houdini folder with $JOB set to the character folder, the DazToHue network built, and its import paths, PoseAsset CSV and export directory filled in for ONE Daz scene's export. Needs that scene's Daz export on disk first (start_export), the character's export folder set, and Houdini configured in Settings. Never overwrites: an existing file of that name is refused. Refused while the character has unsaved edits in the app. Runs Houdini's hython and can take a minute.",
    input: scope.extend({
      name: z
        .string()
        .optional()
        .describe('File name of the project, without extension. Omit for the character name.'),
      scenePath: z
        .string()
        .optional()
        .describe(
          'The linked Daz scene (.duf) whose export the network imports. Omit for the primary scene, or the first exported one when the primary has no export.',
        ),
    }),
    annotations: { destructiveHint: false },
    run: async ({ project, character, name, scenePath }, context) => {
      const projectId = projectDir(project)
      const definition = await resolveCharacter(project, character)
      const { id } = definition
      // The button's own gate: no export folder, nothing to wire the imports to.
      if (definition.exportPath.trim() === '') {
        throw new Error(
          `“${definition.name}” has no export folder yet — it is set when the character is saved with a linked scene.`,
        )
      }
      const scenes = [definition.scenePath, ...definition.extraScenes].filter((s) => s.trim())
      if (scenes.length === 0) {
        throw new Error(`“${definition.name}” has no Daz scene linked — link one first.`)
      }
      // Which scenes have an export on disk. A read that FAILS restricts
      // nothing (the dialog's rule: "can't tell" must not block).
      let exported: ReadonlySet<string> | null
      try {
        const rows = await api.fetchExecuteScenes({ data: { projectId, id } })
        exported = new Set(
          rows.filter((row) => row.exportExists).map((row) => normalizePathLower(row.scenePath)),
        )
      } catch {
        exported = null
      }
      const isExported = (scene: string) =>
        exported === null || exported.has(normalizePathLower(scene))
      if (exported !== null && exported.size === 0) {
        throw new Error(
          `No Daz export of “${definition.name}” is on disk yet — a project generated now would come out wired but empty. Run start_export first.`,
        )
      }
      let dazScenePath: string
      if (scenePath !== undefined && scenePath.trim() !== '') {
        const wanted = normalizePathLower(scenePath)
        const found = scenes.find((s) => normalizePathLower(s) === wanted)
        if (!found) {
          throw new Error(
            `That scene is not linked to “${definition.name}”: ${scenePath}. Linked: ${scenes.join(', ')}`,
          )
        }
        if (!isExported(found)) {
          throw new Error(
            `That scene has no Daz export on disk yet: ${found}. Exported: ${scenes.filter(isExported).join(', ')}`,
          )
        }
        dazScenePath = found
      } else {
        dazScenePath = scenes.find(isExported) ?? scenes[0] ?? ''
      }
      // Linking the new file is a save of the definition — the same rule as
      // every other write: never underneath unsaved edits.
      const editor = openEditorFor(projectId, id)
      if (editor?.isBusy()) {
        throw new Error(
          `“${definition.name}” is open in the app with unsaved changes (or a save in progress). Save or discard them there first — the new project could not be linked.`,
        )
      }

      const generated = await api.generateHoudiniProject({
        data: { projectId, id, sceneName: name?.trim() || definition.name, dazScenePath },
      })

      // The file is on disk from here on. A link that fails must say where it
      // is, or the caller is left with a project nothing points at.
      let saved: Character
      try {
        const alreadyLinked = definition.houdiniProjects.some(
          (hip) => normalizePathLower(hip) === normalizePathLower(generated.scenePath),
        )
        saved = alreadyLinked
          ? definition
          : await api.saveCharacter({
              data: {
                projectId,
                character: {
                  ...definition,
                  houdiniProjects: [...definition.houdiniProjects, generated.scenePath],
                },
              },
            })
      } catch (e) {
        throw new Error(
          `The project was generated but could NOT be linked to “${definition.name}”: ${e instanceof Error ? e.message : String(e)}\nIt is on disk at ${generated.scenePath} — link it with update_character (houdiniProjects).`,
          { cause: e },
        )
      }
      editor?.adopt(saved)
      context.invalidate()

      const warnings: Array<string> = []
      if (!generated.networkAdded) {
        warnings.push(
          generated.visibleTypes.length === 0
            ? 'hython saw no DazToHue node types — the DazToHue assets did not load (check the Houdini documents folder in Settings). The project is saved without a network.'
            : 'The DazToHue network could not be built in hython — open the project in Houdini and click the DazToHue shelf tool once.',
        )
      }
      if (generated.fps > 0 && Math.abs(generated.fps - DTH_FPS) > 0.001) {
        warnings.push(
          `The saved scene reports ${generated.fps} fps, not ${DTH_FPS} — repair_houdini_project with action project-settings sets it.`,
        )
      }
      return {
        hipPath: generated.scenePath,
        linked: true,
        forScene: dazScenePath,
        networkAdded: generated.networkAdded,
        prefilled: generated.prefilled,
        // Read back off the saved scene by hython; 0 / null = it could not say.
        fps: generated.fps,
        timeline: generated.range,
        warnings,
        next: 'get_houdini_project_status with rescan: true checks the new project.',
      }
    },
  }),

  tool({
    name: 'dth_guide',
    title: 'DazToHue & studio guide',
    description:
      'Reference knowledge about the DazToHue (DTH) pipeline — Daz Studio → Houdini → Unreal Engine — and about DTH Character Studio: what a ROM (range of motion) is and how its sections (RET, JCM, FAC, EXP, GEN, PHY, FBM, MISC) work, Genesis 3/8/8.1/9 characters, Golden Palace / Dicktator, custom morph poses, outfits and extra Daz scenes, the DTH Export run, the PoseAsset CSV, Houdini project checks and repairs, copying material / skeleton / occlusion setups, product scanning, setup of the DTH release and the Exporter Plugin. Read the `overview` topic before your first task here: it explains the vocabulary and maps goals to tools. No arguments = the list of topics; `topic` = that page in full (the user guide, Markdown); `search` = the sections mentioning every word of the query.',
    input: z.object({
      topic: z.string().optional().describe('A topic from the list, e.g. “overview” or “dth-export”.'),
      search: z.string().optional().describe('Words to find, e.g. “golden palace” or “$JOB”.'),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ topic, search }) => {
      const pages = await guidePages()
      const topics = pages.map((page) => ({ topic: page.topic, title: page.title }))
      if (topic !== undefined && topic.trim() !== '') {
        const wanted = topic.trim().toLowerCase().replace(/\.md$/, '').replace(/^\d+-/, '')
        const page = pages.find((candidate) => candidate.topic === wanted)
        if (!page) {
          throw new Error(
            `No guide topic “${topic}”. Topics: ${topics.map((t) => t.topic).join(', ')}`,
          )
        }
        return {
          topic: page.topic,
          title: page.title,
          note: `Links like ./dth-export.md are other topics of this tool. Images are not included — the illustrated guide is at ${GUIDE_URL}`,
          text: page.text,
        }
      }
      if (search !== undefined && search.trim() !== '') {
        const { hits, more } = searchGuide(pages, search)
        return {
          search,
          hits,
          ...(more > 0 ? { more: `${more} more sections match — narrow the search.` } : {}),
          ...(hits.length === 0 ? { topics } : {}),
        }
      }
      return {
        start: `Read the “${OVERVIEW_TOPIC}” topic first.`,
        topics,
        illustratedGuide: GUIDE_URL,
      }
    },
  }),

  tool({
    name: 'open_project',
    title: 'Open project',
    description:
      'Open a project in its own studio window (or focus the window already showing it).',
    input: z.object({
      dcspFile: z.string().min(1).describe("Absolute path of the project's .dcsp file."),
    }),
    annotations: { idempotentHint: true },
    run: async ({ dcspFile }) => {
      await api.openProject({ data: { path: dcspFile } })
      return { opened: dcspFile, project: dirOf(dcspFile) }
    },
  }),

  tool({
    name: 'show_character',
    title: 'Show character',
    description:
      "Bring a character's page up in the studio window showing its project, so the user sees what is being worked on. The project must be open in a window (open_project).",
    input: scope,
    annotations: { idempotentHint: true },
    run: async ({ project, character }, context) => {
      const projectId = projectDir(project)
      const shown = await context.activeProjectDir()
      if (normalizePathLower(shown) !== normalizePathLower(projectId)) {
        throw new Error(
          'That project is not open in a studio window. Call open_project with its .dcsp file first, then try again.',
        )
      }
      const found = await resolveCharacter(project, character)
      await context.navigate({ projectId, characterId: found.id })
      return { shown: summary(found) }
    },
  }),
]

// --- the two entry points the bridge calls -----------------------------------------

/** `tools/list` — every tool with its JSON-Schema input. */
export function listTools(): {
  tools: Array<{
    name: string
    title: string
    description: string
    inputSchema: unknown
    annotations: ToolAnnotations
  }>
} {
  return {
    tools: TOOLS.map((definition) => ({
      name: definition.name,
      title: definition.title,
      description: definition.description,
      // `io: 'input'`: a field with a default is OPTIONAL for the caller.
      inputSchema: z.toJSONSchema(definition.input, { io: 'input' }),
      annotations: { title: definition.title, ...definition.annotations },
    })),
  }
}

/** An MCP `CallToolResult`. */
export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
}

/** Thrown for a call that names no known tool — a protocol error, not a tool
 *  failure (the bridge answers it with `ok: false`). */
export class UnknownToolError extends Error {}

/**
 * `tools/call`. A tool that runs and fails — bad arguments included — resolves
 * to an `isError` result carrying the reason, which is how MCP hands a failure
 * back to the model so it can correct itself; only an unknown tool throws.
 */
export async function callTool(
  name: string,
  args: unknown,
  context: ToolContext,
): Promise<ToolResult> {
  const definition = TOOLS.find((candidate) => candidate.name === name)
  if (!definition) throw new UnknownToolError(`unknown tool: ${name}`)
  try {
    const parsed = definition.input.safeParse(args ?? {})
    if (!parsed.success) {
      throw new Error(`Invalid arguments for ${name}:\n${z.prettifyError(parsed.error)}`)
    }
    const result = await definition.run(parsed.data, context)
    return { content: [{ type: 'text', text: JSON.stringify(result ?? null, null, 2) }] }
  } catch (e) {
    return {
      content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }],
      isError: true,
    }
  }
}
