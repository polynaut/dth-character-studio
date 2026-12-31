import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

import {
  Button,
  Checkbox,
  Field,
  Notice,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusIndicator,
} from '@dth/ui'
import { ScenePreview } from '#/components/scene-preview.tsx'
import { useTransferDazOpen } from '#/components/use-transfer-daz-open.ts'
import { applyShape } from '#/lib/rom/api.ts'
import { GENITALIA_GRAFT, appliedDials } from '#/lib/rom/apply-shape.ts'
import { transferName } from '#/lib/rom/shape-transfer.ts'

import type { Gender } from '@dth/rom'
import type { AppliedDial, ApplyResult } from '#/lib/rom/apply-shape.ts'
import type { ShapeTransfer } from '#/lib/rom/shape-transfer.ts'
import type { DazAsset } from '#/lib/rom/storage.ts'

type Phase =
  | { name: 'form' }
  | { name: 'running' }
  | { name: 'done'; result: ApplyResult }
  | { name: 'failed'; error: string }

const percent = (value: number) => `${Math.round(value * 100)} %`
const sceneName = (path: string) =>
  path.slice(path.replaceAll('\\', '/').lastIndexOf('/') + 1).replace(/\.duf$/i, '')

/**
 * Put a transferred shape on one of the character's Genesis 9 scenes, or, with
 * no scenes, on a fresh Genesis 9 in a new one: pick the scene, see which value
 * goes where, start Daz Studio. The scene stays open there, unsaved.
 */
