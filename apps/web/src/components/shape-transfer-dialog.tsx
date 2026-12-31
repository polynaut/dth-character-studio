import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'

import {
  Button,
  Field,
  Input,
  Modal,
  Notice,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusIndicator,
  Switch,
} from '@dth/ui'
import { ApplyShapeStep, GraftChoice } from '#/components/apply-shape-step.tsx'
import { MorphIndexProvider } from '#/components/rom/morph-index-provider.tsx'
import { ScenePreview } from '#/components/scene-preview.tsx'
import { TransferMorphList } from '#/components/transfer-morph-list.tsx'
import { useTransferDazOpen } from '#/components/use-transfer-daz-open.ts'
import {
  existingTransferMorphs,
  fetchMorphIndex,
  runShapeTransfer,
} from '#/lib/rom/api.ts'
import { morphNameProblem, transferMorphNames, transferName } from '#/lib/rom/shape-transfer.ts'
import { shapeLabel } from '#/lib/shape-scene.ts'

import type { MorphIndexEntry } from '#/lib/rom/api.ts'
import type { ShapeTransfer, TransferResult, TransferStage } from '#/lib/rom/shape-transfer.ts'
import type { DazAsset } from '#/lib/rom/storage.ts'

type Phase =
  | { name: 'form' }
  | { name: 'running'; stage: TransferStage }
  | { name: 'done'; result: TransferResult }
  | { name: 'failed'; error: string }
  /** Put an earlier transfer on a scene. */
  | { name: 'apply'; transfer: ShapeTransfer }

/** The name its morphs got last time, else the shape's own. */
function suggestedName(shape: DazAsset): string {
  const last = shape.transfers?.[0]
  return last ? transferName(last).replace(/ Body$/, '') : shape.name
}

/**
 * Transfer one of the project's shapes to Genesis 9: pick it, name the morph,
 * start Daz Studio, press Convert there. The dialog follows the run and says
 * what came out of it. From there, or for an earlier transfer, the morph goes
 * onto one of the character's scenes, or, opened from a shape with no scenes,
 * onto a fresh Genesis 9 in a new one.
 */
