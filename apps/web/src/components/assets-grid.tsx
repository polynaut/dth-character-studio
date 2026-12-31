import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, PersonStanding, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button, StatusIndicator } from '@dth/ui'
import { Portrait } from '#/components/portrait.tsx'
import { BulkDeleteDialog } from '#/components/bulk-delete-dialog.tsx'
import { ShapeTransferDialog } from '#/components/shape-transfer-dialog.tsx'
import houdiniLogo from '#/assets/houdini-logo.svg'
import { deleteAsset, fetchShapeTransferSetup, listAssets, openScene } from '#/lib/rom/api.ts'
import { transferName } from '#/lib/rom/shape-transfer.ts'
import { shapeLabel } from '#/lib/shape-scene.ts'
import type { ShapeTransferSetup } from '#/lib/rom/api.ts'
import type { DazAsset } from '#/lib/rom/storage.ts'

/** The two tabs over the project's one asset registry. */
const SHELVES = {
  attachments: {
    noun: 'attachment',
    addLabel: 'Add',
    holds: (a: DazAsset) => a.kind !== 'shape',
    empty: 'No attachments yet. Add a Daz scene as a reusable base for new characters.',
  },
  assets: {
    noun: 'shape',
    addLabel: 'Add shape',
    holds: (a: DazAsset) => a.kind === 'shape',
    empty: 'No shapes yet. Add a Genesis 8 or 8.1 scene whose body you want on Genesis 9.',
  },
} as const

/**
 * One tab of a project's (`projectId`) assets, picked by `shelf`: a toolbar (Add
 * + count) over a grid of cards, each with open and delete; a shape card also
 * transfers to a fresh Genesis 9. Reloads when
 * `refreshKey` changes (bumped by the create panel after it adds one). `onAdd`
 * opens the panel that adds to this shelf.
 */
export function AssetsGrid({
  projectId,
  shelf: shelfKey,
  refreshKey,
  onAdd,
}: {
  projectId: string
  shelf: keyof typeof SHELVES
  refreshKey: number
  onAdd: () => void
}) {
  const shelf = SHELVES[shelfKey]
  const [all, setAll] = useState<Array<DazAsset>>([])
  const assets = all.filter(shelf.holds)
  const [loading, setLoading] = useState(true)
  const [pendingDelete, setPendingDelete] = useState<DazAsset | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [transferSetup, setTransferSetup] = useState<ShapeTransferSetup | null>(null)
  const [transferring, setTransferring] = useState<DazAsset | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const [loaded, setup] = await Promise.all([
        listAssets({ data: { projectId } }),
        shelfKey === 'assets' ? fetchShapeTransferSetup() : null,
      ])
      setAll(loaded)
      setTransferSetup(setup)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [projectId, shelfKey])

  useEffect(() => {
    // Load-on-mount (re-run on refreshKey): the flagged setState is the async
    // load's own bookkeeping — the rule flags ANY setState reachable through the
    // called function, even after its first await, so an async load can never
    // satisfy it (#960).
    // oxlint-disable-next-line react/set-state-in-effect
    void reload()
    // `refreshKey` is the parent's reload TRIGGER; nothing in the body reads
    // it (#960).
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [reload, refreshKey])

  async function confirmDelete({ keep }: { keep: boolean }) {
    if (!pendingDelete) return
    setDeleting(true)
    setDeleteError('')
    try {
      await deleteAsset({ data: { projectId, id: pendingDelete.id, keepFiles: keep } })
      setPendingDelete(null)
      await reload()
      toast.success(`Removed “${pendingDelete.name}”`)
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : String(e))
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <Button variant="outline" size="sm" onClick={onAdd}>
          <Plus /> {shelf.addLabel}
        </Button>
        <span className="text-sm text-muted-foreground">
          {assets.length} {shelf.noun}{assets.length === 1 ? '' : 's'}
        </span>
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading {shelf.noun}s…</p>
      ) : assets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{shelf.empty}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {assets.map((asset) => (
            <div key={asset.id} className="flex gap-3 rounded-lg border bg-card p-3">
              {/* A Houdini template has no scene thumbnail to derive — the
                  brand mark says what kind of attachment this is at a glance. */}
              {asset.kind === 'houdini-project' ? (
                <span className="flex aspect-[3/4] w-16 shrink-0 items-center justify-center rounded-md bg-well">
                  <img src={houdiniLogo} alt="" aria-hidden className="size-7 object-contain" />
                </span>
              ) : (
                <Portrait
                  scenePath={asset.scenePath}
                  name={asset.name}
                  className="aspect-[3/4] w-16 shrink-0 rounded-md"
                  fallbackClassName="text-2xl"
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="truncate font-semibold">{asset.name}</div>
                {asset.shape && (
                  <div className="text-xs text-muted-foreground">{shapeLabel(asset.shape)}</div>
                )}
                {asset.transfers && asset.transfers.length > 0 && (
                  <StatusIndicator tone="success" size="sm" className="mt-1">
                    Transferred to Genesis 9: {asset.transfers.map(transferName).join(', ')}
                  </StatusIndicator>
                )}
                {asset.shape && transferSetup && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2 self-start"
                    disabled={transferSetup.problem !== ''}
                    title={
                      transferSetup.problem ||
                      'Turn this shape into a Genesis 9 morph and put it on a fresh Genesis 9'
                    }
                    onClick={() => setTransferring(asset)}
                  >
                    <PersonStanding /> Transfer to G9
                  </Button>
                )}
                {asset.description && (
                  <div className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">
                    {asset.description}
                  </div>
                )}
                <div className="mt-auto flex items-center gap-1 pt-2">
                  <span className="rounded bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
                    {asset.linked ? 'linked' : asset.subfolder ? `.assets/${asset.subfolder}` : '.assets'}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="ml-auto size-7"
                    title={
                      asset.kind === 'houdini-project'
                        ? 'Open project in Houdini'
                        : 'Open scene in Daz'
                    }
                    onClick={() =>
                      void openScene({ data: { scenePath: asset.scenePath } }).catch((e) =>
                        // Surface a failed open (missing app association, scope) —
                        // an unhandled rejection just looks like a dead button.
                        toast.error(e instanceof Error ? e.message : String(e)),
                      )
                    }
                  >
                    <ExternalLink className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7"
                    title={`Remove ${shelf.noun}`}
                    onClick={() => setPendingDelete(asset)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {transferring && transferSetup && (
        <ShapeTransferDialog
          projectId={projectId}
          shapes={[transferring]}
          settingsExceptions={transferSetup.exceptions}
          scenes={[]}
          onClose={() => {
            setTransferring(null)
            void reload()
          }}
        />
      )}

      {pendingDelete && (
        <BulkDeleteDialog
          noun={shelf.noun}
          names={[pendingDelete.name]}
          message={
            pendingDelete.linked
              ? `This removes the ${shelf.noun} from the list. The linked file on disk is left untouched.`
              : `This removes the ${shelf.noun} and its copied files.`
          }
          keepLabel={pendingDelete.linked ? undefined : 'Keep the copied scene files on disk'}
          busy={deleting}
          error={deleteError}
          // Fire and forget on purpose: the dialog reports progress and failure
          // through `busy`/`error`, so it never awaits this.
          onConfirm={(opts) => void confirmDelete(opts)}
          onClose={() => setPendingDelete(null)}
        />
      )}
    </div>
  )
}
