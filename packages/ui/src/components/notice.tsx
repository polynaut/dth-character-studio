import type { ReactNode } from 'react'

import { cn } from '../cn.ts'
import { toneIcon, toneText } from './status-indicator.tsx'
import type { Tone } from './status-indicator.tsx'

const tones = {
  success: 'border-success-border bg-success-subtle',
  warning: 'border-warning-border bg-warning-subtle',
  error: 'border-destructive-border bg-destructive-subtle',
  info: 'border-info-border bg-info-subtle',
} as const

/**
 * A tinted callout. Errors announce as `alert`, everything else as `status`.
 * `size="sm"` is for a note inside a dense panel; `className` places it (margins), nothing more.
 */
export function Notice({
  tone,
  title,
  action,
  size = 'default',
  className,
  children,
}: {
  tone: Exclude<Tone, 'neutral'>
  title?: ReactNode
  action?: ReactNode
  size?: 'default' | 'sm'
  className?: string
  children?: ReactNode
}) {
  const Icon = toneIcon[tone]
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start rounded-md border',
        size === 'sm' ? 'gap-2 p-2 text-xs' : 'gap-3 p-3 text-sm',
        tones[tone],
        className,
      )}
    >
      <Icon className={cn('mt-0.5 shrink-0', size === 'sm' ? 'size-3.5' : 'size-4', toneText[tone])} aria-hidden />
      <div className="min-w-0 flex-1 break-words">
        {title && <p className="font-medium">{title}</p>}
        {children && (
          <div className={cn('text-foreground/80', title && 'mt-0.5')}>{children}</div>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}
