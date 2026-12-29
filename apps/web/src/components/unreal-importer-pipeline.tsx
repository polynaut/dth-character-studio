import { useCallback, useEffect, useState } from 'react'
import { Workflow } from 'lucide-react'
import { toast } from 'sonner'

import { Button, InfoPopup, StatusIndicator } from '@dth/ui'
import { installUnrealImporterPipeline, unrealImporterPipelineState } from '#/lib/rom/api.ts'

import type { ImporterPipelineState } from '#/lib/unreal-importer-pipeline.ts'

/**
 * The Unreal Utils drawer's project-settings check: does this project send
 * `.dth` files to the DazToHue importer? Separate from the install list below
 * it, which only copies files. Here a setting of the project itself is changed.
 * The button is offered only while there is something to do.
 */
export function ImporterPipelineSection({ uprojectPath }: { uprojectPath: string }) {
  const [state, setState] = useState<ImporterPipelineState | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const check = useCallback(async () => {
    try {
      setState(await unrealImporterPipelineState({ data: { uprojectPath } }))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [uprojectPath])
  useEffect(() => {
    // Load-on-mount, as in UnrealUtilsPanel (#960).
    // oxlint-disable-next-line react/set-state-in-effect
    void check()
  }, [check])

  async function onInstall() {
    setBusy(true)
    try {
      await installUnrealImporterPipeline({ data: { uprojectPath } })
      toast.success('DTH importer pipeline installed. Restart Unreal if this project is open.')
      await check()
    } catch (e) {
      toast.error(
        `Couldn’t install the DTH importer pipeline — ${e instanceof Error ? e.message : String(e)}`,
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-2">
      <h3 className="text-base font-semibold">Project settings</h3>
      <div className="space-y-2 rounded-md border px-3 py-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="flex items-center gap-1 font-medium">
            DTH importer pipeline
            <InfoPopup label="DTH importer pipeline — more information">
              <div className="space-y-2">
                <p>
                  Tells Unreal to import a <code>.dth</code> file with the DazToHue importer.
                  Without it, the import creates nothing.
                </p>
                <p>
                  The button adds it to the project&apos;s <code>Config/DefaultEngine.ini</code> and
                  keeps your other import settings. By hand it is under Project Settings →
                  Interchange.
                </p>
              </div>
            </InfoPopup>
          </span>
          <PipelineVerdict state={state} failed={error !== ''} />
        </div>
        {error !== '' && <p className="text-muted-foreground">{error}</p>}
        {state === 'local' && (
          <p className="text-muted-foreground">
            You set it up in Unreal, which saved it only on this computer. Install it into the
            project so that copies and fresh checkouts have it too.
          </p>
        )}
        {(state === 'missing' || state === 'local') && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void onInstall()}>
            <Workflow /> {busy ? 'Installing…' : 'Install DTH importer pipeline'}
          </Button>
        )}
      </div>
    </section>
  )
}

function PipelineVerdict({
  state,
  failed,
}: {
  state: ImporterPipelineState | null
  failed: boolean
}) {
  if (failed) {
    return (
      <StatusIndicator tone="error" size="sm">
        couldn&apos;t be read
      </StatusIndicator>
    )
  }
  if (state === null) return <span className="text-xs text-muted-foreground">checking…</span>
  if (state === 'installed') {
    return (
      <StatusIndicator tone="success" size="sm">
        installed
      </StatusIndicator>
    )
  }
  // Imports work, so this is a note and not a warning.
  if (state === 'local') {
    return <span className="text-xs text-muted-foreground">works on this computer</span>
  }
  return (
    <StatusIndicator tone="warning" size="sm">
      not installed
    </StatusIndicator>
  )
}
