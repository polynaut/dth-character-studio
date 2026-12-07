import { Check, CircleX, Info, TriangleAlert } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { cn } from '../cn.ts'

export type Tone = 'success' | 'warning' | 'error' | 'info' | 'neutral'

export const toneText: Record<Tone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-destructive-text',
  info: 'text-info',
  neutral: 'text-muted-foreground',
}

export const toneIcon: Record<Exclude<Tone, 'neutral'>, LucideIcon> = {
  success: Check,
  warning: TriangleAlert,
  error: CircleX,
  info: Info,
}

/**
 * Inline status line: a tone-coloured icon and text. Pass `icon={null}` for
 * text only. `size="sm"` is for dense panels. `className` is for placement
 * (margins, `flex` to take a line of its own); the icon stays on the first
 * line when the text wraps.
 */
export function StatusIndicator({
  tone,
  icon,
  size = 'default',
  className,
  children,
}: {
  tone: Tone
  icon?: LucideIcon | null
  size?: 'default' | 'sm'
  className?: string
  children: ReactNode
}) {
  const Icon = icon === undefined ? (tone === 'neutral' ? null : toneIcon[tone]) : icon
  const sm = size === 'sm'
  return (
    <span
      data-slot="status-indicator"
      className={cn(
        'inline-flex items-start gap-1.5',
        sm ? 'text-xs' : 'text-sm',
        toneText[tone],
        className,
      )}
    >
      {Icon && <Icon className={cn('shrink-0', sm ? 'size-3.5 mt-px' : 'size-4 mt-0.5')} aria-hidden />}
      {/* self-baseline: in a row aligned on the baseline, the line lends its
          TEXT baseline to the row, not the bottom edge of the icon. */}
      <span className="min-w-0 self-baseline break-words">{children}</span>
    </span>
  )
}
