import { Switch } from '@dth/ui'

import type { ReactNode } from 'react'

/** Copy a picked scene into the project's `.assets` (optionally as a move), or
 *  link it where it is — shared by the attachment form and the shape form. */
export function SceneCopyOptions({
  copy,
  onCopyChange,
  deleteOriginal,
  onDeleteOriginalChange,
  children,
}: {
  copy: boolean
  onCopyChange: (copy: boolean) => void
  deleteOriginal: boolean
  onDeleteOriginalChange: (deleteOriginal: boolean) => void
  /** Extra fields that only apply to a copy. */
  children?: ReactNode
}) {
  return (
    <>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>
          Copy into the <code className="rounded bg-muted px-1 py-0.5 text-xs">.assets</code> folder
        </span>
        <Switch checked={copy} onCheckedChange={onCopyChange} />
      </label>
      {copy ? (
        <>
          {children}
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>Delete the original after copying</span>
            <Switch checked={deleteOriginal} onCheckedChange={onDeleteOriginalChange} />
          </label>
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          Linked in place — the scene stays where it is; this entry just points to it.
        </p>
      )}
    </>
  )
}
