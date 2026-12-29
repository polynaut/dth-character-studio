/**
 * The DTH Exporter's "Alembic ROM motion summary" (exporter >= 2.1.9), parsed
 * STUDIO-side — the staleness gate the carrier's own audit cannot express.
 *
 * The exporter walks every ROM frame and, per exported node, counts the frames
 * on which the sampled mesh actually CHANGED. Daz's re-evaluation of fitted
 * FOLLOWERS (eyes/mouth/tear, grafts, shells, clothing) silently degrades in a
 * measured, deterministic pattern (2026-08-24/25, DS4 4.24, exporter 2.1.10):
 * every scripted export after a scene RE-load in the same Daz session freezes
 * followers that used to move. The summary is the only artifact that tells
 * that export from a healthy one — alembics are not bit-reproducible and size
 * is not a health metric.
 *
 * THE JUDGING IS HISTORICAL, and that is the load-bearing design decision —
 * both "obvious" absolute signals were measured to lie:
 *
 * - "followers far below the figure = degraded" false-positives on any scene
 *   whose ROM legitimately leaves meshes still. Measured on the naked-G9 test
 *   scene (no facial sections): eyes/mouth/tear move on 66–123 of 433 frames
 *   in perfectly HEALTHY fresh-session exports — the same counts a degraded
 *   run shows.
 * - The exporter's own "N of M frames left at least one mesh unchanged"
 *   warning fires at 415–423 of 432 on those same healthy exports. It is not
 *   a failure signal; it only looked like one on a scene that animates
 *   everything.
 *
 * What DOES separate, in every measured log: a node's moved-fraction against
 * its own best in EARLIER summaries of the same log (the log accretes across
 * runs and survives the export sweep). A degraded run collapses nodes to
 * 9–35% of what the same nodes reached before (GP 426→119 of 433; Ita eyes
 * 476→110 of 484), while healthy runs stay above 60% of their best (worst
 * measured: Ita Tear at 61%). A first-ever export has no history and gates
 * nothing — no evidence is not evidence.
 *
 * Two verdict layers exist on purpose:
 * - The CARRIER gate (runtime v102, `MOTION_SUMMARY_HELPER` in dsa.ts) runs
 *   inside Daz and judges absolutes: an all-zero summary un-lands the export,
 *   a best node under ~90% of the reachable walk warns.
 * - THIS module is the studio's history gate, run over the per-set export
 *   `.log` after a batch (`verifyDazExportsLanded`).
 *
 * Pure (no I/O) so the thresholds stay pinned by tests against the measured
 * log blocks.
 */

export interface MotionSummaryNode {
  /** The exported node's label as the summary prints it. */
  node: string
  /** Frames on which this node's sampled mesh changed. */
  moved: number
  /** Frames the ROM walk sampled. */
  total: number
}

export interface MotionSummary {
  /** One summary block's node lines, in log order. */
  nodes: Array<MotionSummaryNode>
  /** When the exporter wrote the block (ms), from its own `[date time]` prefix.
   *  That is local time, like the clock of the studio that reads it. `null` =
   *  no readable prefix. */
  writtenAtMs: number | null
}

/** The `[YYYY-MM-DD HH:MM:SS]` prefix of the log line `at` sits on. */
function lineTimeMs(logText: string, at: number): number | null {
  const line = logText.slice(logText.lastIndexOf('\n', at) + 1, at)
  const m = /^\[(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\]/.exec(line)
  if (!m) return null
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number)
  return new Date(year, month - 1, day, hour, minute, second).getTime()
}

/**
 * Every "Alembic ROM motion summary" block of an export log, in log order —
 * the LAST is the newest run's, the ones before it are the history the gate
 * judges against. Callers scope "is the last block THIS run's?" by the log
 * file's mtime (this module never sees the filesystem). Empty for a log
 * without a parseable block (an older exporter).
 */
