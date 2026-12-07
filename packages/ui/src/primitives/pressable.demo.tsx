import { useState } from 'react'

import { Pressable } from '../index.ts'

const col = { display: 'flex', flexDirection: 'column', gap: 8, padding: 16, maxWidth: 360, fontSize: 14 } as const

const rowStyle = (active: boolean) =>
  ({
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    padding: '8px 12px',
    textAlign: 'left',
    borderRadius: 'var(--radius)',
    border: `1px solid ${active ? 'var(--primary)' : 'var(--border)'}`,
    background: active ? 'var(--accent)' : 'transparent',
    color: 'var(--foreground)',
    cursor: 'pointer',
  }) as const

/** Tab through: the focus ring is the only look the kit adds. */
export function Rows() {
  const [picked, setPicked] = useState('Kira')
  return (
    <div style={col}>
      {['Kira', 'Electra', 'Lara'].map((name) => (
        <Pressable key={name} style={rowStyle(picked === name)} onClick={() => setPicked(name)}>
          {name}
        </Pressable>
      ))}
    </div>
  )
}

export function Disabled() {
  return (
    <div style={col}>
      <Pressable style={{ ...rowStyle(false), opacity: 0.5, cursor: 'default' }} disabled>
        Kira (no ROM data)
      </Pressable>
    </div>
  )
}
