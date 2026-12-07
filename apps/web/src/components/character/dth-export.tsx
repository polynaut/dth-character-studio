import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Ban } from 'lucide-react'

import { Button, useRefetchOnFocus } from '@dth/ui'
import { exportRunController } from '#/lib/rom/export-run/controller.ts'

import type { ExportPipelineView } from '#/components/character/export-pipeline-panel.tsx'
import type { Character } from '@dth/rom'

import {
  DthLogo,
  ExportProgressButton,
  HoudiniProgressButton,
  NO_UNREAL_PROJECTS,
  UnrealProgressButton,
  dismissFinishToasts,
} from './dth-export/progress.tsx'
import { WaitForDazCloseModal } from './dth-export/rows.tsx'
import { DthExportPanel } from './dth-export/panel.tsx'

/**
 * The header's **DTH Export** button + its scene-picker panel: choose which
 * linked Daz scenes to run through the DTH Exporter Plugin, then hand them off
 * as a job file and start Daz Studio (api/execute.ts +
 * docs/exporter-plugin-job-file.md).
 *
 * The picker is a **side panel** (`SidePanel`, the app’s drawer — same shell as
 * the Houdini project utils), not the centered modal it used to be: the run has
 * three stacked legs (Daz scenes, Houdini projects, Unreal projects), and at
 * `max-w-xl`/`85vh` the third one lived below the fold behind a scroll. The
 * drawer gives the lists their full height, with Start pinned to its bottom
 * edge so the action never scrolls away.
 *
 * The panel lists every linked scene as a simplified Daz scene card (accent
 * bar + selected styling like the editor's scene cards) with a checkbox; the
 * AFFECTED scenes — changed `.duf` or definition since their last handoff —
 * come pre-checked. Each row's wand solos it (check only this one). Confirm
 * needs at least one checked scene.
 *
 * Disabled while the draft is dirty (the export runs the GENERATED scripts on
 * disk, which lag unsaved edits), without an export directory (the runs exist
 * to deliver exports), or without a configured Daz library. Inside the panel,
 * Start is additionally gated on the Runner plugin's install state (the export
 * runs THROUGH the Runner): missing or older-than-bundled blocks with a notice
 * deep-linking to Settings → General (`fetchExportRunnerGate`).
 *
 * While a job file is WAITING for Daz (written but not yet renamed — the
 * Runner renames it `running_…` when it starts, so "the un-renamed file
 * exists" is "pending") the button turns into **Abort**: clicking deletes the
 * job file (and rolls the aborted scenes' handoff stamps back). Once the
 * Runner renames it, the button becomes a live **Working** state — the
 * Runner owns the file's `progress` + per-job statuses, the studio just polls
 * the file (api/execute.ts). At 100% the studio deletes the file and toasts
 * the outcome (including per-scene failures); a run whose Daz exited early
 * toasts a failure instead. The working button IS the interrupt ({@link
 * WorkingButton}, both legs): hovering swaps its spinner for a stop mark and
 * a click drops the studio's interrupt flag, which the generated Daz scripts,
 * the DTH runtime and 456.py all poll, so the run stops at its next safe
 * point and is reported as interrupted. Status refreshes on window focus and
 * polls lightly while pending/running.
 *
 * History: both legs used to hide a modifier-revealed escape hatch here —
 * **Ctrl** turned the Daz button into **Abort** (delete the claimed job file)
 * and the Houdini button into **Stop watching** (drop the watch + the project
 * queue). Both stopped the STUDIO, never the run, because stopping the run was
 * impossible; both are gone now that it isn't. Clearing a job file nothing will
 * ever finish stays available where housekeeping belongs — Settings → App Data.
 *
 * The run itself — the watch, the Houdini queue, the Unreal send, the finish
 * report — is NOT here any more: it lives in the run controller
 * (`lib/rom/export-run/controller.ts`), which this component renders from and
 * which the MCP tools drive too. So a run keeps going when this page is left,
 * and one started by an agent shows up here like any other.
 */

