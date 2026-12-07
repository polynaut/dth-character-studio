/**
 * Real filesystem watching for the native boundary — the alternative to
 * interval-polling wherever another process talks to the studio through files
 * (the Daz Runner's job-file pair, the verbose export progress log).
 *
 * A thin wrapper over the fs plugin's `watch` (the notify crate underneath —
 * ReadDirectoryChangesW on Windows, FSEvents on macOS). Deliberately
 * best-effort: it returns null in a plain browser and on ANY start failure,
 * and every caller keeps a poll as the safety net — armed watching only
 * SLOWS that poll to a heartbeat, it never replaces it. That stance is
 * load-bearing, not caution theater: change notification over SMB shares is
 * best-effort by design (the Daz library can live on a NAS drive), and a
 * watch that silently misses events must degrade to "updates arrive a
 * heartbeat later", never to "updates stop".
 *
 * The plugin import is dynamic and sits BEHIND the isTauri guard on purpose:
 * the vitest layer mocks '@tauri-apps/plugin-fs' per test file with factory
 * objects that don't know `watch`, and none of them needs to learn it for
 * code they never exercise.
 */
import { isTauri } from '@tauri-apps/api/core'

import { normalizePathLower } from './path.ts'

/** Stops the watch. Idempotent, never throws. */
export type StopWatching = () => void

interface ActiveWatch {
  paths: ReadonlyArray<string>
  onChange: (changed: Array<string>) => void
  delayMs: number
  /** The plugin's stop for the watch as currently armed; null while released. */
  unwatch: (() => void) | null
  /** The caller stopped it — a re-arm must not bring it back. */
  stopped: boolean
}

/** Every watch that is armed right now — see {@link withWatchesReleased}. */
const active = new Set<ActiveWatch>()

/** Arm (or re-arm) one watch over the paths that exist. False = not armed. */
async function arm(entry: ActiveWatch): Promise<boolean> {
  const { exists, watch } = await import('@tauri-apps/plugin-fs')
  const there = await Promise.all(entry.paths.map((path) => exists(path).catch(() => false)))
  const present = entry.paths.filter((_, i) => there[i])
  if (present.length === 0) return false
  const unwatch = await watch(present, (event) => entry.onChange(event.paths), {
    delayMs: entry.delayMs,
  })
  if (entry.stopped) {
    unwatch()
    return false
  }
  entry.unwatch = unwatch
  return true
}

function disarm(entry: ActiveWatch): void {
  const unwatch = entry.unwatch
  entry.unwatch = null
  try {
    unwatch?.()
  } catch {
    // already gone with its webview — nothing left to stop
  }
}

const fold = (path: string) => normalizePathLower(path)

/**
 * Run `work` — a rename or move of the folder `dir` — with this window's own
 * watches inside that folder let go, and re-arm them afterwards.
 *
 * Windows refuses to rename a DIRECTORY while a handle is open anywhere below
 * it, and a directory watch IS such a handle. The character page watches its
 * selected scene's folder, which normally lives inside the character folder —
 * so the page blocked the rename of its own character (measured 2026-12-07:
 * the title rename failed with "a file inside it is open in another program"
 * whenever the linked scene sat in the character folder, and worked with the
 * scene outside it).
 *
 * The handle closes a moment AFTER the plugin's unwatch returns; callers use a
 * retrying rename (`renameWithRetry`), which absorbs that. After `work` a
 * released watch is re-armed over whichever of its paths still exist: all of
 * them when the move failed, none when it succeeded — the owning component
 * then arms a fresh watch on the new path through its own effect.
 */
export async function withWatchesReleased<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const root = fold(dir)
  const released = [...active].filter(
    (entry) =>
      entry.unwatch !== null &&
      entry.paths.some((path) => fold(path) === root || fold(path).startsWith(`${root}/`)),
  )
  for (const entry of released) disarm(entry)
  try {
    return await work()
  } finally {
    await Promise.all(
      released.map(async (entry) => {
        if (entry.stopped) return
        try {
          await arm(entry)
        } catch {
          // stays unarmed — the caller's poll / focus refetch carries on alone
        }
      }),
    )
  }
}

export async function watchPaths(
  /** Files or directories (directories non-recursively). Paths that don't
   *  exist are skipped — notify refuses them — so callers pass dirs they know
   *  outlive the watch, not the transient files inside them. */
  paths: ReadonlyArray<string>,
  /** Called with the affected paths after each (debounced) burst of events. */
  onChange: (changed: Array<string>) => void,
  { delayMs = 250 }: { delayMs?: number } = {},
): Promise<StopWatching | null> {
  if (!isTauri() || paths.length === 0) return null
  const entry: ActiveWatch = { paths, onChange, delayMs, unwatch: null, stopped: false }
  try {
    if (!(await arm(entry))) return null
    active.add(entry)
    return () => {
      entry.stopped = true
      active.delete(entry)
      disarm(entry)
    }
  } catch {
    // No watch is a supported outcome (see the header) — the caller's poll
    // carries the feature alone, exactly like before watching existed.
    return null
  }
}
