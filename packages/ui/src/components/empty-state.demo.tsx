import { Button, EmptyState } from '../index.ts'

export function Default() {
  return (
    <div style={{ padding: 16, maxWidth: 560 }}>
      <EmptyState>
        No release folder yet. Add the folder holding the Exporter DLLs.
      </EmptyState>
    </div>
  )
}

export function Busy() {
  return (
    <div style={{ padding: 16, maxWidth: 560 }}>
      <EmptyState busy>Reading the DAZ Install Manager…</EmptyState>
    </div>
  )
}

export function WithAction() {
  return (
    <div style={{ padding: 16, maxWidth: 560 }}>
      <EmptyState>
        <p style={{ margin: '0 0 12px' }}>
          No Daz scene yet. Save your scene (.duf) from Daz Studio into this character&apos;s scenes folder, then link it here.
        </p>
        <Button variant="outline" size="sm">Link Daz scene</Button>
      </EmptyState>
    </div>
  )
}

export function Missing() {
  return (
    <div style={{ padding: 16, maxWidth: 560 }}>
      <EmptyState tone="error">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span>Kira_ROM.hip is missing on disk. Deleted or moved outside the studio?</span>
          <Button variant="outline" size="sm">Unlink</Button>
        </div>
      </EmptyState>
    </div>
  )
}

export function BusyLong() {
  return (
    <div style={{ padding: 16, maxWidth: 420 }}>
      <EmptyState size="sm" busy>
        Starting Daz Studio, then opening the scene and scanning its frames. This takes a moment.
        <p style={{ margin: '6px 0 0' }}>Still nothing back. The Runner plugin is most likely not installed.</p>
      </EmptyState>
    </div>
  )
}

export function Small() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 16, maxWidth: 420 }}>
      <EmptyState size="sm">No matching plugins. Add or check your plugin folders in Settings.</EmptyState>
      <EmptyState size="sm" busy>
        Opening the project in Houdini. This takes a moment per file.
      </EmptyState>
    </div>
  )
}
