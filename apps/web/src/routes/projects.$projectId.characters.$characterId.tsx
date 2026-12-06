import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createFileRoute, notFound, useRouter } from '@tanstack/react-router'
import { toast } from 'sonner'

import { InfoPopup, Tabs, TabsList, TabsTrigger, useRefetchOnFocus } from '@dth/ui'
import { GuideLink } from '#/components/guide-link.tsx'
import {
  fetchCharacter,
  fetchPoseAssets,
  fetchProductScan,
  fetchProject,
  fetchBoneIndex,
  fetchMorphIndex,
  fetchRomRunLog,
  syncAvatarWithScene,
  fetchSettings,
  fileExists,
  getCharacterPath,
  moveCharacter,
  setActiveProjectDir,
  resolvePresetFrames,
} from '#/lib/rom/api.ts'
import { CharacterProductsTab } from '#/components/character-products-tab.tsx'
import { useImportCharacterZip } from '#/components/character/import-character.tsx'
import { useFileDrop } from '#/lib/file-drop.ts'
import { DetectedFilesBanner } from '#/components/character/detected-files-banner.tsx'
import { DetectedFilesWizard } from '#/components/character/detected-files-wizard.tsx'
import { EditorHeader } from '#/components/character/editor-header.tsx'
import { FrameZeroFields } from '#/components/character/frame-zero-fields.tsx'
import { GroomFields } from '#/components/character/groom-fields.tsx'
import { IdentitySection } from '#/components/character/identity-section.tsx'
import { PreserveFields } from '#/components/character/preserve-fields.tsx'
import { RomEditorSection } from '#/components/character/rom-editor-section.tsx'
import { CharacterOperationsSection } from '#/components/character/operations-section.tsx'
import { RomRunLogReport } from '#/components/character/rom-run-log-report.tsx'
import { SceneFooter, type SceneDockActions } from '#/components/character/scene-footer.tsx'
import { ScriptsSection } from '#/components/character/scripts-section.tsx'
import { NotesEditor } from '#/components/notes-editor.tsx'
import { DazSceneField } from '#/components/daz-scene-field.tsx'
import { HoudiniProjectsField } from '#/components/houdini-projects-field.tsx'
import {
  characterFinalExportDisplay,
  characterFolderDisplay,
  characterScriptsDisplay,
} from '#/lib/character-paths.ts'
import { displayPath, parentDir } from '#/lib/path.ts'
import { failedMorphKeysForScene, matchLinkedScene } from '#/lib/rom/run-log.ts'
import { dimManifestsPathSpec, repointCharacterPaths } from '#/lib/rom/storage.ts'
import { useCharacterDraft } from '#/lib/use-character-draft.ts'
import { useDetectedFiles } from '#/lib/use-detected-files.ts'
import { useFolderMove } from '#/lib/use-folder-move.tsx'
import { useRomRunLog } from '#/lib/use-rom-run-log.ts'
import { useSceneSelection } from '#/lib/use-scene-selection.ts'
import { presetFramesSignature, walkCustomPoses } from '@dth/rom'

import type { BoneIndexEntry, MorphIndexEntry } from '#/lib/rom/api.ts'
import type { Character, PresetFrames, RomSection } from '@dth/rom'

