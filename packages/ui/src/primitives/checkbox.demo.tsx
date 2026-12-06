import { useState } from 'react'

import { Checkbox } from '../index.ts'

const col = { display: 'flex', flexDirection: 'column', gap: 10, padding: 16, fontSize: 14 } as const
const row = { display: 'flex', alignItems: 'center', gap: 8 } as const

export function States() {
  const [jcm, setJcm] = useState(true)
  const [fac, setFac] = useState(false)
  return (
    <div style={col}>
      <label style={row}>
        <Checkbox checked={jcm} onChange={(e) => setJcm(e.target.checked)} /> JCM
      </label>
      <label style={row}>
        <Checkbox checked={fac} onChange={(e) => setFac(e.target.checked)} /> FAC
      </label>
      <label style={{ ...row, color: 'var(--muted-foreground)' }}>
        <Checkbox checked disabled readOnly /> RET (always imported)
      </label>
    </div>
  )
}

export function Tones() {
  return (
    <div style={col}>
      <label style={row}>
        <Checkbox tone="daz" defaultChecked /> Kira_G9.duf
      </label>
      <label style={row}>
        <Checkbox tone="houdini" defaultChecked /> Kira_ROM.hiplc
      </label>
      <label style={row}>
        <Checkbox tone="unreal" defaultChecked /> DemoGame.uproject
      </label>
    </div>
  )
}

export function Radio() {
  const [source, setSource] = useState('skin')
  return (
    <div style={col}>
      {['skin', 'eyes', 'hair'].map((name) => (
        <label key={name} style={row}>
          <Checkbox type="radio" name="material-source" tone="houdini" checked={source === name} onChange={() => setSource(name)} />
          {name}
        </label>
      ))}
    </div>
  )
}
