import { measuredGenesis9Dial } from './apply-shape.ts'
import { normalizeTransferEntry } from './transfer-morphs.ts'

import type { Gender } from '@dth/rom'
import type { Genesis9Dial } from './apply-shape.ts'
import type { MorphIndexEntry } from './api/characters'

/**
 * What a Shape Transfer does with each dial the shape uses, decided before Daz
 * starts. A dial with a Genesis 9 counterpart is set to 0 for the transfer and
 * set on Genesis 9 afterwards; every other dial goes into the morph, which is
 * exact (measured: 98.8 % of the skin within 1 cm). The order:
 *
 * 1. An **exception** keeps the dial in the morph: Genesis 9 has a dial of that
 *    name, but it looks different there. Settings holds the ones for every
 *    shape (contains-match on name or label, like the reset list of
 *    `Prepare_For_Transfer.dsa`), the shape its own (exact names).
 * 2. A **measured** counterpart (`apply-shape.ts`), with its factor: these are
 *    also the dials whose Genesis 9 name differs.
 * 3. The **same** dial on Genesis 9, from the scanned Genesis 9 index, taken 1:1:
 *    the same name, Shape Shift's Genesis 9 name for it, or a label only one
 *    Genesis 9 dial has. Not measured: the dialog says so.
 * 4. Everything else stays in the morph.
 */

/** Shape Shift for Genesis 9 names its dials like this; for Genesis 8 without it. */
const SHAPE_SHIFT = 'SS_body_bs_'

export type DialPlan = 'measured' | 'same' | 'keep'

export interface PlannedDial {
  /** The modifier name on the shape's figure. */
  name: string
  label: string
  /** Its own value on the shape. */
  value: number
  plan: DialPlan
  /** The Genesis 9 dial that takes the value; also set on an exception, to show
   *  what is passed up. Null when Genesis 9 has none. */
  target: Required<Genesis9Dial> | null
  /** Whether `target` and its factor are measured, not a same-name guess. */
  measured: boolean
  /** Which exception keeps the dial in the morph, if one does. */
  keptBy: 'settings' | 'shape' | null
}

/** A dial matches a Settings exception the way the reset list matches: the
 *  entry, normalized, is CONTAINED in the dial's name or label. */
export function matchesException(
  dial: { name: string; label: string },
  entries: ReadonlyArray<string>,
): boolean {
  const name = normalizeTransferEntry(dial.name)
  const label = normalizeTransferEntry(dial.label)
  return entries.some((entry) => {
    const needle = normalizeTransferEntry(entry)
    return needle !== '' && (name.includes(needle) || label.includes(needle))
  })
}

export function planDials({
  dials,
  gender,
  sourceIndex,
  genesis9Index,
  settingsExceptions,
  shapeExceptions,
}: {
  /** The figure's own non-zero dials, read from the shape scene. */
  dials: ReadonlyArray<{ name: string; value: number }>
  gender: Gender
  /** The scanned G8 / G8.1 index, for the labels. */
  sourceIndex: ReadonlyArray<MorphIndexEntry>
  /** The scanned Genesis 9 index. */
  genesis9Index: ReadonlyArray<MorphIndexEntry>
  settingsExceptions: ReadonlyArray<string>
  /** Exact dial names. */
  shapeExceptions: ReadonlyArray<string>
}): Array<PlannedDial> {
  const labels = new Map(sourceIndex.map((e) => [e.name, e.label]))
  const byName = new Map<string, MorphIndexEntry>()
  const byLabel = new Map<string, Array<MorphIndexEntry>>()
  for (const entry of genesis9Index) {
    if (entry.node !== 'Genesis9' || entry.scenes) continue
    byName.set(normalizeTransferEntry(entry.name), entry)
    const label = normalizeTransferEntry(entry.label)
    if (label) byLabel.set(label, [...(byLabel.get(label) ?? []), entry])
  }
  // By name, then Shape Shift's own name for the same dial on Genesis 9, then a
  // label only one Genesis 9 dial has: Shape Shift's "Glute Width" is not the
  // stock Genesis 9 "Glute Width" (measured on a real shape: both labels exist).
  const sameDial = (name: string, label: string) => {
    const unique = byLabel.get(normalizeTransferEntry(label))
    return (
      byName.get(normalizeTransferEntry(name)) ??
      byName.get(normalizeTransferEntry(`${SHAPE_SHIFT}${name}`)) ??
      (unique?.length === 1 ? unique[0] : undefined)
    )
  }
  return dials.map(({ name, value }) => {
    const label = labels.get(name) || name
    const measured = measuredGenesis9Dial(name, gender)
    const same = measured ? undefined : sameDial(name, label)
    const target: Required<Genesis9Dial> | null = measured
      ? { ...measured, label: measured.label ?? label }
      : same
        ? { name: same.name, label: same.label || same.name, factor: 1 }
        : null
    const keptBy = !target
      ? null
      : shapeExceptions.includes(name)
        ? 'shape'
        : matchesException({ name, label }, settingsExceptions)
          ? 'settings'
          : null
    const plan: DialPlan = !target || keptBy ? 'keep' : measured ? 'measured' : 'same'
    return { name, label, value, plan, target, measured: measured !== undefined, keptBy }
  })
}

/** The dials a transfer sets to 0, with where each one goes on Genesis 9. */
export function resetPlan(
  planned: ReadonlyArray<PlannedDial>,
): Array<{ name: string; target: Required<Genesis9Dial> }> {
  return planned.flatMap(({ name, plan, target }) =>
    plan !== 'keep' && target ? [{ name, target }] : [],
  )
}
