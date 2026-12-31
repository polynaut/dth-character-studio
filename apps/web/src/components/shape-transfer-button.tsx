import { useState } from 'react'
import { PersonStanding } from 'lucide-react'

import { Button, useRefetchOnFocus } from '@dth/ui'
import { ShapeTransferDialog } from '#/components/shape-transfer-dialog.tsx'
import { fetchShapeTransferSetup, listAssets } from '#/lib/rom/api.ts'

import type { Gender } from '@dth/rom'
import type { ShapeTransferSetup } from '#/lib/rom/api.ts'
import type { DazAsset } from '#/lib/rom/storage.ts'

/**
 * Opens the Shape Transfer dialog for a Genesis 9 character. Renders nothing
 * until the project has a shape of the character's gender; when this machine
 * can't transfer, the button stays off and says why.
 */
export function ShapeTransferButton({
  projectId,
  gender,
  scenes,
}: {
  projectId: string
  gender: Gender
  /** The character's scenes, the primary first. */
  scenes: Array<string>
}) {
  const [all, setAll] = useState<Array<DazAsset>>([])
  const [setup, setSetup] = useState<ShapeTransferSetup | null>(null)
  const [open, setOpen] = useState(false)
  const shapes = all.filter((a) => a.shape?.gender === gender)

  function load() {
    void Promise.all([listAssets({ data: { projectId } }), fetchShapeTransferSetup()]).then(
      ([assets, loaded]) => {
        setAll(assets)
        setSetup(loaded)
      },
      // An unreadable project says so elsewhere on the page.
      () => {},
    )
  }
  // On focus too: shapes are added, and Daz installations activated, elsewhere.
  useRefetchOnFocus(load, [projectId], { immediate: true })

  if (!setup || shapes.length === 0) return null
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={setup.problem !== ''}
        title={setup.problem || 'Turn a Genesis 8 or 8.1 shape into a Genesis 9 morph and apply it'}
        onClick={() => setOpen(true)}
      >
        <PersonStanding /> Shape Transfer
      </Button>
      {open && (
        <ShapeTransferDialog
          projectId={projectId}
          shapes={shapes}
          settingsExceptions={setup.exceptions}
          scenes={scenes}
          onClose={() => {
            setOpen(false)
            load()
          }}
        />
      )}
    </>
  )
}
