import { defineScreens } from '../../../design-system/screens.ts'

import { clickByName, waitFor } from '../../../design-system/drive.ts'
import { P } from '../../../smoke/fixture-paths.ts'

const HOUDINI_INSTALL = 'C:/Program Files/Side Effects Software/Houdini 22.0.368'

export default defineScreens('Tools', [
  {
    id: 'tools-scan',
    title: 'Tools: Scan & index',
    route: '/tools',
    seed: {
      demo: true,
      activeProjectFile: P.dcsp,
      extraScene: true,
      dazProductsEnabled: true,
      dimManifestsFolder: 'E:/DAZ 3D/Install Manager/ManifestFiles',
      dazInstallFolder: 'C:/Program Files/DAZ 3D/DAZStudio4 64-bit',
    },
  },
  {
    id: 'tools-scan-no-library',
    title: 'Tools: Scan & index without a Daz library',
    description: 'An error line says what to set first; the scan cannot start.',
    route: '/tools',
    seed: { demo: true, activeProjectFile: P.dcsp, extraScene: true },
    tune: (seed) => {
      const path = `${P.appData}/settings.json`
      seed.files[path] = JSON.stringify({ ...JSON.parse(seed.files[path] ?? '{}'), dazLibraryFolder: '' })
    },
  },
  {
    id: 'tools-houdini-refresh-running',
    title: 'Tools: Houdini refresh offer, running',
    description: 'The button that started the run carries its progress bar.',
    route: '/tools?tab=refresh',
    seed: { demo: true, activeProjectFile: P.dcsp },
    tune: (seed) => {
      const path = `${P.appData}/settings.json`
      seed.files[path] = JSON.stringify({
        ...JSON.parse(seed.files[path] ?? '{}'),
        houdiniInstallFolder: HOUDINI_INSTALL,
        houdiniDocsFolder: 'C:/Users/dev/Documents/houdini22.0',
      })
      seed.files[`${HOUDINI_INSTALL}/bin/hython.exe`] = 'hython-exe-fixture'
      seed.files[`${P.appData}/houdini-refresh.json`] = JSON.stringify({
        version: 1,
        lastSeenDthVersion: '2.3.0',
        projects: {},
      })
      seed.materialRefreshProgress = { step: 2, steps: 3 }
    },
    drive: async (root) => {
      const doc = root.ownerDocument
      const panel = () => doc.querySelector<HTMLElement>('[role="tabpanel"][data-state="active"]')
      await waitFor(panel)
      await clickByName(panel()!, /^\s*Refresh assets\s*$/)
      await clickByName(doc.body, /^\s*Refresh 1 project\s*$/)
      await waitFor(() => doc.querySelector('[data-slot="button-progress"][data-percent="67"]'))
    },
  },
])
