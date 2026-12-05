import type { SVGProps } from 'react'

/**
 * Three strands of hair — the studio's own glyph for hair items (no lucide icon
 * reads as hair). Drawn on lucide's 24px grid with its stroke conventions
 * (`currentColor`, round caps), so it sizes and colours like the lucide icons
 * beside it via `className` (e.g. `size-3.5 text-muted-foreground`).
 */
export function HairIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M7 21C7 14 2 11 5 6C7 3 11 2 13 3" />
      <path d="M11 21C12 14 6 10 10 5C12 2 16 2 18 3" />
      <path d="M15 21C18 14 11 11 15 6C17 4 20 4 21 5" />
    </svg>
  )
}
