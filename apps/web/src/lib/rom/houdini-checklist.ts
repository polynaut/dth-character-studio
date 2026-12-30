/**
 * The General tab's checklist: one selectable row per project check, and the
 * ordered steps a "Fix issues" run works through.
 *
 * Pure, so the rows on screen, the footer's count and the requests sent to
 * hython all come from one computation.
 */
import { defaultsRowsFor, isCsvParm, sameFolder } from './houdini-defaults.ts'
import { countRehomable, rewireProblems, unrehomedTextures } from './houdini-validate.ts'

import type { MaterialScanProject, MaterialUtilReport } from './api/native-types.ts'
import type { DefaultsRow } from './houdini-defaults.ts'
import type { HoudiniWiringRoots } from './houdini-validate.ts'

export type FixAction = 'refresh' | 'defaults' | 'repath' | 'prefill' | 'rewire'

/**
 * The order the steps run in, which is also the order of the list.
 *
 * - `refresh` first: it can change which parameters a project has.
 * - `defaults` next: everything after it anchors paths on `$JOB`. Measured on a
 *   real project, the stale `$JOB` reported 0 collapsible and 2 foreign
 *   references; after the repair the same file reported 2 and 0.
 * - `repath` before `rewire`: after an export-root move the imports are both
 *   broken and foreign, and repath puts each back under its own scene folder.
 */
export const FIX_ORDER: ReadonlyArray<FixAction> = [
  'refresh',
  'defaults',
  'repath',
  'prefill',
  'rewire',
]

export const FIX_LABELS: Record<FixAction, string> = {
  refresh: 'Refresh assets',
  defaults: 'Repair project settings',
  repath: 'Make paths portable',
  prefill: 'Fill network',
  rewire: 'Rewire to this character',
}

export type CheckKey =
  | 'refresh'
  | DefaultsRow['key']
  | 'paths'
  | 'imports'
  | 'textures'
  | 'network'
  | 'wiring'

export interface CheckItem {
  key: CheckKey
  action: FixAction
  label: string
  verdict: string
  /** `issue` = something is off. `unknown` = not judged, or not a check. */
  status: 'ok' | 'issue' | 'unknown'
  /** Ticked until the user says otherwise. */
  preselected: boolean
  /** Why this row can never run on this scan, '' when it can. */
  blocked: string
  /** Writes paths anchored on `$JOB`, so `$JOB` has to be right by then. */
  needsJob: boolean
  /** The values behind a settings row. */
  row?: DefaultsRow
}

/** The rehomable files that are not missing baker textures — those belong to
 *  the textures row, the same split `op_repath` makes. */
export function rehomablePaths(refs: MaterialScanProject['refs']): Array<string> {
  return unrehomedTextures(refs.rehomable, refs.missingTextures)
}

const NO_FOLDER = 'The character folder could not be resolved.'
const NO_PROJECT = 'This project is not opened from a studio project.'

