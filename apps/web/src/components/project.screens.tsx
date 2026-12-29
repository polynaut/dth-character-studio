import { clickByName, waitFor } from '../../design-system/drive.ts'
import { defineScreens } from '../../design-system/screens.ts'

import { P } from '../../smoke/fixture-paths.ts'

const route = `/projects/${encodeURIComponent(P.project)}`
const UPROJECT = 'D:/Unreal Projects/DemoGame/DemoGame.uproject'

export default defineScreens('Project', [
  {
    id: 'project-unreadable-character',
    title: 'Project: a character file could not be read',
    description: 'A warning notice above the character list names the file and the reason.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    // A torn write: the definition is there, but it is not JSON any more.
    tune: (seed) => {
      seed.files[`${P.project}/Mira/Mira.json`] = '{ "schemaVersion": 38, "name": "Mira", "gene'
    },
    drive: async () => {
      await waitFor(() => document.body.textContent?.includes('could not be read'))
    },
  },
  {
    id: 'unreal-utils-bridge-outdated',
    title: 'Unreal Utils: bridge plugin out of date',
    description: 'The project card carries an attention mark; the drawer says what is stale.',
    route,
    seed: { activeProjectFile: P.dcsp, unrealProjects: [UPROJECT] },
    // The project holds an older bridge than the one the app ships.
    tune: (seed) => {
      const dir = UPROJECT.replace(/\/[^/]*$/, '')
      seed.files[`${dir}/Plugins/DTHCharacterStudioRunner/DTHCharacterStudioRunner.uplugin`] =
        JSON.stringify({ Version: 0.5 })
    },
    drive: async (root) => {
      await clickByName(root, /Needs attention: bridge plugin out of date/)
      await waitFor(() => document.body.textContent?.includes('out of date — a check re-installs it'))
    },
  },
  {
    id: 'unreal-utils-importer-pipeline-missing',
    title: 'Unreal Utils: importer pipeline missing',
    description: 'The project cannot import a .dth file yet; the drawer offers the setting.',
    route,
    seed: { activeProjectFile: P.dcsp, unrealProjects: [UPROJECT] },
    drive: async (root) => {
      await clickByName(root, /Utils for DemoGame/)
      await waitFor(() => document.body.textContent?.includes('Install DTH importer pipeline'))
    },
  },
])
