import { z } from 'zod'

import * as api from '#/lib/rom/api.ts'
import { dirOf, normalizePath, normalizePathLower } from '#/lib/path.ts'
import { isFigureMismatch, pickedSlots, surfaceLabel, uvStarvedSlots } from '#/lib/rom/houdini-material-merge.ts'
import { characterHoudiniDir } from '#/lib/scene-subfolder.ts'
import {
  checkedDefinition,
  idleEditor,
  linkedHoudiniProject,
  projectDir,
  refuseDuringExport,
  requireProject,
  resolveCharacter,
  saveDefinition,
  scope,
  tool,
} from './tool-kit.ts'

import type { Character } from '@dth/rom'
import type { MaterialNodeInfo, MaterialScanProject } from '#/lib/rom/api.ts'
import type { Tool, ToolContext } from './tool-kit.ts'

// The Houdini card and the Utils drawer's transfer tabs, from outside: linking,
// renaming and unlinking a project file, reading its DazToHue nodes, copying a
// setup from one node to others, and the way back. The General tab's checks and
// repairs are get_houdini_project_status / repair_houdini_project in tools.ts.

const HIP_FILE = /\.(hip|hiplc|hipnc)$/i

/** A `.hip` argument as an existing file, or the reason it is none. */
async function existingHip(hipPath: string): Promise<string> {
  const path = normalizePath(hipPath.trim())
  if (!HIP_FILE.test(path)) throw new Error(`Not a Houdini project (.hip / .hiplc): ${hipPath}`)
  if (!(await api.fileExists({ data: { path } }))) throw new Error(`No file at ${hipPath}`)
  return path
}

async function characterFolder(projectId: string, character: Character): Promise<string> {
  const location = await api.getCharacterPath({ data: { projectId, id: character.id } })
  if (!location) throw new Error(`The folder of “${character.name}” could not be found.`)
  return normalizePath(location.folderAbs)
}

/** Change the character's linked projects on a FRESH read: the file operation
 *  before it can take a while, and a Save in the app meanwhile must survive. */
