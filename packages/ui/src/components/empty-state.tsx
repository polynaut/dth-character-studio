import { Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'

import { cn } from '../cn.ts'

/**
 * The dashed box that stands where a list, a card or a result would be: nothing
 * here yet, still loading (`busy` puts a spinner in front of the content), or
 * gone (`tone="error"`: the file or folder the card stood for is missing).
 * It may hold more than a sentence: a path, a button, a second paragraph.
 * `size="sm"` is for dense panels; `className` places it (margins, alignment).
 */
export function EmptyState({
  busy = false,
  tone = 'neutral',
  size = 'default',
  className,
  children,
}: {
  busy?: boolean
  tone?: 'neutral' | 'error'
  size?: 'default' | 'sm'
  className?: string
  children: ReactNode
}) {
  const sm = size === 'sm'
  return (
    <div
      data-slot="empty-state"
      className={cn(
        'rounded-md border border-dashed p-3 text-muted-foreground',
        tone === 'error' && 'border-destructive/50',
        sm ? 'text-xs' : 'text-sm',
        busy && 'flex items-start gap-2',
        className,
      )}
    >
      {busy && (
        <Loader2 className={cn('shrink-0 animate-spin', sm ? 'mt-px size-3.5' : 'mt-0.5 size-4')} aria-hidden />
      )}
      {busy ? <div className="min-w-0 flex-1">{children}</div> : children}
    </div>
  )
}