export function checklistFor(
  project: MaterialScanProject,
  charFolder: string,
  roots: HoudiniWiringRoots,
  /** Whether the character's export layout is known (prefill and rewire). */
  scoped = true,
): Array<CheckItem> {
  if (!project.ok) return []
  const rows = defaultsRowsFor(project, charFolder)
  const hasFolder = charFolder.trim() !== ''
  const jobStale = hasFolder && project.job.trim() !== '' && !sameFolder(project.job, charFolder)
  const { refs, prefill } = project

  const item = (
    key: CheckKey,
    action: FixAction,
    label: string,
    verdict: string,
    status: CheckItem['status'],
    extra: Partial<CheckItem> = {},
  ): CheckItem => ({
    key,
    action,
    label,
    verdict,
    status,
    preselected: status === 'issue',
    blocked: hasFolder ? '' : NO_FOLDER,
    needsJob: true,
    ...extra,
  })
  const fromRow = (row: DefaultsRow): CheckItem => {
    const csv = row.key === 'csv'
    return item(
      row.key,
      csv ? 'prefill' : 'defaults',
      row.label,
      row.verdict,
      row.status === 'differs' ? 'issue' : row.status === 'matches' ? 'ok' : 'unknown',
      {
        row,
        needsJob: csv,
        blocked:
          row.status === 'unknown'
            ? row.reason || 'The scan could not read this value, so nothing here is repaired.'
            : !hasFolder
              ? NO_FOLDER
              : csv && !scoped
                ? NO_PROJECT
                : '',
      },
    )
  }

  const items: Array<CheckItem> = [
    // No check can tell whether the stored assets are stale, so this one is
    // always the user's own choice.
    item('refresh', 'refresh', 'Refresh assets', 'optional', 'unknown', {
      blocked: '',
      needsJob: false,
    }),
    ...rows.filter((row) => row.key !== 'csv').map(fromRow),
  ]

  // Every kind of work `op_repath` does has to preselect a row here, or a
  // project the card flags opens with nothing ticked.
  const rehomable = rehomablePaths(refs).length
  const work = [
    refs.collapsible > 0 ? `${refs.collapsible} absolute` : '',
    refs.hipRelative.length > 0 ? `${refs.hipRelative.length} to re-anchor` : '',
    rehomable > 0 ? `${rehomable} to repoint` : '',
  ].filter(Boolean)
  // Under a stale `$JOB` the scan calls paths foreign that the repair makes
  // collapsible, so those are worth a pass in the same run.
  const maybe = work.length === 0 && jobStale && refs.foreign > 0
  items.push(
    item(
      'paths',
      'repath',
      'Reference paths',
      work.length > 0
        ? work.join(', ')
        : maybe
          ? 'checked after $JOB is fixed'
          : refs.foreign > 0
            ? 'nothing more to make portable'
            : 'all relative',
      work.length > 0 ? 'issue' : maybe ? 'unknown' : 'ok',
      maybe ? { preselected: true } : {},
    ),
    item(
      'imports',
      'repath',
      'Import references',
      refs.broken.length === 0 ? 'all resolve' : `${refs.broken.length} broken`,
      refs.broken.length > 0 ? 'issue' : 'ok',
    ),
    item(
      'textures',
      'repath',
      'Baker textures',
      refs.missingTextures.length === 0 ? 'all resolve' : `${refs.missingTextures.length} missing`,
      refs.missingTextures.length > 0 ? 'issue' : 'ok',
      // A texture found nowhere is fixed outside the studio.
      { preselected: countRehomable(refs.missingTextures, refs.rehomable) > 0 },
    ),
  )

  const scopedBlock = !hasFolder ? NO_FOLDER : scoped ? '' : NO_PROJECT
  const blank = prefill.fillable.filter((label) => !isCsvParm(label)).length
  items.push(
    item(
      'network',
      'prefill',
      'DazToHue network',
      blank === 0 ? 'nothing left to fill' : `${blank} blank`,
      blank > 0 ? 'issue' : 'ok',
      { blocked: scopedBlock },
    ),
    ...rows.filter((row) => row.key === 'csv').map(fromRow),
  )

  const wiring = rewireProblems(project, charFolder, roots).length
  items.push(
    item(
      'wiring',
      'rewire',
      'Network wiring',
      wiring > 0 ? `${wiring} to rewire` : 'nothing to rewire',
      wiring > 0 ? 'issue' : 'ok',
      { blocked: scopedBlock },
    ),
  )
  return items
}

/** What the user changed about the preselection. Stored as overrides so a row
 *  whose verdict arrives late (the wiring roots) still preselects itself. */
export type CheckOverrides = Readonly<Partial<Record<CheckKey, boolean>>>

export interface CheckedItem extends CheckItem {
  checked: boolean
}

