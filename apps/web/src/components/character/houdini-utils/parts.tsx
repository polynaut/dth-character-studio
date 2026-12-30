/**
 * The Houdini utils drawer's presentational parts — the node picker, the
 * transfer report and the revert offer. The General tab is `general-tab.tsx`.
 *
 * Every one of these takes props and holds no drawer state, which is why they
 * split cleanly out of `houdini-utils-panel.tsx`: the panel owns the runs and
 * the selection, these only render what a run produced.
 */
import type { ReactNode } from 'react'
import { Loader2, Undo2 } from 'lucide-react'

import { Button, Checkbox, EmptyState, Notice, StatusIndicator } from '@dth/ui'
import type {
  MaterialNodeInfo,
  MaterialScanProject,
  MaterialUtilReport,
  NodeKind,
} from '#/lib/rom/api.ts'
import { mergeTouchCount, surfaceLabel } from '#/lib/rom/houdini-material-merge.ts'
import type { SurfaceMergePlan } from '#/lib/rom/houdini-material-merge.ts'
import houdiniLogo from '#/assets/houdini-logo.svg'

import { fileName, nodeKey, nodeLabel, sectionLabel } from './shared.ts'
import type { RestoreProps, ScanState } from './shared.ts'

/**
 * The revert offer, and the only place a backup is ever mentioned.
 *
 * Every real run takes one rolling backup before it saves. Saying so on each
 * successful run — which is what this drawer used to do, four times over —
 * teaches the eye to skip the line, so the backup stays silent until it is
 * worth something: an entry that FAILED, on a file the run had already started
 * writing. Anything that failed earlier carries no `backupPath` and gets no
 * offer, because there is nothing it could undo.
 */
export function RestoreOffer({
  hipPath,
  backupPath,
  restore,
}: {
  hipPath: string
  /** '' = nothing was written for this file, so nothing to put back. */
  backupPath: string
  restore: RestoreProps
}) {
  if (!backupPath) return null
  if (restore.done.has(hipPath)) {
    return <p className="mt-1 text-muted-foreground">Restored to the state before this run.</p>
  }
  return (
    <div className="mt-1.5">
      <Button
        variant="outline"
        size="sm"
        disabled={restore.busy !== ''}
        title={`Put ${fileName(hipPath)} back the way it was before this run. Close it in Houdini first — an open copy would save over the restore.`}
        onClick={() => restore.onRestore(hipPath, backupPath)}
      >
        {restore.busy === hipPath ? <Loader2 className="animate-spin" /> : <Undo2 />} Undo this
        run
      </Button>
    </div>
  )
}

/**
 * What the merge will do to each target's own material slots, before running.
 *
 * The transfer's one genuinely surprising act: installing a `Skin` that merges
 * fifteen Daz surfaces removes the fifteen slots at the target that claim those
 * same surfaces, because a surface can belong to only one slot. Correct — and
 * previously invisible until the report, which is how it read as data loss.
 *
 * Silent when nothing is affected: a preview that says "0 slots replaced" on
 * every run trains the user to skip the one time it doesn't.
 */
