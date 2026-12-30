import { z } from 'zod'

import * as api from '#/lib/rom/api.ts'
import { normalizePath, normalizePathLower, parentDir } from '#/lib/path.ts'
import { addScenePatch, primaryLinkPatch, primaryReplacePatch } from '#/lib/scene-add.ts'
import {
  charactersLinkedScenes,
  sceneCompatFailed,
  sceneCompatRows,
  sceneCreateRows,
  sceneNotLinkedRow,
} from '#/lib/scene-compat.ts'
import {
  PRIMARY_SCENE_SUBFOLDER,
  deriveScenesRootRel,
  sceneSubfolderConflict,
  suggestSceneSubfolder,
} from '#/lib/scene-subfolder.ts'
import {
  checkedDefinition,
  idleEditor,
  projectDir,
  requireProject,
  resolveCharacter,
  saveDefinition,
  scope,
  tool,
} from './tool-kit.ts'

import type { Character } from '@dth/rom'
import type { Tool } from './tool-kit.ts'

// Linking a Daz scene, with everything the scene card's dialogs do around it.
// `update_character` can write the bare path, and that is exactly what makes it
// the wrong tool: it runs no check, seeds no hair and leaves GEN as it was.

const cleanSub = (path: string) => path.split(/[\\/]+/).filter(Boolean).join('/')