/** Apply the user's choices and the `$JOB` dependency. */
export function resolveChecklist(
  items: ReadonlyArray<CheckItem>,
  overrides: CheckOverrides,
): Array<CheckedItem> {
  const wanted = (item: CheckItem) => !item.blocked && (overrides[item.key] ?? item.preselected)
  const job = items.find((item) => item.key === 'job')
  const jobReady = !job || job.status === 'ok' || wanted(job)
  const jobReason =
    job?.status === 'issue'
      ? 'Select Project folder ($JOB) first — these paths are anchored on it.'
      : 'Needs a readable $JOB — these paths are anchored on it.'
  return items.map((item) => {
    const blocked = item.blocked || (item.needsJob && !jobReady ? jobReason : '')
    return { ...item, blocked, checked: !blocked && wanted(item) }
  })
}

export interface FixStep {
  action: FixAction
  items: Array<CheckItem>
}

/** The ticked rows grouped into steps, in run order. */
export function planFixes(items: ReadonlyArray<CheckedItem>): Array<FixStep> {
  return FIX_ORDER.map((action) => ({
    action,
    items: items.filter((item) => item.action === action && item.checked),
  })).filter((step) => step.items.length > 0)
}

/** The footer's verdict. */
export function checklistSummary(items: ReadonlyArray<CheckItem>): string {
  const checks = items.filter((item) => item.key !== 'refresh')
  const fixable = checks.filter((item) => item.status === 'issue' && item.preselected).length
  const other = checks.filter((item) => item.status === 'issue' && !item.preselected).length
  if (fixable > 0) return `${fixable} of ${checks.length} checks need${fixable === 1 ? 's' : ''} fixing`
  if (other > 0) {
    return `Nothing the studio can fix — ${other} check${other === 1 ? ' needs' : 's need'} your attention`
  }
  return 'Nothing to fix — every check already passes.'
}

export type FixStepState = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export interface FixStepRun extends FixStep {
  state: FixStepState
  report: MaterialUtilReport | null
  /** Set when the step threw instead of reporting. */
  error: string
}

export interface FixRun {
  dryRun: boolean
  steps: Array<FixStepRun>
  /** The copy taken before the first write of this run, '' when none was. */
  backup: { hipPath: string; backupPath: string } | null
}

export interface FixChain {
  keepBackup: boolean
  assumeJob: boolean
}

/**
 * Work through the steps one after another and stop at the first failure: a
 * later step may depend on the one that failed.
 */
export async function runFixes(
  steps: ReadonlyArray<FixStep>,
  dryRun: boolean,
  execute: (step: FixStep, chain: FixChain) => Promise<MaterialUtilReport>,
  onUpdate: (run: FixRun) => void,
): Promise<FixRun> {
  const run: FixRun = {
    dryRun,
    steps: steps.map((step) => ({ ...step, state: 'pending', report: null, error: '' })),
    backup: null,
  }
  const publish = () => onUpdate({ ...run, steps: run.steps.map((step) => ({ ...step })) })
  let assumeJob = false
  let failed = false
  for (const step of run.steps) {
    if (failed) {
      step.state = 'skipped'
      continue
    }
    step.state = 'running'
    publish()
    try {
      // One after another on purpose: each step reads the file the last one saved.
      // oxlint-disable-next-line no-await-in-loop
      const report = await execute(step, { keepBackup: run.backup !== null, assumeJob })
      step.report = report
      const entries: ReadonlyArray<{ hipPath: string; ok: boolean; backupPath: string }> =
        report[step.action]
      // A refresh copy is a timestamped one of its own, outside the chain.
      if (step.action !== 'refresh' && !run.backup) {
        const taken = entries.find((entry) => entry.backupPath !== '')
        if (taken) run.backup = { hipPath: taken.hipPath, backupPath: taken.backupPath }
      }
      if (dryRun && report.defaults.some((entry) => entry.ok && entry.changedJob)) assumeJob = true
      failed = entries.some((entry) => !entry.ok)
    } catch (error) {
      step.error = error instanceof Error ? error.message : String(error)
      failed = true
    }
    step.state = failed ? 'failed' : 'done'
  }
  publish()
  return run
}