export function MergePreview({
  entries,
  labelFor,
}: {
  entries: ReadonlyArray<{ hipPath: string; nodePath: string; plan: SurfaceMergePlan }>
  labelFor: (hipPath: string, nodePath: string) => string
}) {
  const affected = entries.filter(
    (entry) => mergeTouchCount(entry.plan) > 0 || entry.plan.unclaimed.length > 0,
  )
  if (affected.length === 0) return null
  return (
    <div className="rounded-md border p-3 text-xs">
      <p className="mb-1 text-sm font-medium">What this replaces at each target</p>
      <p className="mb-2 text-muted-foreground">
        A Daz surface belongs to exactly one material slot, so installing these materials takes
        back the surfaces they claim. Every other slot is left alone.
      </p>
      <ul className="space-y-1.5">
        {affected.map((entry) => (
          <li key={nodeKey(entry.hipPath, entry.nodePath)}>
            <p className="truncate">
              <strong>{labelFor(entry.hipPath, entry.nodePath)}</strong> —{' '}
              <code>{fileName(entry.hipPath)}</code>
            </p>
            {entry.plan.evicted.length > 0 && (
              <p className="text-muted-foreground">
                {entry.plan.evicted.length} slot{entry.plan.evicted.length === 1 ? '' : 's'}{' '}
                replaced: {entry.plan.evicted.join(', ')}
              </p>
            )}
            {entry.plan.trimmed.length > 0 && (
              <p className="text-muted-foreground">
                {entry.plan.trimmed.length} slot{entry.plan.trimmed.length === 1 ? '' : 's'} keep
                their remaining surfaces: {entry.plan.trimmed.join(', ')}
              </p>
            )}
            {entry.plan.unclaimed.length > 0 && (
              <StatusIndicator tone="warning" size="sm" className="flex">
                {entry.plan.unclaimed.length} surface
                  {entry.plan.unclaimed.length === 1 ? '' : 's'} the copied materials claim exist
                  on no slot here: {entry.plan.unclaimed.map(surfaceLabel).join(', ')}.{' '}
                  {entry.plan.evicted.length === 0 && entry.plan.trimmed.length === 0
                    ? 'Nothing at all matched — check both nodes are the same figure.'
                    : 'Normal if the source wears something this character does not.'}
              </StatusIndicator>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The project → material-node list both sides share. */
export function NodePicker({
  scan,
  kind,
  mode,
  selected,
  onToggle,
  disabledKey,
  empty,
}: {
  scan: ScanState
  /** Only this kind's nodes are listed — one scan carries both. */
  kind: NodeKind
  mode: 'single' | 'multi'
  selected: ReadonlySet<string>
  onToggle: (hipPath: string, nodePath: string) => void
  /** A node that cannot be picked here (the chosen source, in the target list). */
  disabledKey?: string
  empty?: string
}) {
  if (scan.loading) {
    return (
      <EmptyState busy size="sm">
        Opening the project in Houdini — this takes a moment per file.
      </EmptyState>
    )
  }
  if (scan.error) {
    return (
      <Notice tone="error" size="sm">
        {scan.error}
      </Notice>
    )
  }
  if (scan.projects.length === 0) {
    return (
      <EmptyState size="sm">
        {empty ?? 'No Houdini projects to scan.'}
      </EmptyState>
    )
  }
  return (
    <div className="space-y-3">
      {scan.projects.map((project) => (
        <ProjectCard key={project.hipPath} project={project}>
          {!project.ok ? (
            <StatusIndicator tone="error" size="sm" className="flex">{project.error}</StatusIndicator>
          ) : project.nodes.filter((n) => n.nodeType === kind).length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No DazToHue {kind} nodes in this project.
            </p>
          ) : (
            <ul>
              {project.nodes
                .filter((n) => n.nodeType === kind)
                .map((node) => {
                  const key = nodeKey(project.hipPath, node.path)
                  return (
                    <li key={key}>
                      <MaterialNodeRow
                        node={node}
                        mode={mode}
                        checked={selected.has(key)}
                        disabled={disabledKey === key}
                        onToggle={() => onToggle(project.hipPath, node.path)}
                      />
                    </li>
                  )
                })}
            </ul>
          )}
        </ProjectCard>
      ))}
    </div>
  )
}

/**
 * A scanned Houdini project, wearing the linked-project card look: the
 * `houdini-card` tint/border, the orange left accent bar and the Houdini mark —
 * the same anatomy as the card this drawer was opened from, so a project reads
 * as the same kind of thing here as on the character page.
 *
 * The card is the PROJECT; its material nodes are plain rows inside it. Making
 * each node a card too would have two nested card frames competing for the same
 * "this is one thing" signal, and the node is not a file — it lives in this one.
 */
export function ProjectCard({
  project,
  children,
}: {
  project: MaterialScanProject
  children: ReactNode
}) {
  return (
    <div className="relative w-full">
      <div className="houdini-card relative rounded-lg border p-3 pl-4">
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-well">
            <img src={houdiniLogo} alt="" aria-hidden className="size-5 object-contain" />
          </span>
          <p className="min-w-0 flex-1 truncate text-base font-medium" title={project.hipPath}>
            {fileName(project.hipPath)}
          </p>
        </div>
        <div className="mt-2">{children}</div>
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-0 w-1.5 rounded-l-lg bg-houdini-orange"
      />
    </div>
  )
}

/**
 * One material node inside a project card — a plain row, not a card of its own.
 *
 * The whole row is the control (a `<label>` wrapping the input), so clicking
 * anywhere on it selects. Selection reads as an orange tint rather than a ring:
 * inside a card that already has an orange border, another border would just
 * add noise. The heading is the network-box title when the node has one, since
 * that is the name the user gave this network.
 */
export function MaterialNodeRow({
  node,
  mode,
  checked,
  disabled,
  onToggle,
}: {
  node: MaterialNodeInfo
  /** Multi = a target (checkbox); single = the one source (radio). */
  mode: 'single' | 'multi'
  checked: boolean
  /** Already chosen as the source — shown but refused, so the reason is visible
   *  rather than the row silently vanishing from the target list. */
  disabled: boolean
  onToggle: () => void
}) {
  const { primary, secondary } = nodeLabel(node)
  return (
    <label
      className={`flex items-start gap-3 rounded-md px-2 py-2 ${
        disabled
          ? 'cursor-not-allowed opacity-50'
          : `cursor-pointer ${checked ? 'bg-houdini-orange/20' : 'hover:bg-houdini-orange/10'}`
      }`}
    >
      <Checkbox
        type={mode === 'multi' ? 'checkbox' : 'radio'}
        name={mode === 'single' ? 'material-source' : undefined}
        tone="houdini"
        className="mt-1"
        aria-label={primary}
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {primary}
          {secondary && (
            <span className="ml-1.5 text-xs font-normal text-muted-foreground/70">{secondary}</span>
          )}
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground" title={node.path}>
          {/* Every folder kind reports itself the same way — section counts
              straight off the scan; only the material node has a bespoke line. */}
          {node.nodeType !== 'material'
            ? node.sectionCounts.map((s) => `${s.label} ${s.count}`).join(' · ')
            : `${node.materials} material${node.materials === 1 ? '' : 's'} · ${node.uvChannels} UV channel${
                node.uvChannels === 1 ? '' : 's'
              } · ${node.bakers} baker${node.bakers === 1 ? '' : 's'} · ${node.layers} layer${
                node.layers === 1 ? '' : 's'
              }`}
          {disabled && ' — chosen as the source'}
        </span>
      </span>
    </label>
  )
}

/** What a run (or dry run) did, per target. */
export function TransferReport({
  report,
  labelFor,
  restore,
}: {
  report: MaterialUtilReport
  /** Network-box name for a node — falls back to the node path when unscanned. */
  labelFor: (hipPath: string, nodePath: string) => string
  restore: RestoreProps
}) {
  // A failed SAVE marks every target node in that file, and they all share the
  // one rolling backup — so the revert is offered once per FILE, not once per
  // node, or a three-node project would grow three buttons that do the same
  // thing. Keyed on the first failing entry for each path.
  const offerAt = new Map<string, number>()
  report.targets.forEach((target, index) => {
    if (!target.ok && target.backupPath && !offerAt.has(target.hipPath)) {
      offerAt.set(target.hipPath, index)
    }
  })
  return (
    <div className="rounded-md border p-3">
      <p className="mb-2 text-sm font-medium">
        {report.dryRun ? 'Dry run — nothing was written' : 'Transfer complete'}
      </p>
      {report.useLibVar && (
        <p className="mb-2 text-xs text-muted-foreground">
          {report.rewrittenPaths} texture path{report.rewrittenPaths === 1 ? '' : 's'} pointed at{' '}
          <code>$DAZ3D_LIB</code>.
        </p>
      )}
      {report.foreignPaths.length > 0 && (
        <StatusIndicator tone="warning" size="sm" className="flex mb-2">
          {report.foreignPaths.length} texture
            {report.foreignPaths.length === 1 ? '' : 's'} live outside your Daz library and stay
            absolute — the copy is only as movable as those paths:{' '}
            {report.foreignPaths.slice(0, 3).join(', ')}
            {report.foreignPaths.length > 3 ? ` (+${report.foreignPaths.length - 3} more)` : ''}
        </StatusIndicator>
      )}
      <ul className="space-y-2 text-xs">
        {report.targets.map((target, index) => (
          <li key={`${target.hipPath}|${target.nodePath}`}>
            <p className="truncate" title={`${target.hipPath} — ${target.nodePath}`}>
              <strong>{labelFor(target.hipPath, target.nodePath)}</strong> —{' '}
              <code>{fileName(target.hipPath)}</code>
            </p>
            {target.ok ? (
              <>
                <p className="text-muted-foreground">
                  {target.sections
                    .map((s) => `${sectionLabel(s.key)} ${s.before} → ${s.after}`)
                    .join(' · ')}
                </p>
                {/* Named, not just counted: a slot that vanished without being
                    named reads as data loss even when it was the correct
                    thing to do. */}
                {target.sections
                  .filter((s) => s.evicted.length > 0 || s.trimmed.length > 0)
                  .map((s) => (
                    <p key={s.key} className="text-muted-foreground">
                      {s.evicted.length > 0 &&
                        `Replaced ${s.evicted.length} slot${s.evicted.length === 1 ? '' : 's'} whose surfaces moved into the copied materials: ${s.evicted.join(', ')}. `}
                      {s.trimmed.length > 0 &&
                        `Kept ${s.trimmed.join(', ')} with the surfaces nothing else claims.`}
                    </p>
                  ))}
              </>
            ) : (
              <>
                <StatusIndicator tone="error" size="sm" className="flex">{target.error}</StatusIndicator>
                {offerAt.get(target.hipPath) === index && (
                  <RestoreOffer
                    hipPath={target.hipPath}
                    backupPath={target.backupPath}
                    restore={restore}
                  />
                )}
              </>
            )}
            {target.unclaimedSurfaces.length > 0 && (
              <StatusIndicator tone="warning" size="sm" className="flex">
                {target.unclaimedSurfaces.length} surface
                  {target.unclaimedSurfaces.length === 1 ? '' : 's'} the copied materials claim
                  exist on no slot here:{' '}
                  {target.unclaimedSurfaces.map(surfaceLabel).join(', ')} — normal if the source
                  wears something this character does not, but a whole set means the two nodes
                  describe different figures.
              </StatusIndicator>
            )}
            {target.missingMaterials.length > 0 && (
              <StatusIndicator tone="warning" size="sm" className="flex">
                Set up first: this node still has no material named{' '}
                  {target.missingMaterials.map((m) => `"${m}"`).join(', ')} — add a matching slot
                  in the Materials tab (or include Material slots above), or those bakers produce
                  no texture.
              </StatusIndicator>
            )}
            {target.missingUvSources.length > 0 && (
              <StatusIndicator tone="warning" size="sm" className="flex">
                Set up first: these bakers read {target.missingUvSources.join(', ')}, which only
                  a UV channel produces — tick UV channels, or build the same channel at the
                  target.
              </StatusIndicator>
            )}
            {target.missingGroups.length > 0 && (
              <StatusIndicator tone="warning" size="sm" className="flex">
                Groups not found on the target geometry: {target.missingGroups.join(', ')}
              </StatusIndicator>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
