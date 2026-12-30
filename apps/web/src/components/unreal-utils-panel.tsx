import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, HardDriveDownload } from 'lucide-react'
import { toast } from 'sonner'

import {
  Button,
  Checkbox,
  EmptyState,
  InfoPopup,
  SidePanel,
  StatusIndicator,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@dth/ui'
import { ImporterPipelineSection } from '#/components/unreal-importer-pipeline.tsx'
import unrealLogo from '#/assets/unreal-logo.svg'
import {
  cancelUnrealInteractBuild,
  detectUnrealEngines,
  installUnrealBridge,
  installUnrealDthContent,
  installUnrealInteract,
  installUnrealPlugin,
  scanUnrealPlugins,
  unrealProjectState,
} from '#/lib/rom/api.ts'
import { UNREAL_BRIDGE_FOLDER, UNREAL_BRIDGE_NAME, bridgeOutdated } from '#/lib/rom/unreal-jobs.ts'
import {
  UNREAL_INTERACT_FOLDER,
  UNREAL_INTERACT_NAME,
  interactOutdated,
} from '#/lib/rom/unreal-interact.ts'
import {
  EMPTY_UNREAL_SCAN,
  allPluginBuilds,
  engineVersionFromAssociation,
  matchPluginsToEngine,
  pluginBuildMismatch,
  pluginVersionLabel,
} from '#/lib/unreal-install.ts'

import type { UnrealEngineFound, UnrealPluginSource } from '#/lib/unreal-install.ts'

/** "D:\…\ThighGlutes.uproject" → "ThighGlutes". */
function uprojectDisplayName(uprojectPath: string): string {
  const fileName = uprojectPath.split(/[\\/]/).pop() ?? uprojectPath
  return fileName.replace(/\.[^./\\]+$/, '')
}

/** The two entries that are not a scanned plugin build — always offered, and
 *  both engine-independent (content, and a content-only Python plugin). */
const DTH_CONTENT_KEY = 'dth-content'
const DTH_BRIDGE_KEY = 'dth-bridge'
const DTH_INTERACT_KEY = 'dth-interact'
/** Pre-checked even when the project's engine is unknown, unlike a build. */
const ENGINE_FREE_KEYS = [DTH_CONTENT_KEY, DTH_BRIDGE_KEY]

interface ChecklistItem {
  /** One of the two keys above, or the plugin build's path (unique per build). */
  key: string
  label: string
  /** The muted badge: the content target, or the build's engine label. */
  detail: string
  /** Already in the project — a check reinstalls (overwrites) it. */
  installed: boolean
  /** Installed, but not the copy this app ships (the bridge only — it is the
   *  one row the studio owns end to end, so it is the one row whose VERSION we
   *  can judge). An outdated item is pre-ticked despite being installed: this
   *  drawer offers what the project is missing, and a stale bridge is missing
   *  the fixes. */
  outdated?: boolean
  /** What the row says instead of "out of date" when the copy is current but
   *  no longer fits — Interact's binaries after the project changed engine. */
  outdatedNote?: string
  /** Absent for the studio's own entries (content, Runner, Interact). */
  plugin?: UnrealPluginSource
  /** Ships INSIDE the app rather than coming from the user's plugin folders —
   *  said out loud on the row, because every other line in this list is
   *  something they downloaded and pointed the studio at. */
  builtIn?: boolean
  /** Its binaries were built against a DIFFERENT engine build than the one this
   *  project uses — Unreal will refuse to load it. Such an item is listed but
   *  never pre-checked (same rule as an unknown engine association). */
  buildMismatch?: boolean
  /** A muted line on the row about what installing it involves. */
  hint?: string
}

/** The checklist items for one plugin scan + engine verdict. `null` engine
 *  (unknown association) lists EVERY build; the caller then pre-checks none of
 *  them — only the user knows what their source build fits. */
function buildItems(
  scan: ReadonlyArray<UnrealPluginSource>,
  engineVersion: string | null,
  state?: {
    dthPresent: boolean
    installedPlugins: ReadonlyArray<string>
    /** The bridge version found in the project (0 = none/unreadable). */
    bridgeVersion?: number
    /** Installed contact-plugin Version, or 0 when it is absent. */
    interactVersion?: number
    /** The `BuildId` its installed binaries carry, `''` when unreadable. */
    interactBuildId?: string
  },
  /** The engine this project actually uses, when the studio found it — its
   *  `buildId` both PICKS the build to offer per name (a matching one beats a
   *  mismatching one that only sorts first) and marks the one that is left. */
  engine?: UnrealEngineFound | null,
): Array<ChecklistItem> {
  const builds =
    engineVersion === null ? allPluginBuilds(scan) : matchPluginsToEngine(scan, engineVersion, engine)
  const installed = new Set((state?.installedPlugins ?? []).map((name) => name.toLowerCase()))
  const interactInstalled = installed.has(UNREAL_INTERACT_NAME.toLowerCase())
  const interactStale = interactOutdated(
    { version: state?.interactVersion ?? 0, buildId: state?.interactBuildId ?? '' },
    engine?.buildId,
  )
  // Interact is compiled with the project's own engine. Where the studio
  // found no such engine — macOS, a source build, an engine that is not
  // installed — it cannot be built, so the row is only there to show a copy
  // the project already holds.
  const interact: Array<ChecklistItem> =
    engine || interactInstalled
      ? [
          {
            key: DTH_INTERACT_KEY,
            label: 'DTH Character Studio Interact',
            detail: UNREAL_INTERACT_FOLDER,
            installed: interactInstalled,
            outdated: interactStale !== null,
            outdatedNote:
              interactStale === 'engine'
                ? 'compiled for another engine build — a check recompiles it'
                : undefined,
            builtIn: true,
            hint: 'optional — compiles C++ for this engine, which can take a few minutes',
          },
        ]
      : []
  return [
    {
      key: DTH_CONTENT_KEY,
      label: 'DTH content',
      detail: 'Content/DazToHue',
      installed: state?.dthPresent ?? false,
    },
    {
      // The studio's own plugin, installed like any other rather than appearing
      // on its own the first time a character is sent. Content-only Python, so
      // it fits every engine and carries no build to mismatch.
      key: DTH_BRIDGE_KEY,
      label: 'DTH Character Studio Runner',
      detail: UNREAL_BRIDGE_FOLDER,
      installed: installed.has(UNREAL_BRIDGE_NAME.toLowerCase()),
      outdated: bridgeOutdated(state?.bridgeVersion ?? 0),
      builtIn: true,
    },
    ...interact,
    ...builds.map((plugin) => ({
      key: plugin.path,
      label: plugin.name,
      detail: pluginVersionLabel(plugin.engineVersion),
      installed: installed.has(plugin.name.toLowerCase()),
      plugin,
      buildMismatch: pluginBuildMismatch(plugin, engine),
    })),
  ]
}

/**
 * Which rows open pre-ticked: what this project does NOT have yet. The drawer
 * answers "what is missing here?", so an item already installed starts OFF —
 * re-installing stays one click away (tick it; a checked row overwrites), but
 * it is never the default. The exception is an item that is present and STALE
 * (the bridge, the only row whose version the studio can judge): a project
 * holding an old copy is missing the fixes, so it is offered like an absent one.
 *
 * Two things are never pre-ticked even when absent — same reasoning both times
 * (never pre-check what cannot be known to work): with an UNKNOWN engine only
 * the engine-independent items qualify (DTH content and the bridge, neither of
 * which carries a binary), and a build compiled against another engine build is
 * left for the user to decide on.
 */
function preselected(item: ChecklistItem, engineVersion: string | null): boolean {
  if (item.buildMismatch) return false
  // Compiling C++ takes minutes and needs a toolchain, so the first install
  // is the user's choice. Only an outdated copy is offered.
  if (item.key === DTH_INTERACT_KEY) return engineVersion !== null && item.outdated === true
  if (item.installed && !item.outdated) return false
  return engineVersion !== null || ENGINE_FREE_KEYS.includes(item.key)
}

/** What one install run produced, for the toast + the caller. */
interface InstallOutcome {
  /** Success summaries, in run order ("DTH content (12 files)"). */
  installed: Array<string>
  /** `key` kept so a partial-failure retry can re-check exactly these. */
  failed: Array<{ key: string; label: string; message: string }>
  /** The user stopped the compile: the keys that were NOT installed because
   *  of it — the stopped item first, then every checked one after it. */
  stopped: Array<string>
  dthInstalled: boolean
}

/** What one item's install is, by key — three destinations, one uniform "how
 *  many files" answer so every row reports the same way. `null` = the user
 *  stopped it (only the compile can be). */
function installItem(item: ChecklistItem, uprojectPath: string): Promise<number | null> {
  if (item.plugin) {
    return installUnrealPlugin({
      data: { pluginPath: item.plugin.path, uprojectPath, overwrite: true },
    })
  }
  if (item.key === DTH_BRIDGE_KEY) return installUnrealBridge({ data: { uprojectPath } })
  if (item.key === DTH_INTERACT_KEY) return installUnrealInteract({ data: { uprojectPath } })
  return installUnrealDthContent({ data: { uprojectPath, overwrite: true } })
}

/** Run every checked item, sequentially (installs write into one project —
 *  parallel copies buy nothing and interleave errors). One failure does not
 *  stop the rest: each item is its own verdict. Stopping the compile does: it
 *  is the user saying "not now" to the run, and the items behind it would
 *  otherwise start the moment they let go of the button. `overwrite: true`
 *  throughout — in a dialog, a CHECKED item is the explicit "make it this"
 *  intent the old Ctrl+click used to carry. */
async function runChecked(
  uprojectPath: string,
  items: ReadonlyArray<ChecklistItem>,
  checked: ReadonlySet<string>,
  /** Told which item is being installed, so its row can say so: one of them
   *  compiles for minutes, and the others would look stuck behind it. */
  onItem: (key: string | null) => void,
): Promise<InstallOutcome> {
  const outcome: InstallOutcome = { installed: [], failed: [], stopped: [], dthInstalled: false }
  const queue = items.filter((item) => checked.has(item.key))
  for (const [index, item] of queue.entries()) {
    onItem(item.key)
    try {
      // Every item copies into the SAME Unreal project tree (overlapping
      // Plugins/ and Content/ folders), so these are not independent writes —
      // and `outcome` reports them in the checklist's order.
      // oxlint-disable-next-line no-await-in-loop
      const files = await installItem(item, uprojectPath)
      if (files === null) {
        outcome.stopped = queue.slice(index).map((left) => left.key)
        break
      }
      outcome.installed.push(`${item.label} (${files} file${files === 1 ? '' : 's'})`)
      if (item.key === DTH_CONTENT_KEY) outcome.dthInstalled = true
    } catch (e) {
      outcome.failed.push({
        key: item.key,
        label: item.label,
        message: e instanceof Error ? e.message : String(e),
      })
    }
  }
  onItem(null)
  return outcome
}

function toastOutcome(target: string, outcome: InstallOutcome) {
  const failedText = outcome.failed.map((f) => `${f.label}: ${f.message}`).join('; ')
  if (outcome.stopped.length > 0) {
    // Not a failure and not a success: said as what happened, with what the
    // run did get done before it.
    const skipped = outcome.stopped.length - 1
    const parts = [
      'Compiling was stopped. DTH Character Studio Interact was not installed.',
      outcome.installed.length > 0 ? `Installed into ${target}: ${outcome.installed.join(', ')}.` : '',
      outcome.failed.length > 0 ? `Failed: ${failedText}.` : '',
      skipped > 0 ? `${skipped} more item${skipped === 1 ? ' was' : 's were'} not started.` : '',
    ]
    const text = parts.filter(Boolean).join(' ')
    if (outcome.failed.length > 0) toast.warning(text)
    else toast.info(text)
    return
  }
  if (outcome.failed.length === 0) {
    toast.success(`Installed into ${target} — ${outcome.installed.join(', ')}`)
  } else if (outcome.installed.length > 0) {
    toast.warning(`Installed ${outcome.installed.join(', ')} — failed: ${failedText}`)
  } else {
    toast.error(`Install failed — ${failedText}`)
  }
}

function InstallChecklist({
  items,
  checked,
  busy,
  activeKey,
  onToggle,
}: {
  items: Array<ChecklistItem>
  checked: ReadonlySet<string>
  busy: boolean
  /** The item being installed right now, if any. */
  activeKey: string | null
  onToggle: (key: string, on: boolean) => void
}) {
  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li key={item.key}>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-sm hover:bg-accent/50">
            <Checkbox
              className="mt-0.5"
              disabled={busy}
              checked={checked.has(item.key)}
              onChange={(e) => onToggle(item.key, e.target.checked)}
            />
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{item.label}</span>
              <span className="rounded bg-muted px-1 py-0.5 text-xs font-medium">{item.detail}</span>
              {/* Every other row is a plugin the USER downloaded and pointed
                  the studio at; this one comes out of the app itself, and
                  where a build came from is the first thing you want to know
                  about a row you didn't put there. */}
              {item.builtIn && (
                <span
                  className="rounded bg-primary/15 px-1 py-0.5 text-xs font-medium text-primary"
                  title="Ships with DTH Character Studio. Not from your plugin folders."
                >
                  built in
                </span>
              )}
              {item.hint && activeKey !== item.key && (
                <span className="text-xs text-muted-foreground">{item.hint}</span>
              )}
              {activeKey === item.key && (
                <span className="text-xs text-muted-foreground" role="status">
                  {item.key === DTH_INTERACT_KEY ? 'compiling now…' : 'installing now…'}
                </span>
              )}
              {/* Why this row is (or isn't) pre-ticked, said on the row: an
                  installed item is left alone unless the copy in the project is
                  older than the one this app ships — which only the studio's
                  own plugin can be judged for. */}
              {item.installed &&
                (item.outdated ? (
                  <StatusIndicator tone="warning" size="sm">
                    {item.outdatedNote ?? 'out of date — a check re-installs it'}
                  </StatusIndicator>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    installed — a check overwrites it
                  </span>
                ))}
              {/* The one thing the version label CANNOT tell you: what the
                  binaries were actually compiled against. Left unchecked
                  rather than refused — the user may know something the
                  BuildId doesn't. */}
              {item.buildMismatch && (
                <span
                  className="flex items-center gap-1 text-xs text-warning"
                  title={`This build's binaries carry BuildId ${item.plugin?.buildId} — this project's engine expects a different one. Unreal would report it as "missing or built with a different engine version" and offer to rebuild.`}
                >
                  <AlertTriangle className="size-3.5 shrink-0" />
                  built for another engine build
                </span>
              )}
            </span>
          </label>
        </li>
      ))}
    </ul>
  )
}

