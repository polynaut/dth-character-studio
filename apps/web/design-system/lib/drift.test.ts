import { describe, expect, it } from 'vitest'
import { auditDrift, isProductSource, scanDrift } from './drift'

const hits = (src: string) => scanDrift({ 'a.tsx': src }).map((h) => h.kind)

describe('scanDrift', () => {
  it('flags each kind', () => {
    expect(hits('className="text-amber-500"')).toEqual(['palette'])
    expect(hits('className="bg-[#333]"')).toEqual(['arbitrary'])
    expect(hits('const c = "#fe5c01"')).toEqual(['hex'])
    expect(hits('<button onClick={f}>')).toEqual(['raw-control'])
    expect(hits('<button')).toEqual(['raw-control'])
    expect(hits('transition-opacity duration-300')).toEqual(['duration'])
    expect(hits('duration-[420ms]')).toEqual(['duration'])
    expect(hits('duration-(--duration-base) animate-spin')).toEqual([])
  })
  it('flags arbitrary values only when they carry a colour', () => {
    expect(hits('w-[80vw] z-[60] aspect-[3/4] grid-cols-[1fr_2fr] transition-[width]')).toEqual([])
    expect(hits('text-[10px] border-[3px] ring-[3px] bg-[length:10px]')).toEqual([])
    expect(hits('text-[#fe5c01]')).toEqual(['arbitrary'])
    expect(hits('shadow-[0_4px_4px_rgba(0,0,0,0.6)]')).toEqual(['arbitrary'])
    expect(hits('data-[state=checked]:bg-[#fe5c01]')).toEqual(['arbitrary'])
  })
  it('ignores tokens and the kit Button', () => {
    expect(hits('className="text-warning bg-card"')).toEqual([])
    expect(hits('<Button variant="outline">')).toEqual([])
  })
  it('skips the ROM timeline, whose colours are data', () => {
    expect(scanDrift({ 'apps/web/src/components/rom/rom-timeline.tsx': 'bg-slate-300' })).toEqual([])
  })
  it('reports the line and the match', () => {
    expect(scanDrift({ 'a.tsx': 'x\ny text-red-500' })[0]).toMatchObject({
      line: 2,
      match: 'text-red-500',
    })
  })
  it('audits product sources, and leaves raw controls to the kit', () => {
    expect(['a.tsx', 'a.demo.tsx', 'a.screens.tsx', 'a.test.tsx'].filter(isProductSource)).toEqual(['a.tsx'])
    const files = { 'packages/ui/src/button.tsx': '<button bg-red-500', 'apps/web/src/a.tsx': '<button' }
    expect(auditDrift(files).drift.map((h) => `${h.file} ${h.kind}`)).toEqual([
      'apps/web/src/a.tsx raw-control',
      'packages/ui/src/button.tsx palette',
    ])
  })
  it('treats a value built only from tokens as token use', () => {
    expect(hits('bg-[color-mix(in_oklab,var(--color-daz-green)_11%,transparent)]')).toEqual([])
    expect(hits('shadow-[inset_0_-1px_0_0_var(--color-border)]')).toEqual([])
    expect(hits('bg-[color-mix(in_oklab,var(--color-popover)_88%,white)]')).toEqual(['arbitrary'])
    expect(hits('bg-[linear-gradient(to_bottom,#ffffff,#e0e4ea)]')).toEqual(['arbitrary'])
    expect(hits('bg-[color-mix(in_oklab,#3fae6bcf_35%,var(--card))]')).toEqual(['arbitrary'])
  })
  it('flags side borders and accents', () => {
    expect(hits('border-l-emerald-500 accent-sky-500')).toEqual(['palette', 'palette'])
  })
  it('keeps a ds-allow line, and the line under one, as a named exception', () => {
    const src = ['// ds-allow: native file picker', '<input type="file" />', '<input />', 'bg-red-500 {/* ds-allow: data colour */}']
    const files = { 'apps/web/src/a.tsx': src.join('\n') }
    const { drift, allowed } = auditDrift(files)
    expect(drift.map((h) => h.line)).toEqual([3])
    expect(allowed.map((h) => [h.line, h.allowed])).toEqual([[2, 'native file picker'], [4, 'data colour']])
  })
  it('counts every hit on a line', () => {
    expect(hits('border-red-500 bg-slate-800/60')).toEqual(['palette', 'palette'])
  })
})
