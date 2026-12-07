import { StatusIndicator } from '../index.ts'

export function Default() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12, padding: 16 }}>
      <StatusIndicator tone="success">Active</StatusIndicator>
      <StatusIndicator tone="warning">differs</StatusIndicator>
      <StatusIndicator tone="error">Export failed</StatusIndicator>
      <StatusIndicator tone="info">Scanning</StatusIndicator>
      <StatusIndicator tone="neutral">matches</StatusIndicator>
    </div>
  )
}

export function Small() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, padding: 16 }}>
      <StatusIndicator tone="warning" size="sm">
        differs from the installed release
      </StatusIndicator>
      <StatusIndicator tone="error" size="sm">
        Couldn't read the project
      </StatusIndicator>
    </div>
  )
}

export function Wrapping() {
  return (
    <div style={{ width: 260, padding: 16 }}>
      <StatusIndicator tone="warning">
        A long line wraps under its own text, and the icon stays on the first line.
      </StatusIndicator>
    </div>
  )
}
