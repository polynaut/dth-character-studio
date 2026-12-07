import { demoFile, demoUrl, s, Frame, Title, type Manifest } from '../lib/ui.tsx'

const SECTIONS = [
  { file: 'section', export: 'SettingsSection', title: 'A settings section', text: 'A titled card with a short description and its controls. Settings and Tools build every group this way, so a new group is a Section, not a new card.' },
  { file: 'side-panel', export: 'WithFooter', title: 'A side panel', text: 'A working surface with lists and several sections is a drawer. Its confirm row goes in the footer prop, so it stays at the bottom and never scrolls away. A one-question confirm stays a Modal.' },
  { file: 'linked-asset-card', export: 'WithActions', title: 'A linked file card', text: 'Daz scenes, Houdini projects and Unreal projects are LinkedAssetCards: the file, its state and its actions in one card. There is no second card component for tools.' },
]

const BUTTONS: [string, string][] = [
  ['default', 'The one main action of an area: Save, Create, Generate ROM.'],
  ['outline', 'Other actions, including Cancel, Discard and every add action: Browse, Locate, Add scene. No dashed add buttons.'],
  ['ghost', 'Quiet inline actions such as Rescan or All/None, with an icon when one helps.'],
  ['outline-destructive', 'Other destructive actions, such as Clear. Cancel is not one: it only backs out, so it is outline.'],
  ['destructive', 'Only the final confirmation of a destructive action: Delete Kira.'],
  ['secondary', 'Legacy. It stays until Project 2 moves its one use; do not add new uses.'],
]

export function Patterns({ m }: { m: Manifest }) {
  return (
    <>
      <Title lead="How the kit components combine. Each example is a real demo, so it can't drift from the kit.">Patterns</Title>
      {SECTIONS.map((p) => {
        const d = m.demos.find((x) => demoFile(x.module) === p.file && x.export === p.export)
        return (
          <section key={p.title}>
            <h2 style={s.h2}>{p.title}</h2>
            <p style={s.p}>{p.text}</p>
            {d ? <Frame src={demoUrl(d)} title={p.title} height={d.height} /> : <p style={s.p}>Demo {p.file}.{p.export} is missing.</p>}
          </section>
        )
      })}
      <h2 style={s.h2}>Which button</h2>
      <div style={{ ...s.card, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '10px 24px', fontSize: 13 }}>
        {BUTTONS.flatMap(([v, text]) => [
          <code key={v} style={s.mono}>{v}</code>,
          <span key={`${v}t`} style={{ color: 'var(--muted-foreground)' }}>{text}</span>,
        ])}
      </div>
    </>
  )
}
