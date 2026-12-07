import { DropOverlay } from '../index.ts'

export const height = 280

export function Page() {
  return (
    <div style={{ padding: 32, color: 'var(--muted-foreground)' }}>
      The project page
      <DropOverlay>Drop a Daz scene (.duf) to create a character</DropOverlay>
    </div>
  )
}

export function Area() {
  return (
    <div style={{ padding: 32 }}>
      <div style={{ position: 'relative', maxWidth: 420, minHeight: 120, padding: 16, color: 'var(--muted-foreground)', border: '1px solid var(--border)', borderRadius: 8 }}>
        Houdini projects
        <DropOverlay cover="area">Drop a .hip to link it</DropOverlay>
      </div>
    </div>
  )
}
