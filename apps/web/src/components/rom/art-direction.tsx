import { useState } from 'react'

import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react'

import { Button, cn, InfoPopup, OverrideMark, Pressable } from '@dth/ui'
import {
  ART_DIRECTION_CATALOG,
  genRomIncludes,
  genRomStartFrame,
  newId,
  newMorph,
} from '@dth/rom'

import type {
  ArtDirectionFrame,
  Gender,
  Morph,
  PresetFrames,
  RomSectionConfig,
  RomSections as RomSectionsModel,
} from '@dth/rom'

import { GuideLink } from '#/components/guide-link.tsx'
import { NumberCell, TextCell } from './cells.tsx'
import { MorphNameCell } from './morph-name-cell.tsx'

/** The Dicktator graft's node name, which also carries DTH's corrective morphs. */
const DK_NODE = 'DicktatorG9'

/** Morphs listed more than once on one frame. The runtime keys each dial once,
 *  so only the last value counts. */
function repeatedMorphs(morphs: Array<Morph>): Array<string> {
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const { node, prop } of morphs) {
    const key = `${node}|${prop}`
    if (prop.trim() !== '' && seen.has(key)) repeated.add(prop)
    seen.add(key)
  }
  return [...repeated]
}

/**
 * Per-character art direction for the pre-made GP/DK ROM blocks: the
 * catalog's art-directable frames, each with an editable morph list.
 * Frames without morphs are not stored and not generated.
 */
export function ArtDirectionEditor({
  config,
  baseConfig,
  sections,
  gender,
  presetFrames,
  onChange,
}: {
  config: RomSectionConfig
  /** The BASE (primary-scene) config — passed on a non-primary scene so each frame
   *  whose morphs differ from the primary greens (a per-scene art-direction override). */
  baseConfig?: RomSectionConfig
  sections: RomSectionsModel
  gender: Gender
  presetFrames: PresetFrames | null
  onChange: (artDirection: Array<ArtDirectionFrame>) => void
}) {
  const roms = genRomIncludes(gender, config.presetAssets)
  const activeRoms = ([['gp', 'Golden Palace'], ['dk', 'Dicktator']] as const).filter(
    ([rom]) => roms[rom],
  )

  function entryFor(rom: 'gp' | 'dk', frame: number, name: string): ArtDirectionFrame {
    return (
      config.artDirection.find((e) => e.rom === rom && e.frame === frame) ?? {
        id: newId(),
        rom,
        frame,
        name,
        morphs: [],
      }
    )
  }

  // A frame is a per-scene override when its morph content differs from the base's
  // (ids ignored — they're editing handles). Only meaningful on a non-primary scene.
  const morphKey = (ms: Array<Morph>) => JSON.stringify(ms.map((m) => [m.node, m.prop, m.value]))
  const baseFrameMorphs = (rom: 'gp' | 'dk', frame: number): Array<Morph> =>
    baseConfig?.artDirection.find((e) => e.rom === rom && e.frame === frame)?.morphs ?? []

  function commit(entry: ArtDirectionFrame) {
    const rest = config.artDirection.filter(
      (e) => !(e.rom === entry.rom && e.frame === entry.frame),
    )
    // Frames without morphs are dropped — nothing to generate for them.
    onChange(entry.morphs.length > 0 ? [...rest, entry] : rest)
  }

  if (activeRoms.length === 0) return null

  return (
    <div className="space-y-3">
      <p className="flex w-fit items-center gap-1 text-sm font-medium">
        Art direction
        <InfoPopup label="Art direction — more information" className="-translate-y-px">
          Morph values stamped onto frames inside the pre-made ROM after loading.{' '}
          <GuideLink href="https://polynaut.github.io/dth-character-studio/guide/04-first-character.html#golden-palace--dicktator--the-genitalia-gen-section">
            Open guide
          </GuideLink>
        </InfoPopup>
      </p>
      {activeRoms.map(([rom, label]) => {
        const romStart = presetFrames ? genRomStartFrame(sections, gender, rom, presetFrames) : null
        return (
        <div key={rom} className="space-y-1">
          {activeRoms.length > 1 && <p className="text-sm font-medium">{label}</p>}
          {ART_DIRECTION_CATALOG[rom].map((catalogFrame) => {
            const entry = entryFor(rom, catalogFrame.frame, catalogFrame.name)
            const baseMorphs = baseFrameMorphs(rom, catalogFrame.frame)
            return (
              <ArtDirectionFrameRow
                key={`${rom}-${catalogFrame.frame}`}
                catalogFrame={catalogFrame}
                absoluteFrame={romStart === null ? null : romStart + catalogFrame.frame}
                entry={entry}
                overridden={baseConfig !== undefined && morphKey(entry.morphs) !== morphKey(baseMorphs)}
                onReset={() => commit({ ...entry, morphs: baseMorphs })}
                onCommit={commit}
              />
            )
          })}
        </div>
        )
      })}
    </div>
  )
}

