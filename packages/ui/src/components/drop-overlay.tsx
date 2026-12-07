import type { ReactNode } from 'react'

import { cn } from '../cn.ts'

/**
 * The dashed overlay shown while a file is dragged over a drop target.
 * `cover="page"` fills the window; `cover="area"` floats just outside its
 * nearest positioned parent, so the border has room without moving the layout.
 * It never takes the pointer: the drop itself lands on the target below.
 */
export function DropOverlay({
  cover = 'page',
  className,
  children,
}: {
  cover?: 'page' | 'area'
  className?: string
  children: ReactNode
}) {
  return (
    <div
      data-slot="drop-overlay"
      className={cn(
        'pointer-events-none flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary/10 px-6 text-center font-semibold text-primary',
        cover === 'page' ? 'fixed inset-4 z-[60] text-3xl' : 'absolute -inset-2 z-20 text-xl',
        className,
      )}
    >
      {children}
    </div>
  )
}
