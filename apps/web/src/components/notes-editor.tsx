/* The react-markdown `components={{…}}` map below is a map of RENDERERS, which
   is that library's API — they are not components defined during render in the
   sense the rule is about (nothing remounts a subtree that owns state). The rule
   stays an error everywhere else, where it catches the real bug. */
/* oxlint-disable react/no-unstable-nested-components */
import { useEffect, useInsertionEffect, useRef, useState } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import { Check, Pencil } from 'lucide-react'
import { toast } from 'sonner'

import { Button, Pressable } from '@dth/ui'
import { FileDropZone } from '#/components/file-drop-zone.tsx'
import { openExternal } from '#/lib/desktop.ts'
import {
  addNoteMedia,
  fetchNotes,
  NotesConflictError,
  openNoteMedia,
  resolveNoteMedia,
  saveNotes,
} from '#/lib/rom/api.ts'

/** Debounce for autosave while typing (blur saves immediately). */
const SAVE_DEBOUNCE_MS = 800

/** A `media://<file>` reference's bare filename, or null for other URLs. */
function mediaRef(src: string | undefined): string | null {
  return src?.startsWith('media://') ? src.slice('media://'.length) : null
}

/** Renders a `media://` image by resolving it to a data URL (async). */
function NoteImage({ projectId, src, alt }: { projectId: string; src?: string; alt?: string }) {
  const [url, setUrl] = useState('')
  const ref = mediaRef(src)
  useEffect(() => {
    let active = true
    if (!ref) return
    resolveNoteMedia({ data: { projectId, fileName: ref } })
      .then((u) => active && setUrl(u))
      .catch(() => active && setUrl(''))
    return () => {
      active = false
    }
  }, [projectId, ref])
  if (!ref) return <img src={src} alt={alt} className="max-w-full rounded-md" />
  if (!url) return <span className="text-xs text-muted-foreground">[{alt || 'image'}]</span>
  return <img src={url} alt={alt} className="max-w-full rounded-md" />
}

/**
 * Freeform markdown notes for a project or character — rendered markdown by
 * default with a hover pencil to edit (Done/Esc returns to the view), a
 * debounced autosave, and native drag-and-drop for media: a dropped file is
 * stored in the project's `.dcsmeta/media/` (like avatar images) and the right
 * markdown tag (image or link) lands at the cursor. `media://` images resolve
 * in the preview; other media opens with its default app.
 */
