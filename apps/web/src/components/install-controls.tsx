import type { ReactNode } from 'react'
import { ChevronRight, CircleCheck, CircleSlash, CircleX, FolderOpen, X } from 'lucide-react'

import { Button, InfoPopup, Input, Label } from '@dth/ui'
import { FileDropZone } from '#/components/file-drop-zone.tsx'
import { folderFromDrop, pickFolder } from '#/lib/desktop.ts'
import { browseStart, displayPath } from '#/lib/path.ts'

import type { InstallReport, InstallStep } from '#/lib/rom/api.ts'

/** A folder-path text field with a native "Browse…" picker button, which also
 *  accepts an OS drag-and-drop onto the field (see {@link FolderField}). */
export function FolderField({
  label,
  value,
  placeholder,
  help,
  onChange,
  info,
  browseFrom,
}: {
  label: string
  value: string
  placeholder: string
  help: ReactNode
  onChange: (value: string) => void
  /** Optional rich text shown in an "i" info popup next to the label. */
  info?: ReactNode
  /** Where Browse opens when the field is still EMPTY — the closest folder that
   *  makes sense for this one (a sibling setting, the Daz library, the project).
   *  A field that HAS a value always browses from there; this is only the
   *  fallback, and omitting it just leaves the OS default. */
  browseFrom?: string
}) {
  // Prefer the richer `info` text in the popup, falling back to `help`.
  const popup = info ?? help

  // Named so the click handler can stay a plain void call: the picker reports
  // its own cancellation by returning nothing, so there is nothing to await.
  async function browse() {
    // Open where the field already points; only an empty one falls back to the
    // caller's nearest-sensible folder.
    const picked = await pickFolder(label, browseStart(value, browseFrom))
    if (picked) onChange(picked)
  }

  return (
    <div>
      <Label className="mb-1 flex w-fit items-center gap-1">
        {label}
        {popup ? (
          <InfoPopup label={`${label} — more information`} className="-translate-y-px">
            {popup}
          </InfoPopup>
        ) : null}
      </Label>
      {/* Dropping onto the field is the same action as Browse — dragging the
          folder out of Explorer skips the dialog entirely. A dropped FILE sets
          the folder it lives in (folderFromDrop), because grabbing a file is
          easier than grabbing its parent. */}
      <FileDropZone
        acceptFolders
        label="Drop a folder (or a file inside it)"
        onDrop={(paths) => {
          void (async () => {
            const folder = await folderFromDrop(paths[0] ?? '')
            if (folder) onChange(folder)
          })()
        }}
      >
        <div className="flex gap-2">
          <Input
            value={displayPath(value)}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            className="shrink-0"
            onClick={() => void browse()}
          >
            <FolderOpen /> Browse
          </Button>
        </div>
      </FileDropZone>
    </div>
  )
}

/** A dismiss "×" at the top-right of a report block. */
export function ReportClose({ onClose }: { onClose?: () => void }) {
  if (!onClose) return null
  return (
    <div className="mb-1 flex justify-end">
      <button
        type="button"
        onClick={onClose}
        title="Hide"
        className="text-muted-foreground hover:text-foreground"
      >
        <X className="size-4" />
      </button>
    </div>
  )
}

/** One report row (a non-header step): status icon + label/details, expandable
 *  to the per-asset file list when one is present. */
function StepRow({ step, slot = true }: { step: InstallStep; slot?: boolean }) {
  const row = (
    <>
      {step.status === 'ok' ? (
        <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
      ) : step.status === 'error' ? (
        <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" />
      ) : (
        <CircleSlash className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      )}
      <span className={step.status === 'error' ? 'text-destructive' : ''}>
        <span className="font-medium">{step.label}</span>
        {step.status === 'ok' && step.files > 0 && (
          <span className="text-muted-foreground"> — {step.files} file(s)</span>
        )}
        {step.detail && <span className="text-muted-foreground"> · {step.detail}</span>}
        {step.note && (
          <span className="text-amber-600 dark:text-amber-500" title="Another asset installs these same files">
            {' '}· ⧉ {step.note}
          </span>
        )}
      </span>
    </>
  )
  const files = step.filesList ?? []
  // A fixed-width leading slot (chevron when expandable, empty spacer
  // otherwise) keeps every row's content aligned. A list with NO expandable row
  // drops it (`slot`), so its status icons sit flush on the left edge of the
  // buttons above instead of behind an empty column.
  if (files.length === 0) {
    return (
      <li className="flex items-start gap-2">
        {slot && <span className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
        {row}
      </li>
    )
  }
  // Expandable: the per-asset list of files an install would copy (hidden
  // by default — the report is already huge).
  return (
    <li>
      <details className="group/asset">
        <summary className="flex cursor-pointer items-start gap-2 [&::-webkit-details-marker]:hidden">
          <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-open/asset:rotate-90" />
          {row}
        </summary>
        <ul className="mt-1 ml-[1.625rem] space-y-0.5">
          {files.map((f) => (
            <li key={f} className="font-mono text-xs break-all text-muted-foreground">
              {f}
            </li>
          ))}
          {step.files > files.length && (
            <li className="text-xs text-muted-foreground">
              … and {step.files - files.length} more
            </li>
          )}
        </ul>
      </details>
    </li>
  )
}

/** Per-step result list shared by both install panes. Header steps (one per
 *  source folder in the asset reports) group the steps that follow them into a
 *  collapsible section; reports without headers render flat. */
export function InstallReportList({ report, onClose }: { report: InstallReport; onClose?: () => void }) {
  const flat: Array<InstallStep> = []
  const groups: Array<{ header: InstallStep; steps: Array<InstallStep> }> = []
  for (const step of report.steps) {
    if (step.status === 'header') groups.push({ header: step, steps: [] })
    else if (groups.length > 0) groups[groups.length - 1].steps.push(step)
    else flat.push(step)
  }
  const flatSlot = flat.some((step) => (step.filesList?.length ?? 0) > 0)
  return (
    // mt-3: the rule must not sit flush against the buttons it follows.
    <div className="mt-3 border-t pt-2">
      <ReportClose onClose={onClose} />
      <ul className="space-y-1 text-sm">
        {flat.map((step, i) => (
          <StepRow key={i} step={step} slot={flatSlot} />
        ))}
        {groups.map((group, i) => (
          <li key={group.header.label + i} className="pt-3 first:pt-0">
            {/* Start open only when something in the folder needs attention
                (files to copy, or an error) — all-skipped folders collapse. */}
            <details
              open={group.steps.some((s) => s.status !== 'skipped')}
              className="group/folder"
            >
              <summary className="flex cursor-pointer items-start gap-2 [&::-webkit-details-marker]:hidden">
                <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-open/folder:rotate-90" />
                <span className="font-mono text-xs font-semibold break-all text-foreground">
                  {displayPath(group.header.label)}
                  <span className="font-sans font-normal text-muted-foreground">
                    {' '}· {group.steps.length} asset(s)
                  </span>
                </span>
              </summary>
              <ul className="mt-1 ml-[1.375rem] space-y-1">
                {group.steps.map((step, j) => (
                  <StepRow key={j} step={step} />
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
    </div>
  )
}