export const Route = createFileRoute('/projects/$projectId/characters/$characterId')({
  // The page's top tabs live in `?tab=` so switching them pushes a history entry
  // — the mouse Back button returns to the previous tab. 'character' is the
  // default, encoded as the ABSENCE of the param (keeps the base URL clean).
  validateSearch: (search: Record<string, unknown>): { tab?: 'products' | 'notes' } =>
    search.tab === 'products' || search.tab === 'notes' ? { tab: search.tab } : {},
  loader: async ({ params, preload }) => {
    const { projectId, characterId: id } = params
    // The route param IS the project's folder — pin it so avatars resolve. NOT on
    // a hover preload though: that mutates window-global state (avatar resolution)
    // for a navigation that may never happen.
    if (!preload) setActiveProjectDir(projectId)
    const character = await fetchCharacter({ data: { projectId, id } })
    if (!character) throw notFound()
    // The Daz scenes folder = the directory holding the primary scene. Tracking
    // its existence lets the editor offer a folder re-link if it was renamed/moved
    // outside the app (distinct from a single scene file going missing).
    const sceneFolder = character.scenePath
      ? character.scenePath.replace(/[\\/][^\\/]*$/, '')
      : ''
    const [
      project,
      settings,
      catalog,
      location,
      sceneExists,
      sceneFolderExists,
      productScan,
      romRunLog,
    ] = await Promise.all([
      fetchProject({ data: { projectId } }),
      fetchSettings(),
      fetchPoseAssets(),
      getCharacterPath({ data: { projectId, id } }),
      character.scenePath
        ? fileExists({ data: { path: character.scenePath } })
        : Promise.resolve(false),
      sceneFolder ? fileExists({ data: { path: sceneFolder } }) : Promise.resolve(false),
      // Ingests whatever the Daz product scan has left in the drop folder, then
      // reads the store back. Runs whether or not the project shows the Products
      // tab — the results are collected regardless; the toggle only decides who
      // gets to look. A hover PRELOAD must not ingest, for the same reason the
      // run log below doesn't: the pickup DELETES the CSVs, and hovering a card
      // would race the Daz script mid-write.
      fetchProductScan({ data: { projectId, id, ingest: !preload } }),
      // The run log the ROM script writes in Daz — re-read on window focus too,
      // so problems show the moment the user switches back to the studio. A
      // hover PRELOAD must not ingest (ingesting deletes the Daz-written file —
      // hovering a card would race Daz mid-write); it reads the stored copy.
      fetchRomRunLog({ data: { projectId, id, ingest: !preload } }),
    ])
    // Preset ROM block lengths, measured live from the actual .duf assets. Null
    // (best-effort) when an included asset can't be read — the editor then shows
    // a notice and generation hard-errors; opening the character never fails.
    const presetFrames = await resolvePresetFrames(character, catalog).catch(() => null)
    return {
      character,
      project,
      settings,
      catalog,
      location,
      sceneExists,
      sceneFolderExists,
      presetFrames,
      productScan,
      romRunLog,
    }
  },
  component: CharacterPageRoute,
})

/**
 * Same scanned morph index, by content? Entries are four short strings each, so
 * a full field compare stays far cheaper than the downstream cost of a false
 * "changed" (re-running the ROM-editor memos over the whole index).
 */
function sameMorphIndex(a: Array<MorphIndexEntry>, b: Array<MorphIndexEntry>): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  return a.every((e, i) => {
    const o = b[i]
    return (
      e.node === o.node && e.name === o.name && e.label === o.label && e.nodeLabel === o.nodeLabel
    )
  })
}

/** Same scanned bone list, by content? (see {@link sameMorphIndex}) — preserves
 *  array identity so the memoized ROM editor doesn't re-render on every focus. */
function sameBoneIndex(a: Array<BoneIndexEntry>, b: Array<BoneIndexEntry>): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  return a.every((e, i) => e.name === b[i].name && e.label === b[i].label)
}

/**
 * Dims + hard-locks its children while the character has no primary Daz scene:
 * `inert` blocks focus, clicks and selection natively (no per-control disabling
 * needed), the opacity signals it. Everything but the Daz-scenes panel (the way
 * to link the scene), Notes and Delete sits inside one of these until the scene
 * that drives generation exists.
 */
function SceneLock({ locked, children }: { locked: boolean; children: ReactNode }) {
  if (!locked) return <>{children}</>
  return (
    <div inert data-scene-lock className="opacity-45">
      {children}
    </div>
  )
}

/**
 * Keys the editor by the character id so it remounts on an editor→editor
 * navigation (e.g. Clone jumping to the new copy). Without this, only the URL
 * param changes — the same `CharacterPage` instance stays mounted and its draft
 * state, seeded from the loader at mount, keeps showing the previous character.
 *
 * The epoch covers the one same-id case: an Import that overwrites this
 * character with a zip carrying the SAME id changes everything on disk but
 * neither the URL nor the key — bumping the epoch forces the remount that
 * reseeds the draft from the freshly imported definition.
 */
function CharacterPageRoute() {
  const { characterId } = Route.useParams()
  const [importEpoch, setImportEpoch] = useState(0)
  return (
    <CharacterPage
      key={`${characterId}:${importEpoch}`}
      onImportRemount={() => setImportEpoch((epoch) => epoch + 1)}
    />
  )
}

