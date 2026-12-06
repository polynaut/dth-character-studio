import type { ReactNode } from 'react'

import { Button } from '../primitives/button.tsx'
import { Modal } from '../primitives/modal.tsx'
import { Switch } from '../primitives/switch.tsx'
import { cn } from '../cn.ts'

/**
 * Confirm unlinking an asset (a Daz scene / Houdini project) from a character.
 * The "Delete file on disk" toggle decides whether the underlying file is also
 * removed — callers default it OFF (deleting is permanent and the file may be
 * the only copy, so it's opt-in per removal). For a linked-in-place file (the
 * user's original), pass `deleteFileDisabled` so delete can't be turned on at
 * all. Built on the Modal primitive (focus trap, Escape/backdrop cancel —
 * ignored while busy, dialog semantics for AT).
 */
export function RemoveAssetDialog({
  title,
  description,
  deleteFile = false,
  onDeleteFileChange,
  showDeleteFile = true,
  deleteFileDisabled = false,
  toggleLabel = 'Delete file on disk',
  deleteLabel = 'Delete',
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string
  description: ReactNode
  deleteFile?: boolean
  onDeleteFileChange?: (value: boolean) => void
  /**
   * Show the "Delete file on disk" toggle. Turn it off for assets that are only
   * ever linked in place (e.g. hand-linked Houdini projects, whose absolute
   * import paths forbid copying) — there, deleting would hit the user's real
   * file, so the action is unlink-only.
   */
  showDeleteFile?: boolean
  /**
   * Show the toggle but lock it off — for a scene linked in place (outside the
   * character folder), which is the user's original. Communicates "can't delete"
   * rather than hiding the option, so deleting the original is never one tap away.
   */
  deleteFileDisabled?: boolean
  /** The toggle's label. One wording for every asset type — an inverted
   *  "Keep …" variant used to exist for Houdini projects and was exactly what
   *  made the two remove dialogs read as different features. */
  toggleLabel?: string
  /** The confirm label while deleting (e.g. "Remove"); unlink stays "Unlink". */
  deleteLabel?: string
  busy: boolean
  error?: ReactNode
  onConfirm: () => void
  onClose: () => void
}) {
  const deleting = deleteFile && !deleteFileDisabled
  return (
    <Modal open onClose={onClose} title={title} dismissible={!busy}>
      <p className="text-sm text-muted-foreground">{description}</p>
      {showDeleteFile && onDeleteFileChange && (
        <div>
          <label className="flex w-fit items-center gap-2">
            <Switch
              checked={deleting}
              onCheckedChange={onDeleteFileChange}
              disabled={deleteFileDisabled}
            />
            <span className={cn('text-sm', deleteFileDisabled && 'text-muted-foreground')}>
              {toggleLabel}
            </span>
          </label>
          {deleteFileDisabled && (
            <p className="mt-1.5 text-xs text-muted-foreground">
              Linked in place — your original file is kept.
            </p>
          )}
        </div>
      )}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="destructive" disabled={busy} onClick={onConfirm}>
          {busy ? 'Removing…' : deleting ? deleteLabel : 'Unlink'}
        </Button>
      </div>
    </Modal>
  )
}
