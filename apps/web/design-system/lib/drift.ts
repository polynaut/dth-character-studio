export const DRIFT_KINDS = ['palette', 'arbitrary', 'hex', 'raw-control', 'duration'] as const

export type Drift = {
  file: string
  line: number
  kind: (typeof DRIFT_KINDS)[number]
  match: string
  /** The reason from a `ds-allow:` comment on this line or the one above. Set means a named exception, not drift. */
  allowed?: string
}

// Demos, screens and tests are fixtures, not product code.
export const isProductSource = (path: string) => !/\.(demo|screens|test)\.tsx$/.test(path)

const PALETTE =
  /(?<![\w-])(?:text|bg|border(?:-[trblxyse])?|ring|ring-offset|fill|stroke|from|to|via|divide|outline|decoration|shadow|accent|caret|placeholder)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}|white|black)(?:\/\d+)?(?![\w-])/g
// A trailing ":" is an arbitrary variant (data-[state=open]:), not an arbitrary value.
const ARBITRARY = /(?<![\w-])(?:[\w-]+:)*([a-z][\w-]*)-\[([^\]\s]+)\](?![\w[-]|:)/g
// Utilities that can carry a colour. w-[..], z-[..], aspect-[..] cannot.
const COLOR_PREFIX = new Set([
  'bg', 'fill', 'from', 'to', 'via', 'accent', 'caret',
  'text', 'border', 'ring', 'stroke', 'outline', 'shadow', 'divide', 'decoration',
])
// A colour written out. A value built only from tokens (var(--x), a color-mix of vars, transparent) is token use.
const COLOR_LITERAL = /#[0-9a-f]{3,8}(?![0-9a-z])|(?<![a-z])(?:rgba?|hsla?|oklch|oklab|lab|lch)\(|(?<![\w-])(?:white|black)(?![\w-])/i

const isColorDrift = (prefix: string, value: string) => COLOR_PREFIX.has(prefix) && COLOR_LITERAL.test(value)
const HEX = /#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?\b/g
const RAW_CONTROL = /<(?:button|input|select|textarea)(?![\w-])/g
const DURATION = /(?<![\w-])duration-(?:\d+|\[[^\]\s]+\])(?![\w-])/g

// Data colours, not UI chrome: one per ROM section, one per groom kind.
const EXEMPT = new Set([
  'apps/web/src/components/rom/rom-timeline.tsx',
  'apps/web/src/components/character/groom-kind.tsx',
])
const ALLOW = /ds-allow:\s*(.+?)\s*(?:\*\/\}?)?$/

export function scanDrift(files: Record<string, string>): Drift[] {
  const out: Drift[] = []
  for (const [file, src] of Object.entries(files)) {
    if (EXEMPT.has(file)) continue
    const lines = src.split('\n')
    lines.forEach((text, i) => {
      const line = i + 1
      const allowed = (ALLOW.exec(text) ?? ALLOW.exec(lines[i - 1] ?? ''))?.[1]
      const push = (kind: Drift['kind'], match: string) =>
        out.push(allowed ? { file, line, kind, match, allowed } : { file, line, kind, match })
      const add = (kind: Drift['kind'], re: RegExp, s: string) => {
        for (const m of s.matchAll(re)) push(kind, m[0])
      }
      for (const m of text.matchAll(ARBITRARY)) if (isColorDrift(m[1], m[2])) push('arbitrary', m[0])
      // Masked so an arbitrary value's hex is reported once, as arbitrary.
      const rest = text.replace(ARBITRARY, (m) => ' '.repeat(m.length))
      add('palette', PALETTE, rest)
      add('hex', HEX, rest)
      add('raw-control', RAW_CONTROL, rest)
      add('duration', DURATION, text)
    })
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)
}

/** The audit, shared by the Audit page and `pnpm audit:design-system`: open drift, and the named exceptions. */
export function auditDrift(files: Record<string, string>): { drift: Drift[]; allowed: Drift[] } {
  // The kit is where raw controls belong: its primitives wrap them.
  const all = scanDrift(files).filter((h) => !(h.kind === 'raw-control' && h.file.startsWith('packages/ui/')))
  return { drift: all.filter((h) => !h.allowed), allowed: all.filter((h) => h.allowed) }
}
