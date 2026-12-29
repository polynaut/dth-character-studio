// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

afterEach(cleanup)

import { RomSections } from './rom-sections'
import { applySceneOverride, defaultSections, sceneOverrideSchema } from '@dth/rom'
import { morphKey } from '#/lib/rom/run-log.ts'

import type { MorphIndexEntry } from '#/lib/rom/api.ts'
import type { RomSections as RomSectionsModel, SceneOverride } from '@dth/rom'

function sectionsWithMultiMorphPose(): RomSectionsModel {
  const sections = defaultSections()
  sections.FBM.enabled = true
  sections.FBM.groups = [
    {
      id: 'g1',
      label: '',
      suffix: 'centre',
      method: 'individual',
    calculateFrom: 'default',
      poses: [
        {
          id: 'p1',
          name: 'SLGlutes SS',
          boneScaleRef: false,
          morphs: [
            { id: 'm1', node: 'Genesis9', prop: 'SL_Glutes SS Left', value: 1 },
            { id: 'm2', node: 'Genesis9', prop: 'SL_Glutes SS Right', value: 1 },
          ],
        },
      ],
    },
  ]
  return sections
}

describe('RomSections multi-morph editor', () => {
  it('shows the morph property names in the expansion', () => {
    render(
      <RomSections
        sections={sectionsWithMultiMorphPose()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        onChange={() => {}}
      />,
    )
    // Open the FBM section accordion.
    fireEvent.click(screen.getByText('Full Body'))
    // Expand the pose's morph list — the sub-header's "Node" info chip marks
    // the editor.
    fireEvent.click(screen.getByTitle('Combine multiple Daz morphs into this single generated morph'))
    expect(screen.getByLabelText('Node — more information')).toBeTruthy()
    // The Parameter name cells are comboboxes (autocomplete) in the expanded sub-rows.
    const values = screen
      .getAllByRole('combobox')
      .map((input) => (input as HTMLInputElement).value)
    expect(values).toContain('SL_Glutes SS Left')
    expect(values).toContain('SL_Glutes SS Right')
  })
})

describe('insert frame between rows (the “+” behind the frame number)', () => {
  it('inserts an empty pose before/after the row, inheriting the neighbor node', () => {
    let next: RomSectionsModel | null = null
    render(
      <RomSections
        sections={sectionsWithMultiMorphPose()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        onChange={(s) => {
          next = s
        }}
      />,
    )
    fireEvent.click(screen.getByText('Full Body'))

    // "Add after" the (only) row → new empty pose at index 1.
    fireEvent.click(screen.getAllByLabelText('Insert a frame here')[0])
    fireEvent.click(screen.getByText('Add after'))
    let poses = next!.FBM.groups[0].poses
    expect(poses).toHaveLength(2)
    expect(poses[1].name).toBe('')
    // Node inherited from the neighboring pose, not a blank default.
    expect(poses[1].morphs[0].node).toBe('Genesis9')

    // "Add before" the same row → new empty pose at index 0 (the sections prop
    // is unchanged between clicks, so this inserts into the original list).
    fireEvent.click(screen.getAllByLabelText('Insert a frame here')[0])
    fireEvent.click(screen.getByText('Add before'))
    poses = next!.FBM.groups[0].poses
    expect(poses).toHaveLength(2)
    expect(poses[0].name).toBe('')
    expect(poses[1].name).toBe('SLGlutes SS')
  })

  it('focuses the new row’s name field once it renders (controlled flow)', () => {
    // A controlled harness — the insert flows through onChange back into the
    // sections prop, so the new row actually renders (like the real editor).
    function Controlled() {
      const [sections, setSections] = useState(sectionsWithMultiMorphPose())
      return (
        <RomSections
          sections={sections}
          genesis="G9"
          gender="female"
          skinning="dqs"
          catalog={{ folder: '', assets: [], error: null }}
          presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
          onChange={setSections}
        />
      )
    }
    render(<Controlled />)
    fireEvent.click(screen.getByText('Full Body'))
    fireEvent.click(screen.getAllByLabelText('Insert a frame here')[0])
    fireEvent.click(screen.getByText('Add after'))

    const active = document.activeElement as HTMLInputElement
    expect(active.getAttribute('data-pose-input')).toBeTruthy()
    expect(active.value).toBe('') // the freshly inserted (empty) pose's name field
  })
})

describe('Morph name autocomplete (scanned index)', () => {
  function sectionsWithSingleMorphPose(): RomSectionsModel {
    const sections = defaultSections()
    sections.FBM.enabled = true
    sections.FBM.groups = [
      {
        id: 'g1',
        label: '',
        suffix: 'centre',
        method: 'individual',
        calculateFrom: 'default',
        poses: [
          {
            id: 'p1',
            name: 'BodyTone',
            boneScaleRef: false,
            morphs: [{ id: 'm1', node: 'Genesis9', prop: '', value: 1 }],
          },
        ],
      },
    ]
    return sections
  }
  const morphIndex: Array<MorphIndexEntry> = [
    { node: 'Genesis9', nodeLabel: 'Genesis 9', label: 'Body Tone', name: 'body_bs_BodyTone' },
    { node: 'GoldenPalace_G9', nodeLabel: 'GoldenPalace_G9', label: 'Spread All', name: 'GP_Spread_All' },
  ]

  it('matches UI label or internal name, tags the hit, and picking sets prop AND node', () => {
    let next: RomSectionsModel | null = null
    render(
      <RomSections
        sections={sectionsWithSingleMorphPose()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        morphIndex={morphIndex}
        onChange={(s) => {
          next = s
        }}
      />,
    )
    fireEvent.click(screen.getByText('Full Body'))
    const input = screen.getByPlaceholderText('body_bs_BodyTone')

    // A UI-label hit ("Body Tone" has a space, the internal name doesn't):
    // the suggestion shows the internal name plus a "UI name" match tag.
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'body tone' } })
    const suggestion = screen.getByText('body_bs_BodyTone').closest('button')!
    expect(suggestion.textContent).toContain('UI name')
    expect(suggestion.textContent).toContain('Genesis9')
    // …and the matched substring is visibly highlighted (in the label here —
    // the internal name has an underscore where the query has a space).
    expect(within(suggestion).getByText('Body Tone', { selector: 'mark' })).toBeTruthy()

    // An internal-name hit on a graft morph — picking it (mousedown, which fires
    // before the input's blur) sets the morph's prop AND its node.
    fireEvent.change(input, { target: { value: 'spread' } })
    // The mark splits the name across text nodes — match on full textContent.
    // Suggestions are listbox options (the cell is a proper combobox now).
    const graft = screen
      .getAllByRole('option')
      .find((b) => b.textContent?.includes('GP_Spread_All'))!
    expect(graft.textContent).toContain('internal')
    // "spread" hits the internal name AND the UI label — both get a highlight.
    expect(within(graft).getAllByText('Spread', { selector: 'mark' })).toHaveLength(2)
    fireEvent.mouseDown(graft)
    const morph = next!.FBM.groups[0].poses[0].morphs[0]
    expect(morph.prop).toBe('GP_Spread_All')
    expect(morph.node).toBe('GoldenPalace_G9')
  })

  it('ignores separators, so Daz and internal spelling can be mixed', () => {
    render(
      <RomSections
        sections={sectionsWithSingleMorphPose()}
        genesis="G9"
        gender="male"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        morphIndex={[
          ...morphIndex,
          {
            node: 'G9Dicktator',
            nodeLabel: 'DicktatorG9',
            label: 'DK_Foreskin Fix_Glans Inflate 1',
            name: 'DK_ForeskinFix_GlansInflate1',
          },
        ]}
        onChange={() => {}}
      />,
    )
    fireEvent.click(screen.getByText('Full Body'))
    const input = screen.getByPlaceholderText('body_bs_BodyTone')
    fireEvent.focus(input)
    for (const value of ['GlansInflate', 'DK_GlansInflate', 'DK_Foreskin Fix_GlansInflate', 'glans inflate 1']) {
      fireEvent.change(input, { target: { value } })
      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
        expect.stringContaining('DK_ForeskinFix_GlansInflate1'),
      ])
    }
    fireEvent.change(input, { target: { value: 'glans deflate' } })
    expect(screen.queryByRole('option')).toBeNull()
  })

  it('stays quiet without an index and below two typed characters', () => {
    render(
      <RomSections
        sections={sectionsWithSingleMorphPose()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        morphIndex={morphIndex}
        onChange={() => {}}
      />,
    )
    fireEvent.click(screen.getByText('Full Body'))
    const input = screen.getByPlaceholderText('body_bs_BodyTone')
    fireEvent.focus(input)
    // One character — no dropdown yet.
    fireEvent.change(input, { target: { value: 'b' } })
    expect(screen.queryByText('body_bs_BodyTone', { selector: 'span' })).toBeNull()
  })
})

