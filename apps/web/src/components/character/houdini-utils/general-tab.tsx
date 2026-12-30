/**
 * The Utils drawer's General tab: one checklist row per project check, and the
 * report of the last "Fix issues" run. What the rows say and which ones are
 * ticked comes from `lib/rom/houdini-checklist.ts`; the panel owns the run.
 */
import type { ReactNode } from 'react'
import { FolderOpen, Loader2, Minus, RefreshCw, X } from 'lucide-react'

import {
  Button,
  Checkbox,
  EmptyState,
  InfoPopup,
  Label,
  Notice,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusIndicator,
} from '@dth/ui'
import type { DimOwner, MaterialScanProject, MaterialUtilReport } from '#/lib/rom/api.ts'
import {
  DTH_FPS,
  formatDicktator,
  formatFps,
  formatFrameRange,
  isCsvParm,
  prefillParm,
} from '#/lib/rom/houdini-defaults.ts'
import { FIX_LABELS, rehomablePaths } from '#/lib/rom/houdini-checklist.ts'
import type { CheckKey, CheckedItem, FixRun, FixStepRun } from '#/lib/rom/houdini-checklist.ts'
import {
  countRehomable,
  groupTextureOwners,
  rewireProblems,
  unrehomedTextures,
} from '#/lib/rom/houdini-validate.ts'
import type { HoudiniWiringRoots } from '#/lib/rom/houdini-validate.ts'
import { pickDthPath } from '#/lib/desktop.ts'
import { displayPath, parentDir } from '#/lib/path.ts'

import { ProjectCard, RestoreOffer } from './parts.tsx'
import { fileName } from './shared.ts'
import type { RestoreProps, ScanState } from './shared.ts'

/** What the Network wiring step can be told, beyond being ticked. */
export interface RewireChoices {
  /** The scenes an import can be pointed at, primary first. */
  scenes: ReadonlyArray<string>
  /** '' = the primary scene. */
  scene: string
  onScene: (scene: string) => void
  /** An older export's `.dth` to translate shape names from, '' = none. */
  namesFrom: string
  onNamesFrom: (path: string) => void
}

/** One line per row: what the check is about. */
const CHECK_INFO: Record<CheckKey, string> = {
  refresh:
    'Runs DazToHue’s own Refresh Assets tool, for after you changed the DazToHue release. No check can tell whether a project needs it.',
  job: 'The folder Houdini anchors this project’s paths on. It should be the character folder.',
  fps: `A ROM is one pose per frame at ${DTH_FPS} fps. At another rate the poses land between frames.`,
  range: 'The playbar should cover exactly the frames of the exported Alembic.',
  dicktator: 'Node values the Dicktator controls need in Unreal. The PoseAsset CSV can’t carry them.',
  paths: 'Paths stored relative keep working when the project or your Daz library moves.',
  imports: 'The Daz export files the DazToHue import nodes load have to exist.',
  textures:
    'The images the material bakers read. DazToHue bakes without a missing one and still reports success.',
  network:
    'Fills the blank import and export parameters the studio knows. Values you set stay as they are.',
  csv: 'The generated CSV the PoseAsset node reads its poses from.',
  wiring: 'The networks should read this character’s Daz export and write to its export folder.',
}

