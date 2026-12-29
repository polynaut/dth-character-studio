import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

import { describe, expect, it } from 'vitest'

/**
 * adjustDk9Rigging (runtime v112): Dicktator's own 5b/5c scripts run on the
 * graft before the ROM is built. The shipped `DthUtils.dsa` runs in a sandbox;
 * what the vendor scripts do to the bones was measured in Daz, not here.
 */

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'runtime')
const FOLDER = 'People/Genesis 9/Anatomy/Dicktator'
const SHAFT = `${FOLDER}/5b_Adjust Rigging_Shaft.dse`
const ANUS = `${FOLDER}/5c-Adjust Rigging_Anus.dse`

function run(files: Array<string>, opens = true) {
  const opened: Array<{ path: string; selected: unknown; time: number }> = []
  let selected: unknown = null
  let time = -1
  const libraries = ['C:/Library A', 'D:/Library B']
  const sandbox = runInNewContext(
    `${readFileSync(join(DIR, 'DthUtils.dsa'), 'utf8')}
    ;({ run: adjustDk9Rigging, log: function(){ return DTH_RUN_LOG } })`,
    {
      print: () => {},
      Math,
      Date,
      JSON,
      Scene: {
        getTimeStep: () => 160,
        selectAllNodes: () => {
          selected = null
        },
        setPrimarySelection: (node: unknown) => {
          selected = node
        },
        setTime: (t: number) => {
          time = t
        },
      },
      DzFile: class {
        path: string
        constructor(path: string) {
          this.path = path
        }
        exists() {
          return files.includes(this.path)
        }
      },
      App: {
        getContentMgr: () => ({
          getNumContentDirectories: () => libraries.length,
          getContentDirectoryPath: (i: number) => libraries[i],
          openFile: (path: string) => {
            opened.push({ path, selected, time })
            return opens
          },
        }),
      },
    },
  ) as {
    run: (node: unknown) => boolean
    log: () => { errors: Array<string>; warnings: Array<string> }
  }
  const graft = { getLabel: () => 'DicktatorG9', select: () => {} }
  const ok = sandbox.run(graft)
  return { ok, opened, graft, log: sandbox.log() }
}

describe('adjustDk9Rigging', () => {
  it('runs shaft then anus on the selected graft at frame 0, from whichever library has them', () => {
    const { ok, opened, graft, log } = run([`D:/Library B/${SHAFT}`, `D:/Library B/${ANUS}`])
    expect(ok).toBe(true)
    expect(opened).toEqual([
      { path: `D:/Library B/${SHAFT}`, selected: graft, time: 0 },
      { path: `D:/Library B/${ANUS}`, selected: graft, time: 0 },
    ])
    expect(log.warnings).toEqual([])
  })

  it('warns and still runs the other one when a script is missing', () => {
    const { ok, opened, log } = run([`C:/Library A/${ANUS}`])
    expect(ok).toBe(false)
    expect(opened.map((o) => o.path)).toEqual([`C:/Library A/${ANUS}`])
    expect(log.warnings).toHaveLength(1)
    expect(log.warnings[0]).toContain('5b_Adjust Rigging_Shaft.dse')
    // An error would block the export over something every ROM lived without.
    expect(log.errors).toEqual([])
  })

  it('warns when Daz refuses to run a script', () => {
    const { ok, log } = run([`C:/Library A/${SHAFT}`, `C:/Library A/${ANUS}`], false)
    expect(ok).toBe(false)
    expect(log.warnings).toHaveLength(2)
  })

  it('happens after the frame-0 morphs and before anything reads the figure', () => {
    const workflow = readFileSync(join(DIR, 'DthWorkflow.dsa'), 'utf8')
    const at = workflow.indexOf('if(options.bIncludeDK) adjustDk9Rigging(oNodeDk9)')
    expect(at).toBeGreaterThan(workflow.indexOf('applyFrameZeroMorphs(oNodeRoot'))
    expect(at).toBeLessThan(workflow.indexOf('memorizeNodeTransforms(oNodeRoot'))
  })
})