export const SCENE_TOOLS: Array<Tool> = [
  tool({
    name: 'link_scene',
    title: 'Link a Daz scene',
    description:
      "Link a Daz scene (.duf) to a character, the way the app's scene card does: the scene is checked (one Genesis figure, the character's generation, an empty timeline, the same Golden Palace / Dicktator geograft as the primary scene, not linked to any character yet), copied into the character folder when it lies outside, its hair is pre-selected, and a primary scene also decides the GEN section (and, on the first link, gender and generation). Then the character is saved and generated. Use this instead of writing scenePath / extraScenes with update_character, which does none of that. The first scene of a character becomes its primary; every further one an extra scene (an outfit). A failed check refuses the call and says why; `force: true` links anyway, except for a scene another character already links. To UNLINK an extra scene, remove it from extraScenes with update_character (the file stays on disk).",
    input: scope.extend({
      scenePath: z.string().min(1).describe('Absolute path of the Daz scene (.duf).'),
      as: z
        .enum(['primary', 'extra'])
        .optional()
        .describe(
          'Omit to let the studio decide: primary when the character has no scene yet, else extra. “primary” on a character that has one re-points a primary whose file is gone, or (with confirmReplacePrimary) replaces it.',
        ),
      copyIntoCharacter: z
        .boolean()
        .default(true)
        .describe(
          'Copy a scene from outside the character folder into it (the original stays). false = link it where it is. No effect on a scene already inside.',
        ),
      subfolder: z
        .string()
        .optional()
        .describe(
          'Folder for the copy below the character’s scenes folder. Omit for the app’s own choice: “primary”, or a name taken from the scene’s file name.',
        ),
      force: z
        .boolean()
        .default(false)
        .describe('Link although a check failed. Its ROM will probably not match — ask the user.'),
      confirmReplacePrimary: z
        .boolean()
        .default(false)
        .describe('Accept that another scene takes the place of an existing primary scene.'),
    }),
    annotations: { destructiveHint: true },
    run: async (
      { project, character, scenePath, as, copyIntoCharacter, subfolder, force, confirmReplacePrimary },
      context,
    ) => {
      const projectId = projectDir(project)
      const before = await resolveCharacter(project, character)
      idleEditor(projectId, before)
      const info = await requireProject(projectId)
      const location = await api.getCharacterPath({ data: { projectId, id: before.id } })
      if (!location) throw new Error(`The folder of “${before.name}” could not be found.`)

      const scene = normalizePath(scenePath.trim())
      if (!/\.duf$/i.test(scene)) throw new Error(`Not a Daz scene (.duf): ${scenePath}`)
      if (!(await api.fileExists({ data: { path: scene } }))) {
        throw new Error(`No file at ${scenePath}`)
      }

      const primary = before.scenePath
      const primaryExists = primary !== '' && (await api.fileExists({ data: { path: primary } }))
      // Never guessed: a primary on a disconnected drive reads as gone too, and
      // re-pointing it would then turn an outfit into the primary scene.
      if (as === undefined && primary !== '' && !primaryExists) {
        throw new Error(
          `The primary scene of “${before.name}” is not reachable: ${primary}. If this is that scene at its new place, repeat with as: "primary"; to add it as another scene, pass as: "extra".`,
        )
      }
      const role = as ?? (primary === '' ? 'primary' : 'extra')
      if (role === 'extra' && primary === '') {
        throw new Error(`“${before.name}” has no primary scene yet — the first scene is the primary.`)
      }
      const mode =
        role === 'extra'
          ? 'extra'
          : primary === ''
            ? 'first-primary'
            : primaryExists
              ? 'replaced-primary'
              : 'repointed-primary'

      if (mode === 'replaced-primary') {
        if (before.extraScenes.length > 0) {
          throw new Error(
            `The primary scene can only be replaced while it is the character's only scene: the ${before.extraScenes.length} extra scene(s) were checked against its geograft. Unlink them first (extraScenes with update_character — the files stay) and link them again afterwards.`,
          )
        }
        if (!confirmReplacePrimary) {
          throw new Error(
            `“${before.name}” already has a primary scene: ${primary}. Repeat with confirmReplacePrimary: true to put this one in its place (the old file stays on disk), or omit \`as\` to add it as an extra scene.`,
          )
        }
      }

      // --- the checks of the app's dialogs ---
      const { characters } = await api.fetchCharactersWithProblems({ data: { projectId } })
      const owners = charactersLinkedScenes(
        // Re-pointing the primary onto one of the character's own extra scenes
        // is allowed: it stops being an extra.
        mode === 'repointed-primary' ? characters.filter((c) => c.id !== before.id) : characters,
      )
      const scan = await api.sceneWearables({ data: { scenePath: scene } })
      const primaryScan =
        mode === 'extra' || mode === 'replaced-primary'
          ? await api.sceneWearables({ data: { scenePath: primary } })
          : null
      const compat =
        mode === 'first-primary'
          ? sceneCreateRows(scan)
          : sceneCompatRows({ scan, primaryScan, character: before })
      const notLinked = sceneNotLinkedRow(scene, owners)
      if (notLinked.state === 'fail') throw new Error(notLinked.problem ?? notLinked.label)
      if (sceneCompatFailed(compat) && !force) {
        throw new Error(
          [
            'The scene does not fit this character:',
            ...compat
              .filter((row) => row.state === 'fail')
              .map((row) => `- ${row.problem ?? row.label} ${row.why}`),
            'Repeat with force: true to link it anyway.',
          ].join('\n'),
        )
      }

      // --- where it goes ---
      const folder = normalizePath(location.folderAbs)
      const insideFolder = (path: string) =>
        normalizePathLower(path).startsWith(`${folder.toLowerCase()}/`)
      const copies = copyIntoCharacter && !insideFolder(scene)
      if (subfolder !== undefined && !copies) {
        throw new Error('subfolder only applies to a scene that is copied into the character folder.')
      }
      const own = cleanSub(
        subfolder ??
          (mode === 'extra' ? suggestSceneSubfolder(scene, before.name) : PRIMARY_SCENE_SUBFOLDER),
      )
      if (copies && own === '') throw new Error('Every scene needs a subfolder of its own.')
      const conflict = copies ? sceneSubfolderConflict(own) : ''
      if (conflict) throw new Error(conflict)
      const primaryDir = parentDir(primary)
      const scenesRoot =
        deriveScenesRootRel(
          insideFolder(primaryDir) ? normalizePath(primaryDir).slice(folder.length + 1) : '',
          info.dazSubdir,
        ) || info.dazSubdir
      const destination = [scenesRoot, own].filter(Boolean).join('/')

      // A definition that cannot be saved must say so before a file is copied.
      checkedDefinition({ ...before, scenePath: primary || scene })

      const linked = copies
        ? await api.copyDazScene({
            data: { projectId, characterId: before.id, scenePath: scene, subfolder: destination },
          })
        : scene
      try {
        // Read again: copying a scene can take a while, and a Save in the app
        // meanwhile must not be undone by the definition from before it.
        const current = await api.fetchCharacter({ data: { projectId, id: before.id } })
        if (!current) throw new Error(`“${before.name}” is no longer in this project.`)
        const notices: Array<string> = []
        const notice = (message: string) => void notices.push(message)
        const patch: Partial<Character> =
          mode === 'extra'
            ? await addScenePatch(linked, current)
            : mode === 'replaced-primary'
              ? await primaryReplacePatch(linked, current, notice)
              : await primaryLinkPatch(linked, current, mode === 'first-primary', notice)
        const saved = await saveDefinition(
          projectId,
          { ...current, ...patch },
          context,
          // A primary scene also gives the character its avatar.
          mode === 'extra'
            ? undefined
            : (next) =>
                api.relinkScene({ data: { projectId, character: next, scenePath: next.scenePath } }),
        )
        return {
          linkedAs: mode,
          scenePath: linked,
          ...(copies ? { copiedFrom: scene } : {}),
          ...(mode === 'replaced-primary' ? { oldPrimaryKeptAt: primary } : {}),
          checks: [...compat, notLinked].map((row) => ({
            check: row.label,
            state: row.state,
            ...(row.value ? { detail: row.value } : {}),
          })),
          ...(scan.error ? { unread: `The scene could not be read: ${scan.error}` } : {}),
          notices,
          ...saved,
        }
      } catch (e) {
        if (!copies) throw e
        throw new Error(
          `The scene was copied to ${linked} but could NOT be linked: ${e instanceof Error ? e.message : String(e)}`,
          { cause: e },
        )
      }
    },
  }),
]