export function parseMotionSummaries(logText: string): Array<MotionSummary> {
  const out: Array<MotionSummary> = []
  const HEADER = 'Alembic ROM motion summary'
  let at = logText.indexOf(HEADER)
  while (at >= 0) {
    const next = logText.indexOf(HEADER, at + HEADER.length)
    const section = logText.slice(at, next < 0 ? undefined : next)
    const nodes: Array<MotionSummaryNode> = []
    for (const line of section.split('\n').slice(1)) {
      // The node label sits between the log prefix ("[ts] [INFO]   ") and
      // ": moved on" — excluding ':', '[' and ']' from the label class stops
      // the capture from swallowing the timestamp prefix. Same expression the
      // carrier helper uses (MOTION_SUMMARY_HELPER).
      const m = /([^:[\]]+): moved on (\d+) of (\d+) frames/.exec(line)
      if (!m) {
        // The block is contiguous: the first non-matching line after any node
        // line ends it.
        if (nodes.length > 0) break
        continue
      }
      const total = Number(m[3])
      if (!(total > 0)) continue
      nodes.push({ node: m[1].trim(), moved: Number(m[2]), total })
    }
    if (nodes.length > 0) out.push({ nodes, writtenAtMs: lineTimeMs(logText, at) })
    at = next
  }
  return out
}

/**
 * Did the log's NEWEST export run write a motion summary of its own?
 *
 * The exporter appends to one per-character log, so a fresh mtime only says
 * "a run wrote here", not "a run wrote a summary". A run that printed none
 * leaves an OLDER run's block as the last one in the file, and judging that
 * block condemns a good export with months-old numbers (measured 2026-12-23,
 * LaraCroft_G81: the run wrote 187 lines and no summary; the gate failed it
 * on the 2026-08-24 block — "Boots 14% vs 82% before"). The carrier gate pins
 * its verdict with a byte mark taken before the export; the studio has no
 * such mark, so it scopes by the exporter's own run marker instead.
 *
 * A log with no run marker at all cannot be scoped — the caller's mtime check
 * is then the only evidence, as before.
 */
export function newestRunWroteMotionSummary(logText: string): boolean {
  const summaryAt = logText.lastIndexOf('Alembic ROM motion summary')
  if (summaryAt < 0) return false
  return summaryAt > logText.lastIndexOf('doExport triggered')
}

/** The newest block alone — a convenience over {@link parseMotionSummaries}. */
export function parseLastMotionSummary(logText: string): MotionSummary | null {
  const all = parseMotionSummaries(logText)
  return all.length > 0 ? all[all.length - 1] : null
}

/**
 * A node counts as COLLAPSED when its moved fraction falls under half of its
 * own best across the earlier summaries. Measured separation is wide: the
 * degraded runs put collapsed nodes at 9–35% of their best while the worst
 * HEALTHY follower ever measured (Ita's Tear, 290/484 against a 477/484 best)
 * is 61% — 0.5 splits the gap with margin on both sides.
 */
export const MOTION_COLLAPSE_RATIO = 0.5

/**
 * One collapsed mesh is legitimate (a removed morph, a re-fitted item). The
 * degraded signature is MULTIPLE nodes collapsing at once — the measured runs
 * put three to eleven under the bar.
 */
export const MOTION_DEGRADED_COLLAPSE_COUNT = 2

export interface MotionGateVerdict {
  /** The export is judged stale — fail the scene. */
  degraded: boolean
  /** The nodes that collapsed against their own history, with the best
   *  fraction they used to reach. */
  collapsed: Array<MotionSummaryNode & { bestFraction: number }>
  /** Human-readable grounds, one line per finding — empty when healthy. */
  reasons: Array<string>
}

const pct = (fraction: number): string => `${Math.round(fraction * 100)}%`

