import { useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'

import { Button, Checkbox, StatusIndicator } from '@dth/ui'
import { fetchTransferDials } from '#/lib/rom/api.ts'
import { planDials } from '#/lib/rom/transfer-plan.ts'

import type { TransferDialsInput } from '#/lib/rom/api.ts'
import type { DazAsset } from '#/lib/rom/storage.ts'
import type { PlannedDial } from '#/lib/rom/transfer-plan.ts'

const percent = (value: number) => `${Math.round(value * 1000) / 10} %`

/**
 * The plan for one shape's dials (`transfer-plan.ts`): read from its scene when
 * the shape changes, decided again on every change of the exceptions. Null
 * while the scene is read.
 */
export function useTransferPlan(
  shape: DazAsset,
  settingsExceptions: ReadonlyArray<string>,
  shapeExceptions: ReadonlyArray<string>,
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
        settingsExceptions,
        shapeExceptions,
      }),
    [input, shape.shape?.gender, settingsExceptions, shapeExceptions],
  )
  return { planned, input }
}

/**
 * Which dials of the shape go to Genesis 9 dials and which stay in the morph.
 * A dial with a counterpart can be kept in the morph for this shape, or for
 * every shape (Settings → Daz scripts).
 */
export function TransferDials({
  planned,
  input,
  onKeep,
  onAlways,
}: {
  planned: Array<PlannedDial> | null
  input: TransferDialsInput | null
  /** Keep a dial in the morph for this shape, or not. */
  onKeep: (name: string, keep: boolean) => void
  /** Keep it for every shape. */
  onAlways: (name: string) => void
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
  const reset = matched.filter((d) => d.plan !== 'keep')
  const kept = planned.filter((d) => !d.target)
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm">
          {planned.length} dial{planned.length === 1 ? '' : 's'} set on the shape:{' '}
          {reset.length} go{reset.length === 1 ? 'es' : ''} to Genesis 9 dials,{' '}
          {planned.length - reset.length} stay{planned.length - reset.length === 1 ? 's' : ''} in
          the morph
        </p>
        {planned.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setOpen(!open)}>
            {open ? 'Hide dials' : 'Show dials'}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        A dial Genesis 9 has too is set to 0 for the transfer and set on Genesis 9 afterwards, so it
        stays a dial there. Everything else becomes part of the morph, exactly as it looks.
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
                  <th className="px-3 py-2 font-medium">Keep in the morph</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {matched.map((dial) => (
                  <DialRow key={dial.name} dial={dial} onKeep={onKeep} onAlways={onAlways} />
                ))}
              </tbody>
            </table>
          )}
          {kept.length > 0 && (
            <p className="text-xs text-muted-foreground">
              No Genesis 9 dial, so in the morph: {kept.map((d) => d.label).join(', ')}.
            </p>
          )}
        </>
      )}
    </section>
  )
}

function DialRow({
  dial,
  onKeep,
  onAlways,
}: {
  dial: PlannedDial
  onKeep: (name: string, keep: boolean) => void
  onAlways: (name: string) => void
}) {
  const { target } = dial
  if (!target) return null
  const kept = dial.plan === 'keep'
  return (
    <tr className={kept ? 'text-muted-foreground' : undefined}>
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
        {dial.keptBy === 'settings' ? (
          <span className="text-xs">Always, set in Settings</span>
        ) : (
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={kept}
                aria-label={`Keep ${dial.label} in the morph`}
                onChange={(e) => onKeep(dial.name, e.target.checked)}
              />
              This shape
            </label>
            <Button
              variant="ghost"
              size="sm"
              title={`Keep ${dial.label} in the morph for every shape`}
              onClick={() => onAlways(dial.name)}
            >
              Always
            </Button>
          </div>
        )}
      </td>
    </tr>
  )
}
