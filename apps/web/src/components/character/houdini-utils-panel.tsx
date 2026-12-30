import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  FolderOpen,
  Loader2,
  RefreshCw,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'

import {
  Button,
  Checkbox,
  InfoPopup,
  Label,
  Modal,
  Notice,
  Pressable,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SidePanel,
  StatusIndicator,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@dth/ui'
import {
  GROOM_OCCLUSION_SECTIONS,
  MATERIAL_SECTIONS,
  OCCLUSION_SECTIONS,
  SKELETON_SECTIONS,
  fetchHoudiniWiringRoots,
  prefillHoudiniNetwork,
  rewireHoudiniNetwork,
  runHoudiniAssetRefresh,
  repairHoudiniDefaults,
  repathHoudiniReferences,
  discardHoudiniBackups,
  restoreHoudiniBackup,
  fetchCachedHoudiniScans,
  findDimTextureOwners,
  fetchHoudiniSourceRecents,
  forgetHoudiniSource,
  rememberHoudiniSource,
  scanCharacterHoudiniProjects,
  scanHoudiniMaterials,
  transferHoudiniMaterials,
} from '#/lib/rom/api.ts'
import {
  FIX_LABELS,
  checklistFor,
  checklistSummary,
  planFixes,
  resolveChecklist,
  runFixes,
} from '#/lib/rom/houdini-checklist.ts'
import type {
  CheckOverrides,
  FixChain,
  FixRun,
  FixStep,
} from '#/lib/rom/houdini-checklist.ts'
import { unrehomedTextures } from '#/lib/rom/houdini-validate.ts'
import type { HoudiniWiringRoots } from '#/lib/rom/houdini-validate.ts'
import type {
  CharacterWithProject,
  DimOwner,
  MaterialNodeInfo,
  MaterialScanProject,
  MaterialSection,
  MaterialUtilReport,
  NodeKind,
} from '#/lib/rom/api.ts'
import { fetchAllCharacters, listAssets } from '#/lib/rom/api.ts'
import {
  isFigureMismatch,
  planSurfaceMerge,
  surfaceLabel,
} from '#/lib/rom/houdini-material-merge.ts'
import type { SurfaceMergePlan } from '#/lib/rom/houdini-material-merge.ts'
import type { DazAsset, HoudiniSourceRecent } from '#/lib/rom/storage.ts'
import { FileDropZone } from '#/components/file-drop-zone.tsx'
import houdiniLogo from '#/assets/houdini-logo.svg'
import { pickHipPath } from '#/lib/desktop.ts'
import { displayPath, normalizePath, parentDir } from '#/lib/path.ts'
import type { Character } from '@dth/rom'

import {
  EMPTY_SCAN,
  FLAT_SOURCE_LIMIT,
  FOLDER_KIND_UI,
  FOLDER_KINDS,
  SECTION_LABELS,
  TRANSIENT_TOAST_MS,
  backupsIn,
  fileName,
  hipStem,
  isFolderKind,
  nodeKey,
  nodeLabel,
  pickedSlots,
  sectionCountOf,
  sourceCharacterCandidates,
  utilsToast,
} from './houdini-utils/shared.ts'
import type {
  DrawerTab,
  FolderKind,
  RestoreProps,
  ScanState,
} from './houdini-utils/shared.ts'
import { MergePreview, NodePicker, TransferReport } from './houdini-utils/parts.tsx'
import { GeneralTab } from './houdini-utils/general-tab.tsx'

/**
 * The Houdini card's "Utils" drawer — per-project tools that need Houdini itself
 * to answer, so each one runs hython behind `lib/rom/api/houdini-material.ts`.
 *
 * Tab 1 ("Copy from") is the texture-baker transfer: pick ONE source material
 * node (from another character's project, or any `.hip` on disk) and copy its
 * bakers onto one or more of THIS character's material nodes. The tab shape is
 * deliberate — the same drawer is where the next material utility lands.
 *
 * Why a transfer is worth a feature: a skin setup measured on a real project is
 * 4 bakers of 30 layers, each layer naming a texture, a group, a blend mode and
 * seven adjustments. Reproducing that by hand for every character is the tedium
 * this replaces.
 */


export function HoudiniUtilsPanel({
  open,
  onClose,
  character,
  /** The ONE project this drawer acts on — the card its Utils button was
   *  pressed on. Required, because that is the whole scope of the drawer: every
   *  check, every repair and every transfer target below belongs to this `.hip`
   *  and no other. */
  targetHip,
  /** The owning project — used to offer its Houdini template attachments. */
  projectId,
  /** The character's own folder — what `$JOB` should be (v0.64). */
  charFolder = '',
}: {
  open: boolean
  onClose: () => void
  character: Character
  targetHip: string
  projectId?: string
  charFolder?: string
}) {
  // --- target side: the ONE project this drawer was opened for ---------------
  //
  // Not `character.houdiniProjects`. Houdini project utils are PER PROJECT —
  // that is why the button lives on the project card and not on the section
  // header — so listing the character's other projects here offered repairs and
  // transfer targets the user never asked about, three clicks away from the
  // card they actually pressed. Everything downstream reads `targetScan`, so
  // narrowing the input scopes the whole drawer: one project's checks, one
  // project's nodes, one project's repairs.
  //
  // The SOURCE side is deliberately still cross-project — copying a setup means
  // copying it FROM somewhere else, which is the one thing here that legitimately
  // names another project.
  //
  // Kept as an ARRAY because everything below it — the scan call, the cache
  // filter, the coverage check — speaks in file lists, and because a `''` path
  // must resolve to "nothing to scan" rather than to a scan of the empty
  // string: the caller only mounts this with a real card path, and the guards
  // that read `targets.length` are what keep that from being an assumption.
  const targets = targetHip ? [targetHip] : []
  const [targetScan, setTargetScan] = useState<ScanState>(EMPTY_SCAN)
  const [selectedTargets, setSelectedTargets] = useState<ReadonlySet<string>>(new Set())

  // --- source side ---------------------------------------------------------
  const [sourceMode, setSourceMode] = useState<'studio' | 'browse'>('studio')
  /** The project's Houdini TEMPLATE attachments — the whole point of keeping
   *  them: "copy from G9 Skin Base" instead of locating a file. */
  const [templates, setTemplates] = useState<Array<DazAsset>>([])
  const [others, setOthers] = useState<Array<CharacterWithProject>>([])
  const [sourceCharacterId, setSourceCharacterId] = useState('')
  const [sourceHip, setSourceHip] = useState('')
  const [browsedHip, setBrowsedHip] = useState('')
  const [sourceScan, setSourceScan] = useState<ScanState>(EMPTY_SCAN)
  const [selectedSource, setSelectedSource] = useState('')

  // --- what to copy --------------------------------------------------------
  // All three by default: the parts are one setup, and bakers alone reference
  // material and UV-channel names that would not exist at the target.
  const [sections, setSections] = useState<ReadonlySet<MaterialSection>>(
    new Set(MATERIAL_SECTIONS),
  )
  /** Which drawer tab is open. `general` acts on the project FILES themselves
   *  and has no node list; every other tab picks a NODE KIND to transfer. */
  const [tab, setTab] = useState<DrawerTab>('general')
  const kind: NodeKind = tab === 'general' ? 'material' : tab
  /** The folder kinds' selections, per kind — they are structurally identical
   *  (whole subtrees, no picker, no append), so one map beats one state each.
   *  Everything starts fully ticked, like the material tab. */
  const [folderSections, setFolderSections] = useState<
    Record<FolderKind, ReadonlySet<string>>
  >(() => ({
    skeleton: new Set<string>(SKELETON_SECTIONS),
    occlusion: new Set<string>(OCCLUSION_SECTIONS),
    groomOcclusion: new Set<string>(GROOM_OCCLUSION_SECTIONS),
  }))
  /** Toggle one section of one folder kind. */
  function toggleFolderSection(folderKind: FolderKind, key: string) {
    setFolderSections((prev) => {
      const next = new Set(prev[folderKind])
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return { ...prev, [folderKind]: next }
    })
  }
  // Which of the source's material slots to copy. Empty = all; reset whenever
  // the source node changes, since slot names belong to that node.
  const [pickedMaterials, setPickedMaterials] = useState<ReadonlySet<string>>(new Set())

  // --- the confirm modal ---------------------------------------------------
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [replace, setReplace] = useState(false)
  // ON by default: texture layers store absolute paths into the Daz library, and
  // a copy that keeps them pinned breaks the moment the library moves or the
  // project opens on another machine. Off reproduces the source verbatim.
  const [useLibVar, setUseLibVar] = useState(true)
  // WHICH action is running, not merely that one is: with a shared flag both
  // buttons spin, so a dry run looks exactly like the destructive one.
  const [running, setRunning] = useState<'' | 'dry' | 'run'>('')
  const busy = running !== ''
  const [report, setReport] = useState<MaterialUtilReport | null>(null)

  // --- the General tab -----------------------------------------------------
  /** The user's changes to the preselection — see `CheckOverrides`. */
  const [overrides, setOverrides] = useState<CheckOverrides>({})
  /** The current or last Fix issues run. */
  const [fixRun, setFixRun] = useState<FixRun | null>(null)
  /** The scene a foreign import is rewired to — '' = the primary scene. */
  const [rewireScene, setRewireScene] = useState('')
  /** An older export's `.dth` to translate stored shape names from — '' = none
   *  picked (a rewired import brings its own). */
  const [rewireNamesFrom, setRewireNamesFrom] = useState('')
  /** Where this character's networks must read from and write to. Empty until
   *  it answers (and in a browser): unknown roots skip their checks. */
  const [wiringRoots, setWiringRoots] = useState<HoudiniWiringRoots>({})
  useEffect(() => {
    if (!projectId) return
    let live = true
    void fetchHoudiniWiringRoots({ data: { projectId, id: character.id } }).then((roots) => {
      if (live) setWiringRoots(roots)
    })
    return () => {
      live = false
    }
    // Once per open: the drawer is mounted only while it is open and is modal,
    // so the folders this is built from cannot change underneath it.
  }, [projectId, character.id])

  // --- reverting a failed run ----------------------------------------------
  /** The `.hip` currently being restored, '' when idle. */
  const [restoring, setRestoring] = useState('')
  /** Files already put back — a second click would restore the same bytes
   *  again, so the offer turns into a statement instead. */
  const [restored, setRestored] = useState<ReadonlySet<string>>(new Set())

  // --- the session's backups -----------------------------------------------
  /**
   * What this sitting left on disk: `hipPath` → its backup file.
   *
   * A backup is an undo buffer for the drawer, not an archive — one full copy
   * of the project per file a run touched, ~8 MB each, and nothing else in the
   * app collects them. Keyed by project because `_backup` is rolling: a second
   * run replaces the first, so remembering both would offer to delete a path
   * that is no longer there.
   */
  const [sessionBackups, setSessionBackups] = useState<ReadonlyMap<string, string>>(new Map())
  /** Projects whose last run FAILED and has not been undone — the only case
   *  where a backup is still worth something on the way out. */
  const [unresolved, setUnresolved] = useState<ReadonlySet<string>>(new Set())
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [discarding, setDiscarding] = useState(false)

  const targetsKey = targets.join('|')

  /** The store scope for TARGET scans — the character's own store, so what the
   *  drawer earns (the fallback scan, every post-repair rescan) lands where the
   *  card badge and the next open read it. Source scans stay unscoped and go to
   *  the shared source store. */
  const targetScope = projectId ? { projectId, characterId: character.id } : undefined

  async function runScan(
    hipPaths: Array<string>,
    set: (next: ScanState) => void,
    scope?: { projectId: string; characterId: string },
    /** A user-driven Rescan: bypass the cache and SAY what came back. */
    force = false,
  ): Promise<Array<MaterialScanProject>> {
    if (hipPaths.length === 0) {
      set(EMPTY_SCAN)
      return []
    }
    set({ loading: true, error: '', projects: [] })
    try {
      const projects = await scanHoudiniMaterials({ data: { hipPaths, ...scope, force } })
      set({ loading: false, error: '', projects })
      // A forced rescan usually ends where it started — the checks pass, the
      // list is identical — and an unchanged screen is indistinguishable from a
      // button that did nothing. Which is exactly how this read before it could
      // force at all: the cache answered in ten milliseconds and the spinner
      // never became visible. Say it ran.
      if (force) utilsToast.success('Rescanned the Houdini project')
      return projects
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      set({ loading: false, error: message, projects: [] })
      if (force) utilsToast.error(message)
      return []
    }
  }

  /** Every scan of the character's own projects goes through this, so they all
   *  persist under the character's store. `force` is the Rescan button — every
   *  other caller follows an operation that SAVED the `.hip`, so its new mtime
   *  misses the cache on its own merits. */
  function scanTargets(force = false): Promise<Array<MaterialScanProject>> {
    return runScan(targets, setTargetScan, targetScope, force)
  }

  /**
   * The character's own projects: the store first, a scan only for what it
   * doesn't cover.
   *
   * The background sweep (`scanCharacterHoudiniProjects`) fills the store for
   * character-folder projects, so the common open is instant. What the store
   * cannot answer — a project linked from outside the character folder (never
   * swept, by design) or a `.hip` saved since the last sweep — is scanned HERE
   * and merged: a partial cache must not hide a linked project from the node
   * lists and the repairs. It never WAITS on the sweep either, because a sweep
   * is not guaranteed to deliver (no Houdini configured, external project).
   */
  async function loadCachedTargets(): Promise<Array<MaterialScanProject>> {
    if (targets.length === 0) {
      setTargetScan(EMPTY_SCAN)
      return []
    }
    if (!projectId) return scanTargets()
    setTargetScan({ loading: true, error: '', projects: [] })
    // Nudge the sweep in case this drawer was reached without the page mounting
    // one (it coalesces, so an already-running sweep is joined, not doubled).
    void scanCharacterHoudiniProjects({ data: { projectId, id: character.id } })
    const allCached = await fetchCachedHoudiniScans({ data: { projectId, id: character.id } })
    // The store answers for every project of the character, so it has to be
    // narrowed to THIS one before anything is shown — otherwise scoping the scan
    // would still leave the character's other projects on screen, served from
    // the cache, which is the exact thing this drawer stopped doing.
    const wanted = new Set(targets.map((t) => normalizePath(t).toLowerCase()))
    const cached = allCached.filter((p) => wanted.has(normalizePath(p.hipPath).toLowerCase()))
    const covered = new Set(cached.map((p) => normalizePath(p.hipPath).toLowerCase()))
    const uncovered = targets.filter((t) => !covered.has(normalizePath(t).toLowerCase()))
    if (uncovered.length === 0) {
      setTargetScan({ loading: false, error: '', projects: cached })
      return cached
    }
    try {
      const fresh = await scanHoudiniMaterials({
        data: { hipPaths: uncovered, projectId, characterId: character.id },
      })
      // Present in linked order, the way a full scan would.
      const byPath = new Map(
        [...cached, ...fresh].map((p) => [normalizePath(p.hipPath).toLowerCase(), p]),
      )
      const projects = targets
        .map((t) => byPath.get(normalizePath(t).toLowerCase()))
        .filter((p): p is MaterialScanProject => p !== undefined)
      setTargetScan({ loading: false, error: '', projects })
      return projects
    } catch (error) {
      // The cached half is still good — show it next to the error rather than
      // trading known projects for a message.
      const message = error instanceof Error ? error.message : String(error)
      setTargetScan({ loading: false, error: message, projects: cached })
      return cached
    }
  }

  // Read the project when the drawer opens. Opening a `.hip` costs real seconds,
  // so this deliberately does NOT re-run on every render — only on open, on an
  // explicit rescan, and if the target changes.
  //
  // It does NOT preselect the target's nodes, and the drawer is careful to
  // promise that nowhere. It used to: opening from a card ticked that project's
  // nodes, back when the drawer opened straight onto Material (#690). Two
  // changes since then made that unobservable — every tab switch clears the
  // selection, because it is per node KIND (#691), and the drawer now lands on
  // General, which shows no node list at all (#706). So the only tick a
  // transfer tab can ever show is one the USER made, which is also the right
  // default for something that writes to a `.hip`: the run's targets are chosen,
  // not inherited.
  useEffect(() => {
    if (!open) return
    // The flagged setState is the async load's own bookkeeping — the rule flags
    // ANY setState reachable through the called function, even after an await (#960).
    // `targetsKey` is the re-read TRIGGER (see above).
    // oxlint-disable-next-line react/set-state-in-effect, react/exhaustive-effect-dependencies
    void loadCachedTargets()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, targetsKey])

  // Candidate source characters: sourceCharacterCandidates — this character's
  // OTHER projects included, minus the drawer's own target.
  // Templates are per project and only exist when attachments are enabled — an
  // empty list simply means the picker doesn't offer that route.
  useEffect(() => {
    if (!open || !projectId) return
    void listAssets({ data: { projectId } })
      .then((all) => setTemplates(all.filter((a) => a.kind === 'houdini-project')))
      .catch(() => setTemplates([]))
  }, [open, projectId])

  useEffect(() => {
    if (!open) return
    void fetchAllCharacters()
      .then((all) => setOthers(sourceCharacterCandidates(all, character.id, targetHip)))
      .catch(() => setOthers([]))
  }, [open, character.id, targetHip])

  // Reset everything when the drawer closes, so the next open starts clean.
  useEffect(() => {
    if (open) return
    // Close-reset: the next open must start clean, whatever closed the drawer.
    // oxlint-disable-next-line react/set-state-in-effect
    setSelectedTargets(new Set())
    setSelectedSource('')
    setSourceHip('')
    setBrowsedHip('')
    setSourceScan(EMPTY_SCAN)
    setReport(null)
    setFixRun(null)
    setOverrides({})
    setRestored(new Set())
    setSessionBackups(new Map())
    setUnresolved(new Set())
    setReplace(false)
  }, [open])

  const sourceCharacter = others.find((c) => c.id === sourceCharacterId)
  // Few enough studio projects and the picker goes FLAT — one entry per
  // project, no character hop. Past the limit the flat list scrolls past
  // usefulness and the two-level character → project layout takes over.
  const flatSourceChoices =
    others.reduce((n, c) => n + c.houdiniProjects.length, 0) <= FLAT_SOURCE_LIMIT
  const activeSourceHip = sourceMode === 'browse' ? browsedHip : sourceHip

  // Scanning the chosen source project is a separate (and equally slow) trip —
  // only ever for the ONE file the user picked.
  // Slot names belong to a node, so a new source starts with none picked.
  useEffect(() => {
    // Slot names belong to a node: a new source resets the pick (see above).
    // oxlint-disable-next-line react/set-state-in-effect
    setPickedMaterials(new Set())
  // `selectedSource` is the reset TRIGGER — nothing in the body reads it.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [selectedSource])

  /** The shortcut row under the picker — read on open, and again after each
   *  choice so the order the user just changed is the order they see. */
  const [sourceRecents, setSourceRecents] = useState<Array<HoudiniSourceRecent>>([])
  const loadSourceRecents = useCallback(async () => {
    setSourceRecents(await fetchHoudiniSourceRecents().catch(() => []))
  }, [])
  useEffect(() => {
    // The flagged setState is the async load's own bookkeeping — the rule flags
    // ANY setState reachable through the called function, even after an await (#960).
    // oxlint-disable-next-line react/set-state-in-effect
    if (open) void loadSourceRecents()
  }, [open, loadSourceRecents])

  /**
   * Record a source as just used, then re-read the row so the order the user
   * just changed is the order they see.
   *
   * Called at the points where a file is BROWSED FOR — the picker, the drop
   * zone, and re-picking a chip — never from the effect that reacts to
   * `activeSourceHip`. Watching that would sweep up the two kinds of source the
   * row is not for: a project template (already a chip, one row up) and another
   * character's project (already in the Select), each of which would then appear
   * twice, in two rows, both highlighted. What this list is for is the file the
   * studio was never told about, and the only way one arrives is by being found
   * on disk.
   *
   * Remembered on CHOICE, not on a completed transfer: the expensive thing this
   * saves is the re-browsing, and that cost is paid the moment a file is picked
   * — whether or not the copy that follows is the one the user ultimately wants.
   */
  const rememberSource = useCallback(
    (hipPath: string) => {
      void rememberHoudiniSource({ data: { hipPath } })
        .then(loadSourceRecents)
        .catch(() => {})
    },
    [loadSourceRecents],
  )

  /** Drop a shortcut the user is done with. Unlike remembering, this one is
   *  ASKED for, so a failure is reported rather than swallowed. */
  const forgetSource = useCallback(
    async (hipPath: string) => {
      try {
        await forgetHoudiniSource({ data: { hipPath } })
        await loadSourceRecents()
      } catch (e) {
        utilsToast.error(e instanceof Error ? e.message : String(e))
      }
    },
    [loadSourceRecents],
  )

  useEffect(() => {
    // A new source clears the picked node before its (async) scan starts.
    // oxlint-disable-next-line react/set-state-in-effect
    setSelectedSource('')
    if (!open || !activeSourceHip) {
      setSourceScan(EMPTY_SCAN)
      return
    }
    void runScan([activeSourceHip], setSourceScan)
    // eslint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [open, activeSourceHip])

  async function onBrowse() {
    const picked = await pickHipPath(
      'Select a Houdini project (.hip) to copy from',
      parentDir(activeSourceHip || targets[0] || ''),
    )
    if (picked) {
      setSourceMode('browse')
      setBrowsedHip(picked)
      rememberSource(picked)
    }
  }

  function toggleTarget(hipPath: string, nodePath: string) {
    const key = nodeKey(hipPath, nodePath)
    setSelectedTargets((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  // The selected source node, resolved back to its scan entry.
  // Kept memoized: `sourceNode` is a dep of the memos below, so a fresh object
  // per render would re-run them. The compiler cannot prove the scan's nested
  // loop preserves it — the deps are exactly the two inputs it reads.
  // oxlint-disable-next-line react/preserve-manual-memoization
  const sourceNode = useMemo(() => {
    for (const project of sourceScan.projects) {
      for (const node of project.nodes) {
        if (nodeKey(project.hipPath, node.path) === selectedSource) {
          return { project, node }
        }
      }
    }
    return null
  }, [sourceScan, selectedSource])

  // Target refs for the transfer, minus the source node itself.
  //
  // Filtered to the ACTIVE KIND. The selection USED to be preseeded with every
  // node of the card the drawer was opened from — all kinds at once — and a
  // project typically holds a material, a skeleton and an occlusion node, so an
  // occlusion run was being pointed at all three ("3 target nodes selected"
  // under a single ticked box). The Python refuses a node of the wrong type per
  // target, so nothing was ever written to one; the count and the report were
  // the lie. The node LIST is filtered by kind already — this makes the run
  // agree with what the user can actually see and tick. The preseed is gone now
  // (see the open effect), so the filter is a belt to that brace rather than the
  // only thing holding the count honest: keep it, because it is what guarantees
  // the count can never outgrow the visible list again.
  const targetRefs = useMemo(() => {
    const refs: Array<{ hipPath: string; nodePath: string }> = []
    for (const project of targetScan.projects) {
      for (const node of project.nodes) {
        if (node.nodeType !== kind) continue
        const key = nodeKey(project.hipPath, node.path)
        if (!selectedTargets.has(key)) continue
        if (key === selectedSource) continue
        refs.push({ hipPath: project.hipPath, nodePath: node.path })
      }
    }
    return refs
  }, [kind, targetScan, selectedTargets, selectedSource])

  // Friendly name for any node the panel has scanned — the confirm dialog and
  // the report both name nodes, and a bare `/obj/DazToHue/DazToHueMaterial1`
  // reads as noise next to "KiraYoga".
  const labelFor = useMemo(() => {
    const byKey = new Map<string, MaterialNodeInfo>()
    for (const scan of [targetScan, sourceScan]) {
      for (const project of scan.projects) {
        for (const node of project.nodes) byKey.set(nodeKey(project.hipPath, node.path), node)
      }
    }
    return (hipPath: string, nodePath: string): string => {
      const node = byKey.get(nodeKey(hipPath, nodePath))
      if (!node) return nodePath
      const { primary, secondary } = nodeLabel(node)
      return secondary ? `${primary} (${secondary})` : primary
    }
  }, [targetScan, sourceScan])

  /** The sections the active tab will actually send. */
  const activeSections: Array<string> = isFolderKind(kind)
    ? FOLDER_KIND_UI[kind].sections.filter((key) => folderSections[kind].has(key))
    : MATERIAL_SECTIONS.filter((key) => sections.has(key))

  /**
   * Materials whose bakers read a UV that only a UV CHANNEL produces
   * (`uv_geoshell`), while the channels are NOT being copied.
   *
   * This combination cannot work: those bakers would land pointing at a UV name
   * nothing at the target creates. It was previously an advisory note, which
   * let the user run a transfer already known to be broken — so it now blocks
   * the run instead. Only when bakers travel: without them there is no UV
   * dependency to satisfy.
   */
  const uvStarvedMaterials =
    kind === 'material' && sections.has('bakers') && !sections.has('uvChannels') && sourceNode
      ? sourceNode.node.slots.filter(
          (slot) =>
            slot.channelUvs.length > 0 &&
            (pickedMaterials.size === 0 || pickedMaterials.has(slot.name)),
        )
      : []

  /**
   * What installing the picked materials does to each target's OWN slots.
   *
   * Shown in the confirm dialog, before anything runs. A material slot is a
   * claim on Daz surfaces and a surface belongs to exactly one slot, so
   * installing `Skin` necessarily takes back the target's `Body`, `Head`,
   * `Legs`… — that is correct, and it is also the single most surprising thing
   * this tool does. The rule itself lives in `houdini-material-merge.ts`, the
   * twin of the Python that performs it, so this preview cannot drift from what
   * the run will actually write.
   */
  const mergePreview = useMemo((): Array<{
    hipPath: string
    nodePath: string
    plan: SurfaceMergePlan
  }> => {
    if (kind !== 'material' || !sections.has('materials') || !sourceNode) return []
    const incoming = pickedSlots(sourceNode.node, pickedMaterials)
    if (incoming.length === 0) return []
    const byKey = new Map<string, MaterialNodeInfo>()
    for (const project of targetScan.projects) {
      for (const node of project.nodes) byKey.set(nodeKey(project.hipPath, node.path), node)
    }
    return targetRefs.map((ref) => ({
      ...ref,
      plan: planSurfaceMerge(byKey.get(nodeKey(ref.hipPath, ref.nodePath))?.slots ?? [], incoming),
    }))
  }, [kind, sections, sourceNode, pickedMaterials, targetRefs, targetScan])

  /** Whether the replace switch has anything left to act on — it no longer
   *  governs material slots, so with only those selected it would be a control
   *  that does nothing. */
  const replaceApplies = sections.has('uvChannels') || sections.has('bakers')

  /**
   * Targets that describe a DIFFERENT FIGURE from the source.
   *
   * A material transfer only makes sense within one Genesis version, and this
   * is how that is checked without any generation knowledge: nothing the
   * selected materials claim exists at that target. Copying a Genesis 9 skin
   * onto a node built from another figure evicts nothing, installs slots naming
   * surfaces that aren't there, and leaves every baker baking nothing.
   *
   * Blocking rather than warning, for the same reason the UV-channel
   * dependency above blocks: an advisory let the user run a transfer already
   * known to be broken.
   */
  const mismatchedTargets = useMemo(() => {
    if (kind !== 'material' || !sourceNode) return []
    const incoming = pickedSlots(sourceNode.node, pickedMaterials)
    if (incoming.length === 0) return []
    const byKey = new Map<string, MaterialNodeInfo>()
    for (const project of targetScan.projects) {
      for (const node of project.nodes) byKey.set(nodeKey(project.hipPath, node.path), node)
    }
    return targetRefs.filter((ref) =>
      isFigureMismatch(byKey.get(nodeKey(ref.hipPath, ref.nodePath))?.slots ?? [], incoming),
    )
  }, [kind, sourceNode, pickedMaterials, targetRefs, targetScan])

  const canTransfer =
    sourceNode !== null &&
    targetRefs.length > 0 &&
    activeSections.length > 0 &&
    uvStarvedMaterials.length === 0 &&
    mismatchedTargets.length === 0 &&
    !busy
  const sourceHasBakers = (sourceNode?.node.bakers ?? 0) > 0

  async function run(dryRun: boolean) {
    if (!sourceNode) return
    setRunning(dryRun ? 'dry' : 'run')
    setReport(null)
    try {
      const result = await transferHoudiniMaterials({
        data: {
          nodeType: kind,
          source: { hipPath: sourceNode.project.hipPath, nodePath: sourceNode.node.path },
          targets: targetRefs,
          sections: activeSections,
          // Material-only knobs; every FOLDER kind copies wholesale (hence the
          // fixed `true`) and has no texture paths of its own to make portable.
          materials: kind === 'material' ? [...pickedMaterials] : [],
          useLibVar: kind === 'material' ? useLibVar : false,
          replace: kind === 'material' ? replace : true,
          dryRun,
        },
      })
      setReport(result)
      if (!dryRun) {
        noteBackups(result)
        const failed = result.targets.filter((t) => !t.ok)
        if (failed.length > 0) {
          utilsToast.error(
            `${failed.length} of ${result.targets.length} target${result.targets.length === 1 ? '' : 's'} failed — see the report.`,
          )
        } else {
          // Report what actually travelled, not just the bakers — the run may
          // have carried material slots and UV channels too, and a toast that
          // names one part reads as "only that part was copied".
          // A folder kind has no slot/channel/baker counts to report — asking
          // for them yields "0 slots, 0 channels, 0 bakers" after a run that
          // copied an occlusion setup perfectly well. It names its sections.
          const moved = !sourceNode
            ? ''
            : isFolderKind(kind)
              ? activeSections.map((key) => FOLDER_KIND_UI[kind].labels[key]?.label ?? key).join(', ')
              : MATERIAL_SECTIONS.filter((key) => sections.has(key))
                  .map((key) => sectionCountOf(sourceNode.node, key, pickedMaterials))
                  .join(', ')
          const warnings = result.targets.reduce(
            (n, t) => n + t.missingMaterials.length + t.missingUvSources.length,
            0,
          )
          utilsToast.success(
            `Copied ${moved} to ${result.targets.length} node${result.targets.length === 1 ? '' : 's'}.` +
              // The modal closes below, so anything the user still has to act on
              // must be said here — the report stays in the panel, but a toast
              // that omitted this would read as "nothing to do".
              (warnings > 0 ? ' See the report — some names still need setting up.' : ''),
          )
          // The work is done and the confirm dialog has nothing left to confirm;
          // its report lives on in the panel behind it, so nothing is lost by
          // closing. Only on a clean run — a failure keeps the dialog up with
          // its error, where the user is already looking.
          setConfirmOpen(false)
        }
        // The targets changed on disk — their counts are now stale.
        void scanTargets()
      }
    } catch (error) {
      utilsToast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setRunning('')
    }
  }

  /** The missing baker textures the repath cannot rehome — what the DIM
   *  manifest lookup below tries to name a product for (issue #976). FULL
   *  paths: the lookup matches on the parent folder as well as the file name,
   *  because a base name alone is shared by a dozen unrelated products. */
  const unfindableTextures = useMemo(
    () => [
      ...new Set(
        targetScan.projects
          .filter((p) => p.ok)
          .flatMap((p) => unrehomedTextures(p.refs.missingTextures, p.refs.rehomable)),
      ),
    ],
    [targetScan],
  )

  /** What the DIM manifests claim those files for. Async and best-effort — the
   *  Baker-textures row shows its generic reinstall wording until (and unless)
   *  this answers with a product name. */
  const [textureOwners, setTextureOwners] = useState<ReadonlyArray<DimOwner>>([])
  useEffect(() => {
    if (unfindableTextures.length === 0) {
      // Nothing to ask about clears the previous async answer; the keyed probe below
      // is the external system this effect synchronizes with.
      // oxlint-disable-next-line react/set-state-in-effect
      setTextureOwners([])
      return
    }
    let stale = false
    void findDimTextureOwners(unfindableTextures).then((owners) => {
      if (!stale) setTextureOwners(owners)
    })
    return () => {
      stale = true
    }
  }, [unfindableTextures])

  /** The General tab's rows for the drawer's one project, with the user's
   *  choices applied. */
  const checklist = useMemo(() => {
    const project = targetScan.projects[0]
    if (!project) return []
    return resolveChecklist(
      checklistFor(project, charFolder, wiringRoots, Boolean(projectId)),
      overrides,
    )
  }, [targetScan, charFolder, wiringRoots, projectId, overrides])
  const fixSteps = planFixes(checklist)
  const selectedChecks = checklist.filter((item) => item.checked).length
  const canFix = !busy && restoring === '' && !targetScan.loading && fixSteps.length > 0

  /** The scenes a rewire can aim at — the primary first. One entry means no
   *  picker: there is nothing to choose. */
  const rewireScenes = useMemo(
    () => [character.scenePath, ...character.extraScenes].filter((scene) => scene.trim() !== ''),
    [character.scenePath, character.extraScenes],
  )

  /**
   * Remember what a real run just backed up, and whether it is still needed.
   *
   * A file whose run FAILED goes on the unresolved list — that backup is the
   * only way back, and the close prompt says so. A later run that succeeds on
   * the same file takes it off again: its backup is now the state before THAT
   * run, and there is nothing left to undo.
   */
  function noteBackups(result: MaterialUtilReport) {
    const rows = backupsIn(result)
    if (rows.length === 0) return
    setSessionBackups((prev) => {
      const next = new Map(prev)
      for (const row of rows) next.set(row.hipPath, row.backupPath)
      return next
    })
    // Per FILE, not per row: a transfer reports one entry per node, and one
    // failed node means the file was left in a state the user may want back.
    const failed = new Set(rows.filter((row) => !row.ok).map((row) => row.hipPath))
    setUnresolved((prev) => {
      const next = new Set(prev)
      for (const row of rows) {
        if (failed.has(row.hipPath)) next.add(row.hipPath)
        else next.delete(row.hipPath)
      }
      return next
    })
  }

  /**
   * Put one project back the way it was before the run that failed on it.
   *
   * Offered only from a failed entry (see {@link RestoreOffer}). The scan cache
   * keys on mtime, so the rescan afterwards re-reads exactly this file and
   * leaves its neighbours alone.
   */
  async function restoreBackup(hipPath: string, backupPath: string) {
    setRestoring(hipPath)
    try {
      await restoreHoudiniBackup({ data: { hipPath, backupPath } })
      setRestored((prev) => new Set(prev).add(hipPath))
      // Undone, so the copy has served its purpose — the close prompt no longer
      // needs to argue for keeping it.
      setUnresolved((prev) => {
        const next = new Set(prev)
        next.delete(hipPath)
        return next
      })
      utilsToast.success(`${fileName(hipPath)} is back to the state it was in before the run.`)
      void scanTargets()
    } catch (error) {
      utilsToast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setRestoring('')
    }
  }

  const restore: RestoreProps = {
    busy: restoring,
    done: restored,
    onRestore: (hipPath, backupPath) => void restoreBackup(hipPath, backupPath),
  }

  /**
   * Closing the drawer is where a session's backups get collected.
   *
   * They exist to undo a run that went wrong, and that question is only live
   * while the drawer is open — once it closes, nothing in the app would ever
   * mention them again and they would sit beside the projects forever. So the
   * drawer asks on the way out. It ASKS rather than deleting: the one case
   * where a copy is still worth 8 MB is a failed run the user hasn't undone.
   */
  function requestClose() {
    if (sessionBackups.size === 0) {
      onClose()
      return
    }
    setCleanupOpen(true)
  }

  async function closeAndDiscard() {
    const paths = [...sessionBackups.values()]
    setDiscarding(true)
    try {
      const removed = await discardHoudiniBackups({ data: { paths } })
      // Counted, not assumed: Houdini holding a file open is the ordinary way
      // one survives, and "removed" would be a lie about the disk.
      const all = removed === paths.length
      utilsToast.success(
        all
          ? `${removed} backup${removed === 1 ? '' : 's'} removed.`
          : `${removed} of ${paths.length} backups removed — the rest are in use and stay.`,
        // The one drawer toast that does NOT stick around (see `utilsToast`):
        // a clean sweep is housekeeping the user just asked for and watched
        // happen, with nothing left to act on. The partial form keeps the
        // drawer's sticky default — it names copies still sitting on disk, and
        // the drawer closing behind it makes this their only mention.
        all ? { duration: TRANSIENT_TOAST_MS } : undefined,
      )
    } catch (error) {
      utilsToast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setDiscarding(false)
      setCleanupOpen(false)
      onClose()
    }
  }

  /** One step of a Fix issues run, on the drawer's one project. */
  function executeStep(
    step: FixStep,
    dryRun: boolean,
    chain: FixChain,
  ): Promise<MaterialUtilReport> {
    const only = step.items.map((item) => item.key)
    const scope = { projectId, id: character.id, hipPaths: targets, dryRun, ...chain }
    const jobTargets = targets.map((hipPath) => ({ hipPath, jobDir: charFolder }))
    switch (step.action) {
      case 'refresh':
        // The entry point the Tools sweep uses, so the project is recorded as
        // refreshed on the active release and the sweep skips it.
        return runHoudiniAssetRefresh({ data: { hipPaths: targets, dryRun } })
      case 'defaults':
        return repairHoudiniDefaults({ data: { targets: jobTargets, dryRun, only, ...chain } })
      case 'repath':
        return repathHoudiniReferences({
          data: {
            targets: jobTargets,
            projectId,
            characterId: character.id,
            dryRun,
            only,
            ...chain,
          },
        })
      case 'prefill':
        return prefillHoudiniNetwork({ data: { ...scope, only } })
      case 'rewire':
        return rewireHoudiniNetwork({
          data: {
            ...scope,
            scenePath: rewireScene || undefined,
            namesFrom: rewireNamesFrom || undefined,
          },
        })
    }
  }

  /** Work through the selected checks. */
  async function fixIssues(dryRun: boolean) {
    if (!canFix) return
    setRunning(dryRun ? 'dry' : 'run')
    // A new run takes a new backup, so an earlier undo no longer counts.
    setRestored(new Set())
    const result = await runFixes(
      fixSteps,
      dryRun,
      (step, chain) => executeStep(step, dryRun, chain),
      setFixRun,
    )
    setRunning('')
    if (dryRun) return
    const failed = result.steps.find((step) => step.state === 'failed')
    // The chain keeps ONE copy, so it is judged by the whole run. A refresh
    // copy is a dated one that is never offered for deletion on close.
    const { backup } = result
    if (backup) {
      setSessionBackups((prev) => new Map(prev).set(backup.hipPath, backup.backupPath))
      setUnresolved((prev) => {
        const next = new Set(prev)
        if (failed) next.add(backup.hipPath)
        else next.delete(backup.hipPath)
        return next
      })
    }
    if (failed) {
      utilsToast.error(`Fix issues stopped at “${FIX_LABELS[failed.action]}” — see the report.`)
    } else {
      utilsToast.success(
        `${selectedChecks} selected check${selectedChecks === 1 ? '' : 's'} worked through — see the report.`,
      )
      // Back to the preselection, judged on the project as it is now.
      setOverrides({})
    }
    // The file changed on disk.
    void scanTargets()
  }

  return (
    <>
      <SidePanel
        open={open}
        // A util mid-run holds the drawer: Escape / the backdrop / the ✕ are
        // refused (and the ✕ greys out) until it lands.
        dismissible={!busy}
        // Not `onClose` directly: a session that wrote backups is asked about
        // them on the way out (see `requestClose`).
        onClose={requestClose}
        // Names the KIND of thing being worked on, not just the character: the
        // drawer acts on Houdini projects, and "Utils — Ita" gave no clue which
        // of the character's many facets it touches.
        title={
          <span className="flex items-center gap-2">
            <img src={houdiniLogo} alt="" aria-hidden className="size-5 shrink-0 object-contain" />
            <span className="truncate">
              Houdini project utils
              {/* The PROJECT is the subject, not the character — the drawer acts
                  on this one `.hip` and nothing else, so its name belongs in the
                  title rather than as an "opened from" aside next to a character
                  who may own several. */}
              <span className="ml-2 text-sm font-normal text-muted-foreground">
                {fileName(targetHip)} · {character.name}
              </span>
            </span>
          </span>
        }
      >
        <Tabs
          value={tab}
          onValueChange={(next) => {
            // Node lists, sections and selections are all per-kind — carrying a
            // material selection into the skeleton tab would offer a target the
            // run can't use.
            setTab(next as DrawerTab)
            setSelectedTargets(new Set())
            setSelectedSource('')
            setReport(null)
          }}
        >
          <TabsList>
            <TabsTrigger value="general" disabled={busy}>General</TabsTrigger>
            <TabsTrigger value="material" disabled={busy}>Material</TabsTrigger>
            {FOLDER_KINDS.map((folderKind) => (
              <TabsTrigger key={folderKind} value={folderKind} disabled={busy}>
                {FOLDER_KIND_UI[folderKind].tab}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="general" className="space-y-6">
            <GeneralTab
              scan={targetScan}
              charFolder={charFolder}
              roots={wiringRoots}
              items={checklist}
              run={fixRun}
              busy={busy || restoring !== ''}
              restore={restore}
              rewire={{
                scenes: rewireScenes,
                scene: rewireScene,
                onScene: setRewireScene,
                namesFrom: rewireNamesFrom,
                onNamesFrom: setRewireNamesFrom,
              }}
              onToggle={(key, checked) => setOverrides((prev) => ({ ...prev, [key]: checked }))}
              textureOwners={textureOwners}
              onRescan={() => void scanTargets(true)}
            />
          </TabsContent>

          {/* One body for both transfer tabs: the flow is identical and only the
              section list and the material picker differ, so `value={kind}`
              keeps the single content mounted for whichever is active. */}
          <TabsContent value={kind} className="space-y-6">
            {/* Per KIND: the material node's baker/UV story was being printed
                on the Skeleton tab, and then on both occlusion tabs — a
                paragraph about texture bakers above a list of bone rules. */}
            <p className="text-xs text-muted-foreground">
              {isFolderKind(kind) ? (
                FOLDER_KIND_UI[kind].blurb
              ) : (
                <>
                  Copy the texture-baker setup of one material node onto this character&apos;s
                  material nodes. Bakers name their material and geometry groups as text, so a
                  target that doesn&apos;t define those names takes the bakers and bakes nothing —
                  the dry run lists exactly that before anything is written.
                </>
              )}
            </p>

            {/* ---------------------------------------------------------- target */}
            <section>
              {/* Title + Rescan on one line, the shape the General tab's own
                  heading has. The file name is deliberately NOT printed here:
                  the drawer title carries it, and the project card immediately
                  below prints it again as its heading — three copies of one
                  name inside 200px, where the line used to carry a COUNT of
                  the character's projects and so said something the cards
                  didn't. */}
              <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <Label className="flex w-fit items-center gap-1 text-base font-semibold">
                  Target
                  <InfoPopup label="Target — more information">
                    The DazToHue material nodes in <strong>this</strong> project. Select every node
                    that should receive the copied bakers. Utils act on the one project you opened
                    them from — to work on another, open its own card&apos;s Utils.
                  </InfoPopup>
                </Label>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={targetScan.loading || targets.length === 0}
                  onClick={() => void scanTargets(true)}
                >
                  <RefreshCw className={targetScan.loading ? 'animate-spin' : ''} /> Rescan
                </Button>
              </div>
              <NodePicker
                scan={targetScan}
                kind={kind}
                mode="multi"
                selected={selectedTargets}
                disabledKey={selectedSource}
                onToggle={toggleTarget}
                // Not "no projects linked": this one IS linked — it is the card
                // the drawer was opened on. An empty list here means the scan
                // came back without it.
                empty="The scan returned nothing for this project — try Rescan."
              />
            </section>

            {/* ---------------------------------------------------------- source */}
            <section>
              <Label className="mb-1 flex w-fit items-center gap-1 text-base font-semibold">
                Source
                <InfoPopup label="Source — more information">
                  The node to copy FROM — another character&apos;s project, or any Houdini
                  project on disk. Exactly one material node can be the source.
                </InfoPopup>
              </Label>

              {templates.length > 0 && (
                <div className="mb-3">
                  <p className="mb-1 text-xs text-muted-foreground">
                    Templates in this project
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {templates.map((template) => (
                      <Pressable
                        key={template.id}
                        type="button"
                        title={template.description || template.scenePath}
                        onClick={() => {
                          setSourceMode('browse')
                          setBrowsedHip(template.scenePath)
                        }}
                        className={`flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm ${
                          normalizePath(activeSourceHip).toLowerCase() ===
                          normalizePath(template.scenePath).toLowerCase()
                            ? 'border-houdini-orange bg-houdini-orange/15 font-medium'
                            : 'text-muted-foreground hover:bg-accent/50'
                        }`}
                      >
                        <img
                          src={houdiniLogo}
                          alt=""
                          aria-hidden
                          className="size-4 shrink-0 object-contain"
                        />
                        {template.name}
                      </Pressable>
                    ))}
                  </div>
                </div>
              )}

              <div className="mb-3 flex flex-wrap items-center gap-2">
                {flatSourceChoices ? (
                  <Select
                    value={sourceMode === 'studio' ? sourceHip : ''}
                    onValueChange={(value) => {
                      setSourceMode('studio')
                      setSourceHip(value)
                    }}
                  >
                    <SelectTrigger className="w-80">
                      <SelectValue placeholder="Houdini project from the studio…" />
                    </SelectTrigger>
                    <SelectContent>
                      {others.flatMap((c) =>
                        c.houdiniProjects.map((hip) => (
                          <SelectItem key={`${c.projectId}|${c.id}|${hip}`} value={hip}>
                            {hipStem(hip)} — {c.projectName}
                          </SelectItem>
                        )),
                      )}
                    </SelectContent>
                  </Select>
                ) : (
                  <>
                    <Select
                      value={sourceCharacterId}
                      onValueChange={(value) => {
                        setSourceMode('studio')
                        setSourceCharacterId(value)
                        const next = others.find((c) => c.id === value)
                        setSourceHip(next?.houdiniProjects[0] ?? '')
                      }}
                    >
                      <SelectTrigger className="w-64">
                        <SelectValue placeholder="Character from the studio…" />
                      </SelectTrigger>
                      <SelectContent>
                        {others.map((c) => (
                          <SelectItem key={`${c.projectId}|${c.id}`} value={c.id}>
                            {c.name} — {c.projectName}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {sourceCharacter && sourceCharacter.houdiniProjects.length > 1 && (
                      <Select
                        value={sourceMode === 'studio' ? sourceHip : ''}
                        onValueChange={(value) => {
                          setSourceMode('studio')
                          setSourceHip(value)
                        }}
                      >
                        <SelectTrigger className="w-72">
                          <SelectValue placeholder="Project…" />
                        </SelectTrigger>
                        <SelectContent>
                          {sourceCharacter.houdiniProjects.map((hip) => (
                            <SelectItem key={hip} value={hip}>
                              {fileName(hip)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </>
                )}

                {/* Same action as the picker: drag a `.hip` out of Explorer
                    straight onto the button. */}
                <FileDropZone
                  accept={['hip', 'hipnc', 'hiplc']}
                  label="Drop a Houdini project"
                  onDrop={(paths) => {
                    const dropped = paths[0]
                    if (!dropped) return
                    setSourceMode('browse')
                    setBrowsedHip(dropped)
                    // A drop is a browse that skipped the dialog — same file
                    // found the same way, so it earns the same shortcut.
                    rememberSource(dropped)
                  }}
                >
                  <Button variant="outline" size="sm" onClick={() => void onBrowse()}>
                    <FolderOpen /> Browse…
                  </Button>
                </FileDropZone>
              </div>

              {/* The shortcut row: the last few sources, newest first. Same
                  affordance as the templates above (a chip that IS the pick),
                  because it answers the same question — "the file I keep coming
                  back to" — for the ones the studio was never told about. Files
                  that have since disappeared are already filtered out, so every
                  chip here opens. */}
              {sourceRecents.length > 0 && (
                <div className="mb-3">
                  <p className="mb-1 text-xs text-muted-foreground">Recently used</p>
                  <div className="flex flex-wrap gap-2">
                    {sourceRecents.map((recent) => {
                      const active =
                        normalizePath(activeSourceHip).toLowerCase() ===
                        normalizePath(recent.path).toLowerCase()
                      return (
                        // The chip is a two-control group, not one button: a
                        // ✕ nested inside a <Pressable> is invalid HTML and the
                        // click would belong to the outer one either way.
                        <span
                          key={recent.path}
                          className={`group flex max-w-full items-center rounded-md border text-sm ${
                            active
                              ? 'border-houdini-orange bg-houdini-orange/15 font-medium'
                              : 'text-muted-foreground'
                          }`}
                        >
                          <Pressable
                            // The full path, because the chip shows only the
                            // file name and two templates called `Base.hiplc`
                            // in different folders are otherwise
                            // indistinguishable.
                            title={displayPath(recent.path)}
                            onClick={() => {
                              setSourceMode('browse')
                              setBrowsedHip(recent.path)
                              // Re-picking floats it back to the top — the file
                              // you keep coming back to stays where you look.
                              rememberSource(recent.path)
                            }}
                            className="flex min-w-0 items-center gap-2 rounded-l-md py-1.5 pr-1.5 pl-2.5 hover:bg-accent/50"
                          >
                            <img
                              src={houdiniLogo}
                              alt=""
                              aria-hidden
                              className="size-4 shrink-0 object-contain"
                            />
                            <span className="truncate">{fileName(recent.path)}</span>
                          </Pressable>
                          {/* Removing a shortcut is not removing a file, so it
                              needs no confirmation — but it stays quiet until
                              the chip is hovered/focused so the row still reads
                              as a list of files rather than a row of ✕. */}
                          <Pressable
                            aria-label={`Remove ${fileName(recent.path)} from recently used`}
                            title="Remove from Recently used (the .hip is not touched)"
                            onClick={() => void forgetSource(recent.path)}
                            className="shrink-0 rounded-r-md py-1.5 pr-1.5 pl-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
                          >
                            <X className="size-3.5" />
                          </Pressable>
                        </span>
                      )
                    })}
                  </div>
                </div>
              )}

              {activeSourceHip && (
                <p className="mb-2 truncate text-xs text-muted-foreground" title={activeSourceHip}>
                  {displayPath(activeSourceHip)}
                </p>
              )}

              <NodePicker
                scan={sourceScan}
                kind={kind}
                mode="single"
                selected={new Set(selectedSource ? [selectedSource] : [])}
                onToggle={(hipPath, nodePath) => setSelectedSource(nodeKey(hipPath, nodePath))}
                empty={
                  activeSourceHip
                    ? undefined
                    : 'Pick a character or browse for a Houdini project to copy from.'
                }
              />
            </section>

            {/* --------------------------------------------------------- materials */}
            {kind === 'material' && sourceNode && sourceNode.node.slots.length > 0 && (
              <section>
                <Label className="mb-1 flex w-fit items-center gap-1 text-base font-semibold">
                  Materials
                  <InfoPopup label="Materials — more information">
                    The unit you actually reuse. A material slot is the list of Daz surfaces
                    merged into one material — for a Genesis 9 skin that list is the same on
                    every character of that generation, so it transfers as-is. Clothing only
                    matches when the target wears the same asset. Each slot&apos;s texture
                    bakers travel with it.
                  </InfoPopup>
                </Label>
                <p className="mb-2 text-xs text-muted-foreground">
                  {pickedMaterials.size === 0
                    ? 'Nothing picked — every material is copied. Tick one to copy just that.'
                    : `${pickedMaterials.size} of ${sourceNode.node.slots.length} materials`}
                </p>
                <ul className="space-y-1">
                  {sourceNode.node.slots.map((slot) => {
                    const needsUv = slot.channelUvs.length > 0
                    return (
                      <li key={slot.name}>
                        <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-xs hover:bg-accent/50">
                          <Checkbox
                            checked={pickedMaterials.has(slot.name)}
                            onChange={() =>
                              setPickedMaterials((prev) => {
                                const next = new Set(prev)
                                if (next.has(slot.name)) next.delete(slot.name)
                                else next.add(slot.name)
                                return next
                              })
                            }
                          />
                          <span className="font-medium">{slot.displayName}</span>
                          <span
                            className="text-muted-foreground"
                            title={slot.surfaces.map(surfaceLabel).join(', ')}
                          >
                            {slot.surfaces.length} surface
                            {slot.surfaces.length === 1 ? '' : 's'} · {slot.bakers} baker
                            {slot.bakers === 1 ? '' : 's'} · {slot.layers} layer
                            {slot.layers === 1 ? '' : 's'}
                          </span>
                          {needsUv && (
                            <span
                              className="text-warning"
                              title={`These bakers read ${slot.channelUvs.join(', ')}, which only a UV channel produces — include UV channels below.`}
                            >
                              needs UV channels
                            </span>
                          )}
                        </label>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}

            {/* ------------------------------------------------------ what to copy */}
            <section>
              <Label className="mb-1 flex w-fit items-center gap-1 text-base font-semibold">
                What to copy
                <InfoPopup label="What to copy — more information">
                  {isFolderKind(kind) ? (
                    <>
                      Each of these is one of the node&apos;s own folders, copied as a whole:
                      its settings and any lists inside it replace the target&apos;s. They are
                      independent of each other — tick only what you want to reuse. The
                      node&apos;s <strong>Linking</strong> folder is deliberately not offered:
                      it holds parameter references, and DTH node names are identical in every
                      project, so a copied reference would rebind to the target&apos;s own node.
                    </>
                  ) : (
                    <>
                      These are one setup, not three: a texture baker names its material
                      (<code>MI_Skin</code>) and its layers name UV channels
                      (<code>uv_original</code>, <code>uv_geoshell</code>) as plain text. Copying
                      the bakers alone leaves those names pointing at nothing, and they bake
                      nothing — which is why all three are on by default.
                    </>
                  )}
                </InfoPopup>
              </Label>
              <div className="space-y-1">
                {isFolderKind(kind)
                  ? FOLDER_KIND_UI[kind].sections.map((key) => {
                      const count = sourceNode?.node.sectionCounts.find((s) => s.key === key)?.count
                      const meta = FOLDER_KIND_UI[kind].labels[key]
                      return (
                        <label key={key} className="flex cursor-pointer items-start gap-2 text-sm">
                          <Checkbox
                            className="mt-1"
                            checked={folderSections[kind].has(key)}
                            onChange={() => toggleFolderSection(kind, key)}
                          />
                          <span>
                            <span className="font-medium">{meta.label}</span>
                            {count !== undefined && (
                              <span className="ml-1 text-muted-foreground">
                                ({count} setting{count === 1 ? '' : 's'})
                              </span>
                            )}
                            <br />
                            <span className="text-xs text-muted-foreground">{meta.hint}</span>
                          </span>
                        </label>
                      )
                    })
                  : MATERIAL_SECTIONS.map((key) => (
                      <label key={key} className="flex cursor-pointer items-start gap-2 text-sm">
                        <Checkbox
                          className="mt-1"
                          checked={sections.has(key)}
                          onChange={() =>
                            setSections((prev) => {
                              const next = new Set(prev)
                              if (next.has(key)) next.delete(key)
                              else next.add(key)
                              return next
                            })
                          }
                        />
                        <span>
                          <span className="font-medium">{SECTION_LABELS[key].label}</span>
                          {sourceNode && (
                            <span className="ml-1 text-muted-foreground">
                              ({sectionCountOf(sourceNode.node, key, pickedMaterials)})
                            </span>
                          )}
                          <br />
                          <span className="text-xs text-muted-foreground">
                            {SECTION_LABELS[key].hint}
                          </span>
                        </span>
                      </label>
                    ))}
              </div>
              {isFolderKind(kind) && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {FOLDER_KIND_UI[kind].sectionPhrase} is copied <strong>wholesale</strong> — its
                  settings and its lists replace the target&apos;s. Appending one list onto another
                  (22 bone renames onto 22 existing ones) would make 44 rules, not a merged setup.
                </p>
              )}
              {/* The blocking reason, stated where the checkbox that causes it
                  lives — a disabled button whose cause is only in a tooltip is
                  a dead end. */}
              {uvStarvedMaterials.length > 0 && (
                <Notice tone="warning" size="sm" className="mt-2">
                  <strong>
                      {uvStarvedMaterials.map((s) => s.displayName).join(', ')}
                    </strong>{' '}
                    {uvStarvedMaterials.length === 1 ? 'reads' : 'read'}{' '}
                    {[...new Set(uvStarvedMaterials.flatMap((s) => s.channelUvs))].join(', ')},
                    which only a UV channel produces. Without <strong>UV channels</strong> those
                    bakers would land pointing at a UV nothing at the target creates — tick it, or
                    deselect the material. Transfer stays disabled until then.
                </Notice>
              )}
              {/* Stated where the target list is, since deselecting a target is
                  one of the two ways out. */}
              {mismatchedTargets.length > 0 && (
                <Notice tone="warning" size="sm" className="mt-2">
                  <strong>
                      {mismatchedTargets
                        .map((t) => labelFor(t.hipPath, t.nodePath))
                        .join(', ')}
                    </strong>{' '}
                    {mismatchedTargets.length === 1 ? 'has' : 'have'} none of the Daz surfaces
                    these materials claim — the two nodes describe different figures, and a
                    material setup only transfers within one Genesis version. The copied slots
                    would name surfaces that aren&apos;t there and every baker would bake
                    nothing. Deselect {mismatchedTargets.length === 1 ? 'it' : 'them'}, or pick a
                    source built from the same figure. Transfer stays disabled until then.
                </Notice>
              )}
              {kind === 'material' && !sections.has('materials') && sections.has('bakers') && (
                <StatusIndicator tone="warning" size="sm" className="flex mt-2">
                  Without the material slots, the copied bakers only bake if the target
                    already defines the same material names. The dry run lists any that are
                    missing.
                </StatusIndicator>
              )}
            </section>

            {report && <TransferReport report={report} labelFor={labelFor} restore={restore} />}
          </TabsContent>
        </Tabs>

        {/* The panel's own footer action — the modal owns the actual run. */}
        {tab === 'general' ? (
          <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t pt-4">
            <div className="min-w-0 flex-1 text-xs text-muted-foreground">
              <p>
                {targetScan.loading
                  ? 'Reading the project…'
                  : // A scan that never read the project has no verdict.
                    targetScan.error || checklist.length === 0
                    ? 'The checks could not run — see the error above.'
                    : checklistSummary(checklist)}
              </p>
              {fixSteps.length > 0 && (
                <p>
                  {selectedChecks} selected. Close the project in Houdini first — saving it there
                  afterwards would undo the fixes.
                </p>
              )}
            </div>
            <Button
              variant="outline"
              disabled={!canFix}
              title="Report what the selected checks would change, without saving the project"
              onClick={() => void fixIssues(true)}
            >
              {running === 'dry' ? <Loader2 className="animate-spin" /> : null} Dry run
            </Button>
            <Button
              disabled={!canFix}
              title={fixSteps.length === 0 ? 'Select at least one check' : undefined}
              onClick={() => void fixIssues(false)}
            >
              {running === 'run' ? <Loader2 className="animate-spin" /> : <Wrench />} Fix issues
            </Button>
          </div>
        ) : (
        <div className="mt-6 flex items-center justify-end gap-3 border-t pt-4">
          {sourceNode && !sourceHasBakers && (
            <StatusIndicator tone="warning" size="sm"> The source node has no texture bakers.
            </StatusIndicator>
          )}
          <span className="text-xs text-muted-foreground">
            {targetRefs.length} target node{targetRefs.length === 1 ? '' : 's'} selected
          </span>
          <Button
            disabled={!canTransfer}
            title={
              !sourceNode
                ? 'Select a source material node first'
                : targetRefs.length === 0
                  ? 'Select at least one target material node'
                  : activeSections.length === 0
                    ? 'Select at least one thing to copy'
                    : uvStarvedMaterials.length > 0
                      ? `${uvStarvedMaterials.map((s) => s.displayName).join(', ')} needs the UV channels — tick "UV channels", or deselect that material`
                      : mismatchedTargets.length > 0
                        ? `${mismatchedTargets.map((t) => labelFor(t.hipPath, t.nodePath)).join(', ')} has none of the surfaces these materials claim — different figures`
                        : undefined
            }
            onClick={() => {
              setReport(null)
              setConfirmOpen(true)
            }}
          >
            <Wrench /> Transfer
          </Button>
        </div>
        )}
      </SidePanel>

      {/* Asked on the way out, never on the way in: a backup is only ever
          interesting while the drawer that made it is still open. */}
      {cleanupOpen && (
        <Modal
          open
          onClose={() => setCleanupOpen(false)}
          dismissible={!discarding}
          title="Remove this session's backups?"
        >
          <div className="space-y-2 text-sm">
            <p>
              Each run kept a copy of the project it was about to write, so a run that went
              wrong could be undone from its report. Those copies are only useful while this
              drawer is open — <strong>{sessionBackups.size}</strong> {' '}
              {sessionBackups.size === 1 ? 'is' : 'are'} on disk now, one per project, beside
              Houdini&apos;s own backups.
            </p>
            <ul className="max-h-32 list-inside list-disc overflow-y-auto text-xs text-muted-foreground">
              {[...sessionBackups].map(([hipPath, backupPath]) => (
                <li key={hipPath} className="truncate" title={backupPath}>
                  <code>{fileName(backupPath)}</code>
                  {unresolved.has(hipPath) ? ' — from the run that failed' : ''}
                </li>
              ))}
            </ul>
          </div>

          {/* The one case where a copy is still worth its 8 MB. Stated loudly,
              because removing it is the point of no return for that project. */}
          {unresolved.size > 0 && (
            <Notice tone="warning" size="sm">
              <strong>{unresolved.size}</strong> run{unresolved.size === 1 ? '' : 's'} failed
                and {unresolved.size === 1 ? 'has' : 'have'} not been undone. Removing{' '}
                {unresolved.size === 1 ? 'that copy' : 'those copies'} throws away the only way
                back — keep them if you still want the option.
            </Notice>
          )}

          <p className="text-xs text-muted-foreground">
            Only the studio&apos;s own <code>_dthbak</code> copies are removed. Houdini&apos;s
            backups in the same folder are never touched, and a file Houdini is holding open
            stays where it is.
          </p>

          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={discarding} onClick={() => setCleanupOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="outline"
              disabled={discarding}
              title="Leave the copies on disk — nothing else in the studio will ask about them again"
              onClick={() => {
                setCleanupOpen(false)
                onClose()
              }}
            >
              Keep them
            </Button>
            <Button disabled={discarding} onClick={() => void closeAndDiscard()}>
              {discarding ? <Loader2 className="animate-spin" /> : <Trash2 />} Remove
            </Button>
          </div>
        </Modal>
      )}

      {confirmOpen && sourceNode && (
        <Modal
          open
          onClose={() => setConfirmOpen(false)}
          dismissible={!busy}
          // Not "Copy texture bakers?": the run also carries material slots and
          // UV channels, and a title narrower than what the dialog's own report
          // lists is a title the user has to distrust.
          title={
            isFolderKind(kind)
              ? `Copy ${FOLDER_KIND_UI[kind].tab.toLowerCase()} setup?`
              : 'Copy material setup?'
          }
        >
          <div className="space-y-2 text-sm">
            <p>
              Copy{' '}
              <strong>
                {isFolderKind(kind)
                  ? FOLDER_KIND_UI[kind].sections
                      .filter((key) => folderSections[kind].has(key))
                      .map((key) => FOLDER_KIND_UI[kind].labels[key].label)
                      .join(', ')
                  : MATERIAL_SECTIONS.filter((key) => sections.has(key))
                      .map((key) => sectionCountOf(sourceNode.node, key, pickedMaterials))
                      .join(', ')}
              </strong>{' '}
              from <strong>{labelFor(sourceNode.project.hipPath, sourceNode.node.path)}</strong> in{' '}
              <code>{fileName(sourceNode.project.hipPath)}</code> to{' '}
              <strong>{targetRefs.length}</strong> {isFolderKind(kind) ? 'target' : 'material'} node
              {targetRefs.length === 1 ? '' : 's'}.
            </p>
            <ul className="max-h-32 list-inside list-disc overflow-y-auto text-xs text-muted-foreground">
              {targetRefs.map((t) => (
                <li key={nodeKey(t.hipPath, t.nodePath)}>
                  {labelFor(t.hipPath, t.nodePath)} — <code>{fileName(t.hipPath)}</code>
                </li>
              ))}
            </ul>
          </div>

          {kind === 'material' && <MergePreview entries={mergePreview} labelFor={labelFor} />}

          {/* EVERY folder kind, not just the skeleton one: the replace switch
              governs material UV channels and bakers, and `op_transfer_folders`
              does not read `replace` at all — a folder section is always
              copied wholesale. Left on `=== 'skeleton'`, both occlusion tabs
              offered a switch that could not do anything, above a line about
              material slots merging by surface that no occlusion run has. */}
          {isFolderKind(kind) ? (
            <p className="rounded-md border p-3 text-xs text-muted-foreground">
              Each selected section replaces the target&apos;s — a configuration block is copied
              wholesale, so there is no append mode here.
            </p>
          ) : (
            replaceApplies && (
              <div className="flex items-start gap-3 rounded-md border p-3">
                <Switch
                  id="replace-at-target"
                  checked={replace}
                  disabled={busy}
                  onCheckedChange={setReplace}
                />
                <div className="text-sm">
                  <Label htmlFor="replace-at-target" className="font-medium">
                    Replace UV channels and bakers
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    {replace
                      ? "The targets' existing UV channels and texture bakers are removed first — only the copied ones remain."
                      : 'The copied UV channels and bakers are ADDED to whatever each target already has.'}
                  </p>
                  {/* The switch used to cover material slots too, and that is
                      exactly how a 25-slot node became a 1-slot node. Saying
                      what it no longer touches is cheaper than a user finding
                      out. */}
                  <p className="mt-1 text-xs text-muted-foreground">
                    Material slots are never replaced wholesale — they merge by surface, above.
                  </p>
                </div>
              </div>
            )
          )}

          {kind === 'material' && (
          <div className="flex items-start gap-3 rounded-md border p-3">
            <Switch
              id="use-lib-var"
              checked={useLibVar}
              disabled={busy}
              onCheckedChange={setUseLibVar}
            />
            <div className="text-sm">
              <Label htmlFor="use-lib-var" className="font-medium">
                Portable texture paths (<code>$DAZ3D_LIB</code>)
              </Label>
              <p className="text-xs text-muted-foreground">
                {useLibVar
                  ? 'Texture paths under your Daz library are stored as $DAZ3D_LIB/… — the copy keeps working if the library moves, or on a machine whose library is on another drive. Textures outside the library stay absolute and are listed in the report.'
                  : 'Texture paths are copied exactly as the source stored them — absolute into the Daz library, so they break if it ever moves.'}
              </p>
            </div>
          </div>
          )}

          <p className="text-xs text-muted-foreground">
            A real run saves each target project. Close them in Houdini first — Houdini writes the
            whole scene on save and would overwrite this.
          </p>

          {report && <TransferReport report={report} labelFor={labelFor} restore={restore} />}

          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void run(true)}>
              {running === 'dry' ? <Loader2 className="animate-spin" /> : null} Dry run
            </Button>
            <Button disabled={busy} onClick={() => void run(false)}>
              {running === 'run' ? <Loader2 className="animate-spin" /> : null} Run
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
