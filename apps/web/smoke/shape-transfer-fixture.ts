// A project with a shape on a machine that can transfer it, and the part Daz
// Studio plays in a run. Shared by the smoke spec and the design-system screens,
// so it stays free of Node imports.
import { P } from './fixture-paths.ts'

import type { TauriMockSeed } from './tauri-mock.ts'

export const DAZ6 = 'C:/Program Files/DAZ 3D/DAZStudio6'
const RESULT = `${P.appData}/shape-transfer.json`

export function seedShape(seed: TauriMockSeed) {
  const scenePath = `${P.project}/.assets/shapes/LaraCroft_G81.duf`
  seed.files[`${DAZ6}/plugins/dsp_dzshapetransfer.dll`] = 'plugin'
  seed.files[scenePath] = 'scene'
  seed.files[`${P.project}/.assets/assets.json`] = JSON.stringify([
    {
      id: 'shape-1',
      kind: 'shape',
      shape: { genesis: 'G8.1', gender: 'female' },
      name: 'Lara Croft',
      scenePath,
      subfolder: 'shapes',
      linked: false,
    },
  ])
}

const MORPHS = `${P.dazLib}/data/Daz 3D/Genesis 9/Base/Morphs/DTH Character Studio/Shape Transfer`

/** What the script reports, per ending. `runId` comes from the script itself. */
const RUN = {
  waiting: { stage: 'waiting', error: '', morphs: [], resetDials: [], poseDials: [], posed: false },
  done: {
    stage: 'done',
    error: '',
    morphs: [{ kind: 'body', name: 'Lara Croft Body', file: `${MORPHS}/Lara Croft Body.dsf` }],
    resetDials: [
      { name: 'Pelvic Length', label: 'Pelvic Length', value: 1.4 },
      { name: 'PBMLegsLength', label: 'Legs Length', value: 0.5 },
    ],
    poseDials: ['Mouth Smile'],
    posed: true,
  },
  failed: {
    stage: 'failed',
    error: 'No morph was created: the conversion was cancelled, or Daz Studio reported an error.',
    morphs: [],
    resetDials: [],
    poseDials: [],
    posed: false,
  },
} as const

/** The argument for {@link playDaz}. */
export const dazReport = (stage: keyof typeof RUN) => ({
  path: RESULT,
  result: { drivenDials: [], proportionHeight: 0.235, ...RUN[stage] },
})

/** Runs in the page: report as the script would. False until it was written. */
export function playDaz({ path, result }: ReturnType<typeof dazReport>): boolean {
  const { files } = (window as unknown as { __tauriMock: { files: Map<string, string> } }).__tauriMock
  const script = files.get(path.replace(/json$/, 'dsa'))
  const runId = script && /"runId":"([^"]+)"/.exec(script)?.[1]
  if (!runId) return false
  files.set(path, JSON.stringify({ runId, ...result }))
  return true
}
