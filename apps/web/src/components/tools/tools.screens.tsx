import { defineScreens } from '../../../design-system/screens.ts'

import { P } from '../../../smoke/fixture-paths.ts'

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
])
