// A project with a shape on a machine that can transfer it, and the part Daz
// Studio plays in a run. Shared by the smoke spec and the design-system screens,
// so it stays free of Node imports.
import { P } from './fixture-paths.ts'

import type { TauriMockSeed } from './tauri-mock.ts'

export const DAZ6 = 'C:/Program Files/DAZ 3D/DAZStudio6'
const RESULT = `${P.appData}/shape-transfer.json`

/** `transfers`: names of the morphs this shape was transferred to before. */
export function seedShape(seed: TauriMockSeed, transfers: Array<string> = []) {
  const scenePath = `${P.project}/.assets/shapes/LaraCroft_G81.duf`
  seed.files[`${DAZ6}/plugins/dsp_dzshapetransfer.dll`] = 'plugin'
  seed.files[scenePath] = 'scene'
  // The dials the shape scene sets: two with a measured Genesis 9 counterpart,
  // one Genesis 9 has under the same label, one it has not.
  seed.sceneDials = {
    [scenePath]: [
      { name: 'Pelvic Length', value: 1.4 },
      { name: 'PBMLegsLength', value: 0.5 },
      { name: 'Glute Width', value: 0.27 },
      { name: 'Glute Tension', value: -0.3 },
    ],
  }
  seed.files[`${P.appData}/morphs_G8.1.json`] = JSON.stringify({
    version: 2,
    morphs: [
      { node: 'Genesis8_1Female', label: 'Legs Length', name: 'PBMLegsLength' },
      { node: 'Genesis8_1Female', label: 'Pelvic Length', name: 'Pelvic Length' },
      { node: 'Genesis8_1Female', label: 'Glute Width', name: 'Glute Width' },
      { node: 'Genesis8_1Female', label: 'Glute Tension', name: 'Glute Tension' },
    ],
  })
  seed.files[`${P.project}/.assets/assets.json`] = JSON.stringify([
    {
      id: 'shape-1',
      kind: 'shape',
      shape: { genesis: 'G8.1', gender: 'female' },
      name: 'Lara Croft',
      scenePath,
      subfolder: 'shapes',
      linked: false,
      transfers: transfers.map((name) => transferred(seed, name)),
    },
  ])
}

const MORPHS = `${P.dazLib}/data/Daz 3D/Genesis 9/Base/Morphs/DTH Character Studio/Shape Transfer`

const RESET_DIALS = [
  { name: 'Pelvic Length', label: 'Pelvic Length', value: 1.4 },
  { name: 'PBMLegsLength', label: 'Legs Length', value: 0.5 },
  { name: 'PBMAreolaeDiameter', label: 'Areolae Diameter', value: 1 },
  { name: 'Areola Size', label: 'Areola Size', value: 0.7 },
  { name: 'Nipples Tip Adjust', label: 'Nipples Tip Adjust', value: 0.46 },
]

function transferred(seed: TauriMockSeed, name: string) {
  const file = `${MORPHS}/${name}.dsf`
  seed.files[file] = 'morph'
  return {
    at: '2026-12-01T12:00:00.000Z',
    morphs: [{ kind: 'body', name, file }],
    resetDials: RESET_DIALS,
    proportionHeight: 0.235,
  }
}

/** What the script reports, per ending. `runId` comes from the script itself. */
const RUN = {
  waiting: { stage: 'waiting', error: '', morphs: [], resetDials: [], poseDials: [], posed: false },
  done: {
    stage: 'done',
    error: '',
    morphs: [{ kind: 'body', name: 'Lara Croft Body', file: `${MORPHS}/Lara Croft Body.dsf` }],
    resetDials: RESET_DIALS,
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

/** The arguments for {@link playDaz}; `graft`: the file a fitted geograft came from. */
export const applyReport = (graft = '') => ({
  path: `${P.appData}/apply-shape.json`,
  result: {
    stage: 'done',
    error: '',
    missingDials: ['SS_body_bs_Pelvic Length'],
    otherShapes: [{ label: 'Body Strong', value: 0.5 }],
    graft,
    graftProblem: '',
  },
})
export const dazReport = (stage: keyof typeof RUN) => ({
  path: RESULT,
  result: { drivenDials: [], proportionHeight: 0.235, ...RUN[stage] },
})

/** Runs in the page: report as the script would. False until it was written. */
export function playDaz({
  path,
  result,
}: ReturnType<typeof dazReport | typeof applyReport>): boolean {
  const { files } = (window as unknown as { __tauriMock: { files: Map<string, string> } }).__tauriMock
  const script = files.get(path.replace(/json$/, 'dsa'))
  const runId = script && /"runId":"([^"]+)"/.exec(script)?.[1]
  if (!runId) return false
  if ('morphs' in result) for (const morph of result.morphs) files.set(morph.file, 'morph')
  files.set(path, JSON.stringify({ runId, ...result }))
  return true
}
