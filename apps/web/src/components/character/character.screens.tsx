import { clickByName, scrollToText, typeInto, waitFor } from '../../../design-system/drive.ts'
import { defineScreens } from '../../../design-system/screens.ts'

import { P } from '../../../smoke/fixture-paths.ts'
import { DAZ6, applyReport, dazReport, playDaz, seedShape } from '../../../smoke/shape-transfer-fixture.ts'
import type { TauriMockState } from '../../../smoke/tauri-mock.ts'

const route = `/projects/${encodeURIComponent(P.project)}/characters/${P.characterId}`
const HOUDINI = 'C:/Program Files/Side Effects Software/Houdini 22.0.368'
const ROM_SCENE = `${P.charFolder}/daz3d/Kira_ROM_G9.duf`
const settingsPath = `${P.appData}/settings.json`

// A scan is an hython run, so the fake needs an install to run it in.
const withHoudini = (files: Record<string, string>) => {
  files[settingsPath] = JSON.stringify({
    ...JSON.parse(files[settingsPath] ?? '{}'),
    houdiniInstallFolder: HOUDINI,
    houdiniDocsFolder: 'C:/Users/You/Documents/houdini22.0',
  })
  files[`${HOUDINI}/bin/hython.exe`] = 'hython-exe-fixture'
}

/** Character page → Shape Transfer, and on to `stage` when Daz Studio plays along. */
async function transferShape(root: HTMLElement, stage?: Parameters<typeof dazReport>[0]) {
  await clickByName(root, /Shape Transfer/)
  // Start waits until the shape's dials are read.
  await waitFor(() => document.body.textContent?.includes('dials set on the shape'))
  if (!stage) return
  await clickByName(document.body, /Start Daz Studio/)
  await waitFor(() => playDaz(dazReport(stage)))
}
/** An earlier transfer, on to the scene picker and, when asked, through the run. */
async function applyTransfer(root: HTMLElement, run = false) {
  await transferShape(root)
  await clickByName(document.body, /Apply to a scene/)
  if (!run) return
  await clickByName(document.body, /Apply shape/)
  await waitFor(() => playDaz(applyReport()))
  await waitFor(() => document.body.textContent?.includes('not saved'))
}
const shapeTransferSeed = { demo: true, activeProjectFile: P.dcsp, dazInstallFolder: DAZ6 }

