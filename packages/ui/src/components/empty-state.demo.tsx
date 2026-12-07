import { EmptyState } from '../index.ts'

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