function ArtDirectionFrameRow({
  catalogFrame,
  absoluteFrame,
  entry,
  overridden,
  onReset,
  onCommit,
}: {
  catalogFrame: (typeof ART_DIRECTION_CATALOG)['gp' | 'dk'][number]
  /** Absolute timeline frame, or null when the preset lengths couldn't be measured. */
  absoluteFrame: number | null
  entry: ArtDirectionFrame
  /** This frame's morphs differ from the primary scene's — a per-scene override. */
  overridden: boolean
  /** Restore this frame's morphs to the primary scene's (the override reset). */
  onReset: () => void
  onCommit: (entry: ArtDirectionFrame) => void
}) {
  const [open, setOpen] = useState(false)
  const hasMorphs = entry.morphs.length > 0
  const nextNode =
    entry.morphs[entry.morphs.length - 1]?.node ??
    (entry.rom === 'gp' ? 'GoldenPalace_G9' : DK_NODE)
  const repeated = repeatedMorphs(entry.morphs)
  const { corrective } = catalogFrame
  const offerCorrective =
    corrective !== undefined && !entry.morphs.some((m) => m.prop === corrective)

  function patchMorph(index: number, patch: Partial<Morph>) {
    onCommit({
      ...entry,
      morphs: entry.morphs.map((m, mi) => (mi === index ? { ...m, ...patch } : m)),
    })
  }

  return (
    <div className={cn('rounded-md border', overridden && 'border-daz-green')}>
      {/* The accordion button + (when this frame is a per-scene override) the reset
          mark, which sits OUTSIDE the button — a button nested in a button is invalid.
          An overridden frame's row wears the same green tint as an overridden pose row. */}
      <div
        className={cn(
          'flex items-center rounded-md pr-2',
          overridden && 'bg-[color-mix(in_oklab,var(--color-daz-green)_11%,transparent)]',
        )}
      >
        <Pressable
          aria-expanded={open}
          className="flex flex-1 cursor-pointer items-center gap-2 px-2 py-1.5 text-left select-none"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? (
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="w-12 text-right font-mono text-xs text-muted-foreground tabular-nums">
            {absoluteFrame ?? '—'}
          </span>
          <span className={cn('text-sm', overridden && 'text-daz-green')}>{catalogFrame.name}</span>
          {catalogFrame.required && !hasMorphs && (
            <span className="rounded bg-warning-subtle px-1.5 py-0.5 text-xs text-warning">
              required — empty in the preset ROM
            </span>
          )}
          {repeated.length > 0 && (
            <span className="rounded bg-warning-subtle px-1.5 py-0.5 text-xs text-warning">
              same morph twice
            </span>
          )}
          <span
            className={cn(
              'ml-auto text-xs',
              overridden ? 'text-daz-green' : 'text-muted-foreground',
            )}
          >
            {hasMorphs ? `${entry.morphs.length} ${entry.morphs.length === 1 ? 'morph' : 'morphs'}` : 'preset default'}
          </span>
        </Pressable>
        {overridden && (
          <OverrideMark
            overridden
            resetTitle="Reset this frame to the primary scene's art direction"
            onReset={onReset}
          />
        )}
      </div>
      {open && (
        <div className="space-y-1 border-t px-2 py-2">
          {/* Column titles, named like the pose table's morph sub-header. The
              px-2 / w-20 pr-5 boxes mirror the cells' own inputs so each title
              sits flush over its text; the trailing w-6 holds the trash column. */}
          {entry.morphs.length > 0 && (
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <span className="w-44 border border-transparent px-2">Node</span>
              <span className="flex-1 border border-transparent px-2">Parameter name</span>
              <span className="block w-20 border border-transparent pr-5 text-right">Value</span>
              <span className="w-6" />
            </div>
          )}
          {entry.morphs.map((morph, index) => (
            <div key={morph.id} className="flex items-center gap-2">
              <div className="w-44">
                <TextCell
                  value={morph.node}
                  placeholder="GoldenPalace_G9"
                  onCommit={(node) => patchMorph(index, { node })}
                />
              </div>
              <div className="flex-1">
                <MorphNameCell
                  value={morph.prop}
                  placeholder="GP_Anus_Open"
                  onCommit={(prop) => patchMorph(index, { prop })}
                  onPick={(e) => patchMorph(index, { prop: e.name, node: e.node })}
                />
              </div>
              <NumberCell
                value={morph.value}
                onCommit={(value) => patchMorph(index, { value })}
              />
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                title="Remove this morph"
                onClick={() =>
                  onCommit({ ...entry, morphs: entry.morphs.filter((_, mi) => mi !== index) })
                }
              >
                <Trash2 className="size-3 text-destructive" />
              </Button>
            </div>
          ))}
          {repeated.length > 0 && (
            <p className="text-xs text-warning">
              {repeated.join(', ')} {repeated.length === 1 ? 'is' : 'are'} listed more than once.
              Only the last value is used, so remove the others.
            </p>
          )}
          {catalogFrame.holdThrough !== undefined && (
            <p className="text-xs text-muted-foreground">
              Set the fully covered shape here. It stays
              {absoluteFrame === null
                ? ' for the bend and twist frames that follow.'
                : ` through frame ${absoluteFrame + catalogFrame.holdThrough - catalogFrame.frame}, so the bend and twist frames move it.`}
            </p>
          )}
          {/* Same vertical margin as the pose-table expansion's Add-morph button. */}
          <div className="my-4 flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => onCommit({ ...entry, morphs: [...entry.morphs, newMorph(nextNode)] })}
            >
              <Plus className="size-3.5" /> Add morph
            </Button>
            {offerCorrective && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                title={`Adds ${corrective} at full strength. Made for the base Dicktator shape: check it in Daz, and lower the value if it looks wrong.`}
                onClick={() =>
                  onCommit({
                    ...entry,
                    morphs: [...entry.morphs, newMorph(DK_NODE, { prop: corrective })],
                  })
                }
              >
                <Plus className="size-3.5" /> Add DTH corrective
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