/** Whether the checklist holds any SCANNED build — the studio's own entries
 *  are always there and don't count as "plugins were found". */
function hasPluginBuilds(items: ReadonlyArray<ChecklistItem>): boolean {
  return items.some((item) => item.plugin !== undefined)
}

/** The dashed hint when the scan offered no plugin builds. */
function NoPluginsHint() {
  return (
    <EmptyState size="sm">
      No matching plugins — add or check your plugin folders in Settings → General →{' '}
      <strong>Unreal Engine Plugins</strong>. DTH content installs either way.
    </EmptyState>
  )
}

/**
 * The Unreal project cards' **Utils drawer** — the third of the linked-asset
 * Utils drawers (Daz scene, Houdini project, and this), scoped to the ONE
 * `.uproject` whose 🔧 button opened it. One Install tab (the tab bar is the
 * shared drawer shape, ready for more):
 *
 * - **Install** — what to install into the project: DTH content, the studio's
 *   own bridge plugin, plus every configured plugin build matching the
 *   project's engine version. Pre-checked = what the project does NOT have yet
 *   (see {@link preselected}); a checked row always overwrites.
 *
 * Above that list, {@link ImporterPipelineSection} checks the one project
 * SETTING DazToHue needs, with its own button: the list only copies files.
 *
 * The engine version is read from the `.uproject` when the drawer opens (never
 * stored — the user can retarget a project in Unreal at any time). An unknown
 * association (a source build's GUID) lists every build UNCHECKED instead:
 * only the user knows what fits, and a wrong plugin binary is a startup error
 * in Unreal.
 */