function CharacterPage({ onImportRemount }: { onImportRemount: () => void }) {
  const { projectId } = Route.useParams()
  const {
    character: initial,
    project,
    settings,
    catalog,
    location,
    sceneExists,
    sceneFolderExists,
    presetFrames: initialFrames,
    productScan,
    romRunLog: initialRomRunLog,
  } = Route.useLoaderData()
  // A blocked-save validation error, sent to the ROM editor to open its section,
  // scroll the offending pose row in and focus its first empty field.
  /** Name errors from the last blocked save, by pose id — the grid paints the
   *  offending fields (see PoseTableMeta.nameErrors). */
  const [nameErrors, setNameErrors] = useState<
    ReadonlyMap<string, { message: string; name: string }>
  >(new Map())
  const [revealPose, setRevealPose] = useState<{
    section: RomSection
    poseId: string
    nonce: number
  } | null>(null)
  // The draft + save/generate machinery (dirty vs baseline, unsaved-changes
  // guard, save → generate → settle in one paint) lives in the hook; the page
  // only wires a blocked save to the reveal signal above.
  const draft = useCharacterDraft({
    projectId,
    initial,
    onValidationErrors: (errors) => {
      const first = errors[0]
      setRevealPose((prev) => ({
        section: first.section,
        poseId: first.poseId,
        nonce: (prev?.nonce ?? 0) + 1,
      }))
      // Scrolling the row into view is only half of it: the field itself has to
      // SAY it is the problem. The per-cell validator can judge one value (it
      // catches illegal characters) but a duplicate is a fact about two rows, so
      // the whole-character verdict is threaded back to the grid. Reported: the
      // toast named a frame, the page jumped to it, and every field there looked
      // fine.
      //
      // Keyed by pose id, carrying the value that FAILED so the mark clears the
      // moment that row is edited — and only that row.
      const wanted = new Map(
        errors.filter((e) => e.field === 'name' && e.poseId).map((e) => [e.poseId, e.message]),
      )
      const byId = new Map<string, { message: string; name: string }>()
      // The same walk the validator used, so "the pose this error is about" is
      // resolved by the one iterator rather than a second idea of the shape.
      for (const { pose } of walkCustomPoses(draft.character.sections)) {
        const message = wanted.get(pose.id)
        if (message) byId.set(pose.id, { message, name: pose.name })
      }
      setNameErrors(byId)
    },
  })
  const { character, patch } = draft
  // A character created WITHOUT a Daz scene starts locked: every section except
  // the Daz-scenes panel (the way out), Notes and Operations' Delete is inert
  // until the primary scene is linked — nothing here is meaningful before the
  // scene that drives generation exists. Reactive on the draft, so linking
  // unlocks the page in place.
  const sceneLinked = Boolean(character.scenePath)

  // Preset ROM block lengths, re-measured from the .duf assets whenever the
  // preset/custom selections change (kept from the last good measure during a
  // re-measure; null only when an included asset can't be read).
  const [presetFrames, setPresetFrames] = useState<PresetFrames | null>(initialFrames)
  // The active top tab lives in the URL (`?tab=`) so switching pushes a history
  // entry (mouse Back returns to the last tab). 'character' is the default (no
  // param). Products only appears when the project enables Daz Products.
  const navigate = Route.useNavigate()
  const { tab } = Route.useSearch()
  // A stale `?tab=products` URL (history entry, bookmark) with Daz Products
  // meanwhile disabled has no Products trigger to light up — without the
  // fallback the strip rendered with NO tab active while the body already fell
  // back to the character view (see onProductsTab below).
  const activeTab: 'character' | 'products' | 'notes' =
    tab === 'products' && !project?.dazProductsEnabled ? 'character' : (tab ?? 'character')
  // Which Daz scene card is selected — groom lists, the header's scene tag and
  // the per-scene ROM override all follow it (lib/use-scene-selection.ts).
  const sceneSel = useSceneSelection(character, patch)
  // The scene footer names the selected Daz scene once the scene-cards GRID has
  // scrolled off — an IntersectionObserver on that grid (via DazSceneField's
  // `cardsRef`, not the whole panel) drives `show`, so the footer appears the moment
  // the cards leave, not when the "Add scene" button and the rest also clear.
  const scenesRef = useRef<HTMLDivElement>(null)
  // Populated by DazSceneField with its add/unlink flows so the docked scene bar
  // can drive them (its "Add scene" button + per-card unlink).
  const sceneDockActions = useRef<SceneDockActions | null>(null)
  const [scenesOnScreen, setScenesOnScreen] = useState(true)
  useEffect(() => {
    // Measure the cards' viewport position directly rather than via an
    // IntersectionObserver: the editor body's `contain: paint` is an intermediate
    // clip the observer honours, but `rootMargin` only grows the ROOT (viewport),
    // so it can't push the trip point in. getBoundingClientRect is clip-agnostic.
    // Footer shows once the cards' bottom is within 100px of the viewport top — i.e.
    // ~100px before they fully clear the top as you scroll down.
    let raf = 0
    const check = () => {
      raf = 0
      const el = scenesRef.current
      if (el) setScenesOnScreen(el.getBoundingClientRect().bottom > 100)
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check)
    }
    check()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])
  // The ROM run log + the "reveal failed morph" signal for the editor. Failures
  // mark rows by morph identity (node|prop), so they survive row edits — a
  // frame number only describes the ROM as it was when the run happened — and
  // they are scoped to the scene whose run reported them (a failure is a
  // per-scene fact; the SELECTED scene's set is derived below).
  const runLog = useRomRunLog(projectId, initial.id, initialRomRunLog)
  // The SELECTED scene's red-row set: its own bucket plus the untagged runs'
  // (an unsaved scene / pre-v54 log names no scene, so those mark everywhere).
  // Memoized — it feeds the memoized ROM subtree via RomEditorSection.
  const failedMorphKeys = useMemo(
    () => failedMorphKeysForScene(runLog.failedMorphsByScene, sceneSel.effectiveScene),
    [runLog.failedMorphsByScene, sceneSel.effectiveScene],
  )

  // New files saved into the character's folder (unlinked scenes/.hips) —
  // rescanned on focus; a banner offers the add wizard (lib/use-detected-files).
  const detect = useDetectedFiles(projectId, character)
  const [reviewOpen, setReviewOpen] = useState(false)
  const detectedCount = detect.detected.scenes.length + detect.detected.houdini.length

  /** A failed morph clicked in the report: switch to the scene that produced it
   *  FIRST (the failure's red rows only show with that scene selected, and an
   *  override-added row only exists in its own scene's grid), then send the
   *  reveal signal. The log's scene spelling must be resolved to the STORED one
   *  (matchLinkedScene) — selectScene honors nothing else, and a raw log
   *  spelling silently no-oped back to the primary. An untagged run (unsaved
   *  scene / pre-v54 log) or an unlinked scene reveals in place. */
  const revealFailure = useCallback(
    (key: string, scene: string) => {
      const linked = matchLinkedScene(sceneSel.linkedScenes, scene)
      if (linked) sceneSel.selectScene(linked)
      runLog.revealFailedMorph(key)
    },
    [sceneSel, runLog],
  )

  // Scene-derived avatars mirror their source scene's preview, which Daz
  // rewrites on every scene save — re-sync on load and whenever the window
  // regains focus (tabbing back from Daz), so the avatar never goes stale.
  // Custom uploads have no source scene and are never touched.
  useRefetchOnFocus(
    () => {
      void syncAvatarWithScene({ data: { projectId, id: initial.id } })
        .then((changed) => {
          if (changed) draft.syncPersisted(changed)
        })
        // Best-effort: the project share can be briefly unreachable on refocus —
        // the avatar just stays stale until the next focus, never an unhandled
        // rejection.
        .catch(() => {})
    },
    [projectId, initial.id],
    { immediate: true },
  )

  // The scanned morph index for this generation (Build_Genesis_Index.dsa →
  // app-data JSON) powering the Morph-name autocomplete. Loaded on mount and
  // re-read on window focus, so a scan just run in Daz is offered immediately.
  const [morphIndex, setMorphIndex] = useState<Array<MorphIndexEntry>>([])
  useRefetchOnFocus(
    () => {
      // Content-compare before storing: fetchMorphIndex returns a NEW array
      // identity when there is no scan file (or no readable stamp), so a plain
      // setMorphIndex would break the RomEditorSection/RomSections memos and
      // re-lowercase the whole index on every tab-back from Daz. Identity only
      // changes when the data does.
      void fetchMorphIndex(character.genesis).then((entries) =>
        setMorphIndex((prev) => (sameMorphIndex(prev, entries) ? prev : entries)),
      )
    },
    [character.genesis],
    { immediate: true },
  )

  // The scanned bones for this generation (same Build_Genesis_Index index as
  // the morphs), powering the bone autocomplete in the JCM editor. Same
  // load-on-focus + content-compare rationale as the morph index above.
  const [boneIndex, setBoneIndex] = useState<Array<BoneIndexEntry>>([])
  useRefetchOnFocus(
    () => {
      void fetchBoneIndex(character.genesis).then((entries) =>
        setBoneIndex((prev) => (sameBoneIndex(prev, entries) ? prev : entries)),
      )
    },
    [character.genesis],
    { immediate: true },
  )

  // Re-measure the preset ROM block lengths when a preset/custom selection that
  // affects them changes (not on every custom-pose keystroke). Debounced; the
  // last good value is kept until the new one lands, so frame numbers don't
  // flicker. Null only when an included asset can't be read. Which fields count
  // is owned by @dth/rom (next to the path resolution), not hand-mirrored here.
  const presetSignature = presetFramesSignature(character)
  // Seeded with the mount signature: the loader just resolved these exact
  // selections, so the effect must not re-run them 300ms after mount (on a cold
  // network share the per-.duf stats stall). Only a real signature change
  // re-measures; the ref then tracks the last signature a measure was scheduled
  // for.
  const measuredSignatureRef = useRef(presetSignature)
  useEffect(() => {
    if (presetSignature === measuredSignatureRef.current) return
    measuredSignatureRef.current = presetSignature
    let cancelled = false
    const timer = setTimeout(() => {
      resolvePresetFrames(character, catalog)
        .then((frames) => !cancelled && setPresetFrames(frames))
        .catch(() => !cancelled && setPresetFrames(null))
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // character/catalog are captured fresh each render; presetSignature gates re-runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [presetSignature, catalog])

  // The character's folder chip and where the generated scripts land — both
  // derived in lib/character-paths.ts (dim root, bright remainder).
  const folderChip = location ? characterFolderDisplay(location) : null
  const scriptsPath = characterScriptsDisplay(
    settings.dazLibraryFolder,
    character.projectName,
    character.name,
  )
  // The pipeline's FINAL export folder (Houdini networks -> Unreal), shown as
  // the scripts pane's third read-only row. Null without a character folder —
  // the pane's no-folder message covers that case already.
  const finalExportDir =
    location && project && character.exportPath.trim() !== ''
      ? characterFinalExportDisplay(location, project.exportSubdir)
      : null

  // A folder move can repoint the linked scene (it travels with the folder when
  // it lives inside it). Sync just the scene path into the draft + baseline so
  // the Daz scene field stays correct without discarding any unsaved edits.
  function onCharacterMoved(moved: Character) {
    draft.syncPersisted({ scenePath: moved.scenePath })
  }

  // The header folder chip's edit-to-move (the only character-folder mover now),
  // through the lock gate + retry dialog (useFolderMove) so a scene open in Daz
  // surfaces the "close it and continue" prompt.
  const router = useRouter()

  // Import-from-zip (the OVERWRITE wizard): the Operations card's Import
  // button and the page-wide `.dcsc.zip` drop both feed the same flow. The
  // character ENTITY persists through an overwrite (same id, same route) but
  // everything about it changed on disk — bypass the unsaved guard (the edited
  // state no longer exists) and remount by epoch to reseed the draft.
  const importer = useImportCharacterZip({
    projectId,
    target: { id: initial.id, name: initial.name, genesis: initial.genesis, gender: initial.gender },
    onImported: async () => {
      draft.unsavedGuard.bypass()
      await router.invalidate()
      onImportRemount()
    },
  })
  const { id: zipDropId, isOver: zipDropOver } = useFileDrop({
    accept: ['zip'],
    onDrop: (paths) => {
      if (paths[0]) importer.openZip(paths[0])
    },
  })
  const { runMove, dialog: folderMoveDialog } = useFolderMove()
  async function moveCharacterFolder(nextSubdir: string) {
    if (!location) return
    const fileName = location.definitionAbs.split(/[\\/]/).pop() ?? ''
    const subdir = nextSubdir.split(/[\\/]+/).filter(Boolean).join('/')
    const relPath = `${subdir}/${fileName}`
    const { character: moved } = await moveCharacter({
      data: { projectId, id: character.id, relPath },
    })
    await router.invalidate()
    onCharacterMoved(moved)
    toast.success(`Moved to ${displayPath(relPath)}`)
  }
  const folderMove = location
    ? {
        editValue: displayPath(location.relFolder),
        onMove: (next: string) => runMove(() => moveCharacterFolder(next)),
      }
    : null

  // Moving the Daz SCENES folder repoints every in-folder path but reads the
  // character from disk (no unsaved edits) — using settle here would discard
  // unsaved ROM edits AND clear `dirty`, so the unsaved-changes guard would never
  // fire. Instead, repoint the DRAFT's own paths old-dir→new-dir through THE
  // single repoint site (storage's repointCharacterPaths, the same one the move
  // used on disk): a hand-merged field list drifted from it before — it omitted
  // `sections[*].customAssetPath` and `houdiniProjects`, leaving phantom dirty
  // state whose next Save wrote the dead OLD paths back to disk. The updater
  // form runs per copy, so the already-settled baseline (paths at the new dir)
  // no-ops while a draft holding interim edits gets its old paths repointed.
  function onScenesFolderMoved(moved: Character) {
    const newDir = parentDir(moved.scenePath)
    draft.syncPersisted((current) => {
      const oldDir = parentDir(current.scenePath)
      // Already at the new folder (the settled baseline / a no-op move) —
      // nothing to repoint.
      if (!oldDir || !newDir || oldDir.toLowerCase() === newDir.toLowerCase()) return {}
      return repointCharacterPaths(current, oldDir, newDir)
    })
  }

  // When Daz Products is enabled the body splits into two tabs ("Character" /
  // "Products"). We keep both groups mounted and toggle visibility with `hidden`
  // rather than unmounting — cheaper, and it preserves scroll/edit state when
  // switching. Gate on the flag too: if the feature is disabled while the
  // Products tab is active, the character group must not stay hidden.
  const onProductsTab = !!project?.dazProductsEnabled && activeTab === 'products'

  return (
    <main data-filedrop-id={zipDropId} className="p-8 pb-24">
      {zipDropOver && (
        <div className="pointer-events-none fixed inset-4 z-[60] flex items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary/10 text-base font-medium text-primary">
          Drop a character export (.dcsc.zip) to overwrite “{initial.name}”
        </div>
      )}
      {importer.dialog}
      {folderMoveDialog}
      <EditorHeader
        projectId={projectId}
        draft={draft}
        dazLibraryConfigured={Boolean(settings.dazLibraryFolder)}
        unrealProjects={project?.unrealProjects ?? []}
        folderChip={folderChip}
        folderMove={folderMove}
        hasRunProblems={runLog.hasRunProblems}
        hasRunWarnings={runLog.hasRunWarnings}
        onRunStarted={runLog.forgetScenes}
      />

      {/* The editor body is isolated with `contain: layout paint`: when the sticky
          header collapses on scroll its height changes, and without this the whole
          (heavy) form would re-flow every frame on the main thread — the lag. With
          containment the browser only re-positions this one cached layer. The
          popup dialogs are portaled to <body> so this containment doesn't
          become their containing block and break their viewport positioning. */}
      <div className="contain-editor-body">
      {/* Above the tabs, so the report is visible from the Products tab too. */}
      {runLog.romRunLog && runLog.showRunReport && (
        <RomRunLogReport
          romRunLog={runLog.romRunLog}
          onDismiss={() => void runLog.dismiss()}
          onRevealMorph={revealFailure}
        />
      )}

      <Tabs
        value={activeTab}
        onValueChange={(v) =>
          void navigate({ search: v === 'products' || v === 'notes' ? { tab: v } : {} })
        }
        className="mb-6"
      >
        <TabsList>
          <TabsTrigger value="character">Character</TabsTrigger>
          {project?.dazProductsEnabled && <TabsTrigger value="products">Products</TabsTrigger>}
          <TabsTrigger value="notes">Notes</TabsTrigger>
        </TabsList>
      </Tabs>

      {activeTab === 'notes' && (
        <section className="mb-8 rounded-lg border bg-card p-5">
          {/* Freeform character notes (markdown + dropped media) — background,
              art direction, references. Stored as <Name>.notes.md next to the
              definition; media in the project's .dcsmeta/media. */}
          <NotesEditor
            projectId={projectId}
            characterId={initial.id}
            placeholder={`Describe ${character.name}'s background in markdown — drop images or other files right into the editor…`}
          />
        </section>
      )}

      <div className={onProductsTab || activeTab === 'notes' ? 'hidden' : undefined}>
      {detectedCount > 0 && !detect.bannerDismissed && !reviewOpen && (
        <DetectedFilesBanner
          scenes={detect.detected.scenes.length}
          houdini={detect.detected.houdini.length}
          onReview={() => setReviewOpen(true)}
          onDismiss={detect.dismissBanner}
        />
      )}
      {!sceneLinked && (
        <div className="mb-6 flex items-center gap-3 rounded-lg border border-warning-border bg-warning-subtle p-3 text-sm">
          <span aria-hidden className="text-warning">
            ⚠
          </span>
          <span>
            No primary Daz scene linked yet — the editor is locked. Save your scene into the
            character&apos;s scenes folder and link it below to unlock everything.
          </span>
        </div>
      )}
      <section className="mb-8 rounded-lg border bg-card p-5 pt-7">
        {/* Wide scenes column beside a narrow identity sidebar. */}
        <div className="flex flex-col gap-8 lg:flex-row lg:gap-10">
          <div className="min-w-0 flex-1 space-y-4">
            {location && (
              <>
                {/* cardsRef points the footer's observer at the scene-cards grid
                    itself, so the footer appears the moment the cards (not the whole
                    panel or the "Add scene" button) scroll out of view. */}
                <DazSceneField
                  cardsRef={scenesRef}
                  projectId={projectId}
                  character={character}
                  location={location}
                  sceneExists={sceneExists}
                  sceneFolderExists={sceneFolderExists}
                  defaultSubdir={project?.dazSubdir ?? 'daz3d'}
                  persistPatch={draft.persistPatch}
                  onScenesFolderMoved={onScenesFolderMoved}
                  selectedScene={sceneSel.effectiveScene}
                  onSelectScene={sceneSel.selectScene}
                  dockActionsRef={sceneDockActions}
                  onScenesRemoved={detect.answerFor}
                  onRomRebuildStarted={runLog.forgetScenes}
                  dazProductsEnabled={project?.dazProductsEnabled === true}
                />
                <SceneLock locked={!sceneLinked}>
                  <HoudiniProjectsField
                    character={character}
                    location={location}
                    persistPatch={draft.persistPatch}
                    houdiniSubdir={project?.houdiniSubdir ?? 'houdini'}
                    projectId={projectId}
                  />
                </SceneLock>
              </>
            )}
          </div>
          {/* 28rem, not wider: two w-80 scene cards + gap need ~652px, and at the
              xl breakpoint (1280) the panel leaves ~1176px — a 32rem sidebar
              squeezed the cards column to 624px and wrapped the cards. */}
          <div className="shrink-0 lg:w-[27rem] xl:w-[28rem]">
            <SceneLock locked={!sceneLinked}>
              <IdentitySection
                character={character}
                patch={patch}
                overrideEligible={sceneSel.overrideEligible}
                sceneOverride={sceneSel.sceneOverride}
                writeIdentity={sceneSel.writeIdentity}
                hairSlot={
                  <GroomFields
                    character={character}
                    patch={patch}
                    selectedScene={sceneSel.effectiveScene}
                    dazInstallFolder={settings.dazInstallFolder}
                    overrideEligible={sceneSel.overrideEligible}
                  />
                }
              />
            </SceneLock>
          </div>
        </div>
      </section>
      </div>

      {project?.dazProductsEnabled && (
        <div className={onProductsTab ? undefined : 'hidden'}>
          <SceneLock locked={!sceneLinked}>
            <CharacterProductsTab
              projectId={projectId}
              character={character}
              productScan={productScan}
              dimManifestsFolder={dimManifestsPathSpec(settings)}
              scriptsPath={scriptsPath}
            />
          </SceneLock>
        </div>
      )}

      <div className={onProductsTab || activeTab === 'notes' ? 'hidden' : undefined}>
      <SceneLock locked={!sceneLinked}>
      <RomEditorSection
        character={character}
        patch={patch}
        catalog={catalog}
        presetFrames={presetFrames}
        failedMorphKeys={failedMorphKeys}
        nameErrors={nameErrors}
        revealMorph={runLog.revealMorph}
        revealPose={revealPose}
        morphIndex={morphIndex}
        boneIndex={boneIndex}
        dthPosesFolder={settings.dthPosesFolder}
        overrideEligible={sceneSel.overrideEligible}
        scenePath={sceneSel.effectiveScene}
        sceneOverride={sceneSel.sceneOverride}
      />

      {/* One panel for the optional extras — frame-0 morphs at the TOP, where
          the retired "Preserve morphs after ROM loading" list sat, node
          transforms below. The route owns the layout (stacked, half width on
          lg like the panels always were); the field components each render one
          list. */}
      <section className="mb-8 rounded-lg border bg-card p-5">
        <h2 className="mb-3 flex w-fit items-center gap-1 text-xl font-semibold">
          Advanced options
          <InfoPopup label="Advanced options — more information">
            Morphs set at frame 0 — each is set to its value at frame 0 of the ROM, on every
            node that carries it; one row like a clothing &quot;Expand All&quot; reaches
            whichever outfit pieces the open scene wears, and a scene without the morph simply
            skips it. Preserve node transforms — posed nodes keep their orientation across the
            ROM load. Both are overridable per Daz scene —{' '}
            <GuideLink href="https://polynaut.github.io/dth-character-studio/guide/04-first-character.html#advanced-options">
              open the guide
            </GuideLink>
          </InfoPopup>
        </h2>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-6">
            <FrameZeroFields
              character={character}
              patch={patch}
              overrideEligible={sceneSel.overrideEligible}
              sceneOverride={sceneSel.sceneOverride}
              writeFrameZero={sceneSel.writeFrameZero}
              morphIndex={morphIndex}
              scenePath={sceneSel.effectiveScene}
            />
            <PreserveFields
              character={character}
              patch={patch}
              overrideEligible={sceneSel.overrideEligible}
              sceneOverride={sceneSel.sceneOverride}
              writePreserve={sceneSel.writePreserve}
            />
          </div>
        </div>
      </section>

      <ScriptsSection character={character} scriptsPath={scriptsPath} finalExportDir={finalExportDir} />
      </SceneLock>

      {/* NOT inside the lock: Delete must stay reachable for an abandoned
          scene-less character; only Fill is disabled. */}
      <CharacterOperationsSection
        projectId={projectId}
        character={character}
        patch={patch}
        dazSubdir={project?.dazSubdir ?? 'daz3d'}
        houdiniSubdir={project?.houdiniSubdir ?? 'houdini'}
        exportSubdir={project?.exportSubdir ?? 'export'}
        dirty={draft.dirty}
        onImportRequest={importer.openPicker}
        bypassUnsavedGuard={draft.unsavedGuard.bypass}
        fillDisabled={!sceneLinked}
      />
      </div>
      </div>

      {reviewOpen && (
        <DetectedFilesWizard
          projectId={projectId}
          character={character}
          persistPatch={draft.persistPatch}
          detected={detect.detected}
          onIgnore={detect.ignore}
          onActed={detect.refresh}
          onClose={() => setReviewOpen(false)}
        />
      )}

      {/* Docked scene status bar — outside contain-editor-body so its `fixed`
          positioning is relative to the viewport, not the contained subtree. */}
      <SceneFooter
        show={sceneLinked && activeTab === 'character' && !scenesOnScreen}
        scenes={sceneSel.linkedScenes}
        offsetY={character.imageOffsetY}
        primary={character.scenePath}
        selected={sceneSel.effectiveScene}
        onSelect={sceneSel.selectScene}
        // "Add scene" + per-card unlink drive DazSceneField's own flows (pick,
        // copy-into-project, unlink confirm) through the shared actions ref.
        actionsRef={sceneDockActions}
      />
    </main>
  )
}
