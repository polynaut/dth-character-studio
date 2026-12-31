import { describe, expect, it } from 'vitest'

import { shapeFromScan, shapeLabel } from './shape-scene.ts'

import type { SceneWearables } from '#/lib/rom/api.ts'

function scan(ids: Array<string>, error = ''): SceneWearables {
  const figures = ids.map((id) => ({ id, label: id.replace('_', '.') }))
  return { items: [], figure: figures[0] ?? null, figures, animationFrames: 1, dials: [], error }
}

describe('shapeFromScan', () => {
  it.each([
    ['Genesis8_1Female', { genesis: 'G8.1', gender: 'female' }, 'Genesis 8.1 · Female'],
    ['Genesis8Male', { genesis: 'G8', gender: 'male' }, 'Genesis 8 · Male'],
  ] as const)('reads %s', (id, shape, label) => {
    expect(shapeFromScan(scan([id]))).toEqual({ ok: true, shape })
    expect(shapeLabel(shape)).toBe(label)
  })

  it.each([
    ['a Genesis 9 scene', scan(['Genesis9']), /Genesis 9 character/],
    ['a Genesis 3 scene', scan(['Genesis3Female']), /Genesis 3 character/],
    ['two characters', scan(['Genesis8Female', 'Genesis8Male']), /2 characters/],
    ['no character', scan([]), /No Genesis character/],
    ['an unknown figure', scan(['GenesisCustom']), /not a figure the studio knows/],
    ['a figure without a gender', scan(['Genesis8']), /female or male/],
    ['an unreadable scene', scan(['Genesis8Female'], 'torn'), /could not be read: torn/],
  ])('refuses %s', (_, input, reason) => {
    const result = shapeFromScan(input)
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.reason).toMatch(reason)
  })
})
