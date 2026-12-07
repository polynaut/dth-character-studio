import { Loader2 } from 'lucide-react'
import type { ReactNode } from 'react'

import { cn } from '../cn.ts'

/**
 * The dashed box that stands where a list or a result would be: nothing here
 * yet, or still loading (`busy` puts a spinner in front of the text).
 * `size="sm"` is for dense panels; `className` places it (margins, alignment).
 */
export function EmptyState({
  busy = false,
  size = 'default',
  className,
  children,
}: {
  busy?: boolean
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
        sm ? 'text-xs' : 'text-sm',
        busy && 'flex items-center gap-2',
        className,
      )}
    >
      {busy && <Loader2 className={cn('shrink-0 animate-spin', sm ? 'size-3.5' : 'size-4')} aria-hidden />}
      {busy ? <span className="min-w-0">{children}</span> : children}
    </div>
  )
}
