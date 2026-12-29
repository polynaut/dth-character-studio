import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { toast } from 'sonner'

import { Button, Field, Input, PathChip, StatusIndicator, tallPathChipClass, Textarea } from '@dth/ui'
import { FileDropZone } from '#/components/file-drop-zone.tsx'
import { SceneCopyOptions } from '#/components/scene-copy-options.tsx'
import { ScenePreview } from '#/components/scene-preview.tsx'
import { createAsset, sceneWearables } from '#/lib/rom/api.ts'
import { pickDufPath } from '#/lib/desktop.ts'
import { browseStart, displayPath } from '#/lib/path.ts'
import { shapeFromScan, shapeLabel } from '#/lib/shape-scene.ts'

import type { ShapeCheck } from '#/lib/shape-scene.ts'

/** "X:\…\Lara.duf" → "Lara". */
function sceneStem(path: string): string {
  return (path.split(/[\\/]/).pop() ?? '').replace(/\.duf$/i, '')
}

/** Add a Genesis 8 / 8.1 Daz scene to the project as a **shape** asset. The
 *  scene's generation and gender are read from the file, never asked for.
 *  `initialScenePath` is a scene dropped on the page. */
export function ShapeForm({
  projectId,
  initialScenePath = '',
  onCreated,
}: {
  projectId: string
  initialScenePath?: string
  onCreated: () => void
}) {
  const [scenePath, setScenePath] = useState(initialScenePath)
  const [name, setName] = useState(() => sceneStem(initialScenePath))
  const [description, setDescription] = useState('')
  const [copy, setCopy] = useState(true)
  const [deleteOriginal, setDeleteOriginal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Keyed by the scene it was read from, so an answer for an earlier pick never
  // counts for the current one.
  const [checked, setChecked] = useState<{ path: string; result: ShapeCheck } | null>(null)
  const check = checked?.path === scenePath ? checked.result : null

  useEffect(() => {
    if (!scenePath) return
    let current = true
    void sceneWearables({ data: { scenePath } }).then((scan) => {
      if (current) setChecked({ path: scenePath, result: shapeFromScan(scan) })
    })
    return () => {
      current = false
    }
  }, [scenePath])

  function choose(picked: string) {
    // Follow the scene's name until the user typed their own.
    setName((typed) => (typed.trim() && typed !== sceneStem(scenePath) ? typed : sceneStem(picked)))
    setScenePath(picked)
    setError('')
  }

  async function pick() {
    const picked = await pickDufPath(
      'Choose a Genesis 8 or 8.1 scene',
      browseStart(scenePath, projectId),
    )
    if (picked) choose(picked)
  }

  async function onAdd() {
    setBusy(true)
    setError('')
    try {
      await createAsset({
        data: {
          projectId,
          kind: 'shape',
          scenePath,
          name: name.trim(),
          description: description.trim(),
          subfolder: 'shapes',
          copy,
          deleteOriginal: copy && deleteOriginal,
        },
      })
      toast.success(`Added shape “${name.trim()}”`)
      onCreated()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        A <strong>shape</strong> is a Genesis 8 or 8.1 character scene whose body you want to bring
        to a Genesis 9 character.
      </p>
      <FileDropZone
        accept={['duf']}
        label="Drop a Daz scene"
        onDrop={(paths) => {
          if (paths[0]) choose(paths[0])
        }}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" className="shrink-0" onClick={() => void pick()}>
            <FolderOpen /> {scenePath ? 'Choose another…' : 'Choose Daz scene…'}
          </Button>
          {scenePath && <PathChip path={displayPath(scenePath)} className={tallPathChipClass} />}
        </div>
      </FileDropZone>
      {scenePath && (
        <>
          {check === null ? (
            <p className="text-sm text-muted-foreground">Reading the scene…</p>
          ) : check.ok ? (
            <StatusIndicator tone="success" className="flex">
              {shapeLabel(check.shape)}
            </StatusIndicator>
          ) : (
            <StatusIndicator tone="error" className="flex">
              {check.reason}
            </StatusIndicator>
          )}
          <div className="flex flex-wrap items-start gap-4">
            <ScenePreview scenePath={scenePath} />
            <div className="min-w-[20rem] flex-1 space-y-3">
              <Field label="Name">
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Shape name"
                />
              </Field>
              <SceneCopyOptions
                copy={copy}
                onCopyChange={setCopy}
                deleteOriginal={deleteOriginal}
                onDeleteOriginalChange={setDeleteOriginal}
              />
            </div>
          </div>
          <Field label="Description (optional)">
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
            />
          </Field>
          <div className="flex justify-end">
            <Button onClick={() => void onAdd()} disabled={busy || !check?.ok || !name.trim()}>
              {busy ? 'Adding…' : 'Add shape'}
            </Button>
          </div>
        </>
      )}
      {error && (
        <StatusIndicator tone="error" className="flex">
          {error}
        </StatusIndicator>
      )}
    </div>
  )
}