export function GeneralTab({
  scan,
  items,
  charFolder,
  roots,
  run,
  busy,
  restore,
  rewire,
  textureOwners,
  onToggle,
  onRescan,
}: {
  scan: ScanState
  /** The rows of the drawer's one project. */
  items: ReadonlyArray<CheckedItem>
  charFolder: string
  roots: HoudiniWiringRoots
  /** The current or last Fix issues run. */
  run: FixRun | null
  busy: boolean
  restore: RestoreProps
  rewire: RewireChoices
  /** What the DIM manifests claim the unfindable missing textures for. Empty
   *  until (and unless) the lookup answers. */
  textureOwners: ReadonlyArray<DimOwner>
  onToggle: (key: CheckKey, checked: boolean) => void
  onRescan: () => void
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Label className="flex w-fit items-center gap-1 text-base font-semibold">
          Project checks
          <InfoPopup label="Project checks — more information">
            <div className="space-y-2">
              <p>
                What has to be true for a project to keep working when it, or your library, moves.
                Checks that fail are selected for you. <strong>Fix issues</strong> works through
                everything selected, from top to bottom.
              </p>
              <p>You can select a check that passes to run it again.</p>
              <p>
                <code>$JOB</code> is saved inside the project file, so an older project can still
                point somewhere else. The paths are anchored on it, so it is always fixed before
                them.
              </p>
              <p>
                A ROM is one pose per frame at {DTH_FPS} fps, so a scene left on Houdini&apos;s own
                24 lands every imported frame between two of its own. How changing it treats
                animation already in the scene is Houdini&apos;s behaviour, which the studio has not
                measured.
              </p>
            </div>
          </InfoPopup>
        </Label>
        <Button variant="ghost" size="sm" disabled={scan.loading || busy} onClick={onRescan}>
          <RefreshCw className={scan.loading ? 'animate-spin' : ''} /> Rescan
        </Button>
      </div>

      {scan.loading ? (
        <EmptyState busy size="sm">
          Opening the project in Houdini — this takes a moment per file.
        </EmptyState>
      ) : scan.error ? (
        <Notice tone="error" size="sm">
          {scan.error}
        </Notice>
      ) : scan.projects.length === 0 ? (
        // The drawer always HAS a project, so "none linked" would be false.
        <EmptyState size="sm">The scan returned nothing for this project — try Rescan.</EmptyState>
      ) : (
        scan.projects.slice(0, 1).map((project) => (
          <ProjectCard key={project.hipPath} project={project}>
            {!project.ok ? (
              <StatusIndicator tone="error" size="sm" className="flex">
                {project.error}
              </StatusIndicator>
            ) : (
              <ul className="space-y-2.5">
                {items.map((item) => (
                  <CheckRow
                    key={item.key}
                    item={item}
                    busy={busy}
                    onToggle={(checked) => onToggle(item.key, checked)}
                  >
                    <CheckDetail
                      item={item}
                      project={project}
                      charFolder={charFolder}
                      roots={roots}
                      owners={textureOwners}
                    />
                    {item.key === 'wiring' && item.checked && (
                      <RewireOptions choices={rewire} hipPath={project.hipPath} busy={busy} />
                    )}
                  </CheckRow>
                ))}
              </ul>
            )}
          </ProjectCard>
        ))
      )}

      {run && <FixRunReport run={run} restore={restore} />}
    </div>
  )
}

