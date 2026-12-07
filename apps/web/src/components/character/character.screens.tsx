import { clickByName, typeInto, waitFor } from '../../../design-system/drive.ts'
import { defineScreens } from '../../../design-system/screens.ts'

import { P } from '../../../smoke/fixture-paths.ts'

const route = `/projects/${encodeURIComponent(P.project)}/characters/${P.characterId}`
const HOUDINI = 'C:/Program Files/Side Effects Software/Houdini 22.0.368'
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

export default defineScreens('Character', [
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
    seed: { demo: true, activeProjectFile: P.dcsp },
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
])