describe('per-generation preset availability', () => {
  // A G8.1 catalog: JCM (FAC-capable) exists, GP/DK and Physics don't.
  const g81Catalog = {
    folder: 'X:/DTH/Poses',
    error: null,
    assets: [
      {
        name: 'G8.1 DQS JCM FAC - Base',
        relPath: 'Genesis 8.1/DQS/G8.1 DQS JCM FAC - Base.duf',
        genesis: 'G8.1' as const,
        skinning: 'dqs' as const,
        section: 'JCM' as const,
        includesFac: true,
      },
      {
        name: 'GP9 - Golden Palace',
        relPath: 'Genesis 9/Common/Golden Palace 9/GP9 - Golden Palace.duf',
        genesis: 'G9' as const,
        skinning: null,
        section: 'GEN' as const,
        includesFac: false,
      },
    ],
  }

  it('enabling a section without a preset asset lands on the custom morph list', () => {
    let next: RomSectionsModel | null = null
    render(
      <RomSections
        sections={defaultSections()}
        genesis="G8.1"
        gender="female"
        skinning="dqs"
        catalog={g81Catalog}
        presetFrames={{ base: 328, gp: 0, dk: 0, phys: 0 }}
        onChange={(s) => {
          next = s
        }}
      />,
    )
    // Toggle each section via its own header. PHY (preset-first like GEN, and
    // still hand-toggled — GEN's switch is scene-gated now): no PHY asset for
    // G8.1, so enabling lands on the custom morph list.
    const phy = screen.getByText('Physics').closest('div') as HTMLElement
    fireEvent.click(within(phy).getByRole('switch'))
    expect(next!.PHY.enabled).toBe(true)
    expect(next!.PHY.mode).toBe('custom') // no Physics preset for G8.1 — not offered

    // FAC exists for G8.1 (FAC-variant JCM base): enabling keeps preset mode.
    const exp = screen.getByText('Expressions').closest('div') as HTMLElement
    fireEvent.click(within(exp).getByRole('switch')) // EXP is custom-only anyway
    expect(next!.EXP.mode).toBe('custom')
  })

  it('flags a legacy character that still has an unavailable preset enabled', () => {
    const sections = defaultSections()
    sections.GEN.enabled = true // pre-G8-support character, GEN preset from an old prefill
    render(
      <RomSections
        sections={sections}
        genesis="G8.1"
        gender="female"
        skinning="dqs"
        catalog={g81Catalog}
        presetFrames={null}
        onChange={() => {}}
      />,
    )
    const chip = screen.getByText('no G8.1 asset')
    expect(chip.title).toContain('generation will fail')
  })
})