export function NotesEditor({
  projectId,
  characterId,
  placeholder,
}: {
  projectId: string
  characterId?: string
  placeholder?: string
}) {
  const [text, setText] = useState('')
  const [loaded, setLoaded] = useState(false)
  // Initial load failure (e.g. an offline share): without surfacing it the tab
  // just sat permanently disabled with zero feedback. `loadNonce` re-runs the
  // load effect for the Retry button.
  const [loadError, setLoadError] = useState('')
  const [loadNonce, setLoadNonce] = useState(0)
  const [mode, setMode] = useState<'write' | 'preview'>('preview')
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const saveTimer = useRef(0)
  // The latest text, for unmount-flush without re-subscribing the effect.
  const textRef = useRef(text)
  // Written in an insertion effect, not during render (react/refs): it runs
  // before every other effect of the commit, so readers never see it stale.
  useInsertionEffect(() => {
    textRef.current = text
  })
  // The notes file's mtime as loaded / last written — threaded through every
  // save so a concurrent edit from another window conflicts instead of being
  // silently overwritten.
  const mtimeRef = useRef<number | null>(null)
  // One error toast per failure burst: debounced saves fire on every typing
  // pause, and a persistent failure must not stack a toast per keystroke.
  const saveFailedRef = useRef(false)
  // Single-flight the autosave: a debounced save in flight plus an immediate blur
  // save used to run concurrently with the SAME stale `expectedMtime` — the second
  // then hit a spurious NotesConflictError (whose Reload discards the newest
  // keystrokes). `savingRef` gates a second concurrent save; `pendingRef` holds the
  // latest value to flush once the in-flight one finishes (with the fresh mtime);
  // `lastSavedRef` lets us skip a no-op write that would only churn the file mtime
  // against another open window.
  const savingRef = useRef(false)
  const pendingRef = useRef<string | null>(null)
  const lastSavedRef = useRef('')

  useEffect(() => {
    let active = true
    // Clears the previous failure as a (re)load starts; the rest is the async
    // load's own bookkeeping (#960).
    // oxlint-disable-next-line react/set-state-in-effect
    setLoadError('')
    void fetchNotes({ data: { projectId, characterId } })
      .then(({ text: stored, mtime }) => {
        if (!active) return
        mtimeRef.current = mtime
        saveFailedRef.current = false
        lastSavedRef.current = stored
        setText(stored)
        setLoaded(true)
      })
      .catch((e: unknown) => {
        if (active) setLoadError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      active = false
    }
  // `loadNonce` is the Retry button's re-run TRIGGER — nothing in the body reads it.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [projectId, characterId, loadNonce])

  /** Load the disk version into the editor, discarding the local draft. */
  async function reloadFromDisk() {
    window.clearTimeout(saveTimer.current)
    saveTimer.current = 0
    const { text: stored, mtime } = await fetchNotes({ data: { projectId, characterId } })
    mtimeRef.current = mtime
    saveFailedRef.current = false
    lastSavedRef.current = stored
    pendingRef.current = null
    setText(stored)
    setSaveState('saved')
  }

  /** Toast a save failure (once per burst); a conflict offers Reload instead
   *  of auto-clobbering (no reload offer from the unmount flush — there's no
   *  editor left to reload into). */
  function reportSaveError(e: unknown, offerReload: boolean) {
    if (saveFailedRef.current) return
    saveFailedRef.current = true
    if (e instanceof NotesConflictError) {
      toast.error(
        'Notes changed on disk — probably another window.',
        offerReload
          ? {
              duration: 10_000,
              action: { label: 'Reload', onClick: () => void reloadFromDisk() },
            }
          : undefined,
      )
    } else {
      toast.error(e instanceof Error ? e.message : String(e))
    }
  }

  async function persist(value: string) {
    // No-op write: nothing changed since the last successful save. Skip it so we
    // don't bump the file mtime (which would look like an external edit to another
    // open window).
    if (value === lastSavedRef.current) {
      setSaveState('saved')
      return
    }
    // A save is already running — queue the latest value; the in-flight save flushes
    // it on completion, against the FRESH mtime (never a second concurrent save with
    // the stale mtime, which is what produced the spurious conflict).
    if (savingRef.current) {
      pendingRef.current = value
      return
    }
    savingRef.current = true
    setSaveState('saving')
    try {
      mtimeRef.current = await saveNotes({
        data: { projectId, characterId, text: value, expectedMtime: mtimeRef.current },
      })
      lastSavedRef.current = value
      saveFailedRef.current = false
      setSaveState('saved')
      // Flush a value queued while this save ran — now with the updated mtime.
      const queued = pendingRef.current
      pendingRef.current = null
      if (queued !== null && queued !== value) {
        savingRef.current = false
        void persist(queued)
        return
      }
    } catch (e) {
      setSaveState('error')
      reportSaveError(e, true)
      // Drop the queued value: retrying it with the still-stale mtime would just
      // loop the conflict. The textarea still holds it, so a later edit/blur (or
      // the Reload action) resolves it.
      pendingRef.current = null
    }
    savingRef.current = false
  }

  function scheduleSave(value: string) {
    setText(value)
    // Sync the ref NOW, not at the next render: two programmatic updates in the
    // same microtask batch (e.g. two overlapping media drops resolving together)
    // would otherwise both read the ref as it was BEFORE either update, and the
    // second would splice from stale text — discarding the first's markdown.
    textRef.current = value
    setSaveState('saving')
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => void persist(value), SAVE_DEBOUNCE_MS)
  }

  // Flush a pending debounce on unmount so the last keystrokes never get lost.
  useEffect(() => {
    return () => {
      if (!saveTimer.current) return
      window.clearTimeout(saveTimer.current)
      const value = textRef.current
      if (value === lastSavedRef.current) return // nothing unsaved to flush
      if (savingRef.current) {
        // A save is in flight — hand the latest value to its pending queue; the
        // in-flight save flushes it on completion against the fresh mtime (the
        // fired promise still runs after this component unmounts).
        pendingRef.current = value
        return
      }
      void saveNotes({
        data: { projectId, characterId, text: value, expectedMtime: mtimeRef.current },
      })
        .then((mtime) => {
          mtimeRef.current = mtime
          lastSavedRef.current = value
          saveFailedRef.current = false
        })
        .catch((e: unknown) => reportSaveError(e, false))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps, react/exhaustive-effect-dependencies
  }, [projectId, characterId])

  async function onDropMedia(paths: Array<string>) {
    const snippets: Array<string> = []
    for (const path of paths) {
      try {
        // `addNoteMedia` reads each dropped file WHOLE into memory (up to
        // 100 MB, its own cap). One at a time bounds peak memory to one file;
        // in parallel a multi-file drop would hold all of them at once.
        // oxlint-disable-next-line no-await-in-loop
        const { markdown } = await addNoteMedia({ data: { projectId, sourcePath: path } })
        // '' = the browser build's no-op — nothing was stored, insert nothing.
        if (markdown) snippets.push(markdown)
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e))
      }
    }
    if (!snippets.length) return
    // Splice into the CURRENT text (the ref), not the `text` closure captured at
    // drop time — the media copy above can take a while, and anything typed
    // during it would otherwise be silently reverted (and then autosaved away).
    const current = textRef.current
    const area = areaRef.current
    const at = area ? area.selectionStart : current.length
    const before = current.slice(0, at)
    const after = current.slice(at)
    const insert = `${before && !before.endsWith('\n') ? '\n' : ''}${snippets.join('\n')}\n`
    const next = before + insert + after
    scheduleSave(next)
    setMode('write')
    // Put the cursor after the inserted tags once the textarea re-renders.
    requestAnimationFrame(() => {
      area?.focus()
      area?.setSelectionRange(at + insert.length, at + insert.length)
    })
  }

  // A failed initial load renders the error + Retry instead of a permanently
  // disabled editor (same red surface as the app's other inline error boxes).
  if (loadError) {
    return (
      <div className="rounded-md border border-destructive-border bg-destructive-subtle p-3 text-sm">
        <p className="break-all text-destructive-text">
          Couldn't load the notes: {loadError}
        </p>
        <Button
          variant="outline"
          size="sm"
          className="mt-2"
          onClick={() => setLoadNonce((n) => n + 1)}
        >
          Retry
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {mode === 'write' ? (
        <>
          <div className="flex items-center gap-3">
            <span className="ml-auto text-xs text-muted-foreground">
              {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : 'Saved'}
            </span>
            <Button variant="outline" size="sm" onClick={() => setMode('preview')}>
              <Check /> Done
            </Button>
          </div>
          <FileDropZone
            acceptFolders
            onDrop={(paths) => void onDropMedia(paths)}
            label="Drop images / media to embed"
            className="rounded-md"
          >
            {/* ds-allow: markdown editor surface, not a form field */}
            <textarea
              ref={areaRef}
              value={text}
              disabled={!loaded}
              autoFocus
              // Notes are prose — keep spellcheck on here, overriding the app-wide
              // `spellcheck="false"` (index.html) that quiets the technical fields.
              spellCheck
              placeholder={
                placeholder ??
                'Write notes in markdown — drop images or other files right into the editor…'
              }
              className="min-h-64 w-full resize-y rounded-md border bg-muted/40 p-3 font-mono text-sm leading-relaxed outline-none focus:ring-2 focus:ring-ring"
              onChange={(e) => scheduleSave(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setMode('preview')
              }}
              onBlur={() => {
                window.clearTimeout(saveTimer.current)
                saveTimer.current = 0
                void persist(textRef.current)
              }}
            />
          </FileDropZone>
        </>
      ) : (
        // Rendered markdown is the DEFAULT view; a small pencil appears on
        // hover (an empty note is fully clickable) to switch into the editor.
        <div className="group/notes relative min-h-32 rounded-md border bg-card p-4 text-base text-muted-foreground">
          {text.trim() ? (
            <div className="space-y-2 [overflow-wrap:anywhere]">
              <Markdown
                // react-markdown's default transform strips unknown URL schemes —
                // our media:// references must survive it (they never leave the
                // preview: images resolve to data URLs, links shell-open).
                urlTransform={(url) =>
                  url.startsWith('media://') ? url : defaultUrlTransform(url)
                }
                components={{
                  h1: ({ children }) => (
                    <h3 className="pt-1 text-xl font-semibold text-foreground">{children}</h3>
                  ),
                  h2: ({ children }) => (
                    <h4 className="pt-1 text-lg font-semibold text-foreground">{children}</h4>
                  ),
                  h3: ({ children }) => (
                    <h5 className="pt-1 text-base font-semibold text-foreground">{children}</h5>
                  ),
                  p: ({ children }) => <p className="leading-relaxed">{children}</p>,
                  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
                  ol: ({ children }) => (
                    <ol className="list-decimal space-y-1 pl-5">{children}</ol>
                  ),
                  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
                  strong: ({ children }) => (
                    <strong className="font-semibold text-foreground">{children}</strong>
                  ),
                  code: ({ children }) => (
                    <code className="rounded bg-muted px-1 py-0.5 text-sm [overflow-wrap:anywhere]">
                      {children}
                    </code>
                  ),
                  // Fenced ``` blocks: monospace on a darker panel that WRAPS long lines
                  // (and breaks unbreakable, space-less tokens) instead of overflowing —
                  // overflow-x-auto still scrolls anything that somehow can't wrap rather
                  // than letting it bleed past the note. The nested <code> (styled for the
                  // inline case above) resets to the block's own surface.
                  pre: ({ children }) => (
                    <pre className="overflow-x-auto rounded-md bg-muted p-3 font-mono text-sm whitespace-pre-wrap text-foreground [overflow-wrap:anywhere] [&_code]:rounded-none [&_code]:bg-transparent [&_code]:p-0">
                      {children}
                    </pre>
                  ),
                  img: ({ src, alt }) => (
                    <NoteImage projectId={projectId} src={typeof src === 'string' ? src : undefined} alt={alt} />
                  ),
                  a: ({ href, children }) => (
                    <a
                      href={href}
                      className="text-primary underline underline-offset-2"
                      onClick={(e) => {
                        e.preventDefault()
                        const ref = mediaRef(href)
                        if (ref)
                          void openNoteMedia({ data: { projectId, fileName: ref } }).catch(
                            (err: unknown) =>
                              toast.error(err instanceof Error ? err.message : String(err)),
                          )
                        else if (href) void openExternal(href)
                      }}
                    >
                      {children}
                    </a>
                  ),
                  hr: () => <hr className="my-2 border-border" />,
                }}
              >
                {text}
              </Markdown>
            </div>
          ) : (
            // Empty: the whole box is a silent click-to-write target (the pencil
            // appears on hover; the textarea placeholder does the teaching).
            <Pressable
              aria-label="Write notes"
              className="block h-24 w-full cursor-text"
              onClick={() => setMode('write')}
            />
          )}
          <Button
            variant="outline"
            size="icon-sm"
            title="Edit notes"
            aria-label="Edit notes"
            className="absolute top-2 right-2 opacity-0 transition-opacity group-hover/notes:opacity-100 focus-visible:opacity-100"
            onClick={() => setMode('write')}
          >
            <Pencil className="size-3.5" />
          </Button>
        </div>
      )}
    </div>
  )
}
