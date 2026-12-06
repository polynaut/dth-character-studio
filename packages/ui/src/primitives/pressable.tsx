import * as React from 'react'

import { cn } from '../cn.ts'

/**
 * A `<button>` with no look of its own, for a click target that is not a
 * `Button`: a row, a chip, a card, a disclosure header, a drag handle. The
 * caller's classes are the whole appearance; this adds `type="button"` and the
 * kit's focus ring. Anything that reads as a button is a `Button`.
 */
function Pressable({ className, type = 'button', ...props }: React.ComponentProps<'button'>) {
  return (
    <button
      data-slot="pressable"
      type={type}
      className={cn('outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', className)}
      {...props}
    />
  )
}

export { Pressable }
