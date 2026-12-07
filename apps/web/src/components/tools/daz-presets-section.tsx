import { Download } from 'lucide-react'

import { Button, Section } from '@dth/ui'
import { FolderField, InstallReportList } from '#/components/install-controls.tsx'

import type { InstallReport } from '#/lib/rom/api.ts'

/**
 * "Daz presets" install section — a source + destination folder pair and
 * Dry run / Install actions. Merge-only install (adds new files, never
 * overwrites). Presentational; the install itself lives in the parent.
 */
export function DazPresetsSection({
  source,
  dest,
  onSourceChange,
  onDestChange,
  busy,
  report,
  onCloseReport,
  onDryRun,
  onInstall,
}: {
  source: string
  dest: string
  onSourceChange: (value: string) => void
  onDestChange: (value: string) => void
  busy: boolean
  report: InstallReport | null
  onCloseReport: () => void
  onDryRun: () => void
  onInstall: () => void
}) {
  return (
    <Section
      title="Daz presets"
      description={
        <>
          Your Daz presets. Merge-only — adds new files, never overwrites.
        </>
      }
    >
      {/* No "i" popups on the folder fields — the placeholders and the section
          subtitle already say what goes where. */}
      <FolderField
        label="Presets source"
        value={source}
        placeholder="D:\…\_presets"
        help={null}
        onChange={onSourceChange}
      />
      <FolderField
        label="Presets destination"
        value={dest}
        placeholder="C:\Users\you\Documents\DAZ 3D\Studio\My Library\Presets"
        help={null}
        onChange={onDestChange}
      />
      <div className="flex gap-2">
        <Button variant="outline" onClick={onDryRun} disabled={busy}>
          Dry run
        </Button>
        <Button onClick={onInstall} disabled={busy}>
          <Download /> Install presets
        </Button>
      </div>
      {report && <InstallReportList report={report} onClose={onCloseReport} />}
    </Section>
  )
}
