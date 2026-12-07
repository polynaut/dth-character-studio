import * as React from 'react'

import { cn } from '../cn.ts'

const tones = {
  primary: 'accent-primary',
  daz: 'accent-daz-green',
  houdini: 'accent-houdini-orange',
  unreal: 'accent-unreal-blue',
} as const

/**
 * The native checkbox (or radio, for a pick-one list) at the kit's size, tinted
 * with the accent or a tool's brand colour. Name it with a wrapping `<label>`
 * or an `aria-label`.
 */
function Checkbox({
  className,
  tone = 'primary',
  type = 'checkbox',
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'> & {
  tone?: keyof typeof tones
  type?: 'checkbox' | 'radio'
}) {
  return <input data-slot="checkbox" type={type} className={cn('size-4 shrink-0', tones[tone], className)} {...props} />
}

export { Checkbox }
