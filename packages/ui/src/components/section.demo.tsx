import { Section } from '../index.ts'

const pad = { padding: 16, maxWidth: 768 } as const

export function SettingsSection() {
  return (
    <div style={pad}>
      <Section
        title="Daz installation"
        info="Reads the paths DAZ Install Manager already knows."
        description="Picked once instead of typed three times."
      >
        <p style={{ margin: 0 }}>D:/Daz 3D/Studio</p>
      </Section>
    </div>
  )
}

export function PlainSection() {
  return (
    <div style={{ padding: 16 }}>
      <Section plain title="Range of Motion" description="Eight sections in canonical order.">
        <div style={{ border: '1px dashed var(--border)', padding: 24, color: 'var(--muted-foreground)' }}>
          Full-width ROM content for Kira
        </div>
      </Section>
    </div>
  )
}
