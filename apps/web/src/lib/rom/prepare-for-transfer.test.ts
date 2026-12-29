import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

// Runs the SHIPPED `Prepare_For_Transfer.dsa` over fake Daz objects: which dials
// it zeroes, and which it reports as driven by a controller it can't zero.

const SCRIPT = readFileSync(new URL('./runtime/Prepare_For_Transfer.dsa', import.meta.url), 'utf8')

/** A dial that adds its controllers' values to its own, the way ERC does. */
class Dial {
  label: string
  raw: number
  controllers: Array<Dial>
  constructor(label: string, raw: number, controllers: Array<Dial> = []) {
    this.label = label
    this.raw = raw
    this.controllers = controllers
  }
  getName = () => this.label
  getLabel = () => this.label
  getPath = () => '/Pose Controls/Torso'
  inherits = (type: string) => type === 'DzFloatProperty'
  isLocked = () => false
  getValue = (): number => this.controllers.reduce((sum, c) => sum + c.getValue(), this.raw)
  setValue = (value: number) => {
    this.raw = value
  }
}

function run(dials: Array<Dial>, entries: Array<string>): string {
  const figure = {
    getName: () => 'Genesis8_1Female',
    getLabel: () => 'Genesis 8.1 Female',
    inherits: (type: string) => type === 'DzSkeleton',
    getObject: () => null,
    getNumProperties: () => dials.length,
    getProperty: (i: number) => dials[i],
  }
  let summary = ''
  const box = (text: string) => {
    summary = text
  }
  // The script is DAZ Script, plain ES5 apart from the baked list.
  // oxlint-disable-next-line typescript/no-implied-eval, no-new-func
  new Function(
    'Scene',
    'MessageBox',
    'print',
    SCRIPT.replace('__DTH_TRANSFER_MORPHS__', JSON.stringify(entries)),
  )({ getPrimarySelection: () => figure }, { information: box, warning: box }, () => {})
  return summary
}

describe('Prepare_For_Transfer', () => {
  it('does not report a dial whose controller is zeroed later in the same run', () => {
    const master = new Dial('Breasts Up-Down', 0.6)
    const left = new Dial('Breasts Up-Down Left', 0, [master])
    const right = new Dial('Breasts Up-Down Right', 0, [master])
    const summary = run([left, right, master], ['Breasts Up-Down'])
    expect([left, right, master].map((d) => d.getValue())).toEqual([0, 0, 0])
    expect(summary).toContain('3 morph dial(s) zeroed')
    expect(summary).not.toContain('Still showing a value')
  })

  it('still names a dial driven by a controller that is not on the list', () => {
    const character = new Dial('Victoria', 1)
    const nipples = new Dial('Nipples', 0.2, [character])
    const summary = run([nipples, character], ['Nipples'])
    expect(character.getValue()).toBe(1)
    expect(summary).toContain('Nipples (still shows 1.000)')
  })
})