export function ApplyShapeStep({
  projectId,
  shape,
  transfer,
  scenes,
  addGraft,
  onAddGraft,
  onRunning,
  onClose,
}: {
  projectId: string
  shape: DazAsset & Required<Pick<DazAsset, 'shape'>>
  transfer: Omit<ShapeTransfer, 'at'>
  /** The character's scenes, the primary first; none for a new scene with a
   *  fresh Genesis 9. */
  scenes: Array<string>
  /** A fresh Genesis 9 only: fit the shape's genital geograft too. */
  addGraft: boolean
  onAddGraft: (add: boolean) => void
  /** A run started or ended; the dialog around this must stay up meanwhile. */
  onRunning: (running: boolean) => void
  onClose: () => void
}) {
  // '' is the new scene.
  const [scene, setScene] = useState(scenes[0] ?? '')
  const target = scene ? sceneName(scene) : 'a new Genesis 9'
  const [phase, setPhase] = useState<Phase>({ name: 'form' })
  const dazOpen = useTransferDazOpen(phase.name === 'form')
  const stop = useRef<AbortController | null>(null)
  useEffect(() => () => stop.current?.abort(), [])
  const dials = appliedDials(transfer, shape.shape.gender)

  async function start() {
    const controller = new AbortController()
    stop.current = controller
    setPhase({ name: 'running' })
    onRunning(true)
    try {
      const result = await applyShape({
        data: {
          projectId,
          assetId: shape.id,
          transfer: transferName(transfer),
          scenePath: scene,
          addGraft: !scene && addGraft,
        },
        signal: controller.signal,
      })
      setPhase(
        result.stage === 'done' ? { name: 'done', result } : { name: 'failed', error: result.error },
      )
    } catch (e) {
      if (controller.signal.aborted) return
      setPhase({ name: 'failed', error: e instanceof Error ? e.message : String(e) })
    }
    onRunning(false)
  }

  if (phase.name === 'running')
    return (
      <>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {scene
            ? `Daz Studio is opening ${target} and applying the shape…`
            : 'Daz Studio is loading a fresh Genesis 9 and applying the shape…'}
        </p>
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Stop waiting
          </Button>
        </div>
      </>
    )

  if (phase.name === 'failed')
    return (
      <>
        <Notice tone="error" title="The shape was not applied">
          {phase.error}
        </Notice>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => setPhase({ name: 'form' })}>Try again</Button>
        </div>
      </>
    )

  if (phase.name === 'done')
    return (
      <>
        <StatusIndicator tone="success" className="flex">
          {transferName(transfer)} is on {target}
        </StatusIndicator>
        {phase.result.graft && (
          <StatusIndicator tone="success" className="flex">
            {GENITALIA_GRAFT[shape.shape.gender]} is fitted too ({phase.result.graft}).
          </StatusIndicator>
        )}
        {phase.result.graftProblem && (
          <StatusIndicator tone="warning" className="flex">
            {phase.result.graftProblem} The shape is on the figure without it.
          </StatusIndicator>
        )}
        <ApplyNotes result={phase.result} dials={dials} />
        <p className="text-sm text-muted-foreground">
          The scene is open in Daz Studio and <strong>not saved</strong>. Check the figure, then save
          the scene there{scene ? '' : ', for example as the scene of a new character'}.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => setPhase({ name: 'form' })}>
            {scene ? 'Another scene' : 'Once more'}
          </Button>
          <Button onClick={onClose}>Done</Button>
        </div>
      </>
    )

  return (
    <>
      <div className="flex flex-wrap items-start gap-4">
        {scene && <ScenePreview scenePath={scene} />}
        <div className="min-w-[20rem] flex-1 space-y-3">
          {scene ? (
            <Field label="Apply to scene" controlId="apply-shape-scene">
              <Select value={scene} onValueChange={setScene}>
                <SelectTrigger id="apply-shape-scene" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {scenes.map((path, i) => (
                    <SelectItem key={path} value={path}>
                      {sceneName(path)}
                      {i === 0 && ' (Primary)'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : (
            <>
              <p className="text-sm">
                Applied to a <strong>fresh Genesis 9</strong> in a new scene.
              </p>
              <GraftChoice gender={shape.shape.gender} checked={addGraft} onChange={onAddGraft} />
            </>
          )}
          <ValuesTable transfer={transfer} dials={dials} genesis={shape.shape.genesis} />
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        {scene
          ? 'The scene opens in Daz Studio and stays unsaved, so you can check it first.'
          : 'Daz Studio opens with it and leaves the scene unsaved, so you can check it first.'}
      </p>
      {dazOpen && (
        <StatusIndicator tone="warning" className="flex">
          Close Daz Studio to continue. {scene ? 'The scene opens' : 'It runs'} in a new one.
        </StatusIndicator>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
        <Button disabled={dazOpen} onClick={() => void start()}>
          Apply shape
        </Button>
      </div>
    </>
  )
}

/** "Add Golden Palace" / "Add Dicktator", by the shape's gender. */
export function GraftChoice({
  gender,
  checked,
  onChange,
}: {
  gender: Gender
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <Checkbox checked={checked} onChange={(e) => onChange(e.target.checked)} />
      Add {GENITALIA_GRAFT[gender]}
    </label>
  )
}

/** What each dial had on the shape, and what Genesis 9 gets. */
function ValuesTable({
  transfer,
  dials,
  genesis,
}: {
  transfer: Omit<ShapeTransfer, 'at'>
  dials: Array<AppliedDial>
  genesis: string
}) {
  const rows = [
    ...transfer.morphs.map((m) => ({ label: m.name, source: '–', target: percent(1), note: '' })),
    {
      label: 'Proportion Height',
      source: '–',
      target: percent(transfer.proportionHeight),
      note: '',
    },
    ...dials.map((d, i) => {
      const { target } = d
      const added = target && dials.slice(0, i).some((e) => e.target?.name === target.name)
      return {
        label: d.label,
        source: percent(d.source),
        // Two dials can go to the same one; the second adds to it.
        target: target && `${added ? '+ ' : ''}${percent(target.value)}`,
        note: target
          ? `${target.label ? ` → ${target.label}` : ''}${target.factor === 1 ? '' : ` × ${target.factor}`}`
          : '',
      }
    }),
  ]
  return (
    <table className="w-full overflow-hidden rounded-lg border text-sm">
      <thead>
        <tr className="border-b bg-muted/40 text-left text-xs tracking-wide text-muted-foreground uppercase">
          <th className="px-3 py-2 font-medium">Morph</th>
          <th className="px-3 py-2 text-right font-medium">{genesis}</th>
          <th className="px-3 py-2 text-right font-medium">G9</th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {rows.map((row, i) => (
          // oxlint-disable-next-line react/no-array-index-key -- a fixed list; labels can repeat
          <tr key={i} className={row.target ? undefined : 'text-muted-foreground'}>
            <th className="px-3 py-1.5 text-left font-normal">
              {row.label}
              <span className="text-muted-foreground">{row.note}</span>
            </th>
            <td className="px-3 py-1.5 text-right whitespace-nowrap tabular-nums">{row.source}</td>
            <td className="px-3 py-1.5 text-right whitespace-nowrap tabular-nums">
              {row.target ?? 'not transferred'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** What the user has to know before saving the scene. */
function ApplyNotes({ result, dials }: { result: ApplyResult; dials: Array<AppliedDial> }) {
  const missing = dials.filter((d) => d.target && result.missingDials.includes(d.target.name))
  return (
    <>
      {missing.length > 0 && (
        <StatusIndicator tone="warning" className="flex">
          Not set, the Genesis 9 in this scene has no such dial:{' '}
          {missing.map((d) => d.label).join(', ')}.
          {missing.some((d) => d.target?.name.startsWith('SS_')) &&
            ' It comes with “Shape Shift for Genesis 9”.'}
        </StatusIndicator>
      )}
      {result.otherShapes.length > 0 && (
        <StatusIndicator tone="warning" className="flex">
          The figure had other shapes already, and they add up with this one:{' '}
          {result.otherShapes.map((s) => `${s.label} ${percent(s.value)}`).join(', ')}.
        </StatusIndicator>
      )}
    </>
  )
}
