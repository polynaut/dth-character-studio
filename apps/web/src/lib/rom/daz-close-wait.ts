/**
 * Waiting out a Daz Studio that is still shutting down, then starting a fresh
 * one for the batch it never picked up.
 *
 * The process lingers after close, its Runner never claims the batch, and a
 * fresh launch would die against the dying single instance. So the wait
 * watches the process and, once it is really gone, starts Daz itself — then
 * holds on until the batch is actually CLAIMED and worked (an unverified launch
 * used to strand the batch behind a "Daz Studio started" toast). Stopping the
 * wait leaves the batch queued.
 *
 * This loop used to live inside the character page's dialog, so a run started
 * without that page (an MCP tool) sat queued until somebody opened it. Now the
 * export run's controller drives it and the dialog only shows its state; the
 * scene tab's ROM build still drives it from its own dialog
 * (`components/character/dth-export/rows.tsx`).
 */
import { launchDazForPendingJobs, pendingExportHandoffState } from '#/lib/rom/api.ts'

/** One decision per second: the whole loop is `pendingExportHandoffState`
 *  (see `classifyPendingHandoff` for the rule) plus what to do about it. */
const TICK_MS = 1000
/** Ticks to leave a launch alone before launching again. A launched Daz needs a
 *  moment to show up in the process probe, and one that forwarded into a
 *  not-quite-dead single instance needs one to die — relaunching on the very
 *  next tick would only stack processes on top of both. */
const RELAUNCH_AFTER_TICKS = 5
/** Launches to spend before saying so instead. Covers a lingering single
 *  instance several times over (~20 s at `RELAUNCH_AFTER_TICKS`) and stops well
 *  short of a once-a-second spawn loop against a Daz that cannot start at all —
 *  `launchDazForPendingJobs` reports the SPAWN, never that the process lived. */
const MAX_LAUNCH_ATTEMPTS = 5
/** Consecutive unreadable claimed-file reads before the wait gives up on it.
 *  The Runner rewrites the file per row, so a torn read is routine — one that
 *  is still torn ten seconds later is corrupt or foreign, and nothing here can
 *  act on it (an unparsed batch is never reclaimable). The export watch owns
 *  the dead run from there. */
const UNREADABLE_LIMIT = 10
/** Consecutive failing ticks before the wait admits it in words. Below this a
 *  blip is just a tick that gets retried. */
const PROBLEM_AFTER_FAILURES = 3

export interface DazCloseWait {
  /** 'waiting' = the closing Daz's process is still up (or a claimed batch is
   *  in its ambiguous untouched state); 'starting' = this wait launched a Daz
   *  and is holding on until the batch is actually claimed and worked;
   *  'stalled' = it launched all it is willing to and the batch is still
   *  unclaimed. */
  phase: 'waiting' | 'starting' | 'stalled'
  /** Which call keeps failing, and with what — null while ticks get through. */
  problem: { stage: 'read' | 'launch'; detail: string } | null
}

export const DAZ_CLOSE_WAIT_START: DazCloseWait = { phase: 'waiting', problem: null }

/** The problem in words. Which call failed is the whole of what the user can
 *  act on — a launch Daz refuses is a different problem from a job file that
 *  cannot be read, and claiming the first for the second is a lie. */
export function dazCloseProblemText(
  problem: NonNullable<DazCloseWait['problem']>,
  /** What the queued batch is called: `export`, `ROM build`. */
  noun: string,
): string {
  return problem.stage === 'launch'
    ? `Starting Daz Studio failed — still retrying: ${problem.detail}`
    : `Checking on the ${noun} failed — still retrying: ${problem.detail}`
}

/** Start the wait. Returns the stop — after it, neither callback is called. */
export function waitForDazClose({
  onChange,
  onDone,
}: {
  onChange: (wait: DazCloseWait) => void
  /** The wait resolved: `started` = this wait started a Daz (or one reappeared)
   *  for the pending batch AND the batch is now being worked; false = nothing
   *  left to start — the handoff disappeared (aborted or already finished) or a
   *  live Daz claimed it and is working it (the export watch's run now). */
  onDone: (started: boolean) => void
}): () => void {
  let over = false
  let busy = false
  let launched = false
  let launches = 0
  let ticksSinceLaunch = 0
  let unreadable = 0
  let failures = 0
  let current = DAZ_CLOSE_WAIT_START
  let timer: ReturnType<typeof setInterval> | null = null
  const stop = () => {
    over = true
    if (timer !== null) clearInterval(timer)
    timer = null
  }
  const finish = (started: boolean) => {
    stop()
    onDone(started)
  }
  const change = (next: Partial<DazCloseWait>) => {
    current = { ...current, ...next }
    onChange(current)
  }
  // `pendingExportHandoffState` reads the handoff's real state and classifies
  // it. Its predecessor here had two failure modes this loop must never
  // regrow: it settled BEFORE awaiting the launch, so one rejected launch
  // hung the wait forever with Daz never started; and it had no terminal
  // state, so a batch that finished (file deleted at 100) left the dialog
  // spinning under the finish toast. So: every tick is caught (a failure
  // means "try again next second", said out loud after a few), a launch
  // counts only once the claim actually happens — a launch against a
  // not-fully-dead single instance forwards into it and dies, so 'launch'
  // coming back around simply launches again, up to MAX_LAUNCH_ATTEMPTS —
  // and 'gone'/'working' always end the wait. Every other outcome is
  // bounded too: this wait must always resolve or say why it can't.
  const tick = async () => {
    if (busy || over) return
    busy = true
    ticksSinceLaunch += 1
    let stage: 'read' | 'launch' = 'read'
    let ok = true
    try {
      const state = await pendingExportHandoffState()
      if (over) return
      if (state !== 'unreadable') unreadable = 0
      if (state === 'gone') {
        // Aborted, or claimed and already finished — nothing left to start.
        finish(false)
        return
      }
      if (state === 'working') {
        // The batch is being worked; it belongs to the export watch now.
        finish(launched)
        return
      }
      if (state === 'unreadable') {
        unreadable += 1
        // Not a torn write any more: the file cannot be parsed, so it can
        // neither be reclaimed nor waited out. Stand down and leave the dead
        // run to the export watch, which reports it.
        if (unreadable >= UNREADABLE_LIMIT) finish(false)
        return
      }
      if (state === 'launch') {
        if (launches >= MAX_LAUNCH_ATTEMPTS) {
          if (current.phase !== 'stalled') change({ phase: 'stalled' })
          return
        }
        // Give the previous launch its ticks before spending another one.
        if (launches > 0 && ticksSinceLaunch < RELAUNCH_AFTER_TICKS) return
        stage = 'launch'
        const started = await launchDazForPendingJobs()
        if (over) return
        if (!started) {
          // The handoff vanished between the read and the launch.
          finish(false)
          return
        }
        launched = true
        launches += 1
        ticksSinceLaunch = 0
        if (current.phase !== 'starting') change({ phase: 'starting' })
      }
      // 'waiting': nothing to do this tick.
    } catch (error) {
      ok = false
      failures += 1
      const detail = error instanceof Error ? error.message : String(error)
      if (failures >= PROBLEM_AFTER_FAILURES && !over) change({ problem: { stage, detail } })
    } finally {
      // A tick that got through is the only thing that clears a reported
      // problem: counting failures CONSECUTIVELY is what keeps three
      // unrelated blips minutes apart from reading as a broken launch.
      if (ok && !over) {
        failures = 0
        if (current.problem) change({ problem: null })
      }
      busy = false
    }
  }
  timer = setInterval(() => void tick(), TICK_MS)
  void tick()
  return stop
}
