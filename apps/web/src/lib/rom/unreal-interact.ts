/**
 * The studio's Unreal contact plugin: Golden Palace opening morphs from the
 * live distance between `gp9_vagina` and `dk9_glans_tip`, and the Dicktator
 * shaft guided onto that posed axis.
 *
 * Separate from the Runner on purpose. The Runner imports exports and is
 * versioned by {@link UNREAL_BRIDGE_VERSION}; this plugin only watches a level
 * that is already set up. A project can take one without the other.
 *
 * Unlike the Runner this is C++, because it has to run in a packaged game.
 * The app ships the sources in `unreal-interact-plugin/`; installing compiles
 * them against the project's engine (`unreal_build.rs`).
 */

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
 * Bumped on ANY change to the files this plugin writes. The Utils drawer reads
 * the installed `.uplugin` and offers a re-install when the number is behind.
 *
 * History:
 * - 1 — first shipped contact plugin: pair a Golden Palace figure with a
 *   Dicktator figure and drive `genVaginaOpen` / `genVaginaStretch`.
 * - 2 — inward follows posed `gp9_vagina` local +Z; full contact weight holds
 *   through the measured tip swing, and the lateral gate is 10 cm.
 * - 3 — while a paired male clip plays, the Dicktator chain is guided onto
 *   the posed vaginal axis. The body clip stays on a hidden driver mesh.
 * - 4 — only `genVaginaOpen` is driven, scaled by the measured shaft
 *   diameter. A Control Rig left behind by a finished Simulate session no
 *   longer stops the tick.
 * - 5 — the hidden clip driver is put back into single-node playback when a
 *   Simulate copy leaves it on the Control Rig anim instance.
 * - 6 — the visible male mesh stays on Use Animation Asset. A post-process
 *   anim blueprint runs the figure's DazToHue post-process, then a Control
 *   Rig solves the shaft on the same frame.
 * - 7 — rewritten as a C++ runtime plugin. A component pairs the figures and
 *   drives the morph, the DTH Shaft Guide anim node bends the shaft along a
 *   smooth curve, and the diameter is measured once in the editor.
 */
export const UNREAL_INTERACT_VERSION = 7

export function interactUpluginJson(): string {
  return `${JSON.stringify(
    {
      FileVersion: 3,
      Version: UNREAL_INTERACT_VERSION,
      VersionName: `2.${UNREAL_INTERACT_VERSION}`,
      FriendlyName: 'DTH Character Studio Interact',
      Description:
        'Drives Golden Palace opening morphs and guides the Dicktator shaft onto the vaginal path.',
      Category: 'Pipeline',
      CreatedBy: 'DTH Character Studio',
      CanContainContent: false,
      EnabledByDefault: true,
      Installed: false,
      Modules: [
        { Name: 'DTHInteract', Type: 'Runtime', LoadingPhase: 'Default' },
        // UncookedOnly: the anim graph node must also load while cooking.
        { Name: 'DTHInteractEditor', Type: 'UncookedOnly', LoadingPhase: 'Default' },
      ],
    },
    null,
    2,
  )}\n`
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