/** One check: a checkbox, its name, the verdict on the right, detail beneath. */
function CheckRow({
  item,
  busy,
  onToggle,
  children,
}: {
  item: CheckedItem
  busy: boolean
  onToggle: (checked: boolean) => void
  children: ReactNode
}) {
  const disabled = busy || item.blocked !== ''
  return (
    <li className="text-xs">
      <label
        className={`flex items-center gap-2 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}
        title={item.blocked || undefined}
      >
        <Checkbox
          tone="houdini"
          aria-label={item.label}
          checked={item.checked}
          disabled={disabled}
          onChange={(e) => onToggle(e.target.checked)}
        />
        <span className="font-medium">{item.label}</span>
        <StatusIndicator
          tone={item.status === 'issue' ? 'warning' : item.status === 'ok' ? 'success' : 'neutral'}
          size="sm"
          className="ml-auto shrink-0"
        >
          {item.verdict}
        </StatusIndicator>
      </label>
      <div className="mt-0.5 space-y-0.5 pl-6 text-muted-foreground">
        <p>{CHECK_INFO[item.key]}</p>
        {children}
        {/* On screen where it holds back a repair, a tooltip where it doesn't. */}
        {item.blocked !== '' && item.status !== 'ok' && <p>{item.blocked}</p>}
      </div>
    </li>
  )
}

/** A value inside a check row — one truncated line, the full value on hover. */
function PathLine({ label, value }: { label?: string; value: string }) {
  return (
    <p className="truncate" title={value}>
      {label ? `${label}: ` : ''}
      <code>{displayPath(value) || '—'}</code>
    </p>
  )
}

/** What a row found, and what fixing it does. */
function CheckDetail({
  item,
  project,
  charFolder,
  roots,
  owners,
}: {
  item: CheckedItem
  project: MaterialScanProject
  charFolder: string
  roots: HoudiniWiringRoots
  owners: ReadonlyArray<DimOwner>
}) {
  const { refs, prefill } = project
  switch (item.key) {
    case 'refresh':
      return null
    case 'paths':
      return <PathsDetail refs={refs} />
    case 'imports':
      return refs.broken.length > 0 ? (
        <p className="truncate" title={refs.broken.join(', ')}>
          {refs.broken.join(', ')} — rebuilt only when the export file is really there.
        </p>
      ) : null
    case 'textures':
      return refs.missingTextures.length > 0 ? <TexturesDetail refs={refs} owners={owners} /> : null
    case 'network': {
      const blank = prefill.fillable.filter((label) => !isCsvParm(label))
      const missing = prefill.missing.filter((label) => !isCsvParm(label))
      return (
        <>
          {blank.length > 0 && (
            <p className="truncate" title={blank.join(', ')}>
              The studio knows these: {blank.map(prefillParm).join(', ')}.
            </p>
          )}
          {missing.length > 0 && (
            <p>Your DazToHue version has no {missing.map(prefillParm).join(', ')}.</p>
          )}
        </>
      )
    }
    case 'wiring':
      // The card's own sentences, so the two can never disagree.
      return (
        <>
          {rewireProblems(project, charFolder, roots).map((problem) => (
            <p key={problem.code}>{problem.label}</p>
          ))}
        </>
      )
    default: {
      const row = item.row
      if (!row || row.status === 'unknown') return null
      return row.status === 'differs' ? (
        <>
          <PathLine label="now" value={row.current} />
          <PathLine label="studio expects" value={row.expected} />
        </>
      ) : (
        <PathLine value={row.current} />
      )
    }
  }
}

function PathsDetail({ refs }: { refs: MaterialScanProject['refs'] }) {
  const portable = refs.collapsible + refs.hipRelative.length
  const rehomable = rehomablePaths(refs).length
  return (
    <>
      {portable > 0 && (
        <p>
          {portable} path{portable === 1 ? '' : 's'} can be stored relative to <code>$HIP</code>,{' '}
          <code>$JOB</code> or <code>$DAZ3D_LIB</code>.
        </p>
      )}
      {rehomable > 0 && (
        <p>
          {rehomable} file{rehomable === 1 ? '' : 's'} under another library root exist
          {rehomable === 1 ? 's' : ''} in your Daz library, so {rehomable === 1 ? 'it' : 'they'} can
          be pointed at <code>$DAZ3D_LIB</code>.
        </p>
      )}
      {refs.foreign > 0 && (
        <p>
          {refs.foreign} live{refs.foreign === 1 ? 's' : ''} outside those roots and stay
          {refs.foreign === 1 ? 's' : ''} absolute.
        </p>
      )}
    </>
  )
}

/** The missing baker textures: which can be repointed, and which product the
 *  rest belong to when a DIM manifest lists them. */
function TexturesDetail({
  refs,
  owners,
}: {
  refs: MaterialScanProject['refs']
  owners: ReadonlyArray<DimOwner>
}) {
  const missing = refs.missingTextures
  const fixable = countRehomable(missing, refs.rehomable)
  const { named, unnamed } = groupTextureOwners(unrehomedTextures(missing, refs.rehomable), owners)
  return (
    <>
      <p className="truncate" title={missing.join(', ')}>
        {missing.slice(0, 3).join(', ')}
        {missing.length > 3 ? ` (+${missing.length - 3} more)` : ''}
      </p>
      {fixable > 0 && (
        <p>
          {fixable === missing.length
            ? `${fixable === 1 ? 'It exists' : 'All of them exist'} in your Daz library, so Fix issues repoints ${fixable === 1 ? 'it' : 'them'}.`
            : `${fixable} of them exist in your Daz library, so Fix issues repoints those.`}
        </p>
      )}
      {/* One line per product: the action is one install, not one per file. */}
      {named.map((group) => (
        <p key={`${group.productName}|${group.sku}`}>
          <code>{group.files.join(', ')}</code> belong{group.files.length === 1 ? 's' : ''} to{' '}
          <strong>{group.productName}</strong>
          {group.sku ? ` (SKU ${group.sku})` : ''} — install it via DAZ Install Manager.
        </p>
      ))}
      {unnamed.length > 0 && (
        <p>
          {named.length > 0
            ? `No DIM manifest lists the ${unnamed.length === 1 ? 'other one' : `other ${unnamed.length}`} — reinstall the product or restore the library.`
            : fixable > 0
              ? 'For the rest, reinstall the product or restore the library.'
              : 'Reinstall the product or restore the library.'}
        </p>
      )}
    </>
  )
}

/** The rewire's own choices, shown while its row is selected. */
function RewireOptions({
  choices,
  hipPath,
  busy,
}: {
  choices: RewireChoices
  hipPath: string
  busy: boolean
}) {
  const { scenes, scene, onScene, namesFrom, onNamesFrom } = choices
  return (
    <div className="mt-1 space-y-2 rounded-md border p-2">
      <p>
        This <strong>replaces</strong> values that are set, where they belong to another project. A
        dry run lists each one with its old and new value.
      </p>
      {scenes.length > 1 && (
        <div className="space-y-1">
          <Label className="text-xs">Daz scene to import</Label>
          <Select
            value={scene || scenes[0]}
            disabled={busy}
            onValueChange={(value) => onScene(value === scenes[0] ? '' : value)}
          >
            <SelectTrigger className="w-full" aria-label="Daz scene to import">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scenes.map((path) => (
                <SelectItem key={path} value={path}>
                  {fileName(path)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="space-y-1">
        <Label className="flex w-fit items-center gap-1 text-xs">
          Shape names from an older export (optional)
          <InfoPopup label="Shape names from an older export — more information">
            Older exports name shapes differently (<code>WorkerUniformOverall.Shape</code> where
            today&apos;s say <code>Overall_9751.Shape</code>), so a network built on one keeps lists
            that match nothing. An import that is rewired in this run brings its own old export.
            Pick one here only if you already repointed the imports by hand.
          </InfoPopup>
        </Label>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              void pickDthPath(
                'Select the .dth this project was built on',
                parentDir(namesFrom || hipPath),
              ).then((picked) => {
                if (picked) onNamesFrom(picked)
              })
            }
          >
            <FolderOpen /> Browse…
          </Button>
          {namesFrom && (
            <>
              <code className="min-w-0 truncate" title={namesFrom}>
                {displayPath(namesFrom)}
              </code>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                aria-label="Clear the older export"
                title="Clear the older export"
                onClick={() => onNamesFrom('')}
              >
                <X />
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** A Fix issues run: its steps in order, each with what it did. */
function FixRunReport({ run, restore }: { run: FixRun; restore: RestoreProps }) {
  const failed = run.steps.some((step) => step.state === 'failed')
  const running = run.steps.some((step) => step.state === 'running')
  const refresh = run.steps.find((step) => step.action === 'refresh')
  // The chain's own copy, or the refresh's when that is the step that failed.
  const undo =
    run.backup ??
    refresh?.report?.refresh.find((entry) => !entry.ok && entry.backupPath !== '') ??
    null
  return (
    <div className="rounded-md border p-3 text-xs">
      <p className="mb-2 text-sm font-medium">
        {run.dryRun
          ? 'Dry run — no project file is saved'
          : running
            ? 'Fixing the selected checks'
            : failed
              ? 'Stopped at a failed step'
              : 'Finished'}
      </p>
      <ol className="space-y-2">
        {run.steps.map((step) => (
          <li key={step.action}>
            <StepLine step={step} />
            <div className="space-y-0.5 pl-5 text-muted-foreground">
              {step.error && (
                <StatusIndicator tone="error" size="sm" className="flex">
                  {step.error}
                </StatusIndicator>
              )}
              {step.report && <StepReport step={step} report={step.report} />}
            </div>
          </li>
        ))}
      </ol>
      {run.dryRun && !running && run.steps.length > 1 && (
        <p className="mt-2 text-muted-foreground">
          Each step was tried on the project as it is now, so the real run can find more or less to
          do in a later step.
        </p>
      )}
      {failed && !run.dryRun && undo && (
        <>
          <RestoreOffer hipPath={undo.hipPath} backupPath={undo.backupPath} restore={restore} />
          {run.backup && refresh?.state === 'done' && (
            <p className="mt-1 text-muted-foreground">Undo keeps the refreshed assets.</p>
          )}
        </>
      )}
    </div>
  )
}

function StepLine({ step }: { step: FixStepRun }) {
  const label = FIX_LABELS[step.action]
  if (step.state === 'running') {
    return (
      <p className="flex items-center gap-1.5 font-medium">
        <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden /> {label}
      </p>
    )
  }
  if (step.state === 'done' || step.state === 'failed') {
    return (
      <StatusIndicator tone={step.state === 'done' ? 'success' : 'error'} size="sm" className="flex">
        {label}
      </StatusIndicator>
    )
  }
  return (
    <StatusIndicator tone="neutral" icon={Minus} size="sm" className="flex">
      {label} — {step.state === 'skipped' ? 'not run' : 'waiting'}
    </StatusIndicator>
  )
}

/** The step's own part of the report. A step runs on the drawer's one project,
 *  so there is one entry and its file is not named again. */
function StepReport({ step, report }: { step: FixStepRun; report: MaterialUtilReport }) {
  const entry = report[step.action][0]
  if (!entry) return null
  if (!entry.ok) {
    const tools = step.action === 'refresh' ? report.refresh[0].availableTools : []
    return (
      <>
        <StatusIndicator tone="error" size="sm" className="flex">
          {entry.error}
        </StatusIndicator>
        {/* The one failure the user can act on: what WAS on the shelf. */}
        {tools.length > 0 && <p>On the DazToHue shelf hython could see: {tools.join(', ')}.</p>}
      </>
    )
  }
  switch (step.action) {
    case 'refresh':
      return <RefreshDone entry={report.refresh[0]} dryRun={report.dryRun} />
    case 'defaults':
      return <DefaultsDone entry={report.defaults[0]} />
    case 'repath':
      return <RepathDone entry={report.repath[0]} />
    case 'prefill':
      return <PrefillDone entry={report.prefill[0]} />
    case 'rewire':
      return <RewireDone entry={report.rewire[0]} dryRun={report.dryRun} />
  }
}

/** Only what was observed: the tool that ran, and whether the scene changed. */
function RefreshDone({
  entry,
  dryRun,
}: {
  entry: MaterialUtilReport['refresh'][number]
  dryRun: boolean
}) {
  return (
    <p>
      {entry.tool ? <code>{entry.tool}</code> : 'The shelf tool'} ran ·{' '}
      {entry.changed
        ? dryRun
          ? 'the scene reported changes (not saved)'
          : 'the scene reported changes and was saved'
        : 'the scene reported no change, so it was left as it is'}
    </p>
  )
}

function DefaultsDone({ entry }: { entry: MaterialUtilReport['defaults'][number] }) {
  if (!entry.changed) return <p>Already correct — left untouched.</p>
  return (
    <>
      {entry.changedJob && (
        <p>
          <code>{displayPath(entry.previousJob) || '—'}</code> →{' '}
          <code>{displayPath(entry.job)}</code>
        </p>
      )}
      {entry.changedFps && (
        <p>
          {formatFps(entry.previousFps) || '—'} fps → {formatFps(entry.fps)} fps
        </p>
      )}
      {entry.changedRange && (
        <p>
          frames {formatFrameRange(entry.previousStart, entry.previousEnd)} →{' '}
          {formatFrameRange(entry.start, entry.end)}
        </p>
      )}
      {entry.dicktator.length > 0 && (
        <p>
          Dicktator 9: {formatDicktator(entry.dicktator, 'from')} →{' '}
          {formatDicktator(entry.dicktator, 'to')}
        </p>
      )}
    </>
  )
}

function RepathDone({ entry }: { entry: MaterialUtilReport['repath'][number] }) {
  const { collapsed, repaired, rehomed, foreign } = entry
  return (
    <>
      {/* `reference(s)`: the rows count unique FILES, the run counts the PARMS
          it rewrote, and one file can be named by many layers. */}
      <p>
        {collapsed} reference{collapsed === 1 ? '' : 's'} made portable
        {repaired.length > 0
          ? ` · ${repaired.length} broken import${repaired.length === 1 ? '' : 's'} repaired`
          : ''}
        {rehomed.length > 0
          ? ` · ${rehomed.length} reference${rehomed.length === 1 ? '' : 's'} rehomed onto $DAZ3D_LIB`
          : ''}
      </p>
      {repaired.map((fix) => (
        <p key={fix.label} className="truncate" title={fix.from}>
          {fix.label}: <code>{fix.to}</code>
        </p>
      ))}
      {/* Old and new: this rewrite changes which file the scene reads. */}
      {rehomed.map((fix) => (
        <p key={fix.label} className="truncate" title={fix.from}>
          {fix.label}: <code>{fix.from}</code> → <code>{fix.to}</code>
        </p>
      ))}
      {foreign.length > 0 && (
        <StatusIndicator tone="warning" size="sm" className="flex">
          {foreign.length} path{foreign.length === 1 ? ' stays' : 's stay'} absolute — outside your
          Daz library and this character&apos;s folders: {foreign.slice(0, 3).join(', ')}
          {foreign.length > 3 ? ` (+${foreign.length - 3} more)` : ''}
        </StatusIndicator>
      )}
    </>
  )
}

function PrefillDone({ entry }: { entry: MaterialUtilReport['prefill'][number] }) {
  return (
    <>
      <p>
        {entry.filled.length} parameter{entry.filled.length === 1 ? '' : 's'} filled
        {entry.skippedSet.length > 0 ? ` · ${entry.skippedSet.length} already set, left alone` : ''}
      </p>
      {entry.filled.map((parm) => (
        <p key={parm.label} className="truncate" title={parm.value}>
          {prefillParm(parm.label)} = <code>{parm.value}</code>
        </p>
      ))}
      {entry.skippedMissing.length > 0 && (
        <p>Not in your DazToHue version: {entry.skippedMissing.map(prefillParm).join(', ')}.</p>
      )}
    </>
  )
}

function RewireDone({
  entry,
  dryRun,
}: {
  entry: MaterialUtilReport['rewire'][number]
  dryRun: boolean
}) {
  return (
    <>
      <p>
        {entry.rewired.length} parameter{entry.rewired.length === 1 ? '' : 's'}{' '}
        {dryRun ? 'would change' : 'changed'}
      </p>
      {entry.rewired.map((parm) => (
        <p
          key={parm.label}
          className="truncate"
          title={`${parm.label}: ${parm.from} → ${parm.to}`}
        >
          {parm.label.replace(/^.*\//, '')}: <code>{parm.from || '(blank)'}</code> →{' '}
          <code>{parm.to}</code>
        </p>
      ))}
    </>
  )
}
