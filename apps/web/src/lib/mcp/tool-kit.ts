import { z } from 'zod'
import { characterSchema } from '@dth/rom'

import * as api from '#/lib/rom/api.ts'
import { characterSaveBlocker, saveBlockerMessage } from '#/lib/character-save-blockers.ts'
import { dirOf, normalizePath, normalizePathLower } from '#/lib/path.ts'
import { liveExportRun } from '#/lib/rom/export-run/controller.ts'
import { exportRunningFor as exportRunOnScreen, openEditorFor } from './open-editor.ts'

import type { Character } from '@dth/rom'
import type { OpenEditor } from './open-editor.ts'

// What every file of the MCP tool table shares: the shape of a tool, the
// project/character arguments and how they resolve, and the one way a tool
// writes a definition (never behind an editor with unsaved edits).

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

export interface ToolAnnotations {
  /** The tool changes nothing. */
  readOnlyHint?: boolean
  /** The tool may overwrite or remove something. */
  destructiveHint?: boolean
  /** Calling it twice with the same arguments changes nothing more. */
  idempotentHint?: boolean
}

export interface Tool<S extends z.ZodType = z.ZodType> {
  name: string
  title: string
  description: string
  input: S
  annotations: ToolAnnotations
  run: (args: z.output<S>, context: ToolContext) => Promise<unknown>
}

/** Keeps each tool's `run` argument typed from its own schema. */
export function tool<S extends z.ZodType>(definition: Tool<S>): Tool {
  return definition
}

// --- shared inputs ---------------------------------------------------------------

export const projectArg = z
  .string()
  .min(1)
  .describe(
    'Absolute path of the project FOLDER (the folder holding the .dcsp file). The .dcsp path itself is accepted too.',
  )

export const characterArg = z
  .string()
  .min(1)
  .describe("The character's id, or its exact name (case-insensitive).")

export const scope = z.object({ project: projectArg, character: characterArg })

/** A project argument → the folder path the api layer keys on, in the app's
 *  own spelling (forward slashes): the path becomes a route param and a cache
 *  key, and a second spelling of one folder is a second project to both. */
export function projectDir(project: string): string {
  const path = normalizePath(project.trim())
  return path.toLowerCase().endsWith('.dcsp') ? dirOf(path) : path
}

/** The project's record, or a failure an agent can act on. */
export async function requireProject(projectId: string) {
  const info = await api.fetchProject({ data: { projectId } })
  if (!info) throw new Error(`No project at “${projectId}” — pass the folder holding the .dcsp file.`)
  return info
}

/** Resolve a character reference (id, else exact name) to its definition. */
export async function resolveCharacter(project: string, ref: string): Promise<Character> {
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
export function summary(character: Character) {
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

/** A run of this character is live in this window — on its page, or driven
 *  with no page at all. */
export function exportRunningFor(projectId: string, characterId: string): boolean {
  return exportRunOnScreen(projectId, characterId) || liveExportRun(projectId, characterId) !== null
}

/** The open editor of this character ('null' = its page is not open) — refused
 *  while it holds unsaved edits. */
export function idleEditor(
  projectId: string,
  character: Pick<Character, 'id' | 'name'>,
): OpenEditor | null {
  const editor = openEditorFor(projectId, character.id)
  if (editor?.isBusy()) {
    throw new Error(
      `“${character.name}” is open in the app with unsaved changes (or a save in progress). Save or discard them there first — writing now would be overwritten by the next Save.`,
    )
  }
  return editor
}

/** What the editor checks before a Save: the schema, then the save blockers. */
export function checkedDefinition(next: unknown): Character {
  const parsed = characterSchema.safeParse(next)
  if (!parsed.success) {
    throw new Error(`The definition is not valid:\n${z.prettifyError(parsed.error)}`)
  }
  const blocker = characterSaveBlocker(parsed.data)
  if (blocker) {
    const detail =
      blocker.kind === 'rom'
        ? blocker.errors.map((error) => `- ${error.section}: ${error.message}`).join('\n')
        : ''
    throw new Error([saveBlockerMessage(blocker), detail].filter(Boolean).join('\n'))
  }
  return parsed.data
}

/** Save a definition and regenerate its files — the editor's Save, from
 *  outside. `persist` replaces the plain save for the one link that also
 *  re-derives the avatar (`relinkScene`). */
export async function saveDefinition(
  projectId: string,
  next: unknown,
  context: ToolContext,
  persist: (character: Character) => Promise<Character> = (character) =>
    api.saveCharacter({ data: { projectId, character } }),
) {
  const checked = checkedDefinition(next)
  const editor = idleEditor(projectId, checked)
  const saved = await persist(checked)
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
  return { character: summary(saved), generation }
}

/** A linked Houdini project in the definition's own spelling — the scan store
 *  and the hython reports key on it. */
export function linkedHoudiniProject(definition: Character, hipPath: string): string {
  const wanted = normalizePathLower(hipPath)
  const found = definition.houdiniProjects.find((hip) => normalizePathLower(hip) === wanted)
  if (!found) {
    throw new Error(
      `That Houdini project is not linked to “${definition.name}”: ${hipPath}. Linked: ${definition.houdiniProjects.join(', ') || 'none'}`,
    )
  }
  return found
}

/** A run started while an export drives the same files would race it. */
export function refuseDuringExport(projectId: string, characterId: string) {
  if (exportRunningFor(projectId, characterId)) {
    throw new Error('A DTH Export run is live for this character — wait for it or stop_export first.')
  }
}

/** Save + regenerate, the way the editor's Save button does, and report it. */
export async function generateReport(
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
          note: 'Nothing was generated: the character has no Daz scene linked. Link one with link_scene first.',
        }
      : {}),
  }
}
