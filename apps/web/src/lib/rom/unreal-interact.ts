/**
 * The studio's Unreal contact plugin: vaginal and anal opening morphs from the
 * live distance between an opening and `dk9_glans_tip`, and the Dicktator
 * shaft guided onto that opening's posed axis.
 *
 * Separate from the Runner on purpose. The Runner imports exports and is
 * versioned by {@link UNREAL_BRIDGE_VERSION}; this plugin only watches a level
 * that is already set up. A project can take one without the other.
 *
 * Unlike the Runner this is C++, so that it can run outside the editor. The
 * app ships the plugin as source in `unreal-interact-plugin/`, a complete
 * Unreal plugin folder; installing compiles it against the project's engine
 * (`unreal_build.rs`).
 *
 * None of that C++ is compiled or run by CI. Editing it has a ritual:
 * `.ai/testing.md` → "The Unreal contact plugin".
 */

import manifest from './unreal-interact-plugin/DTHCharacterStudioInteract.uplugin?raw'
import { bridgeVersionFrom } from './unreal-jobs'

const sources = import.meta.glob<string>('./unreal-interact-plugin/Source/**/*.{h,cpp,cs}', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** Plugin folder under `Plugins/`, and the name `unreal_project_state` reports. */
export const UNREAL_INTERACT_NAME = 'DTHCharacterStudioInteract'
export const UNREAL_INTERACT_FOLDER = `Plugins/${UNREAL_INTERACT_NAME}`
export const UNREAL_INTERACT_UPLUGIN = `${UNREAL_INTERACT_NAME}.uplugin`

/**
 * The `Version` in the plugin's `.uplugin`, which is where it is bumped — on
 * ANY change to the plugin's files (`unreal-interact.test.ts` pins the sources
 * to it). The Utils drawer compares it with the copy in a project and offers a
 * re-install when they differ.
 *
 * History:
 * - 1 to 6 — never released. Prototypes on the development machine: a Python
 *   plugin that drove `genVaginaOpen` / `genVaginaStretch`, then a hidden
 *   driver mesh, then a Control Rig behind a post-process anim blueprint.
 * - 7 — rewritten as a C++ runtime plugin. A component pairs the figures and
 *   drives the morph, the DTH Shaft Guide anim node bends the shaft along a
 *   smooth curve, and the diameter is measured once in the editor.
 * - 8 — never released. The shaft no longer waits on a
 *   Golden Palace figure that is attached to it (a tick cycle), a graph that
 *   already holds the guide node keeps the generated guide off, the editor
 *   says when it creates a guide asset, and guides without a mesh stay out
 *   of cooks.
 * - 9 — never released. Tools → Clean Up Shaft Guides in the
 *   Unreal editor lists the guides without a mesh in the editor's delete
 *   dialog; nothing is deleted without that confirmation.
 * - 10 — the first version in a release. The shaft is sized by its
 *   circumference, measured around cross-sections. The DTH Shaft Guide node
 *   holds that value, measures it again on request (Recalibrate) and takes
 *   an override that survives measuring and rebuilding.
 * - 11 — never released. Anal contact, with the opening guessed from the
 *   animated shaft.
 * - 12 — never released. Anal contact. The opening is Vaginal unless a
 *   figure or the project says Anal.
 * - 13 — anal contact. A DTH Interact component added by hand is the one
 *   that runs, including when it is added during play. The opening is
 *   Vaginal unless a figure or the project says Anal. The clip does not
 *   choose. A Dicktator figure can take the receiving part.
 * - 14 — guidance still starts when the chosen opening's
 *   canal crosses the shaft's approach. On the doggystyle clip that crossing
 *   left Anal chosen and the shaft on the vaginal path.
 * - 15 — vaginal guidance keeps the earlier facing and outside checks. Anal
 *   still guides a crossing canal, but not a reversed one. A hand-added
 *   component takes only its own mesh, so a second figure on the same actor
 *   still gets the auto component. Missing openings are named in the log.
 * - 16 — anal guidance stays on through the doggystyle stroke, where the
 *   base passes behind the opening plane. A reversed canal and the vaginal
 *   facing check stay rejected.
 */
export const UNREAL_INTERACT_VERSION = bridgeVersionFrom(manifest)

/**
 * The manifest as it is handed to the compile. The installed one differs:
 * `RunUAT BuildPlugin` rewrites it (measured on UE 5.7, 2026-12-30: it sets
 * `Installed: true`, adds `EngineVersion` and drops `EnabledByDefault`).
 * `Version` survives, which is all the drawer reads.
 *
 * The editor module is `UncookedOnly`, the engine's own type for anim graph
 * node modules: it loads wherever uncooked data can be loaded, an uncooked
 * `-game` run included. (`Editor` modules load in the cook commandlet too, so
 * cooking is not the reason.)
 */
export function interactUpluginJson(): string {
  return manifest
}

/**
 * Whether the copy in a project should be re-installed: another `Version`
 * than this app ships, or binaries compiled against another engine build
 * than the project's engine — Unreal refuses to load those, whatever the
 * version says. A `BuildId` that cannot be read on either side is never a
 * mismatch, the rule `pluginBuildMismatch` follows too.
 */
export function interactOutdated(
  installed: { version: number; buildId: string },
  engineBuildId: string | null | undefined,
): 'version' | 'engine' | null {
  if (installed.version <= 0) return null
  if (installed.version !== UNREAL_INTERACT_VERSION) return 'version'
  const built = installed.buildId.trim()
  const engine = (engineBuildId ?? '').trim()
  return built !== '' && engine !== '' && built !== engine ? 'engine' : null
}

/** Every file of the uncompiled plugin, keyed by its path inside the plugin. */
export function interactPluginFiles(): Record<string, string> {
  const files: Record<string, string> = { [UNREAL_INTERACT_UPLUGIN]: interactUpluginJson() }
  for (const [path, text] of Object.entries(sources)) {
    files[path.replace('./unreal-interact-plugin/', '')] = text
  }
  return files
}

/** Absolute plugin folder from the `.uproject` path. */
export function unrealInteractDir(uprojectPath: string): string {
  const projectDir = uprojectPath
    .replace(/\\/g, '/')
    .replace(/\/[^/]*$/, '')
    .replace(/\/+$/, '')
  return `${projectDir}/${UNREAL_INTERACT_FOLDER}`
}
