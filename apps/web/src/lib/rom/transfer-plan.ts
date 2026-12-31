import { measuredGenesis9Dial } from './apply-shape.ts'
import { normalizeTransferEntry } from './transfer-morphs.ts'

import type { Gender } from '@dth/rom'
import type { Genesis9Dial } from './apply-shape.ts'
import type { MorphIndexEntry } from './api/characters'

/**
 * What a Shape Transfer does with each dial the shape uses, decided before Daz
 * starts. A dial **as a Genesis 9 dial** is set to 0 for the transfer and set
 * on Genesis 9 afterwards, so it stays a dial there. A dial **in the morph**
 * becomes part of it, which is exact (measured: 98.8 % of the skin within 1 cm).
 *
 * Only a dial with a Genesis 9 counterpart has the choice:
 * - a **measured** one (`apply-shape.ts`, with its factor; these are also the
 *   dials whose Genesis 9 name differs) is a Genesis 9 dial unless chosen otherwise;
 * - the **same** dial on Genesis 9, from the scanned index (the same name, Shape
 *   Shift's Genesis 9 name for it, or a label only one Genesis 9 dial has), is
 *   taken 1:1, never measured, so it stays in the morph unless chosen otherwise.
 *
 * A choice for this shape (exact dial names) wins over a rule in Settings
 * (contains-match on name or label, like the reset list of
 * `Prepare_For_Transfer.dsa`), and a rule over the default. Where both of the
 * Settings lists match a dial, "in the morph" wins: it is the exact one.
 */

/** Shape Shift for Genesis 9 names its dials like this; for Genesis 8 without it. */
const SHAPE_SHIFT = 'SS_body_bs_'

export type DialChoice = 'dial' | 'morph'

/** The rules in Settings → Daz scripts, for every shape. */
export interface TransferRules {
  asDial: ReadonlyArray<string>
  inMorph: ReadonlyArray<string>
}

export interface PlannedDial {
  /** The modifier name on the shape's figure. */
  name: string
  label: string
  /** Its own value on the shape. */
  value: number
  /** The Genesis 9 dial that could take the value; null when Genesis 9 has none,
   *  and the dial is in the morph then. */
  target: Required<Genesis9Dial> | null
  /** Whether `target` and its factor are measured, not a same-name match. */
  measured: boolean
  choice: DialChoice
  /** What decided `choice`. */
  by: 'default' | 'settings' | 'shape'
}

/** A dial matches a Settings rule the way the reset list matches: the entry,
 *  normalized, is CONTAINED in the dial's name or label. */
export function matchesRule(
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
  rules,
  choices,
}: {
  /** The figure's own non-zero dials, read from the shape scene. */
  dials: ReadonlyArray<{ name: string; value: number }>
  gender: Gender
  /** The scanned G8 / G8.1 index, for the labels. */
  sourceIndex: ReadonlyArray<MorphIndexEntry>
  /** The scanned Genesis 9 index. */
  genesis9Index: ReadonlyArray<MorphIndexEntry>
  rules: TransferRules
  /** This shape's own choices, by exact dial name. */
  choices: Readonly<Record<string, DialChoice>>
}): Array<PlannedDial> {
  // The figure's own label: the scene index also lists clothing that carries
  // the same dial under its raw name (measured: a holster's "PBMHipSize").
  const labels = new Map<string, string>()
  for (const entry of sourceIndex)
    if (!entry.scenes && !labels.has(entry.name)) labels.set(entry.name, entry.label)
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
  return dials.map(({ name, value }): PlannedDial => {
    const label = labels.get(name) || name
    const measured = measuredGenesis9Dial(name, gender)
    const same = measured ? undefined : sameDial(name, label)
    const target: Required<Genesis9Dial> | null = measured
      ? { ...measured, label: measured.label ?? label }
      : same
        ? { name: same.name, label: same.label || same.name, factor: 1 }
        : null
    const base = { name, label, value, target, measured: measured !== undefined }
    if (!target) return { ...base, choice: 'morph', by: 'default' }
    const own = Object.hasOwn(choices, name) ? choices[name] : undefined
    if (own) return { ...base, choice: own, by: 'shape' }
    if (matchesRule({ name, label }, rules.inMorph)) return { ...base, choice: 'morph', by: 'settings' }
    if (matchesRule({ name, label }, rules.asDial)) return { ...base, choice: 'dial', by: 'settings' }
    return { ...base, choice: measured ? 'dial' : 'morph', by: 'default' }
  })
}

/** The dials a transfer sets to 0, with where each one goes on Genesis 9. */
export function resetPlan(
  planned: ReadonlyArray<PlannedDial>,
): Array<{ name: string; target: Required<Genesis9Dial> }> {
  return planned.flatMap(({ name, choice, target }) =>
    choice === 'dial' && target ? [{ name, target }] : [],
  )
}

/** `rules` with `name` made a rule for `choice`, and taken off the other list. */
export function withRule(rules: TransferRules, name: string, choice: DialChoice): TransferRules {
  const add = (list: ReadonlyArray<string>) => (list.includes(name) ? [...list] : [...list, name])
  const drop = (list: ReadonlyArray<string>) => list.filter((entry) => entry !== name)
  return choice === 'dial'
    ? { asDial: add(rules.asDial), inMorph: drop(rules.inMorph) }
    : { asDial: drop(rules.asDial), inMorph: add(rules.inMorph) }
}
