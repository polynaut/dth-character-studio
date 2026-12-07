import { normalizePathLower } from '#/lib/path.ts'

import type { Character } from '@dth/rom'

// The character editor that is on screen in THIS window, if any — so a write
// arriving from the MCP server can respect it.
//
// The editor holds a DRAFT and a baseline in React state. A save that reaches
// disk behind its back leaves both stale: the page keeps showing the old
// definition, and the user's next Save writes that old definition over what
// the agent just did. So an MCP write to the open character either goes
// THROUGH the editor (`adopt`) or is refused while the editor has work of its
// own in flight (`isBusy`) — it is never invisible to it.

export interface OpenEditor {
  projectId: string
  characterId: string
  /** Unsaved edits, or a save+generate in flight. */
  isBusy: () => boolean
  /** Replace draft AND baseline with a definition that was just persisted. */
  adopt: (saved: Character) => void
}

let current: OpenEditor | null = null

/** Called by the editor while it is mounted; returns the unregister. */
export function registerOpenEditor(editor: OpenEditor): () => void {
  current = editor
  return () => {
    if (current === editor) current = null
  }
}

/** The mounted editor of ANY character of this project, or null — for a
 *  change that moves every character folder under the open page. */
export function openEditorIn(projectId: string): OpenEditor | null {
  if (!current) return null
  return normalizePathLower(current.projectId) === normalizePathLower(projectId) ? current : null
}

// The DTH Export run this window's character page is supervising, if any. The
// page keeps that in component state; this mirror exists so a tool can refuse
// what the page itself refuses mid-run (a rename or a delete would remove the
// very files the run is writing). It knows only about a run THIS window owns.
let exportRun: { projectId: string; characterId: string } | null = null

/** Called by the character page while a run is on screen; returns the clear. */
export function markExportRun(projectId: string, characterId: string): () => void {
  const mark = { projectId, characterId }
  exportRun = mark
  return () => {
    if (exportRun === mark) exportRun = null
  }
}

/** Whether this window is supervising an export run of this character. */
export function exportRunningFor(projectId: string, characterId: string): boolean {
  return (
    exportRun !== null &&
    exportRun.characterId === characterId &&
    normalizePathLower(exportRun.projectId) === normalizePathLower(projectId)
  )
}

/** The mounted editor showing this character, or null. */
export function openEditorFor(projectId: string, characterId: string): OpenEditor | null {
  if (!current || current.characterId !== characterId) return null
  return normalizePathLower(current.projectId) === normalizePathLower(projectId) ? current : null
}
