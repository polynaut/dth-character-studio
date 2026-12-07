/**
 * The export run's toasts — the finish report, its warnings, the Unreal leg's
 * own outcome — and the one way to take them down again.
 *
 * In `lib/` because the run controller raises them (see `controller.ts`): a
 * run an agent started over MCP reports the same way as one started from the
 * panel, whether or not the character page is on screen. The button faces
 * re-export these from `components/character/dth-export/progress.tsx`.
 */
import { toast } from 'sonner'

export const EXPORT_TOAST_ID = 'dth-export-finished'
export const HOUDINI_TOAST_ID = 'dth-houdini-finished'

/**
 * The finish reports are STICKY toasts (`duration: Infinity`): a batch runs for
 * many minutes while the user is away in Daz or Houdini, and a toast on a
 * 4-second timer is gone long before they come back. They leave on exactly
 * three things — the toast's own close button (the global Toaster renders
 * one), a NEW run starting from the panel (the outcome is superseded), and
 * the editor unmounting (navigated away; the report belongs to the page whose
 * run it was).
 */
export function dismissFinishToasts() {
  toast.dismiss(EXPORT_TOAST_ID)
  toast.dismiss(HOUDINI_TOAST_ID)
  for (const id of warningToastIds.splice(0)) toast.dismiss(id)
}

/** The warning toasts currently on screen — remembered so
 *  {@link dismissFinishToasts} can take them down with the report they belong
 *  to. Unlike the report they have no fixed id: each warning is its own toast
 *  and must not replace the summary or its siblings. */
const warningToastIds: Array<string | number> = []

/**
 * One WARNING toast per complaint the run answered on the user's behalf.
 *
 * The finish report used to carry these inside its own body, which put an
 * amber fact under a green checkmark: "export worked" and "this network has
 * problems" are different messages in different states, so each gets its own
 * toast (the report stays the run's outcome; a warning never sours it, and a
 * green summary never buries it). Sticky for the same reason the report is —
 * the user is away in Daz/Houdini for most of a run — and dismissed with it.
 */
export function exportWarningToast(title: string, description: string): void {
  warningToastIds.push(toast.warning(title, { duration: Infinity, description }))
}

/**
 * The Unreal leg's own finish line — the run's LAST word, landing minutes
 * after the run report fired (the editor answers on its own clock), so it is
 * a sticky toast of its own: writing it under {@link EXPORT_TOAST_ID} would
 * REPLACE the report it belongs beside. Tracked like the warnings, so a new
 * run or the editor unmounting sweeps it with the rest.
 */
export function unrealOutcomeToast(
  kind: 'success' | 'warning' | 'error',
  title: string,
): void {
  warningToastIds.push(toast[kind](title, { duration: Infinity }))
}

/**
 * The ONE way to raise the export run's finish report.
 *
 * Five paths end a run, all writing the same sticky toast id — and sonner
 * UPDATES a toast that already exists rather than replacing it, merging the new
 * fields over the old. A path that passed no `description` therefore inherited
 * the PREVIOUS report's body, which is how a run that exported one scene in 45s
 * ended up titled exactly that over a description of an earlier run's two
 * scenes in 7m 50s and 25m 32s: two different runs, welded into one toast that
 * contradicted itself.
 *
 * The cure is that `description` is ALWAYS passed, even when there is none:
 * sonner merges an update as `{ ...toast, ...data }`, so a key that is present
 * and `undefined` clears the old body, while a key that is absent inherits it.
 * The title and the body therefore always describe the same run.
 *
 * Deliberately NOT `toast.dismiss()` first: dismissing starts a removal, and a
 * toast re-created under the same id in the same tick is removed with it — the
 * finish report then never appears at all (caught by the houdini-only smoke).
 */
export function exportFinishToast(
  kind: 'success' | 'warning' | 'info' | 'error',
  title: string,
  description?: string,
): void {
  toast[kind](title, { id: EXPORT_TOAST_ID, duration: Infinity, description })
}

/** Status texts arrive lowercase from the logs — tooltips lead with a capital. */
export function capitalizeStatus(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