export default defineScreens('Character', [
  {
    id: 'shape-transfer',
    title: 'Shape Transfer: choose and name',
    description:
      'The head morph is off; the shape’s dials are counted: which become Genesis 9 dials, which stay in the morph.',
    route,
    seed: shapeTransferSeed,
    tune: seedShape,
    drive: (root) => transferShape(root),
  },
  {
    id: 'shape-transfer-replace',
    title: 'Shape Transfer: name taken, dials open',
    description:
      'A morph of that name exists already. The dials are open: measured ones as Genesis 9 dials, a same-name one (not measured) chosen for this shape, and one Genesis 9 lacks.',
    route,
    seed: shapeTransferSeed,
    tune: (seed) => {
      seedShape(seed)
      const morph = dazReport('done').result.morphs[0]
      if (morph) seed.files[morph.file] = 'morph'
    },
    drive: async (root) => {
      await transferShape(root)
      await clickByName(document.body, /Show dials/)
      await waitFor(() => document.body.textContent?.includes('same name, not measured'))
      const keep = document.querySelector<HTMLInputElement>(
        'input[aria-label="Glute Width as a Genesis 9 dial"]',
      )
      keep?.click()
      await waitFor(() => document.body.textContent?.includes('will be replaced'))
    },
  },
  {
    id: 'shape-transfer-waiting',
    title: 'Shape Transfer: waiting for Convert',
    description: 'Daz Studio shows its dialog; the one click there is up to the user.',
    route,
    seed: shapeTransferSeed,
    tune: seedShape,
    drive: async (root) => {
      await transferShape(root, 'waiting')
      await waitFor(() => document.body.textContent?.includes('Press Convert in Daz Studio'))
    },
  },
  {
    id: 'shape-transfer-done',
    title: 'Shape Transfer: done',
    description: 'Goes on to the scene the new morph is applied to; see the next screens.',
    route,
    seed: shapeTransferSeed,
    tune: seedShape,
    drive: async (root) => {
      await transferShape(root, 'done')
      await waitFor(() => document.body.textContent?.includes('Transferred: Lara Croft Body'))
    },
  },
  {
    id: 'shape-transfer-again',
    title: 'Shape Transfer: transferred before',
    description: 'Every earlier transfer of the shape can still be applied.',
    route,
    seed: shapeTransferSeed,
    tune: (seed) => seedShape(seed, ['Lara Slim Body', 'Lara Croft Body']),
    drive: (root) => transferShape(root),
  },
  {
    id: 'apply-shape',
    title: 'Apply shape: scene and values',
    description: 'Each value before and after, and the ones Genesis 9 has no dial for.',
    route,
    seed: shapeTransferSeed,
    tune: (seed) => seedShape(seed, ['Lara Croft Body']),
    drive: (root) => applyTransfer(root),
  },
  {
    id: 'apply-shape-done',
    title: 'Apply shape: done',
    description: 'The scene is open and unsaved; what to check on the figure is named.',
    route,
    seed: shapeTransferSeed,
    tune: (seed) => seedShape(seed, ['Lara Croft Body']),
    drive: (root) => applyTransfer(root, true),
  },
  {
    id: 'shape-transfer-failed',
    title: 'Shape Transfer: cancelled',
    description: 'Nothing was created; the same form is one click away.',
    route,
    seed: shapeTransferSeed,
    tune: seedShape,
    drive: async (root) => {
      await transferShape(root, 'failed')
      await waitFor(() => document.body.textContent?.includes('The shape was not transferred'))
    },
  },
  {
    id: 'character-editor',
    title: 'Character editor',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
  },
  {
    id: 'export-panel',
    title: 'DTH Export panel',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp, dazInstallFolder: 'C:/Program Files/DAZ 3D/DAZStudio6' },
    tune: (seed) => {
      withHoudini(seed.files)
      seed.materialExportSets = { [P.houdini]: ['KiraDefault'] }
    },
    drive: async (root) => {
      await clickByName(root, 'DTH Export')
      await waitFor(() => document.querySelector('[data-set="KiraDefault"]'))
    },
  },
  {
    id: 'houdini-utils-general',
    title: 'Houdini Utils: General',
    description: 'The checklist: the stale $JOB is selected on its own, the passing checks are not.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    tune: (seed) => {
      withHoudini(seed.files)
      seed.materialScan = {
        [P.houdini]: [
          {
            path: '/obj/DazToHue/DazToHueMaterial',
            name: 'DazToHueMaterial',
            nodeType: 'material',
            networkBox: 'KiraDefault',
            materials: 2,
            uvChannels: 0,
            bakers: 0,
            layers: 0,
            bakerNames: [],
            materialNames: ['MI_Skin', 'Skin'],
            slots: [],
            sectionCounts: [],
          },
        ],
      }
      seed.materialJob = { [P.houdini]: `${P.charFolder}/houdini/houdini-project` }
    },
    drive: async (root) => {
      await clickByName(root, /^Utils/)
      await waitFor(() => document.body.textContent?.includes('Project folder ($JOB)'))
    },
  },
  {
    id: 'houdini-utils-general-rewire',
    title: 'Houdini Utils: General, a project copied in from another one',
    description:
      'The Network wiring row lists what the card flags (a foreign import, the wrong PoseAsset CSV, a stray export directory) and is selected, with the options of its fix beneath.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    tune: (seed) => {
      withHoudini(seed.files)
      seed.materialScan = { [P.houdini]: [] }
      seed.materialJob = { [P.houdini]: P.charFolder }
      const foreign = 'd:/other-project/matt/houdini/mattdefault.dth'
      const csv = `${P.exportDir}/primary/kira_pose_asset.csv`.toLowerCase()
      seed.materialImports = { [P.houdini]: [foreign] }
      seed.materialPoseAssets = {
        [P.houdini]: [
          { dth: foreign, csv },
          { dth: foreign, csv },
        ],
      }
      seed.materialExportDirs = {
        [P.houdini]: [`${P.charFolder}/export`.toLowerCase(), 'd:/dth projects/demo/_export'],
      }
    },
    drive: async (root) => {
      await clickByName(root, /^Utils/)
      await waitFor(() => document.body.textContent?.includes('Network wiring'))
    },
  },
  {
    id: 'houdini-utils-general-run',
    title: 'Houdini Utils: General, a run that stopped',
    description:
      'A Fix issues run whose first step failed: its reason, and the step after it that was not run.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    tune: (seed) => {
      withHoudini(seed.files)
      seed.materialScan = { [P.houdini]: [] }
      seed.materialJob = { [P.houdini]: P.charFolder }
      seed.materialFps = { [P.houdini]: 24 }
      seed.materialRefresh = {
        [P.houdini]: {
          ok: false,
          error: 'No "Refresh Assets" tool was found on the DazToHue shelf.',
          availableTools: ['DazToHue', 'Open Documentation'],
        },
      }
    },
    drive: async (root) => {
      await clickByName(root, /^Utils/)
      const refresh = () => document.querySelector<HTMLElement>('[aria-label="Refresh assets"]')
      await waitFor(refresh)
      refresh()?.click()
      const fix = () =>
        [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Fix issues')
      await waitFor(() => fix()?.disabled === false)
      fix()?.click()
      await waitFor(() => document.body.textContent?.includes('Stopped at a failed step'))
    },
  },
  {
    id: 'character-hair-drift',
    title: 'Character editor: hair drifted from the scene',
    description: 'Two warning lines: one hair is listed but gone from the scene, one is in the scene but unlisted.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    tune: (seed) => {
      seed.sceneWearables = {
        [P.scene]: [{ id: 'nova-ponytail-hair', label: 'Nova Ponytail Hair', conformTarget: '#Genesis9' }],
      }
    },
    drive: async () => {
      await waitFor(() => document.body.textContent?.includes('Unlisted hair'))
    },
    height: 760,
  },
  {
    id: 'houdini-generate-name-taken',
    title: 'Generate Houdini project: name already taken',
    description: 'A dialog with an error line under its field and a disabled primary button.',
    route,
    // Generate is offered only once a Daz export is on disk.
    seed: { demo: true, activeProjectFile: P.dcsp, landedExports: true },
    // The folder already holds a scene by the name the user types.
    tune: (seed) => {
      withHoudini(seed.files)
      seed.files[`${P.houdiniDir}/KiraOutfit.hiplc`] = 'hip'
    },
    drive: async (root) => {
      await clickByName(root, /Generate project/)
      await typeInto(root, '#generate-houdini-name', 'KiraOutfit')
      await waitFor(() => document.body.textContent?.includes('already exists'))
    },
    height: 760,
  },
  {
    id: 'houdini-generate-needs-export',
    title: 'Generate Houdini project: no Daz export yet',
    description: 'Generate project is disabled until a linked Daz scene has been exported; its tooltip says to run DTH Export first.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    drive: async () => {
      await waitFor(() =>
        document.querySelector('button[data-tooltip="Export the Daz scene first with DTH Export"]'),
      )
    },
  },
  {
    id: 'character-files-missing',
    title: 'Character editor: linked files gone from disk',
    description: 'The primary Daz scene and the Houdini project were deleted outside the studio: a dashed error box stands where each card was.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp, extraScene: true },
    tune: (seed) => {
      delete seed.files[P.scene]
      delete seed.files[P.houdini]
    },
    drive: async () => {
      await waitFor(() => document.body.textContent?.includes('Primary scene missing'))
    },
  },
  {
    id: 'character-scenes-folder-missing',
    title: 'Character editor: Daz scenes folder gone',
    description: 'The whole scenes folder was renamed or moved outside the studio.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    tune: (seed) => {
      for (const path of Object.keys(seed.files)) {
        if (path.startsWith(`${P.charFolder}/daz3d/`)) delete seed.files[path]
      }
    },
    drive: async () => {
      await waitFor(() => document.body.textContent?.includes('scenes folder'))
    },
  },
  {
    id: 'character-products',
    title: 'Character: Products tab',
    description: 'The Daz products a scan found in the character, with the project opted in.',
    route: `${route}?tab=products`,
    seed: { demo: true, activeProjectFile: P.dcsp, dazProductsEnabled: true, productScan: true },
  },
  {
    id: 'character-notes',
    title: 'Character: Notes tab',
    route: `${route}?tab=notes`,
    seed: { demo: true, activeProjectFile: P.dcsp },
  },
  {
    id: 'character-no-scene',
    title: 'Character editor: no Daz scene yet',
    description: 'A character created without a scene: the dashed box is the one live control, the rest of the editor is locked.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    tune: (seed) => {
      const file = `${P.charFolder}/Kira.json`
      const character = JSON.parse(seed.files[file]) as Record<string, unknown>
      seed.files[file] = JSON.stringify({ ...character, scenePath: '', sceneSettings: [], extraScenes: [] })
      delete seed.files[P.scene]
    },
    drive: async () => {
      await waitFor(() => document.body.textContent?.includes('No Daz scene yet'))
    },
  },
  {
    id: 'character-dicktator-art-direction',
    title: 'Character editor: Dicktator art direction',
    description:
      'Two open frames: one still offers its DTH corrective, the other has it applied and the button is gone.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    tune: (seed) => {
      const file = `${P.charFolder}/Kira.json`
      const character = JSON.parse(seed.files[file])
      character.sections.GEN = {
        ...character.sections.GEN,
        enabled: true,
        mode: 'preset',
        presetAssets: ['DK9 - Dicktator.duf'],
        artDirection: [
          {
            id: 'ad-dk-scrotum-side-left',
            rom: 'dk',
            frame: 15,
            name: 'ScrotumBendLeft',
            morphs: [{ node: 'DicktatorG9', prop: 'dth_dk9_scrotum_side_left', value: 0.6 }],
          },
        ],
      }
      seed.files[file] = JSON.stringify(character)
    },
    drive: async (root) => {
      await clickByName(root, /^GEN\s*Genitalia/)
      await clickByName(root, /ScrotumBendForward/)
      await clickByName(root, /ScrotumBendLeft/)
      await waitFor(() => document.body.textContent?.includes('Add DTH corrective'))
      await scrollToText(root, 'ScrotumBendForward')
    },
    height: 760,
  },
  {
    id: 'character-drop-overlay',
    title: 'Character editor: a file dragged over the page',
    description: 'The page-wide drop overlay while a character export hovers the window.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    drive: async () => {
      await waitFor(() => document.querySelector('main[data-filedrop-id]'))
      const dpr = window.devicePixelRatio || 1
      // The OS drag never reaches a browser; the fake fires the native event the app listens to.
      ;(window as unknown as { __tauriMock: TauriMockState }).__tauriMock.emit('tauri://drag-enter', {
        paths: ['D:/Downloads/Kira.dcsc.zip'],
        position: { x: 40 * dpr, y: 40 * dpr },
      })
      await waitFor(() => document.querySelector('[data-slot="drop-overlay"]'))
    },
    height: 760,
  },
  {
    id: 'scan-frames-running',
    title: 'Import from Daz scene: scan running',
    description: 'The dashed busy box while Daz Studio scans the picked scene, with its Cancel.',
    route,
    seed: {
      demo: true,
      activeProjectFile: P.dcsp,
      dialogPath: ROM_SCENE,
      sceneAnimationFrames: { [ROM_SCENE]: 260 },
    },
    // The run script includes the runtime from its own folder; a saved character has it.
    tune: (seed) => {
      seed.files[`${P.dazLib}/Scripts/DTH-Character-Studio/.DthUtils.dsa`] = '// runtime'
    },
    drive: async (root) => {
      await clickByName(root, /^FBM\s*Full Body/)
      await clickByName(root, 'Import from Daz scene')
      await clickByName(document.body, /Pick a scene/)
      await clickByName(document.body, 'Start scan')
      await waitFor(() => document.body.textContent?.includes('scanning its frames'))
    },
    height: 760,
  },
])