describe('pose Name validation (Houdini-safe)', () => {
  it('flags invalid characters without rewriting the value', () => {
    let next: RomSectionsModel | null = null
    render(
      <RomSections
        sections={sectionsWithMultiMorphPose()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        onChange={(s) => {
          next = s
        }}
      />,
    )
    fireEvent.click(screen.getByText('Full Body'))
    const nameInput = document.querySelector<HTMLInputElement>('input[data-pose-input]')!

    // Invalid chars: flagged live, committed AS TYPED (never silently rewritten).
    fireEvent.change(nameInput, { target: { value: 'Glute Up-Down (v2)!' } })
    expect(nameInput.getAttribute('aria-invalid')).toBe('true')
    expect(nameInput.title).toContain('letters, numbers and underscores')
    fireEvent.blur(nameInput)
    expect(next!.FBM.groups[0].poses[0].name).toBe('Glute Up-Down (v2)!')

    // Underscores are fine — no flag.
    fireEvent.change(nameInput, { target: { value: 'Belly_Muscular2' } })
    expect(nameInput.getAttribute('aria-invalid')).toBeNull()
  })

  it('a blocked save focuses the flagged name, not the first empty (optional FBX) field', async () => {
    // A pose whose name is non-empty but Houdini-invalid (a space) — the old
    // "focus the first empty input" jumped to the empty FBX field instead.
    const sections = sectionsWithMultiMorphPose()
    sections.FBM.groups[0].poses[0].name = 'Body Tone'
    // jsdom has no real layout; stub scrollIntoView so the reveal effect runs.
    Element.prototype.scrollIntoView = () => {}
    render(
      <RomSections
        sections={sections}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        revealPose={{ section: 'FBM', poseId: 'p1', nonce: 1 }}
        onChange={() => {}}
      />,
    )
    // The reveal effect opens the section and focuses through a double rAF.
    await waitFor(() => {
      const active = document.activeElement as HTMLElement | null
      expect(active?.getAttribute('aria-invalid')).toBe('true')
      expect(active?.getAttribute('data-pose-input')).toBe('p1')
    })
  })
})

describe('scene override mode', () => {
  // A controlled harness like the character page: the override record lives in
  // state and RomSections edits it; the base sections are handed in fixed so
  // any base edit would be visible via onSectionsChange. The record starts
  // EMPTY — { scenePath, rom: {}, hair: [] } is exactly what
  // sceneOverrideSchema.parse mints for a fresh scene (schema v24: panels are
  // presence-armed, all ROM divergence lives section-keyed on `rom`).
  function OverrideHarness({
    onOverrideChange,
    onSectionsChange,
  }: {
    onOverrideChange: (next: SceneOverride) => void
    onSectionsChange: () => void
  }) {
    const [override, setOverride] = useState<SceneOverride>(() =>
      sceneOverrideSchema.parse({ scenePath: 'X:/scenes/Beach.duf' }),
    )
    return (
      <RomSections
        sections={sectionsWithMultiMorphPose()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        override={{
          data: override,
          onChange: (next) => {
            setOverride(next)
            onOverrideChange(next)
          },
        }}
        onChange={onSectionsChange}
      />
    )
  }

  it('exposes insert menus, drag handles and a per-scene delete on base rows', () => {
    render(<OverrideHarness onOverrideChange={() => {}} onSectionsChange={() => {}} />)
    fireEvent.click(screen.getByText('Full Body'))
    expect(screen.getAllByLabelText('Insert a frame here').length).toBeGreaterThan(0)
    expect(screen.getAllByTitle('Drag to reorder').length).toBeGreaterThan(0)
    // A base row can be deleted for this scene (a structural edit that escalates).
    expect(screen.getByRole('button', { name: 'Delete this frame for this scene' })).toBeTruthy()
    // Nothing to reset until a value edit arms the row.
    expect(screen.queryByTitle('Reset this frame to the base ROM')).toBeNull()
  })

  it('inserting a frame escalates the whole section to a scene override', () => {
    let latest: SceneOverride | null = null
    let sectionsChanged = false
    render(
      <OverrideHarness
        onOverrideChange={(next) => (latest = next)}
        onSectionsChange={() => (sectionsChanged = true)}
      />,
    )
    fireEvent.click(screen.getByText('Full Body'))
    fireEvent.click(screen.getAllByLabelText('Insert a frame here')[0])
    fireEvent.click(screen.getByText('Add after'))
    // The scene now OWNS the section — the whole config snapshotted (with the
    // extra frame) into `owned` at the one rom key; the sparse layers and the
    // enable overlay are cleared at that same key.
    const entry = latest!.rom.FBM!
    expect(entry.owned).toBeDefined()
    expect(entry.owned!.groups[0].poses).toHaveLength(2)
    expect(entry.replaced).toEqual([])
    expect(entry.added).toEqual([])
    expect(entry.enabled).toBeUndefined()
    // The base sections are never touched by a scene override.
    expect(sectionsChanged).toBe(false)
    // The section title now carries the green reset-all control.
    expect(screen.getByTitle("Reset this section to the primary scene's ROM")).toBeTruthy()
  })

  it('deleting a base frame escalates, and the section reset restores the primary', () => {
    let latest: SceneOverride | null = null
    render(
      <OverrideHarness onOverrideChange={(next) => (latest = next)} onSectionsChange={() => {}} />,
    )
    fireEvent.click(screen.getByText('Full Body'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete this frame for this scene' }))
    expect(latest!.rom.FBM?.owned).toBeDefined()
    expect(latest!.rom.FBM!.owned!.groups[0].poses).toHaveLength(0)
    // The section-title reset deletes the whole rom entry for the section.
    fireEvent.click(screen.getByTitle("Reset this section to the primary scene's ROM"))
    expect(latest!.rom.FBM).toBeUndefined()
    expect(Object.keys(latest!.rom)).toHaveLength(0)
  })

  it('editing a base row arms it as an override; reset drops it', () => {
    let sectionsChanged = false
    let latest: SceneOverride | null = null
    render(
      <OverrideHarness
        onOverrideChange={(next) => {
          latest = next
        }}
        onSectionsChange={() => {
          sectionsChanged = true
        }}
      />,
    )
    fireEvent.click(screen.getByText('Full Body'))

    // Editing the base row's name arms it: an override copy (keyed by the base pose
    // id) lands in rom.FBM.replaced, the base stays fixed.
    const nameInput = document.querySelector<HTMLInputElement>('input[data-pose-input]')!
    fireEvent.change(nameInput, { target: { value: 'BeachGlutes' } })
    fireEvent.blur(nameInput)
    expect(latest!.rom.FBM?.replaced).toHaveLength(1)
    expect(latest!.rom.FBM!.replaced[0]).toMatchObject({ id: 'p1', name: 'BeachGlutes' })
    expect(latest!.rom.FBM?.owned).toBeUndefined() // stayed sparse
    expect(sectionsChanged).toBe(false)

    // The row now offers a reset → dropping the copy leaves the entry carrying
    // nothing, so the whole rom key prunes with it.
    fireEvent.click(screen.getByTitle('Reset this frame to the base ROM'))
    expect(latest!.rom.FBM).toBeUndefined()
  })

  it('a sparse per-row edit makes the section title diverge; the section reset clears it', () => {
    let latest: SceneOverride | null = null
    render(<OverrideHarness onOverrideChange={(next) => (latest = next)} onSectionsChange={() => {}} />)
    fireEvent.click(screen.getByText('Full Body'))
    // No divergence yet → the section title carries no reset-all control.
    expect(screen.queryByTitle("Reset this section to the primary scene's ROM")).toBeNull()

    // A pure VALUE edit (no structural change, no escalation) still counts as an
    // override: the section title now shows the green reset-all.
    const nameInput = document.querySelector<HTMLInputElement>('input[data-pose-input]')!
    fireEvent.change(nameInput, { target: { value: 'BeachGlutes' } })
    fireEvent.blur(nameInput)
    expect(latest!.rom.FBM?.replaced).toHaveLength(1)
    expect(latest!.rom.FBM?.owned).toBeUndefined() // stayed sparse — not escalated
    const sectionReset = screen.getByTitle("Reset this section to the primary scene's ROM")

    // The section reset clears the sparse override too (not just escalations).
    fireEvent.click(sectionReset)
    expect(latest!.rom.FBM).toBeUndefined()
    expect(screen.queryByTitle("Reset this section to the primary scene's ROM")).toBeNull()
  })

  it('an appended frame makes the section title diverge (green reset-all)', () => {
    let latest: SceneOverride | null = null
    render(<OverrideHarness onOverrideChange={(next) => (latest = next)} onSectionsChange={() => {}} />)
    fireEvent.click(screen.getByText('Full Body'))
    fireEvent.click(screen.getByText('Add morph'))
    expect(latest!.rom.FBM?.added).toHaveLength(1)
    // An added frame is a divergence from the primary → section title goes green;
    // the reset deletes the whole rom entry.
    fireEvent.click(screen.getByTitle("Reset this section to the primary scene's ROM"))
    expect(latest!.rom.FBM).toBeUndefined()
  })

  it('a value edited back to the base row un-arms it (no lingering green override)', () => {
    let latest: SceneOverride | null = null
    render(<OverrideHarness onOverrideChange={(next) => (latest = next)} onSectionsChange={() => {}} />)
    fireEvent.click(screen.getByText('Full Body'))
    const boneScale = screen.getByTitle(
      'This morph scales bones — export a reference-skeleton FBX for it',
    )
    // Toggle bone scale ON → the base row arms as a per-scene override.
    fireEvent.click(boneScale)
    expect(latest!.rom.FBM?.replaced).toHaveLength(1)
    expect(latest!.rom.FBM!.replaced[0].boneScaleRef).toBe(true)
    // Toggle it OFF again → the override now matches the base row, so it's dropped
    // (rather than lingering as a no-op copy) — and the entry left carrying
    // nothing prunes from `rom` entirely.
    fireEvent.click(boneScale)
    expect(latest!.rom.FBM).toBeUndefined()
  })

  it('Add morph appends an override frame at the group end, marked new and removable', () => {
    let latest: SceneOverride | null = null
    render(<OverrideHarness onOverrideChange={(next) => (latest = next)} onSectionsChange={() => {}} />)
    fireEvent.click(screen.getByText('Full Body'))
    fireEvent.click(screen.getByText('Add morph'))
    expect(latest!.rom.FBM?.added).toEqual([
      expect.objectContaining({ groupId: 'g1', poses: [expect.objectContaining({ name: '' })] }),
    ])

    // Added frame: frame number continues after the base row (328 → 329), it's
    // flagged NEW with a green "*", and it carries BOTH controls a base row has —
    // the green reset handle and the red bin — each of which just removes it (there's
    // no base ROM frame to fall back to).
    expect(screen.getByText('329')).toBeTruthy()
    expect(
      screen.getByTitle("New frame for this scene — not in the primary scene's ROM"),
    ).toBeTruthy()
    expect(
      screen.getByTitle('Reset this added frame — removes it (not in the primary scene)'),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Delete this added frame for this scene' }))
    // The last addition removed leaves the entry carrying nothing → it prunes.
    expect(latest!.rom.FBM).toBeUndefined()
  })

  it('disabling a section for the scene stores an enable overlay + green reset', () => {
    let latest: SceneOverride | null = null
    render(<OverrideHarness onOverrideChange={(next) => (latest = next)} onSectionsChange={() => {}} />)
    // FBM is enabled on the base and not overridden yet.
    expect(screen.queryByTitle("Reset this section to the primary scene's ROM")).toBeNull()

    // The FBM section's enable toggle (scoped to its header so the other enabled
    // sections' switches don't collide).
    const header = screen.getByText('Full Body').closest('div') as HTMLElement
    fireEvent.click(within(header).getByRole('switch'))

    // Only the per-section enable overlay is stored — no owned config, no rows.
    expect(latest!.rom.FBM).toEqual({ enabled: false, replaced: [], added: [] })

    // The title now carries the green reset-all; it restores the primary on/off state.
    fireEvent.click(screen.getByTitle("Reset this section to the primary scene's ROM"))
    expect(latest!.rom.FBM).toBeUndefined()
  })

  it('enabling a base-disabled section for the scene stores enabled: true', () => {
    let latest: SceneOverride | null = null
    render(<OverrideHarness onOverrideChange={(next) => (latest = next)} onSectionsChange={() => {}} />)
    // EXP is disabled on the base — flip it on for this scene.
    const header = screen.getByText('Expressions').closest('div') as HTMLElement
    fireEvent.click(within(header).getByRole('switch'))
    expect(latest!.rom.EXP).toEqual({ enabled: true, replaced: [], added: [] })
    // Toggling back to the base value drops the overlay — and with it the entry.
    fireEvent.click(within(header).getByRole('switch'))
    expect(latest!.rom.EXP).toBeUndefined()
  })

  it('never touches the base sections when a section is toggled for a scene', () => {
    let sectionsChanged = false
    render(
      <OverrideHarness
        onOverrideChange={() => {}}
        onSectionsChange={() => (sectionsChanged = true)}
      />,
    )
    const header = screen.getByText('Full Body').closest('div') as HTMLElement
    fireEvent.click(within(header).getByRole('switch'))
    expect(sectionsChanged).toBe(false)
  })

  it('a section disabled for the scene keeps its rows at their absolute frames (no reset to 1)', () => {
    render(<OverrideHarness onOverrideChange={() => {}} onSectionsChange={() => {}} />)
    fireEvent.click(screen.getByText('Full Body')) // expand FBM
    // Enabled: the base row sits at absolute frame 328 (after the 328-frame base ROM).
    expect(screen.getByText('328')).toBeTruthy()
    // Disable FBM for the scene — its rows stay in place, they're just not generated.
    const header = screen.getByText('Full Body').closest('div') as HTMLElement
    fireEvent.click(within(header).getByRole('switch'))
    // The frame number must NOT collapse to 1 — still 328.
    expect(screen.getByText('328')).toBeTruthy()
  })

  it('editing a section CONFIG field (JCM custom path) owns the section for the scene', () => {
    // A JCM section in custom mode → an editable base-ROM path Input. On a non-primary
    // scene editing it escalates the section to an owned config (per-scene), stores the
    // path there, and shows the green section reset — WITHOUT touching the base.
    let latest: SceneOverride | null = null
    let sectionsChanged = false
    function JcmHarness() {
      const [override, setOverride] = useState(() =>
        sceneOverrideSchema.parse({ scenePath: 'X:/scenes/Beach.duf' }),
      )
      const sections = defaultSections()
      sections.JCM = { ...sections.JCM, enabled: true, mode: 'custom', customAssetPath: 'C:/base.duf' }
      return (
        <RomSections
          sections={sections}
          genesis="G9"
          gender="female"
          skinning="dqs"
          catalog={{ folder: '', assets: [], error: null }}
          presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
          override={{
            data: override,
            onChange: (next) => {
              setOverride(next)
              latest = next
            },
          }}
          onChange={() => (sectionsChanged = true)}
        />
      )
    }
    render(<JcmHarness />)
    fireEvent.click(screen.getByText('Joint Corrective'))
    fireEvent.change(screen.getByDisplayValue('C:/base.duf'), { target: { value: 'C:/beach.duf' } })

    expect(latest!.rom.JCM?.owned).toBeDefined()
    expect(latest!.rom.JCM!.owned!.customAssetPath).toBe('C:/beach.duf')
    expect(sectionsChanged).toBe(false)
    expect(screen.getByTitle("Reset this section to the primary scene's ROM")).toBeTruthy()
  })

  // A controlled harness parameterized by its BASE sections — for the enable-toggle /
  // escalation interplay, where the base's on/off state is the whole point.
  function EnableHarness({
    base,
    onLatest,
  }: {
    base: RomSectionsModel
    onLatest: (next: SceneOverride) => void
  }) {
    const [override, setOverride] = useState(() =>
      sceneOverrideSchema.parse({ scenePath: 'X:/scenes/Beach.duf' }),
    )
    return (
      <RomSections
        sections={base}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        override={{
          data: override,
          onChange: (next) => {
            setOverride(next)
            onLatest(next)
          },
        }}
        onChange={() => {}}
      />
    )
  }

  it('re-enabling a section disabled THEN customized is live, not dead (dual-source enabled)', () => {
    // Two sources of truth for `enabled` — the enable overlay and the owned
    // config — must not disagree: escalation bakes the effective (disabled)
    // enabled into the owned config and clears the overlay AT THE SAME rom key,
    // and the toggle on an owned section patches owned.enabled (the overlay's
    // base-relative drop rule can't express the owned resting value). Repro:
    // base FBM on → disable for scene → customize (escalate) → re-enable ⇒ must turn on.
    let latest: SceneOverride | null = null
    const base = sectionsWithMultiMorphPose() // FBM enabled, one pose
    render(<EnableHarness base={base} onLatest={(next) => (latest = next)} />)
    fireEvent.click(screen.getByText('Full Body')) // expand FBM
    const header = () => screen.getByText('Full Body').closest('div') as HTMLElement

    // 1) Disable FBM for the scene → a lightweight enable overlay at the rom key.
    fireEvent.click(within(header()).getByRole('switch'))
    expect(latest!.rom.FBM).toEqual({ enabled: false, replaced: [], added: [] })

    // 2) Customize FBM (insert a frame) → escalates to an owned config; the now-redundant
    // overlay is cleared at the key and the owned config carries the effective enabled:false.
    fireEvent.click(screen.getAllByLabelText('Insert a frame here')[0])
    fireEvent.click(screen.getByText('Add after'))
    expect(latest!.rom.FBM?.owned).toBeDefined()
    expect(latest!.rom.FBM?.enabled).toBeUndefined()
    expect(latest!.rom.FBM!.owned!.enabled).toBe(false)

    // 3) Re-enable FBM → the owned config flips back on (dead toggle would leave it off).
    fireEvent.click(within(header()).getByRole('switch'))
    expect(latest!.rom.FBM!.owned!.enabled).toBe(true)
    expect(applySceneOverride(base, latest!).FBM.enabled).toBe(true)
  })

  // A base with a custom GEN section (one pose) — the bone-count lock's target.
  function baseWithCustomGen(): RomSectionsModel {
    const sections = defaultSections()
    sections.GEN = {
      ...sections.GEN,
      enabled: true,
      mode: 'custom',
      groups: [
        {
          id: 'gen-g1',
          label: 'hip',
          suffix: 'centre',
          method: 'individual',
          calculateFrom: 'default',
          poses: [
            {
              id: 'gen-p1',
              name: 'Spread',
              boneScaleRef: false,
              morphs: [{ id: 'gen-m1', node: 'GoldenPalace_G9', prop: 'GP_Spread', value: 1 }],
            },
          ],
        },
      ],
    }
    return sections
  }

  it('GEN keeps a dead (scene-gated) toggle on a non-primary scene — but its content IS overridable', () => {
    let latest: SceneOverride | null = null
    render(<EnableHarness base={baseWithCustomGen()} onLatest={(next) => (latest = next)} />)

    // The enable toggle is disabled (it follows the primary scene's geograft on
    // every scene); clicking it stores nothing (backstop).
    const header = screen.getByText('Genitalia').closest('div') as HTMLElement
    const toggle = within(header).getByRole<HTMLButtonElement>('switch')
    expect(toggle.disabled).toBe(true)
    // The enable rules live in the "i" popup on the section title now (the
    // disabled Switch carries no tooltip).
    expect(within(header).getByLabelText('Genitalia — more information')).toBeTruthy()
    expect(toggle.title).toBe('')
    fireEvent.click(toggle)
    expect(latest).toBeNull()

    // The CONTENT is a normal per-scene override surface: the body is NOT a
    // disabled fieldset, and a structural edit escalates the section to a
    // scene override — e.g. a different art direction / frame set per outfit.
    fireEvent.click(screen.getByText('Genitalia'))
    const section = screen.getByText('Genitalia').closest('.rounded-lg') as HTMLElement
    expect(section.querySelector('fieldset')?.disabled).toBe(false)
    fireEvent.click(screen.getAllByLabelText('Insert a frame here')[0])
    fireEvent.click(screen.getByText('Add after'))
    expect(latest!.rom.GEN?.owned).toBeDefined()
    // A per-scene enable flip is still refused: no enable overlay was stored and
    // the escalated (owned) config keeps the base's enabled state.
    expect(latest!.rom.GEN?.enabled).toBeUndefined()
    expect(latest!.rom.GEN!.owned!.enabled).toBe(true)
  })

  it('a stale GEN enable-override (pre-gating data) still shows the green mark and resets', () => {
    let latest: SceneOverride | null = null
    function StaleGenHarness() {
      const base = baseWithCustomGen()
      const [override, setOverride] = useState(() =>
        sceneOverrideSchema.parse({
          scenePath: 'X:/scenes/Beach.duf',
          rom: { GEN: { owned: { ...base.GEN, enabled: false } } },
        }),
      )
      return (
        <RomSections
          sections={base}
          genesis="G9"
          gender="female"
          skinning="dqs"
          catalog={{ folder: '', assets: [], error: null }}
          presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
          override={{
            data: override,
            onChange: (next) => {
              setOverride(next)
              latest = next
            },
          }}
          onChange={() => {}}
        />
      )
    }
    render(<StaleGenHarness />)
    // The stale divergence must stay escapable: the green section reset drops it.
    fireEvent.click(screen.getByTitle("Reset this section to the primary scene's ROM"))
    expect(latest!.rom.GEN).toBeUndefined()
  })

  it("GEN's toggle is scene-gated on the PRIMARY scene too — auto state, never hand-toggled", () => {
    let next: RomSectionsModel | null = null
    render(
      <RomSections
        sections={baseWithCustomGen()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        onChange={(s) => {
          next = s
        }}
      />,
    )
    const header = screen.getByText('Genitalia').closest('div') as HTMLElement
    const toggle = within(header).getByRole<HTMLButtonElement>('switch')
    expect(toggle.disabled).toBe(true)
    // The "i" popup on the section title explains where the state comes from.
    expect(within(header).getByLabelText('Genitalia — more information')).toBeTruthy()
    // Clicking (dispatched events reach disabled controls in jsdom) stores
    // nothing — the enabled state only ever comes from primarySceneDerivation.
    fireEvent.click(toggle)
    expect(next).toBeNull()
  })

  it('disabling a section enabled THEN customized on a base-off section actually turns it off (mirror)', () => {
    // Mirror of the above: base FBM off → enable for scene → customize (escalate) →
    // disable ⇒ the section must go off, not keep generating the frames the user cut.
    let latest: SceneOverride | null = null
    const base = sectionsWithMultiMorphPose()
    base.FBM.enabled = false // base-disabled, but keeps its pose row so we can escalate
    render(<EnableHarness base={base} onLatest={(next) => (latest = next)} />)
    fireEvent.click(screen.getByText('Full Body')) // expand FBM
    const header = () => screen.getByText('Full Body').closest('div') as HTMLElement

    // 1) Enable FBM for the scene → an enable overlay at the rom key.
    fireEvent.click(within(header()).getByRole('switch'))
    expect(latest!.rom.FBM).toEqual({ enabled: true, replaced: [], added: [] })

    // 2) Customize (insert a frame) → escalate. Overlay cleared, owned enabled:true.
    fireEvent.click(screen.getAllByLabelText('Insert a frame here')[0])
    fireEvent.click(screen.getByText('Add after'))
    expect(latest!.rom.FBM?.enabled).toBeUndefined()
    expect(latest!.rom.FBM!.owned!.enabled).toBe(true)

    // 3) Disable → the owned config flips off (not swallowed by a stale overlay).
    fireEvent.click(within(header()).getByRole('switch'))
    expect(latest!.rom.FBM!.owned!.enabled).toBe(false)
    expect(applySceneOverride(base, latest!).FBM.enabled).toBe(false)
  })
})

describe('Modify JCM frames (jcmMorphMods grid)', () => {
  it('adds a rule and edits a drive through the grid', () => {
    let mods: Array<import('@dth/rom').JcmMorphMod> = [
      {
        id: 'rule-0',
        boneLabel: 'Left Thigh Bend',
        axis: 'XRotate',
        drives: [
          { id: 'drive-0', morphName: '', range: { angle: { start: 0, end: 90 }, value: { start: 0, end: 1 } } },
        ],
      },
    ]
    render(
      <RomSections
        sections={defaultSections()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 0, dk: 0, phys: 0 }}
        jcmMorphMods={mods}
        onJcmMorphModsChange={(next) => {
          mods = next
        }}
        onChange={() => {}}
      />,
    )
    // Open the JCM section, then the optional grid.
    fireEvent.click(screen.getByText('Joint Corrective'))
    fireEvent.click(screen.getByText('Modify JCM frames'))

    // The existing rule renders: bone, axis, and the drive's morph-name cell.
    expect(screen.getByDisplayValue('Left Thigh Bend')).toBeTruthy()
    const morphInput = screen.getByPlaceholderText('body_bs_CalfFlex')
    fireEvent.change(morphInput, { target: { value: 'body_cbs_ThighFlex' } })
    fireEvent.blur(morphInput)
    expect(mods[0].drives[0].morphName).toBe('body_cbs_ThighFlex')

    // Add a second rule — an empty XRotate rule (with a fresh id) appears.
    fireEvent.click(screen.getByText('Add rule'))
    expect(mods).toHaveLength(2)
    expect(mods[1]).toMatchObject({ boneLabel: '', axis: 'XRotate', drives: [] })
    expect(typeof mods[1].id).toBe('string')
    expect(mods[1].id).not.toBe('')
  })

  it('Clear empties the rule list, gated behind the confirm modal', () => {
    let mods: Array<import('@dth/rom').JcmMorphMod> = [
      { id: 'rule-0', boneLabel: 'Left Thigh Bend', axis: 'XRotate', drives: [] },
    ]
    render(
      <RomSections
        sections={defaultSections()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 0, dk: 0, phys: 0 }}
        jcmMorphMods={mods}
        onJcmMorphModsChange={(next) => {
          mods = next
        }}
        onChange={() => {}}
      />,
    )
    fireEvent.click(screen.getByText('Joint Corrective'))
    fireEvent.click(screen.getByText('Modify JCM frames'))
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    // The modal gates the clear — nothing happened yet.
    expect(mods).toHaveLength(1)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Clear all rules?')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }))
    expect(mods).toEqual([])
  })
})

describe('disabled section content is read-only', () => {
  it('the body fieldset is natively disabled with a forbidden cursor; the enable toggle stays outside', () => {
    const sections = sectionsWithMultiMorphPose()
    sections.FBM.enabled = false
    const { container } = render(
      <RomSections
        sections={sections}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        onChange={() => {}}
      />,
    )
    fireEvent.click(screen.getByText('Full Body'))
    // The fieldset disable is THE read-only mechanism: it kills every native
    // control inside (fields, checkboxes, add/remove buttons) in a real
    // browser — here we pin the attribute + the cursor. Disabled buttons still
    // RECEIVE pointer events in Chromium, so dnd-kit's drag handles need the
    // explicit pointer-events kill or a disabled section stays reorderable.
    const fieldset = container.querySelector('fieldset')!
    expect(fieldset.disabled).toBe(true)
    expect(fieldset.className).toContain('cursor-not-allowed')
    expect(fieldset.className).toContain('[&_button]:pointer-events-none')
    // The enable switch must NOT be caught by it — it lives in the header.
    expect(fieldset.querySelector('[role="switch"]')).toBeNull()

    // An ENABLED section's body is not disabled.
    fireEvent.click(screen.getByText('Joint Corrective'))
    const fieldsets = Array.from(container.querySelectorAll('fieldset'))
    expect(fieldsets.some((f) => !f.disabled)).toBe(true)
  })
})

describe('section header click target', () => {
  it('the whole header row toggles the accordion — the summary text does not', () => {
    render(
      <RomSections
        sections={sectionsWithMultiMorphPose()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        onChange={() => {}}
      />,
    )
    // Click the header ROW itself (the title button's parent, so the event
    // target is the row, not the button) — the section opens.
    const header = screen.getByText('Full Body').closest('div')!
    fireEvent.click(header)
    expect(screen.getByText('Import from Daz scene')).toBeTruthy()
    // The summary text hugs the enable switch — clicking it must NOT flip the
    // accordion back (data-accordion-ignore).
    fireEvent.click(screen.getByText(/custom · 1 group/))
    expect(screen.getByText('Import from Daz scene')).toBeTruthy()
    // The title button still works as the accessible control (its own click
    // toggles; the row handler defers to it instead of double-firing).
    fireEvent.click(screen.getByText('Full Body'))
    expect(screen.queryByText('Import from Daz scene')).toBeNull()
  })
})

describe('Clear a custom section', () => {
  it('empties the whole custom definition, gated behind the confirm modal', () => {
    let next: RomSectionsModel | null = null
    render(
      <RomSections
        sections={sectionsWithMultiMorphPose()}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        onChange={(s) => {
          next = s
        }}
      />,
    )
    fireEvent.click(screen.getByText('Full Body'))
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    // The modal gates the clear — nothing happened yet; Cancel keeps everything.
    expect(next).toBeNull()
    let dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Clear Full Body?')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(next).toBeNull()
    // Confirmed clear drops every group and frame of the section.
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear' }))
    expect(next!.FBM.groups).toEqual([])
  })
})

describe('failed-morph row marking (run report)', () => {
  const FAILED_TITLE = 'This morph failed in the last ROM run — see the report above'

  /** Two FBM poses walking different morphs — the second one is the failure. */
  function twoPoseSections(): RomSectionsModel {
    const sections = defaultSections()
    sections.FBM.enabled = true
    sections.FBM.groups = [
      {
        id: 'g1',
        label: '',
        suffix: 'centre',
        method: 'individual',
        calculateFrom: 'default',
        poses: [
          {
            id: 'p1',
            name: 'ArmsMuscular',
            boneScaleRef: false,
            morphs: [{ id: 'm1', node: 'Genesis9', prop: 'Arms Muscular', value: 1 }],
          },
          {
            id: 'p2',
            name: 'BreastsHeavy',
            boneScaleRef: false,
            morphs: [{ id: 'm2', node: 'Genesis9', prop: 'PBMBreastsHeavy', value: 1 }],
          },
        ],
      },
    ]
    return sections
  }

  /** Controlled wrapper so a row delete really removes the pose. */
  function Harness() {
    const [sections, setSections] = useState(twoPoseSections)
    return (
      <RomSections
        sections={sections}
        genesis="G9"
        gender="female"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        failedMorphKeys={new Set([morphKey('Genesis9', 'PBMBreastsHeavy')])}
        onChange={setSections}
      />
    )
  }

  it('marks the row by the morph it walks, not by its position', () => {
    render(<Harness />)
    fireEvent.click(screen.getByText('Full Body'))
    const marked = screen.getAllByTitle(FAILED_TITLE)
    expect(marked).toHaveLength(1)
    expect(marked[0].getAttribute('data-pose-id')).toBe('p2')
  })

  it('keeps the same morph marked after the row above it is deleted', () => {
    // The reported regression: the run log stores frame NUMBERS, and matching
    // rows by their recomputed frame kept the same POSITION red through
    // deletions — whatever morph had moved into it. Identity matching must
    // keep the marking on the failing morph's row as the list renumbers.
    render(<Harness />)
    fireEvent.click(screen.getByText('Full Body'))
    fireEvent.click(screen.getAllByLabelText('Remove pose')[0])
    const marked = screen.getAllByTitle(FAILED_TITLE)
    expect(marked).toHaveLength(1)
    expect(marked[0].getAttribute('data-pose-id')).toBe('p2')
  })
})

describe('RomSections Dicktator art direction', () => {
  function Harness({ onSections }: { onSections: (s: RomSectionsModel) => void }) {
    const [sections, setSections] = useState(() => {
      const s = defaultSections()
      s.GEN.enabled = true
      s.GEN.mode = 'preset'
      return s
    })
    return (
      <RomSections
        sections={sections}
        genesis="G9"
        gender="male"
        skinning="dqs"
        catalog={{ folder: '', assets: [], error: null }}
        presetFrames={{ base: 328, gp: 104, dk: 54, phys: 43 }}
        onChange={(next) => {
          setSections(next)
          onSections(next)
        }}
      />
    )
  }

  it("adds the frame's DTH corrective, once", () => {
    let latest: RomSectionsModel | undefined
    render(<Harness onSections={(s) => (latest = s)} />)
    fireEvent.click(screen.getByText('Genitalia'))
    fireEvent.click(screen.getByText('ScrotumBendLeft'))
    fireEvent.click(screen.getByRole('button', { name: 'Add DTH corrective' }))
    expect(latest?.GEN.artDirection).toMatchObject([
      {
        rom: 'dk',
        frame: 15,
        name: 'ScrotumBendLeft',
        morphs: [{ node: 'DicktatorG9', prop: 'dth_dk9_scrotum_side_left', value: 1 }],
      },
    ])
    expect(screen.queryByRole('button', { name: 'Add DTH corrective' })).toBeNull()
  })

  it('says so when one frame lists the same morph twice', () => {
    render(<Harness onSections={() => {}} />)
    fireEvent.click(screen.getByText('Genitalia'))
    fireEvent.click(screen.getByText('ScrotumStretch'))
    const addMorph = () => fireEvent.click(screen.getByRole('button', { name: 'Add morph' }))
    addMorph()
    addMorph()
    // Two rows still waiting for a name are not a repeat.
    expect(screen.queryByText('same morph twice')).toBeNull()
    for (let i = 0; i < 2; i++) {
      const cell = screen.getAllByPlaceholderText('GP_Anus_Open')[i]
      fireEvent.change(cell, { target: { value: 'DK_Test' } })
      fireEvent.blur(cell)
    }
    expect(screen.getByText('same morph twice')).toBeTruthy()
    expect(screen.getByText(/DK_Test is listed more than once/)).toBeTruthy()
  })

  it('offers none on a frame DTH ships no corrective for', () => {
    render(<Harness onSections={() => {}} />)
    fireEvent.click(screen.getByText('Genitalia'))
    fireEvent.click(screen.getByText('ScrotumStretch'))
    expect(screen.getByRole('button', { name: 'Add morph' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add DTH corrective' })).toBeNull()
  })
})