export function DthExportAction({
  projectId,
  character,
  saving,
  dirty,
  dazLibraryConfigured,
  unrealProjects = NO_UNREAL_PROJECTS,
  onPipeline,
  onRunStarted,
}: {
  projectId: string
  character: Character
  saving: boolean
  dirty: boolean
  /** “My DAZ 3D Library” is set — where the job file and scripts live. */
  dazLibraryConfigured: boolean
  /** The PROJECT's linked `.uproject`s (per-project, not per-character) — the
   *  panel's third leg. Empty = no Unreal section at all. */
  unrealProjects?: ReadonlyArray<string>
  /** The run's live pipeline view (task cards + the tail-mode log), reported
   *  up so the header can render {@link ExportPipelinePanel} ABOVE the whole
   *  button cluster (this component only owns its own buttons). Null = no run. */
  onPipeline?: (view: ExportPipelineView | null) => void
  /** A handoff just went out — the page drops the PREVIOUS run's findings for
   *  the scenes it retires (the red banner + the red morph rows), which the
   *  handoff has already retired on disk. Which scenes those are is
   *  {@link scenesRetiredByRun}: the ones the run re-runs, and none at all for
   *  an export-only run, which rebuilds no ROM. */
  onRunStarted?: (scenePaths: ReadonlyArray<string>) => void
}) {
  const [open, setOpen] = useState(false)
  // One controller per character per window; it outlives this component while
  // a run of its own is in flight.
  const run = useMemo(
    () => exportRunController(projectId, character.id, character.name),
    // The name only labels a report raised with no page on screen; a rename
    // gets the SAME controller back (the registry keys on project + id).
    [projectId, character.id, character.name],
  )
  const view = useSyncExternalStore(run.subscribe, run.getSnapshot)
  const { pending, progress, aborting, interrupting, houdini, unrealRun, pipeline } = view
  useEffect(() => run.attach(), [run])
  // Report the pipeline view up to the header (the panel spans the WHOLE
  // button cluster, which this component doesn't own).
  useEffect(() => {
    onPipeline?.(pipeline)
    // Re-arming on the callback would churn for inline lambdas.
    // eslint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [pipeline])
  useEffect(() => {
    if (!onRunStarted) return
    return run.onRunStarted(onRunStarted)
  }, [run, onRunStarted])
  // Which export sets each linked project writes — re-read on every edge of
  // `open`, not mount-only; the sweep-join is for the OPEN dialog only (the
  // reasons are on the controller's `readHipSets`).
  useEffect(
    () => run.readHipSets(open, character.houdiniProjects.length),
    // eslint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
    [open, run],
  )
  // The one status refresh runs on mount + window focus (tabbing back from
  // Daz); the controller polls on its own while a run is live.
  useRefetchOnFocus(
    () => {
      void run.refresh()
    },
    [run],
    { immediate: true },
  )
  // Navigating away removes the sticky finish reports — they belong to the
  // page whose run they describe (mount-only; the cleanup IS the point).
  useEffect(() => dismissFinishToasts, [])

  if (pending === true) {
    return (
      <Button
        variant="outline-destructive"
        onClick={() => void run.abort()}
        disabled={aborting}
        title="A job file is waiting for Daz Studio — Abort deletes it, nothing will run"
      >
        <Ban /> {aborting ? 'Aborting…' : 'Abort'}
      </Button>
    )
  }

  if (progress) {
    return (
      <ExportProgressButton
        progress={progress}
        // Either half is enough: this window's click (immediate) or the run's
        // own recorded flag (survives a reload, and covers a run interrupted
        // from the window that started it).
        interrupting={interrupting || progress.interrupted === true}
        onInterrupt={() => void run.interrupt()}
      />
    )
  }

  if (houdini) {
    return (
      <HoudiniProgressButton
        houdini={houdini}
        // The Houdini leg's run state carries no interrupted flag of its own —
        // 456.py reports the stop only when it reaches a node boundary — so
        // this window's own interrupt is what the button goes by. A reloaded
        // window shows "Working" again, which is the truth it can see.
        interrupting={interrupting || view.interrupted}
        onInterrupt={() => void run.interrupt()}
      />
    )
  }

  // The Unreal leg: the export legs are done, the job is in the editor's
  // hands, and the run is NOT over — the report waits for the editor (#953).
  // The header button has to say so too: it used to fall through to the idle
  // "DTH Export" here the moment Houdini reported, right under a panel still
  // showing the import (reported 2026-08-25 — invisible before #953 only
  // because the run had already declared itself finished at the file write).
  // A `finished` state is the run over and the panel gone — idle is correct.
  if (unrealRun && unrealRun.state !== 'finished') {
    return (
      <UnrealProgressButton
        importing={unrealRun.state === 'running'}
        // The panel's status line IS this leg's newest word (the queue line,
        // the editor-launch outcome, the import) — the button's tooltip says
        // the same thing rather than a second wording of it.
        status={pipeline?.status || 'Unreal; waiting for the editor to pick the job up'}
        since={view.unrealSince > 0 ? view.unrealSince : undefined}
      />
    )
  }

  const sceneLinked = Boolean(character.scenePath)
  const exportDirSet = character.exportPath.trim() !== ''
  const disabled = saving || dirty || !sceneLinked || !dazLibraryConfigured || !exportDirSet
  const blockedHint = !dazLibraryConfigured
    ? 'Set “My DAZ 3D Library” in Settings first'
    : !sceneLinked
      ? 'Link a primary Daz scene first'
      : !exportDirSet
        ? 'This character has no export directory (it has no folder of its own) — move it into a folder first'
        : dirty
          ? 'Save first — the export runs the generated scripts on disk'
          : undefined

  return (
    <>
      <Button
        variant="outline"
        className="px-3"
        onClick={() => setOpen(true)}
        disabled={disabled}
        // Only the blocked states carry a tooltip (they explain WHY the button
        // is off); the enabled button speaks for itself — the panel's title
        // popup holds the long description.
        title={blockedHint}
      >
        <DthLogo /> DTH Export
      </Button>
      {open && (
        <DthExportPanel
          projectId={projectId}
          character={character}
          unrealProjects={unrealProjects}
          onClose={() => setOpen(false)}
          // The three ways a run starts — all armed in the controller, which
          // owns everything that follows.
          onExported={run.begin}
          onHoudiniQueue={run.beginHoudiniQueue}
          onUnrealOnly={run.beginUnrealOnly}
        />
      )}
      {view.dazClosing && (
        <WaitForDazCloseModal onDone={run.dazCloseSettled} onCancel={run.dazCloseCancelled} />
      )}
    </>
  )
}

/**
 * The handoff was written while Daz Studio was still SHUTTING DOWN (the
 * process lingers after close, its Runner never claims the batch, and a fresh
 * launch would die against the dying single instance). This modal watches the
 * process and, the moment it is really gone, starts Daz itself — then stays up
 * until the batch is actually CLAIMED and worked (a launch against a
 * not-fully-dead instance forwards into it and dies, so an unverified launch
 * used to strand the batch behind a "Daz Studio started" toast; now it simply
 * launches again). It stands down when the batch shows real work (a live Daz
 * claimed late — that run belongs to the export watch) and closes on its own
 * when the handoff is gone (aborted, or finished) — so it can never sit under
 * a "DTH Export finished" toast. Both retries are bounded: the relaunches are
 * spaced and capped (a Daz that keeps exiting is reported, not started once a
 * second — the launch command reports the SPAWN, never that the process
 * lived), and a failed launch is retried every second and named in the modal
 * after repeated failures. Closing the modal only stops the watch: the batch
 * stays queued (the header button still aborts it).
 */