export function UnrealUtilsPanel({
  open,
  uprojectPath,
  onClose,
  onInstalled,
}: {
  open: boolean
  uprojectPath: string
  onClose: () => void
  /** Something was installed, so the card re-reads its state. `dthInstalled` =
   *  DTH content was among it. */
  onInstalled: (dthInstalled: boolean) => void
}) {
  const displayName = uprojectDisplayName(uprojectPath)
  const [loadState, setLoadState] = useState<'loading' | 'error' | 'ready'>('loading')
  const [loadError, setLoadError] = useState('')
  const [engineVersion, setEngineVersion] = useState<string | null>(null)
  const [association, setAssociation] = useState('')
  const [items, setItems] = useState<Array<ChecklistItem>>([])
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  /** Stop was asked for and the compile has not returned yet. */
  const [stopping, setStopping] = useState(false)

  const load = useCallback(async (): Promise<Array<ChecklistItem> | null> => {
    setLoadState('loading')
    try {
      const [state, scan, engines] = await Promise.all([
        unrealProjectState({ data: { uprojectPath } }),
        scanUnrealPlugins(),
        // The engine's own BuildId is what a plugin's binaries are judged
        // against; a failed detection just means no build check.
        detectUnrealEngines().catch(() => EMPTY_UNREAL_SCAN),
      ])
      const version = engineVersionFromAssociation(state.engineAssociation)
      const engine = engines.installs.find((e) => e.version === version) ?? null
      const list = buildItems(scan, version, state, engine)
      setAssociation(state.engineAssociation)
      setEngineVersion(version)
      setItems(list)
      // What the project is MISSING is pre-checked; see `preselected`.
      setChecked(new Set(list.filter((item) => preselected(item, version)).map((item) => item.key)))
      setLoadState('ready')
      return list
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
      setLoadState('error')
      return null
    }
  }, [uprojectPath])
  useEffect(() => {
    // Load-on-mount: the flagged setState is the async load's own bookkeeping —
    // the rule flags ANY setState reachable through the called function, even
    // after its first await, so an async load can never satisfy it (#960).
    // oxlint-disable-next-line react/set-state-in-effect
    void load()
  }, [load])

  async function onInstall() {
    setBusy(true)
    try {
      const outcome = await runChecked(uprojectPath, items, checked, setActiveKey)
      toastOutcome(displayName, outcome)
      if (outcome.installed.length > 0) onInstalled(outcome.dthInstalled)
      if (outcome.failed.length === 0 && outcome.stopped.length === 0) {
        onClose()
      } else {
        // Partial failure: stay open and re-probe, so the checklist tells the
        // truth about what IS there now instead of repeating the stale state —
        // and keep only the FAILED items checked: the retry redoes what went
        // wrong, not what already succeeded (and never discards a hand-picked
        // GUID-project selection back to the DTH-only default). A stopped
        // compile is the same: what it kept from installing stays checked.
        const fresh = await load()
        const redo = new Set([...outcome.failed.map((f) => f.key), ...outcome.stopped])
        if (fresh) {
          setChecked(new Set(fresh.filter((item) => redo.has(item.key)).map((item) => item.key)))
        }
      }
    } finally {
      setActiveKey(null)
      setStopping(false)
      setBusy(false)
    }
  }

  async function onStopCompile() {
    setStopping(true)
    try {
      // `false`: no compile was left to stop — it had just finished, or was
      // already copying into the project. The run then goes on as it was.
      if (!(await cancelUnrealInteractBuild({ data: { uprojectPath } }))) setStopping(false)
    } catch (e) {
      setStopping(false)
      toast.error(`Could not stop the compile — ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // Nothing to offer: every listed item is present and current. Said out loud,
  // because the alternative reading of a checklist with no ticks is "the drawer
  // failed to work out what I need" — and the Install button is off either way.
  const nothingMissing =
    loadState === 'ready' &&
    items.every((item) => (item.installed || item.key === DTH_INTERACT_KEY) && !item.outdated)

  return (
    <SidePanel
      open={open}
      // An install mid-run holds the drawer: Escape / the backdrop / the ✕ are
      // refused (and the ✕ greys out) until it lands — the same rule the dialog
      // this replaced had.
      dismissible={!busy}
      onClose={onClose}
      // Names the KIND of thing being worked on, like the Daz-scene and Houdini
      // drawers: it acts on this one `.uproject`, so the project's name leads.
      title={
        <span className="flex items-center gap-2">
          <img src={unrealLogo} alt="" aria-hidden className="size-5 shrink-0 object-contain" />
          <span className="truncate">
            Unreal project utils
            <span className="ml-2 text-sm font-normal text-muted-foreground">{displayName}</span>
          </span>
        </span>
      }
      // The tab's one action, pinned to the drawer's bottom edge instead of
      // riding the end of the scroll: a machine with many plugin folders lists
      // more rows than a full-height panel shows, and Install scrolling out of
      // reach is exactly what the old modal never had to worry about.
      footer={
        loadState === 'ready' && (
          <div className="flex justify-end gap-2">
            {/* The compile is the one step that runs for minutes, so it is
                the one step that can be stopped. Every other item is a copy
                that is over before a button could be reached. */}
            {busy && activeKey === DTH_INTERACT_KEY ? (
              <Button variant="outline" disabled={stopping} onClick={() => void onStopCompile()}>
                {stopping ? 'Stopping…' : 'Stop compiling'}
              </Button>
            ) : (
              <Button variant="outline" disabled={busy} onClick={onClose}>
                Cancel
              </Button>
            )}
            <Button disabled={busy || checked.size === 0} onClick={() => void onInstall()}>
              <HardDriveDownload /> {busy ? 'Installing…' : 'Install'}
            </Button>
          </div>
        )
      }
    >
      <Tabs value="install">
        <TabsList>
          <TabsTrigger value="install">Install</TabsTrigger>
        </TabsList>

        <TabsContent value="install" className="space-y-4">
          <ImporterPipelineSection uprojectPath={uprojectPath} />
          <h3 className="flex items-center gap-1 text-base font-semibold">
            Content and plugins
            <InfoPopup label="Install into Unreal project — more information">
              <div className="space-y-2">
                <p>
                  Installs the checked items into the linked Unreal project: the active DTH
                  release&apos;s <strong>Unreal Engine Content</strong> into{' '}
                  <code>Content/DazToHue</code>, and each checked plugin build into{' '}
                  <code>Plugins/</code>.
                </p>
                <p>
                  <strong>DTH Character Studio Runner</strong> is the studio&apos;s own small plugin (pure
                  Python, no binaries): it lets <em>Send to Unreal</em> hand this project a
                  character&apos;s Houdini export. Unreal loads plugins at startup, so restart the
                  editor once after installing it.
                </p>
                <p>
                  <strong>DTH Character Studio Interact</strong> is the other built-in plugin. In
                  Play, it opens the vaginal or anal morph from the distance between the figures
                  and keeps the Dicktator shaft on that opening. It is C++ so that it can also run in a
                  packaged game, which has not been tested yet. The studio compiles it for this
                  project&apos;s engine. That needs Windows, an engine from the Epic launcher and
                  the Visual Studio C++ build tools, and Unreal must be closed.
                </p>
                <p>
                  Plugins come from your configured folders (Settings → General →{' '}
                  <strong>Unreal Engine Plugins</strong>), matched to this project&apos;s engine
                  version — read from its <code>.uproject</code> when this drawer opens.
                </p>
                <p>
                  Anything already installed and current starts unticked; tick it to install it
                  again. Installing copies over existing files; it never deletes anything first.
                </p>
              </div>
            </InfoPopup>
          </h3>
          {loadState === 'loading' && (
            <p className="text-sm text-muted-foreground">Reading the project…</p>
          )}
          {loadState === 'error' && (
            <div className="space-y-2 text-sm">
              <StatusIndicator tone="error" className="flex">Couldn&apos;t read the Unreal project: {loadError}</StatusIndicator>
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Retry
              </Button>
            </div>
          )}
          {loadState === 'ready' && (
            <>
              {engineVersion !== null ? (
                <p className="text-sm text-muted-foreground">
                  Project engine: <span className="font-medium text-foreground">Unreal Engine {engineVersion}</span>
                </p>
              ) : (
                <StatusIndicator tone="warning" size="sm" className="flex">
                  Engine version unknown ({association === '' ? 'no engine association' : `association “${association}”`}{' '}
                    — a source build?). Every found build is listed; check only what you know fits
                    this engine. DTH content is engine-independent.
                </StatusIndicator>
              )}
              <p className="text-sm text-muted-foreground">
                {nothingMissing
                  ? 'Everything is already installed. Tick an item to install it again.'
                  : 'The ticked items will be copied into this project.'}
              </p>
              <InstallChecklist
                items={items}
                checked={checked}
                busy={busy}
                activeKey={activeKey}
                onToggle={(key, on) =>
                  setChecked((current) => {
                    const next = new Set(current)
                    if (on) next.add(key)
                    else next.delete(key)
                    return next
                  })
                }
              />
              {!hasPluginBuilds(items) && <NoPluginsHint />}
            </>
          )}
        </TabsContent>
      </Tabs>
    </SidePanel>
  )
}

export { uprojectDisplayName }
