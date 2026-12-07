import {
  activeSceneOverrides,
  applySceneOverride,
  romValidationErrors,
  sceneOverrideBuildsRom,
  sceneOverrideSlug,
  templateBakedPoseNames,
} from '@dth/rom'

import type { Character, RomValidationError } from '@dth/rom'

/**
 * Why a character may not be saved — the first reason, in the order the checks
 * run. Pure: no toast, no navigation. The editor's Save button and the MCP
 * server's `update_character` tool both ask here, so an agent can never
 * persist a definition the editor itself would have refused (and regenerate
 * broken scripts from it).
 */
export type SaveBlocker =
  | {
      kind: 'rom'
      errors: Array<RomValidationError>
      /** Set when the errors are in a scene override's MERGED sections — the
       *  override's slug, for the message. */
      scene?: string
    }
  | { kind: 'slug-clash'; slug: string }

export function characterSaveBlocker(character: Character): SaveBlocker | null {
  // Invalid required custom-morph fields (empty, or a pose name with characters
  // Houdini rejects). Template-baked pose names are reserved: a custom pose
  // sharing one would silently collide in Unreal (presets are
  // override-invariant, so the same reserved set applies to the scene-override
  // checks below).
  const reserved = templateBakedPoseNames(character)
  const errors = romValidationErrors(character.sections, reserved)
  if (errors.length > 0) return { kind: 'rom', errors }

  // Each ROM-override scene generates its own CSV from the MERGED sections —
  // validate those too, so an overridden/added row can't ship a broken scene.
  // Identity/groom-only overrides don't touch the sections, so they need no
  // extra ROM validation.
  const romOverrides = activeSceneOverrides(character).filter((o) =>
    sceneOverrideBuildsRom(character, o),
  )
  for (const override of romOverrides) {
    const sceneErrors = romValidationErrors(
      applySceneOverride(character.sections, override),
      reserved,
    )
    if (sceneErrors.length > 0) {
      return { kind: 'rom', errors: sceneErrors, scene: sceneOverrideSlug(override.scenePath) }
    }
  }

  // Two ROM-override scenes whose file names reduce to the same slug would
  // generate the same per-scene CSV name — refuse instead of silently
  // overwriting one. Only ROM overrides mint that CSV, so only they can clash.
  const slugs = romOverrides.map((o) => sceneOverrideSlug(o.scenePath))
  const dupe = slugs.find((slug, i) => slugs.indexOf(slug) < i)
  if (dupe) return { kind: 'slug-clash', slug: dupe }
  return null
}

/** The one-line message for a blocker — what the editor toasts. */
export function saveBlockerMessage(blocker: SaveBlocker): string {
  if (blocker.kind === 'slug-clash') {
    return `Two overridden scenes both generate as “${blocker.slug}” — rename one scene file so the generated scripts don't clash.`
  }
  const { errors, scene } = blocker
  const prefix = scene === undefined ? '' : `Scene override “${scene}”: `
  return errors.length === 1
    ? `${prefix}${errors[0].message}`
    : `${prefix}${errors.length} custom-morph fields need fixing before saving.`
}
