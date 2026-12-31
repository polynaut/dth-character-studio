import { describe, expect, it } from 'vitest'

import { appliedDials } from './apply-shape.ts'
import { matchesRule, planDials, resetPlan, withRule } from './transfer-plan.ts'

import type { MorphIndexEntry } from './api/characters'
import type { DialChoice, TransferRules } from './transfer-plan.ts'

const entry = (node: string, name: string, label: string): MorphIndexEntry => ({
  node,
  nodeLabel: node,
  name,
  label,
})

const SOURCE = [
  entry('Genesis8_1Female', 'PBMBreastsSize', 'Breasts Size'),
  entry('Genesis8_1Female', 'PBMWaistDepth', 'Waist Depth'),
]
const GENESIS_9 = [
  entry('Genesis9', 'body_bs_BreastsLarge', 'Breasts Large'),
  entry('Genesis9', 'body_bs_WaistDepth', 'Waist Depth'),
  entry('Genesis9', 'Thigh Back', 'Thigh Back'),
  // A graft's dial of the same name is not a Genesis 9 dial.
  entry('GoldenPalace_G9', 'GP_Glute Tension', 'Glute Tension'),
]
const NO_RULES: TransferRules = { asDial: [], inMorph: [] }

const plan = (
  dials: Array<{ name: string; value: number }>,
  rules: TransferRules = NO_RULES,
  choices: Record<string, DialChoice> = {},
) =>
  planDials({
    dials,
    gender: 'female',
    sourceIndex: SOURCE,
    genesis9Index: GENESIS_9,
    rules,
    choices,
  })

const summary = (planned: ReturnType<typeof plan>) =>
  planned.map((d) => [d.name, d.choice, d.by, d.target?.name ?? null])

describe('planDials', () => {
  it('makes a measured dial a Genesis 9 dial, also under another name', () => {
    const [dial] = plan([{ name: 'PBMBreastsSize', value: 0.5 }])
    expect(dial).toMatchObject({
      label: 'Breasts Size',
      measured: true,
      choice: 'dial',
      by: 'default',
      target: { name: 'body_bs_BreastsLarge', label: 'Breasts Large', factor: 0.9 },
    })
  })

  it('only suggests a Genesis 9 dial of the same label or name: it stays in the morph', () => {
    const planned = plan([
      { name: 'PBMWaistDepth', value: 0.38 },
      { name: 'Thigh Back', value: 0.5 },
    ])
    expect(planned.map((d) => [d.measured, d.choice, d.target?.name, d.target?.factor])).toEqual([
      [false, 'morph', 'body_bs_WaistDepth', 1],
      [false, 'morph', 'Thigh Back', 1],
    ])
    expect(resetPlan(planned)).toEqual([])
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
      rules: NO_RULES,
      choices: {},
    })
    expect(planned.map((d) => d.target?.name ?? null)).toEqual([
      'SS_body_bs_Glute Width',
      // Two Genesis 9 dials are labelled Hip Size: no guess.
      null,
    ])
  })

  it("takes the figure's label, not a clothing item's from the scene index", () => {
    const planned = planDials({
      dials: [{ name: 'PBMHipSize', value: 0.55 }],
      gender: 'female',
      // The merged index: base entries first, then the scene extras.
      sourceIndex: [
        entry('Genesis8_1Female', 'PBMHipSize', 'Hip Size'),
        { ...entry('Holster', 'PBMHipSize', 'PBMHipSize'), scenes: ['d:/lara.duf'] },
      ],
      genesis9Index: [entry('Genesis9', 'body_bs_HipSize', 'Hip Size')],
      rules: NO_RULES,
      choices: {},
    })
    expect(planned[0]).toMatchObject({ label: 'Hip Size', target: { name: 'body_bs_HipSize' } })
  })

  it('keeps a dial without a Genesis 9 counterpart in the morph, whatever is chosen', () => {
    const planned = plan([{ name: 'Glute Tension', value: -0.3 }], { asDial: ['Glute'], inMorph: [] }, {
      'Glute Tension': 'dial',
    })
    expect(summary(planned)).toEqual([['Glute Tension', 'morph', 'default', null]])
  })

  it('lets a rule turn the default either way, and the shape turn a rule', () => {
    const dials = [
      { name: 'PBMWaistDepth', value: 0.38 },
      { name: 'PBMBreastsSize', value: 0.5 },
      { name: 'Thigh Back', value: 0.5 },
    ]
    const rules = { asDial: ['waist depth', 'Thigh'], inMorph: ['Breasts Size', 'thigh back'] }
    expect(summary(plan(dials, rules))).toEqual([
      ['PBMWaistDepth', 'dial', 'settings', 'body_bs_WaistDepth'],
      ['PBMBreastsSize', 'morph', 'settings', 'body_bs_BreastsLarge'],
      // Both lists match: in the morph, the exact one.
      ['Thigh Back', 'morph', 'settings', 'Thigh Back'],
    ])
    const planned = plan(dials, rules, { PBMWaistDepth: 'morph', 'Thigh Back': 'dial' })
    expect(summary(planned)).toEqual([
      ['PBMWaistDepth', 'morph', 'shape', 'body_bs_WaistDepth'],
      ['PBMBreastsSize', 'morph', 'settings', 'body_bs_BreastsLarge'],
      ['Thigh Back', 'dial', 'shape', 'Thigh Back'],
    ])
    expect(resetPlan(planned)).toEqual([
      { name: 'Thigh Back', target: { name: 'Thigh Back', label: 'Thigh Back', factor: 1 } },
    ])
  })
})

describe('the rules', () => {
  it('match by contains on the normalized name or label, like the reset list', () => {
    const dial = { name: 'PBMNavelSize', label: 'Navel Size' }
    expect(matchesRule(dial, ['Navel'])).toBe(true)
    expect(matchesRule(dial, ['navel_size'])).toBe(true)
    expect(matchesRule(dial, ['Breasts', ' '])).toBe(false)
  })

  it('move a dial from one list to the other', () => {
    const rules = withRule({ asDial: ['A'], inMorph: ['B'] }, 'B', 'dial')
    expect(rules).toEqual({ asDial: ['A', 'B'], inMorph: [] })
    expect(withRule(rules, 'A', 'morph')).toEqual({ asDial: ['B'], inMorph: ['A'] })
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