export function ShapeTransferDialog({
  projectId,
  shapes,
  settingsMorphs,
  scenes,
  onClose,
}: {
  projectId: string
  /** The shapes to choose from; at least one. */
  shapes: Array<DazAsset>
  /** The reset list from Settings, for every shape without one of its own. */
  settingsMorphs: Array<string>
  /** The character's scenes, the primary first; none for a fresh Genesis 9. */
  scenes: Array<string>
  onClose: () => void
}) {
  const fresh = scenes.length === 0
  const [shape, setShape] = useState(shapes[0])
  const [morphName, setMorphName] = useState(() => suggestedName(shapes[0]))
  const [headMorph, setHeadMorph] = useState(false)
  const [resetMorphs, setResetMorphs] = useState(shapes[0].resetMorphs ?? settingsMorphs)
  const [editing, setEditing] = useState(false)
  const [phase, setPhase] = useState<Phase>({ name: 'form' })
  const [applying, setApplying] = useState(false)
  // A fresh Genesis 9 only; asked here and again on the apply step.
  const [addGraft, setAddGraft] = useState(false)
  const stop = useRef<AbortController | null>(null)
  useEffect(() => () => stop.current?.abort(), [])

  const name = morphName.trim()
  const nameProblem = morphNameProblem(name)
  const inForm = phase.name === 'form'

  const dazOpen = useTransferDazOpen(inForm)

  // Keyed by what was asked, so an answer for an earlier name never shows.
  const [found, setFound] = useState<{ key: string; names: Array<string> }>({ key: '', names: [] })
  const key = `${name}|${headMorph}`
  const replaced = found.key === key ? found.names : []
  useEffect(() => {
    if (!inForm || nameProblem) return
    let current = true
    existingTransferMorphs(name, headMorph).then(
      (names) => current && setFound({ key: `${name}|${headMorph}`, names }),
      () => {},
    )
    return () => {
      current = false
    }
  }, [inForm, name, headMorph, nameProblem])

  function choose(id: string) {
    const next = shapes.find((s) => s.id === id)
    if (!next) return
    // Follow the shape's name until the user typed their own.
    if (morphName === suggestedName(shape)) setMorphName(suggestedName(next))
    setResetMorphs(next.resetMorphs ?? settingsMorphs)
    setShape(next)
  }

  async function start() {
    const controller = new AbortController()
    stop.current = controller
    setPhase({ name: 'running', stage: 'preparing' })
    try {
      const result = await runShapeTransfer({
        data: {
          projectId,
          assetId: shape.id,
          morphName: name,
          headMorph,
          resetMorphs: resetMorphs.filter((m) => m.trim() !== ''),
        },
        signal: controller.signal,
        onStage: (stage) => setPhase({ name: 'running', stage }),
      })
      setPhase(
        result.stage === 'done' ? { name: 'done', result } : { name: 'failed', error: result.error },
      )
    } catch (e) {
      if (controller.signal.aborted) return
      setPhase({ name: 'failed', error: e instanceof Error ? e.message : String(e) })
    }
  }

  const apply = (transfer: Omit<ShapeTransfer, 'at'>) =>
    shape.shape && (
      <ApplyShapeStep
        projectId={projectId}
        shape={{ ...shape, shape: shape.shape }}
        transfer={transfer}
        scenes={scenes}
        addGraft={addGraft}
        onAddGraft={setAddGraft}
        onRunning={setApplying}
        onClose={onClose}
      />
    )

  return (
    <Modal
      open
      onClose={onClose}
      title={phase.name === 'apply' ? 'Apply a transferred shape' : 'Transfer a shape to Genesis 9'}
      dismissible={phase.name !== 'running' && !applying}
      className="max-w-2xl"
    >
      {phase.name === 'form' && (
        <>
          <p className="text-sm text-muted-foreground">
            Turns the body of a Genesis 8 or 8.1 character into a Genesis 9 morph. Daz Studio opens
            with everything prepared, and you press <strong>Convert</strong> there once. The shape
            scene is not changed.
          </p>
          <div className="flex flex-wrap items-start gap-4">
            <ScenePreview scenePath={shape.scenePath} />
            <div className="min-w-[20rem] flex-1 space-y-3">
              <Field label="Shape" controlId="transfer-shape">
                <Select value={shape.id} onValueChange={choose}>
                  <SelectTrigger id="transfer-shape" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {shapes.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name} ({s.shape && shapeLabel(s.shape)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Morph name" error={nameProblem}>
                <Input
                  value={morphName}
                  aria-invalid={nameProblem !== ''}
                  onChange={(e) => setMorphName(e.target.value)}
                />
              </Field>
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>Create a head morph too</span>
                <Switch checked={headMorph} onCheckedChange={setHeadMorph} />
              </label>
              {!nameProblem && (
                <p className="text-xs text-muted-foreground">
                  Saved as {transferMorphNames(name, headMorph).join(' and ')}, on Genesis 9 under{' '}
                  <strong>{headMorph ? 'Full Body and Head' : 'Full Body'} › Shape Transfer</strong>.
                </p>
              )}
            </div>
          </div>
          {shape.transfers && shape.transfers.length > 0 && (
            <section className="space-y-2">
              <p className="text-sm">Already transferred</p>
              <ul className="divide-y rounded-lg border">
                {shape.transfers.map((transfer) => (
                  <li
                    key={transferName(transfer)}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                  >
                    <span className="min-w-0 truncate">
                      {transferName(transfer)}{' '}
                      <span className="text-muted-foreground">
                        {new Date(transfer.at).toLocaleDateString()}
                      </span>
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPhase({ name: 'apply', transfer })}
                    >
                      {fresh ? 'Apply to a new Genesis 9' : 'Apply to a scene'}
                    </Button>
                  </li>
                ))}
              </ul>
              {fresh && shape.shape && (
                <GraftChoice gender={shape.shape.gender} checked={addGraft} onChange={setAddGraft} />
              )}
            </section>
          )}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm">
                Reset before the transfer: {resetMorphs.length} morph
                {resetMorphs.length === 1 ? '' : 's'}
              </p>
              <Button variant="outline" size="sm" onClick={() => setEditing(!editing)}>
                {editing ? 'Hide list' : 'Edit list'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Genesis 9 has these dials itself. They are set to 0 for the transfer, and their values
              are remembered.
            </p>
            {editing && (
              <ResetMorphs
                genesis={shape.shape?.genesis ?? 'G8.1'}
                entries={resetMorphs}
                settingsMorphs={settingsMorphs}
                onChange={setResetMorphs}
              />
            )}
          </section>
          {replaced.length > 0 && (
            <StatusIndicator tone="warning" className="flex">
              {replaced.join(' and ')} already exist{replaced.length === 1 ? 's' : ''} and will be
              replaced.
            </StatusIndicator>
          )}
          {dazOpen && (
            <StatusIndicator tone="warning" className="flex">
              Close Daz Studio to continue. The transfer starts its own.
            </StatusIndicator>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={dazOpen || nameProblem !== ''} onClick={() => void start()}>
              Start Daz Studio
            </Button>
          </div>
        </>
      )}

      {phase.name === 'running' && (
        <>
          {phase.stage === 'waiting' ? (
            <Notice tone="info" title="Press Convert in Daz Studio">
              Leave the names and checkboxes in the dialog as they are.
            </Notice>
          ) : (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {phase.stage === 'saving'
                ? 'Saving the morph…'
                : 'Daz Studio is starting and preparing the shape…'}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            If you stop waiting, a morph Daz Studio still creates is not remembered here.
          </p>
          <div className="flex justify-end">
            <Button variant="outline" onClick={onClose}>
              Stop waiting
            </Button>
          </div>
        </>
      )}

      {phase.name === 'done' && (
        <>
          <StatusIndicator tone="success" className="flex">
            Transferred: {phase.result.morphs.map((m) => m.name).join(' and ')}
          </StatusIndicator>
          <TransferNotes result={phase.result} />
          <p className="text-sm text-muted-foreground">
            You can close Daz Studio without saving.{' '}
            {fresh
              ? 'Now you can put the shape on a fresh Genesis 9, or do that later from here.'
              : 'Now you can put the shape on one of this character’s scenes, or do that later from here.'}
          </p>
          {apply(phase.result)}
        </>
      )}

      {phase.name === 'apply' && apply(phase.transfer)}

      {phase.name === 'failed' && (
        <>
          <Notice tone="error" title="The shape was not transferred">
            {phase.error}
          </Notice>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
            <Button onClick={() => setPhase({ name: 'form' })}>Try again</Button>
          </div>
        </>
      )}
    </Modal>
  )
}

/** The reset list with suggestions from the shape's own generation. */
function ResetMorphs({
  genesis,
  entries,
  settingsMorphs,
  onChange,
}: {
  genesis: 'G8' | 'G8.1'
  entries: Array<string>
  settingsMorphs: Array<string>
  onChange: (entries: Array<string>) => void
}) {
  const [index, setIndex] = useState<Array<MorphIndexEntry>>([])
  useEffect(() => {
    let current = true
    void fetchMorphIndex(genesis).then((loaded) => current && setIndex(loaded))
    return () => {
      current = false
    }
  }, [genesis])
  return (
    <MorphIndexProvider morphIndex={index}>
      <TransferMorphList
        entries={entries}
        index={index}
        reset={{ label: 'Use the list from Settings', entries: settingsMorphs }}
        onChange={onChange}
      />
    </MorphIndexProvider>
  )
}

/** What the script changed on the figure before the conversion. */
function TransferNotes({ result }: { result: TransferResult }) {
  return (
    <>
      {(result.posed || result.poseDials.length > 0) && (
        <StatusIndicator tone="info" className="flex">
          The shape was posed. The pose was set to zero so that it is not part of the morph
          {result.poseDials.length > 0 && `, including ${result.poseDials.join(', ')}`}.
        </StatusIndicator>
      )}
      {result.drivenDials.length > 0 && (
        <StatusIndicator tone="warning" className="flex">
          Still set by another dial, so part of the morph: {result.drivenDials.join(', ')}.
        </StatusIndicator>
      )}
    </>
  )
}
