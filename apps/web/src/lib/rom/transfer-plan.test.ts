import { describe, expect, it } from 'vitest'

import { appliedDials } from './apply-shape.ts'
import { matchesException, planDials, resetPlan } from './transfer-plan.ts'

import type { MorphIndexEntry } from './api/characters'

const entry = (node: string, name: string, label: string): MorphIndexEntry => ({
  node,
  nodeLabel: node,
  name,
  label,
})

const SOURCE = [
  entry('Genesis8_1Female', 'PBMBreastsSize', 'Breasts Size'),
  entry('Genesis8_1Female', 'PBMWaistDepth', 'Waist Depth'),
  entry('Genesis8_1Female', 'Areola Size', 'Areola Size'),
]
const GENESIS_9 = [
  entry('Genesis9', 'body_bs_BreastsLarge', 'Breasts Large'),
  entry('Genesis9', 'body_bs_WaistDepth', 'Waist Depth'),
  entry('Genesis9', 'Thigh Back', 'Thigh Back'),
  // A graft's dial of the same name is not a Genesis 9 dial.
  entry('GoldenPalace_G9', 'GP_Glute Tension', 'Glute Tension'),
]

const plan = (
  dials: Array<{ name: string; value: number }>,
  exceptions: { settings?: Array<string>; shape?: Array<string> } = {},
) =>
  planDials({
    dials,
    gender: 'female',
    sourceIndex: SOURCE,
    genesis9Index: GENESIS_9,
    settingsExceptions: exceptions.settings ?? [],
    shapeExceptions: exceptions.shape ?? [],
  })

describe('planDials', () => {
  it('sets a measured dial on its Genesis 9 counterpart, also under another name', () => {
    const [dial] = plan([{ name: 'PBMBreastsSize', value: 0.5 }])
    expect(dial).toMatchObject({
      label: 'Breasts Size',
      plan: 'measured',
      target: { name: 'body_bs_BreastsLarge', label: 'Breasts Large', factor: 0.9 },
      keptBy: null,
    })
  })

  it('takes a Genesis 9 dial of the same label or name 1:1', () => {
    const planned = plan([
      { name: 'PBMWaistDepth', value: 0.38 },
      { name: 'Thigh Back', value: 0.5 },
    ])
    expect(planned.map((d) => [d.plan, d.target?.name, d.target?.factor])).toEqual([
      ['same', 'body_bs_WaistDepth', 1],
      ['same', 'Thigh Back', 1],
    ])
  })

  it("prefers Shape Shift's Genesis 9 dial, and a label only when one dial has it", () => {
    const planned = planDials({
      dials: [
        { name: 'Glute Width', value: 0.27 },
        { name: 'PBMHipSize', value: 0.55 },
      ],
      gender: 'female',
      sourceIndex: [entry('Genesis8_1Female', 'PBMHipSize', 'Hip Size')],
      genesis9Index: [
        entry('Genesis9', 'body_bs_GluteWidth', 'Glute Width'),
        entry('Genesis9', 'SS_body_bs_Glute Width', 'SS Glute Width'),
        entry('Genesis9', 'body_bs_HipSize', 'Hip Size'),
        entry('Genesis9', 'Other_HipSize', 'Hip Size'),
      ],
      settingsExceptions: [],
      shapeExceptions: [],
    })
    expect(planned.map((d) => [d.plan, d.target?.name ?? null])).toEqual([
      ['same', 'SS_body_bs_Glute Width'],
      // Two Genesis 9 dials are labelled Hip Size: no guess.
      ['keep', null],
    ])
  })

  it('keeps a dial without a Genesis 9 counterpart in the morph', () => {
    const planned = plan([
      { name: 'Glute Tension', value: -0.3 },
      { name: 'Unknown Morph', value: 1 },
    ])
    expect(planned.map((d) => [d.label, d.plan, d.target, d.keptBy])).toEqual([
      ['Glute Tension', 'keep', null, null],
      ['Unknown Morph', 'keep', null, null],
    ])
  })

  it('keeps a dial an exception names, and still shows its counterpart', () => {
    const planned = plan(
      [
        { name: 'PBMWaistDepth', value: 0.38 },
        { name: 'PBMBreastsSize', value: 0.5 },
        { name: 'Thigh Back', value: 0.5 },
      ],
      { settings: ['waist depth'], shape: ['PBMBreastsSize'] },
    )
    expect(planned.map((d) => [d.name, d.plan, d.keptBy, d.target?.name])).toEqual([
      ['PBMWaistDepth', 'keep', 'settings', 'body_bs_WaistDepth'],
      ['PBMBreastsSize', 'keep', 'shape', 'body_bs_BreastsLarge'],
      ['Thigh Back', 'same', null, 'Thigh Back'],
    ])
    expect(resetPlan(planned)).toEqual([
      { name: 'Thigh Back', target: { name: 'Thigh Back', label: 'Thigh Back', factor: 1 } },
    ])
  })
})

describe('matchesException', () => {
  it('matches by contains on the normalized name or label, like the reset list', () => {
    const dial = { name: 'PBMNavelSize', label: 'Navel Size' }
    expect(matchesException(dial, ['Navel'])).toBe(true)
    expect(matchesException(dial, ['navel_size'])).toBe(true)
    expect(matchesException(dial, ['Breasts', ' '])).toBe(false)
  })
})

describe('appliedDials', () => {
  it('uses the target a transfer recorded, and the table for an older transfer', () => {
    const applied = appliedDials(
      {
        resetDials: [
          { name: 'Thigh Back', label: 'Thigh Back', value: 0.5, target: { name: 'Thigh Back', factor: 1 } },
          { name: 'PBMBreastsSize', label: 'Breasts Size', value: 0.5 },
        ],
      },
      'female',
    )
    expect(applied.map((d) => [d.target?.name, d.target?.value])).toEqual([
      ['Thigh Back', 0.5],
      ['body_bs_BreastsLarge', 0.45],
    ])
  })
})