async function saveProjects(
  projectId: string,
  id: string,
  change: (projects: Array<string>) => Array<string>,
  context: ToolContext,
) {
  const current = await api.fetchCharacter({ data: { projectId, id } })
  if (!current) throw new Error('The character is no longer in this project.')
  return saveDefinition(
    projectId,
    { ...current, houdiniProjects: change(current.houdiniProjects) },
    context,
  )
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

// --- nodes and transfers -----------------------------------------------------------

const nodeArg = z.object({
  hipPath: z.string().min(1).describe('The Houdini project file.'),
  nodePath: z
    .string()
    .optional()
    .describe(
      'The node, as get_houdini_nodes names it. Omit when the project has only one of that kind.',
    ),
})

/** The scans of these projects, by normalized path. A project linked to the
 *  character is read from (and stored in) the character's own scan store, any
 *  other from the shared one — the drawer's split. */
async function scanProjects(
  projectId: string,
  character: Character,
  hipPaths: ReadonlyArray<string>,
): Promise<Map<string, MaterialScanProject>> {
  const wanted = [...new Map(hipPaths.map((hip) => [normalizePathLower(hip), hip])).entries()]
  const own = new Map(character.houdiniProjects.map((hip) => [normalizePathLower(hip), hip]))
  const linked = wanted.flatMap(([key]) => own.get(key) ?? [])
  const foreign = wanted.flatMap(([key, hip]) => (own.has(key) ? [] : [hip]))
  const scans: Array<MaterialScanProject> = []
  if (linked.length > 0) {
    scans.push(
      ...(await api.scanHoudiniMaterials({
        data: { hipPaths: linked, projectId, characterId: character.id },
      })),
    )
  }
  if (foreign.length > 0) {
    scans.push(...(await api.scanHoudiniMaterials({ data: { hipPaths: foreign } })))
  }
  return new Map(scans.map((scan) => [normalizePathLower(scan.hipPath), scan]))
}

function resolveNode(
  scans: ReadonlyMap<string, MaterialScanProject>,
  ref: { hipPath: string; nodePath?: string },
  kind: string,
): MaterialNodeInfo {
  const scan = scans.get(normalizePathLower(ref.hipPath))
  if (!scan) throw new Error(`${ref.hipPath} could not be scanned.`)
  if (!scan.ok) throw new Error(`${ref.hipPath} could not be read: ${scan.error}`)
  const nodes = scan.nodes.filter((node) => node.nodeType === kind)
  const known = nodes
    .map((node) => (node.networkBox ? `${node.path} (${node.networkBox})` : node.path))
    .join(', ')
  if (ref.nodePath === undefined) {
    if (nodes.length === 1) return nodes[0]
    throw new Error(
      nodes.length === 0
        ? `${ref.hipPath} has no ${kind} node.`
        : `${ref.hipPath} has ${nodes.length} ${kind} nodes — pass nodePath: ${known}`,
    )
  }
  const found = nodes.find((node) => node.path === ref.nodePath)
  if (!found) {
    throw new Error(`No ${kind} node ${ref.nodePath} in ${ref.hipPath}. It has: ${known || 'none'}`)
  }
  return found
}

function nodeReport(node: MaterialNodeInfo) {
  return {
    kind: node.nodeType,
    nodePath: node.path,
    ...(node.networkBox ? { network: node.networkBox } : {}),
    ...(node.nodeType === 'material'
      ? {
          uvChannels: node.uvChannels,
          bakers: node.bakers,
          layers: node.layers,
          materials: node.slots.map((slot) => ({
            name: slot.name,
            surfaces: slot.surfaces.map(surfaceLabel),
            bakers: slot.bakers,
            layers: slot.layers,
            ...(slot.channelUvs.length > 0 ? { needsUvChannels: slot.channelUvs } : {}),
          })),
        }
      : { sections: node.sectionCounts }),
  }
}

// --- backups -----------------------------------------------------------------------

/** Whether a file is the studio's own backup OF THIS project: in the `backup`
 *  folder beside it, under its name (`_backup` in material_utils.py). */
export function isBackupOf(hipPath: string, backupPath: string): boolean {
  const hip = normalizePathLower(hipPath)
  const backup = normalizePathLower(backupPath)
  const hipName = hip.slice(hip.lastIndexOf('/') + 1)
  const dot = hipName.lastIndexOf('.')
  const [stem, ext] = [hipName.slice(0, dot), hipName.slice(dot)]
  const prefix = `${dirOf(hip)}/backup/${stem}_dthbak`
  if (!backup.startsWith(prefix) || !backup.endsWith(ext)) return false
  // Nothing but the refresh stamp may follow — `Lara_dthbak_2_dthbak.hip` is
  // the backup of a project named `Lara_dthbak_2`.
  return /^(_refresh_\d{8}-\d{6}-\d{6})?$/.test(backup.slice(prefix.length, -ext.length))
}

const isRefreshBackup = (path: string) => /_dthbak_refresh_[^/\\]*$/i.test(path)

const backupArg = z
  .string()
  .min(1)
  .describe('A `backupPath` from the result of repair_houdini_project or transfer_houdini_setup.')

export const HOUDINI_TOOLS: Array<Tool> = [
  tool({
    name: 'link_houdini_project',
    title: 'Link a Houdini project',
    description:
      "Link an existing Houdini project (.hip / .hiplc) to a character — the Houdini card's Add project. By default the file is linked where it is. copyIntoCharacter: true copies it into the character's Houdini folder first and links the copy (the original stays; an existing file of that name is refused). A copied project still points at the character it came from: afterwards run get_houdini_project_status with rescan: true, then repair_houdini_project (project-settings, then rewire). To create a new project use generate_houdini_project.",
    input: scope.extend({
      hipPath: z.string().min(1).describe('Absolute path of the .hip / .hiplc file.'),
      copyIntoCharacter: z
        .boolean()
        .default(false)
        .describe(
          'Copy the file into the character’s Houdini folder and link the copy. No effect on a file already inside the character folder.',
        ),
    }),
    annotations: { destructiveHint: false },
    run: async ({ project, character, hipPath, copyIntoCharacter }, context) => {
      const projectId = projectDir(project)
      const definition = await resolveCharacter(project, character)
      const { id } = definition
      idleEditor(projectId, definition)
      const source = await existingHip(hipPath)
      const isLinked = (projects: ReadonlyArray<string>, hip: string) =>
        projects.some((p) => normalizePathLower(p) === normalizePathLower(hip))
      if (isLinked(definition.houdiniProjects, source)) {
        throw new Error(`Already linked to “${definition.name}”: ${source}`)
      }
      checkedDefinition(definition)
      const folder = await characterFolder(projectId, definition)
      const copies =
        copyIntoCharacter && !normalizePathLower(source).startsWith(`${folder.toLowerCase()}/`)
      const linked = copies
        ? await api.copyHoudiniProject({ data: { projectId, id, hipPath: source } })
        : source
      try {
        const saved = await saveProjects(
          projectId,
          id,
          (projects) => (isLinked(projects, linked) ? projects : [...projects, linked]),
          context,
        )
        return {
          hipPath: linked,
          ...(copies ? { copiedFrom: source } : {}),
          ...saved,
          next: 'get_houdini_project_status with rescan: true checks it — a project from another character still reads that character’s files.',
        }
      } catch (e) {
        if (!copies) throw e
        throw new Error(
          `The project was copied to ${linked} but could NOT be linked: ${messageOf(e)}`,
          { cause: e },
        )
      }
    },
  }),

  tool({
    name: 'rename_houdini_project',
    title: 'Rename a Houdini project file',
    description:
      'Rename the file of a linked Houdini project and keep it linked. It stays in its folder and keeps its extension; nothing inside the project depends on its file name. Only for projects inside the character folder — a project linked from elsewhere is the user’s own file. An existing file of that name is refused. Close the project in Houdini first.',
    input: scope.extend({
      hipPath: z.string().min(1).describe('The linked Houdini project.'),
      newName: z.string().trim().min(1).describe('The new file name, without extension.'),
    }),
    annotations: { destructiveHint: true },
    run: async ({ project, character, hipPath, newName }, context) => {
      const projectId = projectDir(project)
      const definition = await resolveCharacter(project, character)
      const { id } = definition
      const linked = linkedHoudiniProject(definition, hipPath)
      idleEditor(projectId, definition)
      refuseDuringExport(projectId, id)
      const folder = await characterFolder(projectId, definition)
      if (!normalizePathLower(linked).startsWith(`${folder.toLowerCase()}/`)) {
        throw new Error(
          `That project lies outside the character folder (${folder}) — it is the user's own file, and the studio does not rename it.`,
        )
      }
      checkedDefinition(definition)
      const renamed = await api.renameHoudiniProject({
        data: { projectId, id, hipPath: linked, newName },
      })
      // Compared exactly: `lara` → `Lara` is a rename that happened on disk.
      if (normalizePath(renamed) === normalizePath(linked)) return { renamed: false, hipPath: linked }
      try {
        const saved = await saveProjects(
          projectId,
          id,
          // In place: the cards render in this order.
          (projects) =>
            projects.map((p) => (normalizePathLower(p) === normalizePathLower(linked) ? renamed : p)),
          context,
        )
        return { renamed: true, hipPath: renamed, was: linked, ...saved }
      } catch (e) {
        throw new Error(
          `The file is now ${renamed}, but the character still links the old name: ${messageOf(e)}`,
          { cause: e },
        )
      }
    },
  }),

  tool({
    name: 'unlink_houdini_project',
    title: 'Unlink a Houdini project',
    description:
      "Take a Houdini project off a character. The file stays on disk unless deleteFile: true, which deletes it for good (no recycle bin). Only a project lying directly in the character's Houdini folder can be deleted; one linked from elsewhere is the user's own file. A Houdini project is hand work the studio cannot re-create — ask the user before deleting one.",
    input: scope.extend({
      hipPath: z.string().min(1).describe('The linked Houdini project.'),
      deleteFile: z
        .boolean()
        .default(false)
        .describe('Also delete the project file from disk, permanently.'),
    }),
    annotations: { destructiveHint: true },
    run: async ({ project, character, hipPath, deleteFile }, context) => {
      const projectId = projectDir(project)
      const definition = await resolveCharacter(project, character)
      const { id } = definition
      const linked = linkedHoudiniProject(definition, hipPath)
      idleEditor(projectId, definition)
      refuseDuringExport(projectId, id)
      if (deleteFile) {
        const info = await requireProject(projectId)
        const houdiniDir = characterHoudiniDir(
          await characterFolder(projectId, definition),
          info.houdiniSubdir,
        )
        if (normalizePathLower(dirOf(linked)) !== normalizePathLower(houdiniDir)) {
          throw new Error(
            `Only a project directly in the character's Houdini folder (${houdiniDir}) can be deleted — call without deleteFile to unlink it.`,
          )
        }
      }
      // Unlink first: a failed save must not leave a link to a deleted file.
      const saved = await saveProjects(
        projectId,
        id,
        (projects) => projects.filter((p) => normalizePathLower(p) !== normalizePathLower(linked)),
        context,
      )
      if (!deleteFile) return { unlinked: linked, fileDeleted: false, ...saved }
      try {
        await api.removeGeneratedHoudiniProject({ data: { projectId, id, hipPath: linked } })
        return { unlinked: linked, fileDeleted: true, ...saved }
      } catch (e) {
        return { unlinked: linked, fileDeleted: false, deleteError: messageOf(e), ...saved }
      }
    },
  }),

  tool({
    name: 'get_houdini_nodes',
    title: 'DazToHue nodes of a Houdini project',
    description:
      "The setups the Utils drawer can copy: every DazToHue material, skeleton, occlusion and groom-occlusion node in the given Houdini projects, with its network's name. A material node lists its material slots — the Daz surfaces each merges, how many texture bakers and layers it has, and whether its bakers need the UV channels copied too. The other kinds list how much is configured per section. Without hipPaths it reads the character's linked projects; pass any other .hip (a template, another character's project) to use it as a source for transfer_houdini_setup. A project the store has no current scan of is read with hython (Houdini's Python) on this machine: tens of seconds each.",
    input: scope.extend({
      hipPaths: z
        .array(z.string().min(1))
        .optional()
        .describe('The Houdini projects to read. Omit for the ones linked to the character.'),
    }),
    annotations: { readOnlyHint: true },
    run: async ({ project, character, hipPaths }) => {
      const projectId = projectDir(project)
      const definition = await resolveCharacter(project, character)
      const wanted = hipPaths
        ? await Promise.all(hipPaths.map(existingHip))
        : definition.houdiniProjects
      if (wanted.length === 0) {
        throw new Error(`“${definition.name}” has no linked Houdini project — pass hipPaths.`)
      }
      const scans = await scanProjects(projectId, definition, wanted)
      return {
        projects: [...scans.values()].map((scan) => ({
          hipPath: scan.hipPath,
          ...(scan.ok ? { nodes: scan.nodes.map(nodeReport) } : { error: scan.error }),
        })),
      }
    },
  }),

  tool({
    name: 'transfer_houdini_setup',
    title: 'Copy a node setup between Houdini projects',
    description:
      "Copy the setup of one DazToHue node onto others — the Utils drawer's Material, Skeleton, Occlusion and Groom occlusion tabs. The source can be any Houdini project; the targets must be linked to this character. dryRun defaults to TRUE: the result then says exactly what would change per target, and nothing is written; pass dryRun: false to write. A real run saves each target project once, after a backup beside it (`backupPath` in the result; restore_houdini_backup puts it back). Close the target projects in Houdini first — a later save from an open session overwrites the transfer. Material: by default all slots with their UV channels and bakers; restrict with `materials` (slot names) and `sections`. A Daz surface belongs to one slot only, so an incoming slot takes the target's own slots for those surfaces out (`evicted`, `trimmed`). Skeleton / occlusion / groomOcclusion: the chosen sections are copied whole and REPLACE the target's. Refused when the material targets have none of the source's surfaces (another Genesis generation) or when bakers would lose the UV channels they read. Runs hython, tens of seconds per project.",
    input: scope.extend({
      kind: z.enum(['material', 'skeleton', 'occlusion', 'groomOcclusion']),
      source: nodeArg,
      targets: z.array(nodeArg).min(1),
      sections: z
        .array(z.string())
        .min(1)
        .optional()
        .describe(
          'Parts to copy; omit for all. material: materials, uvChannels, bakers. skeleton: general, skeleton, skinWeights. occlusion: visualise, culling. groomOcclusion: visualise, options, skin, occlusionMask, textureStamp.',
        ),
      materials: z
        .array(z.string())
        .default([])
        .describe('material only: the slots to copy (with their bakers), e.g. ["Skin"]. Empty = all.'),
      replace: z
        .boolean()
        .default(false)
        .describe(
          'material only: true clears the target’s UV channels and bakers first; false adds to them. Material slots always follow the surface rule.',
        ),
      useLibVar: z
        .boolean()
        .default(true)
        .describe(
          'material only: write texture paths into the Daz library relative to $DAZ3D_LIB instead of absolute.',
        ),
      dryRun: z
        .boolean()
        .default(true)
        .describe('true (default) = report what would change, write nothing. false = write.'),
    }),
    annotations: { destructiveHint: true },
    run: async (
      { project, character, kind, source, targets, sections, materials, replace, useLibVar, dryRun },
      context,
    ) => {
      const projectId = projectDir(project)
      const definition = await resolveCharacter(project, character)
      const valid = api.SECTIONS_BY_KIND[kind]
      const wanted = sections ?? [...valid]
      const stray = wanted.filter((section) => !valid.includes(section))
      if (stray.length > 0) {
        throw new Error(
          `Not a section of a ${kind} setup: ${stray.join(', ')}. Valid: ${valid.join(', ')}`,
        )
      }
      if (kind !== 'material' && materials.length > 0) {
        throw new Error('materials only applies to kind "material".')
      }
      const linkedTargets = targets.map((target) => ({
        ...target,
        hipPath: linkedHoudiniProject(definition, target.hipPath),
      }))
      if (!dryRun) refuseDuringExport(projectId, definition.id)

      const sourceHip = await existingHip(source.hipPath)
      const scans = await scanProjects(projectId, definition, [
        sourceHip,
        ...linkedTargets.map((target) => target.hipPath),
      ])
      const from = resolveNode(scans, { ...source, hipPath: sourceHip }, kind)
      const onto = linkedTargets.map((target) => ({
        hipPath: target.hipPath,
        node: resolveNode(scans, target, kind),
      }))

      // The drawer's two gates: a run known to bake nothing is not offered.
      const picked = new Set(
        materials.map((name) => {
          const slot = from.slots.find((s) => s.name === name || s.displayName === name)
          if (!slot) {
            throw new Error(
              `The source has no material “${name}”. It has: ${from.slots.map((s) => s.name).join(', ') || 'none'}`,
            )
          }
          return slot.name
        }),
      )
      if (kind === 'material') {
        const starved = uvStarvedSlots(from.slots, picked, new Set(wanted))
        if (starved.length > 0) {
          throw new Error(
            `${starved.map((s) => s.displayName).join(', ')} read ${[...new Set(starved.flatMap((s) => s.channelUvs))].join(', ')}, which only the UV channels create — add the uvChannels section, or leave those materials out.`,
          )
        }
        const incoming = pickedSlots(from.slots, picked)
        const other = onto.filter(({ node }) => isFigureMismatch(node.slots, incoming))
        if (other.length > 0) {
          throw new Error(
            `${other.map(({ hipPath, node }) => `${hipPath} ${node.path}`).join(', ')}: none of the Daz surfaces these materials claim exist there — a different figure. Every baker would bake nothing.`,
          )
        }
      }

      const report = await api.transferHoudiniMaterials({
        data: {
          nodeType: kind,
          source: { hipPath: sourceHip, nodePath: from.path },
          targets: onto.map(({ hipPath, node }) => ({ hipPath, nodePath: node.path })),
          sections: wanted,
          // The other kinds copy whole folders and have no texture paths.
          materials: kind === 'material' ? [...picked] : [],
          replace: kind === 'material' ? replace : true,
          useLibVar: kind === 'material' ? useLibVar : false,
          dryRun,
        },
      })
      if (!dryRun) context.invalidate()
      const failed = report.targets.filter((target) => !target.ok)
      return {
        dryRun,
        kind,
        source: { hipPath: sourceHip, nodePath: from.path },
        sections: wanted,
        ok: failed.length === 0,
        targets: report.targets,
        rewrittenPaths: report.rewrittenPaths,
        foreignPaths: report.foreignPaths,
        next: dryRun
          ? 'Nothing was written. Call again with dryRun: false to apply exactly this.'
          : failed.length > 0
            ? 'A failed target may be left part-way — restore_houdini_backup puts its project back.'
            : 'missingMaterials / missingGroups / missingUvSources name what the user still has to set up by hand.',
      }
    },
  }),

  tool({
    name: 'restore_houdini_backup',
    title: 'Undo a run on a Houdini project',
    description:
      'Put a linked Houdini project back to its state before a repair or transfer — the drawer’s “Undo this run”. Copies the studio’s own backup over the project file, so everything saved in the project since that run is lost: needs confirm: true. There is one rolling backup per project (the state before the LAST run); each refresh-assets run keeps a copy of its own. Close the project in Houdini first.',
    input: scope.extend({
      hipPath: z.string().min(1).describe('The linked Houdini project to put back.'),
      backupPath: backupArg,
      confirm: z
        .boolean()
        .default(false)
        .describe('Accept that the project’s current state is overwritten.'),
    }),
    annotations: { destructiveHint: true },
    run: async ({ project, character, hipPath, backupPath, confirm }, context) => {
      const projectId = projectDir(project)
      const definition = await resolveCharacter(project, character)
      const linked = linkedHoudiniProject(definition, hipPath)
      refuseDuringExport(projectId, definition.id)
      if (!isBackupOf(linked, backupPath)) {
        throw new Error(`Not a backup the studio wrote for ${linked}: ${backupPath}`)
      }
      if (!confirm) {
        throw new Error(
          `This overwrites ${linked} with ${backupPath}; everything saved in it since that run is lost. Repeat with confirm: true to go ahead.`,
        )
      }
      await api.restoreHoudiniBackup({ data: { hipPath: linked, backupPath } })
      // Back on the assets from before the refresh, so the studio must offer
      // the refresh again.
      if (isRefreshBackup(backupPath)) await api.noteHoudiniRefreshUndone(linked)
      context.invalidate()
      return {
        restored: linked,
        from: backupPath,
        next: 'get_houdini_project_status with rescan: true reads the restored project.',
      }
    },
  }),

  tool({
    name: 'discard_houdini_backups',
    title: 'Delete Houdini project backups',
    description:
      "Delete the rolling backups that repairs and transfers left beside a character's Houdini projects (each a full copy of the project), as the drawer offers on closing. Do this once the user is happy with the result: afterwards those runs can no longer be undone, so it needs confirm: true. Only the studio's own backups of linked projects are accepted, never Houdini's; the copies of refresh-assets runs are kept, the studio prunes those itself.",
    input: scope.extend({
      backupPaths: z.array(backupArg).min(1),
      confirm: z
        .boolean()
        .default(false)
        .describe('Accept that the runs these belong to can no longer be undone.'),
    }),
    annotations: { destructiveHint: true },
    run: async ({ project, character, backupPaths, confirm }) => {
      const definition = await resolveCharacter(project, character)
      const paths = [...new Map(backupPaths.map((path) => [normalizePathLower(path), path])).values()]
      const foreign = paths.filter(
        (path) =>
          isRefreshBackup(path) || !definition.houdiniProjects.some((hip) => isBackupOf(hip, path)),
      )
      if (foreign.length > 0) {
        throw new Error(
          `Not a rolling backup of a Houdini project linked to “${definition.name}”: ${foreign.join(', ')}`,
        )
      }
      if (!confirm) {
        throw new Error(
          `This deletes ${paths.length} backup(s) for good: ${paths.join(', ')}. Repeat with confirm: true to go ahead.`,
        )
      }
      const removed = await api.discardHoudiniBackups({ data: { paths } })
      return {
        removed,
        ...(removed < paths.length
          ? { note: `${paths.length - removed} were already gone or are in use, and stay.` }
          : {}),
      }
    },
  }),
]
