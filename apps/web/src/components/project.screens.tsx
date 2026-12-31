import { clickByName, waitFor } from '../../design-system/drive.ts'
import { defineScreens } from '../../design-system/screens.ts'

import { P } from '../../smoke/fixture-paths.ts'
import { DAZ6, seedShape } from '../../smoke/shape-transfer-fixture.ts'

const route = `/projects/${encodeURIComponent(P.project)}`
const UPROJECT = 'D:/Unreal Projects/DemoGame/DemoGame.uproject'
const SHAPE_SCENE = 'D:/Daz Scenes/LaraCroft_G81.duf'

/** Assets tab → Add shape → pick the scene the fake dialog returns. */
async function pickShape(root: HTMLElement, outcome: string) {
  await clickByName(root, /^Assets$/)
  await clickByName(root, /Add shape/)
  await clickByName(document.body, /Choose Daz scene/)
  await waitFor(() => document.body.textContent?.includes(outcome))
}

export default defineScreens('Project', [
  {
    id: 'project-assets-empty',
    title: 'Project assets: no shapes yet',
    description: 'The Assets tab is always there; it says what a shape is for.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    drive: async (root) => {
      await clickByName(root, /^Assets$/)
      await waitFor(() => document.body.textContent?.includes('No shapes yet'))
    },
  },
  {
    id: 'project-assets-shapes',
    title: 'Project assets: shapes',
    description: 'Each card names the generation and gender read from the scene.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp },
    tune: (seed) => {
      const shape = (id: string, name: string, genesis: string, gender: string, linked: boolean) => ({
        id,
        kind: 'shape',
        shape: { genesis, gender },
        name,
        scenePath: linked ? `D:/Daz Scenes/${name}.duf` : `${P.project}/.assets/shapes/${name}.duf`,
        description: '',
        subfolder: linked ? '' : 'shapes',
        linked,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      })
      seed.files[`${P.project}/.assets/assets.json`] = JSON.stringify([
        shape('shape-1', 'LaraCroft_G81', 'G8.1', 'female', false),
        shape('shape-2', 'Marcus_G8', 'G8', 'male', true),
      ])
    },
    drive: async (root) => {
      await clickByName(root, /^Assets$/)
      await waitFor(() => document.body.textContent?.includes('2 shapes'))
    },
  },
  {
    id: 'project-shape-to-new-g9',
    title: 'Shape card: on to a fresh Genesis 9',
    description: 'Transfer to G9 on a shape card; there is no scene to pick, the target is a new one.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp, dazInstallFolder: DAZ6 },
    tune: (seed) => seedShape(seed, ['Lara Croft Body']),
    drive: async (root) => {
      await clickByName(root, /^Assets$/)
      await clickByName(root, /Transfer to G9/)
      await clickByName(document.body, /Apply to a new Genesis 9/)
      await waitFor(() => document.body.textContent?.includes('fresh Genesis 9'))
    },
  },
  {
    id: 'project-add-shape',
    title: 'Add shape: scene recognised',
    description: 'Generation and gender come from the scene, never from a question.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp, dialogPath: SHAPE_SCENE },
    tune: (seed) => {
      seed.sceneFigure = { id: 'Genesis8_1Female', label: 'Genesis 8.1 Female' }
    },
    drive: (root) => pickShape(root, 'Genesis 8.1 · Female'),
  },
  {
    id: 'project-add-shape-refused',
    title: 'Add shape: scene refused',
    description: 'A Genesis 9 scene is no shape; the reason shows and Add stays off.',
    route,
    seed: { demo: true, activeProjectFile: P.dcsp, dialogPath: SHAPE_SCENE },
    tune: (seed) => {
      seed.sceneFigure = { id: 'Genesis9', label: 'Genesis 9' }
    },
    drive: (root) => pickShape(root, 'has to be Genesis 8 or 8.1'),
  },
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
    id: 'unreal-utils-compiling',
    title: 'Unreal Utils: compiling the contact plugin',
    description: 'The row says it is compiling, and the footer offers to stop it.',
    route,
    seed: {
      activeProjectFile: P.dcsp,
      unrealProjects: [UPROJECT],
      unrealEngineInstalls: [{ version: '5.7', path: 'C:/Program Files/Epic Games/UE_5.7' }],
    },
    // The compile never answers, so the drawer stays in this state.
    tune: (seed) => {
      seed.unrealInteractCompileHangs = true
    },
    drive: async (root) => {
      await clickByName(root, /Utils for DemoGame/)
      await waitFor(() => document.body.textContent?.includes('DTH Character Studio Interact'))
      // The row is opt-in, and its checkbox is a plain input. The drawer's
      // one tab is also named Install, so the button is picked by hand too.
      const row = [...document.body.querySelectorAll('label')].find((label) =>
        label.textContent?.includes('DTH Character Studio Interact'),
      )
      row?.querySelector('input')?.click()
      const install = [...document.body.querySelectorAll('button:not([role="tab"])')].find(
        (button) => button.textContent?.trim() === 'Install',
      )
      ;(install as HTMLElement | undefined)?.click()
      await waitFor(() => document.body.textContent?.includes('Stop compiling'))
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