/**
 * Judge the NEWEST summary against the ones before it — the history gate.
 *
 * Degraded when:
 * - no node moved at all (the total statue — the carrier gate also un-lands
 *   this one; judged here too so a studio-side reader never depends on the
 *   runtime version that generated the carrier), or
 * - at least {@link MOTION_DEGRADED_COLLAPSE_COUNT} nodes sit below
 *   {@link MOTION_COLLAPSE_RATIO} of their own best earlier fraction.
 *
 * A node with no earlier appearance (first export, renamed item) has no
 * history and is never counted. An empty history gates nothing beyond the
 * statue. Degraded earlier runs cannot poison the baseline: the best is a
 * MAX, and a frozen run never raises it.
 *
 * `historySinceMs` starts the history: blocks written before it are ignored.
 * The counts only compare between runs of the same ROM, and a new runtime can
 * change how a ROM moves. Measured 2026-12-28 (Matt, runtime v110): a graft went
 * from 336 to 83 of 383 frames because its dialed size no longer drifts over the
 * ROM, on an export that was fine. A block without a readable time stays in.
 */
export function motionGateVerdict(
  summaries: ReadonlyArray<MotionSummary>,
  historySinceMs = 0,
): MotionGateVerdict {
  const verdict: MotionGateVerdict = { degraded: false, collapsed: [], reasons: [] }
  if (summaries.length === 0) return verdict
  const current = summaries[summaries.length - 1]
  if (current.nodes.length > 0 && current.nodes.every((n) => n.moved === 0)) {
    verdict.degraded = true
    verdict.reasons.push(
      `no exported mesh moved on any of the ${current.nodes[0].total} ROM frames (statue export)`,
    )
    return verdict
  }
  const best = new Map<string, number>()
  for (const summary of summaries.slice(0, -1)) {
    if (summary.writtenAtMs !== null && summary.writtenAtMs < historySinceMs) continue
    for (const node of summary.nodes) {
      const fraction = node.moved / node.total
      if (fraction > (best.get(node.node) ?? 0)) best.set(node.node, fraction)
    }
  }
  for (const node of current.nodes) {
    const was = best.get(node.node)
    if (was === undefined || was <= 0) continue
    if (node.moved / node.total < MOTION_COLLAPSE_RATIO * was) {
      verdict.collapsed.push({ ...node, bestFraction: was })
    }
  }
  if (verdict.collapsed.length >= MOTION_DEGRADED_COLLAPSE_COUNT) {
    verdict.degraded = true
    const worst = [...verdict.collapsed].sort(
      (a, b) => a.moved / a.total / a.bestFraction - b.moved / b.total / b.bestFraction,
    )
    verdict.reasons.push(
      `${verdict.collapsed.length} meshes moved far less than the same meshes did on earlier exports (e.g. ${worst
        .slice(0, 3)
        .map((n) => `${n.node} ${pct(n.moved / n.total)} vs ${pct(n.bestFraction)} before`)
        .join(', ')}) — the measured follower-evaluation staleness`,
    )
  }
  return verdict
}

/** What one run's exporter log says about its motion — see {@link motionGateOutcome}. */
export interface MotionGateOutcome {
  /** Whether THIS run's motion was looked at. `false` = the newest run wrote
   *  no summary (an exporter before 2.1.9, or a run that printed none): the
   *  verdict below is then empty because nothing was seen — never a pass. */
  checked: boolean
  verdict: MotionGateVerdict
}

/**
 * The motion gate over one exporter log, with "nobody looked" kept apart from
 * "looked and fine". The two used to collapse into one silent non-failure, and
 * an exporter that writes no summary then shipped a frozen walk under a green
 * report (measured 2026-12-27). Only the newest run's own summary is judged
 * ({@link newestRunWroteMotionSummary}); the history gate does the judging,
 * against the blocks since `historySinceMs`.
 */
export function motionGateOutcome(logText: string, historySinceMs = 0): MotionGateOutcome {
  if (!newestRunWroteMotionSummary(logText)) {
    return { checked: false, verdict: { degraded: false, collapsed: [], reasons: [] } }
  }
  return { checked: true, verdict: motionGateVerdict(parseMotionSummaries(logText), historySinceMs) }
}
