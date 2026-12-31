import { useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Button, Checkbox, StatusIndicator } from '@dth/ui'
import { fetchTransferDials } from '#/lib/rom/api.ts'
import { planDials } from '#/lib/rom/transfer-plan.ts'

import type { TransferDialsInput } from '#/lib/rom/api.ts'
import type { DazAsset } from '#/lib/rom/storage.ts'
import type { DialChoice, PlannedDial, TransferRules } from '#/lib/rom/transfer-plan.ts'

const percent = (value: number) => `${Math.round(value * 1000) / 10} %`

/**
 * The plan for one shape's dials (`transfer-plan.ts`): read from its scene when
 * the shape changes, decided again on every change of a choice or a rule. Null
 * while the scene is read.
 */
export function useTransferPlan(
  shape: DazAsset,
  rules: TransferRules,
  choices: Readonly<Record<string, DialChoice>>,
): { planned: Array<PlannedDial> | null; input: TransferDialsInput | null } {
  const [loaded, setLoaded] = useState<{ key: string; input: TransferDialsInput } | null>(null)
  const genesis = shape.shape?.genesis ?? 'G8.1'
  const key = `${shape.scenePath}|${genesis}`
  useEffect(() => {
    let current = true
    void fetchTransferDials(shape.scenePath, genesis).then(
      (input) => current && setLoaded({ key, input }),
    )
    return () => {
      current = false
    }
  }, [shape.scenePath, genesis, key])
  const input = loaded?.key === key ? loaded.input : null
  const planned = useMemo(
    () =>
      input &&
      planDials({
        dials: input.dials,
        gender: shape.shape?.gender ?? 'female',
        sourceIndex: input.sourceIndex,
        genesis9Index: input.genesis9Index,
        rules,
        choices,
      }),
    [input, shape.shape?.gender, rules, choices],
  )
  return { planned, input }
}

/**
 * Which dials of the shape become Genesis 9 dials and which stay in the morph.
 * A dial with a counterpart can be switched for this shape, and **Always**
 * makes the choice a rule for every shape (Settings → Daz scripts).
 */
export function TransferDials({
  planned,
  input,
  onChoose,
  onAlways,
}: {
  planned: Array<PlannedDial> | null
  input: TransferDialsInput | null
  /** This shape's choice for a dial. */
  onChoose: (name: string, choice: DialChoice) => void
  /** The dial's current choice, as a rule for every shape. */
  onAlways: (name: string, choice: DialChoice) => void
}) {
  const [open, setOpen] = useState(false)
  if (!planned || !input) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Reading the shape’s dials…
      </p>
    )
  }
  if (input.error) {
    return (
      <StatusIndicator tone="warning" className="flex">
        The shape scene could not be read, so every dial stays in the morph: {input.error}
      </StatusIndicator>
    )
  }
  const matched = planned.filter((d) => d.target)
  const asDial = matched.filter((d) => d.choice === 'dial').length
  const suggested = matched.filter((d) => !d.measured && d.choice === 'morph').length
  const none = planned.filter((d) => !d.target)
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm">
          {planned.length} dial{planned.length === 1 ? '' : 's'} set on the shape: {asDial} as
          Genesis 9 dial{asDial === 1 ? '' : 's'}, {planned.length - asDial} in the morph
        </p>
        {planned.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setOpen(!open)}>
            {open ? 'Hide dials' : 'Show dials'}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        In the morph, a dial is part of the shape exactly as it looks. As a Genesis 9 dial, it is
        set to 0 for the transfer and set on Genesis 9 afterwards, so it stays a dial there.
        {suggested > 0 &&
          ` Genesis 9 has ${suggested} more of these dials under the same name; they were never measured, so they stay in the morph unless you choose them.`}
      </p>
      {input.genesis9Index.length === 0 && (
        <StatusIndicator tone="info" size="sm" className="flex">
          The Genesis 9 index is not built, so only the measured dials are found. Build it from
          Tools.
        </StatusIndicator>
      )}
      {open && (
        <>
          {matched.length > 0 && (
            <table className="w-full overflow-hidden rounded-lg border text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs tracking-wide text-muted-foreground uppercase">
                  <th className="px-3 py-2 font-medium">Shape</th>
                  <th className="px-3 py-2 font-medium">Genesis 9</th>
                  <th className="px-3 py-2 font-medium">As Genesis 9 dial</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {matched.map((dial) => (
                  <DialRow key={dial.name} dial={dial} onChoose={onChoose} onAlways={onAlways} />
                ))}
              </tbody>
            </table>
          )}
          {none.length > 0 && (
            <p className="text-xs text-muted-foreground">
              No Genesis 9 dial, so in the morph: {none.map((d) => d.label).join(', ')}.
            </p>
          )}
        </>
      )}
    </section>
  )
}

function DialRow({
  dial,
  onChoose,
  onAlways,
}: {
  dial: PlannedDial
  onChoose: (name: string, choice: DialChoice) => void
  onAlways: (name: string, choice: DialChoice) => void
}) {
  const { target } = dial
  if (!target) return null
  const isDial = dial.choice === 'dial'
  return (
    <tr className={isDial ? undefined : 'text-muted-foreground'}>
      <th className="px-3 py-1.5 text-left font-normal">
        {dial.label} <span className="text-muted-foreground tabular-nums">{percent(dial.value)}</span>
      </th>
      <td className="px-3 py-1.5">
        {target.label}
        <span className="text-muted-foreground">
          {target.factor === 1 ? '' : ` × ${target.factor}`}
        </span>
        {!dial.measured && (
          <span className="block text-xs text-muted-foreground">same name, not measured</span>
        )}
      </td>
      <td className="px-3 py-1.5">
        <div className="flex items-center gap-2">
          <Checkbox
            checked={isDial}
            aria-label={`${dial.label} as a Genesis 9 dial`}
            onChange={(e) => onChoose(dial.name, e.target.checked ? 'dial' : 'morph')}
          />
          {dial.by === 'settings' ? (
            <span className="text-xs">rule in Settings</span>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              title={`${isDial ? 'A Genesis 9 dial' : 'In the morph'} for every shape`}
              onClick={() => onAlways(dial.name, dial.choice)}
            >
              {isDial ? 'Always dial' : 'Always morph'}
            </Button>
          )}
        </div>
      </td>
    </tr>
  )
}
