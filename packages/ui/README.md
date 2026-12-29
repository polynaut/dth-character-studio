# @dth/ui

The kit: primitives and presentational components every screen is built from. The catalog is the design system site in `apps/web/design-system` (`pnpm design-system`, http://localhost:4334).

The audit (`pnpm audit:design-system`, or the site's Audit page) scans product code for palette colours, colour literals, raw controls and one-off durations. It is at zero, and CI keeps it there: `pnpm audit:design-system --check` runs in the validate job and fails on any hit. A real exception is named at the site with `ds-allow: <reason>`. A few status texts stay hand-built on purpose (the ROM run report, status words inside a sentence, list items).

## Tokens

- Tokens are CSS variables in `apps/web/src/styles.css`, surfaced as Tailwind colours: `bg-primary`, `text-muted-foreground`, `border-warning-border`. No palette classes (`text-red-500`) and no colour literals in new code.
- Status colours come in sets: `success`, `warning`, `info`, `destructive`, each with `-subtle` (fill) and `-border`. Error text is `text-destructive-text`.
- Neutrals for depth: `depth` (black) and `highlight` (white), always with an opacity (`bg-depth/50` for a scrim, `shadow-depth/40`, `border-highlight/20`); `text-highlight` for a glyph on a scrim or a saturated fill. `well` and `well-border` are the recess an image sits in.
- A value built only from tokens is token use: `bg-[color-mix(in_oklab,var(--color-daz-green)_11%,transparent)]` is fine, a hex or `rgb()` inside it is not.
- Named exceptions, not drift: the tool brand colours (`daz-green`, `houdini-orange`, `unreal-blue`), and the data colours in `rom-timeline.tsx` (one per ROM section) and `groom-kind.tsx` (one per groom kind), which the audit skips.
- Any other exception is marked where it is: a `ds-allow: <reason>` comment on the line or the line above. The audit lists these separately (`pnpm audit:design-system --allowed`). Use it for a rendered material (the switch knob) or a native control the kit has no counterpart for, not to skip a token.
- The site's Foundations pages read `:root` directly. There is no second token list to keep in step.

## Type sizes

Tailwind's scale, plus two steps below `text-xs`: `text-2xs` (11px) and `text-3xs` (10px) for chips, badges and dense table labels. No `text-[11px]`.

## Motion

- Durations are tokens: `--duration-fast` (160ms, hover and colour changes), `--duration-base` (300ms, overlays, panels, things changing place), `--duration-slow` (500ms, progress settling). In a class, `duration-(--duration-base)`, not `duration-300`. A bare `transition-colors` at Tailwind's default is fine on controls.
- Motion says something changed. Nothing animates for decoration.
- A new animation respects `prefers-reduced-motion`, and the state it shows still reads without the movement. The side panel, the scene footer, its pill reordering and the selection pill switch their motion off under it. The character header's scroll-driven collapse does not: it follows the scroll position rather than running on its own, and its end state is the layout.

## Icons

Lucide, from `lucide-react`. Three sizes, by where the icon sits:

- 16px (`size-4`): the default. Buttons, status lines, notices. `Button` sets it; don't repeat it.
- 14px (`size-3.5`): dense rows and tables, icon buttons on a card, `size="sm"` status lines and notices.
- 12px (`size-3`): inside a chip or a badge, and the small corner marks on a card.

20px (`size-5`) only for a panel's close button and a report's verdict icon.

## Tooltips

`TooltipHost` is mounted once and turns every `title` into a styled tooltip, so a plain `title` is correct. Icon-only buttons always get one.

## Which button

- `default` (primary): the one main action of an area.
- `outline`: other actions, including Cancel, Discard and every add action. Dashed add buttons go away.
- `ghost`: quiet inline actions such as Rescan or All/None, with an icon when one helps.
- `destructive` (filled): only the final confirmation of a destructive action.
- `outline-destructive`: other destructive actions, such as Clear. Cancel isn't one, since it only backs out.
- `secondary` is legacy until Project 2 moves its one use. Don't add new ones.

In a modal footer, Cancel is the first child of the right-aligned row, left of the primary.

## Progress in a button

A button whose own action reports real progress shows it with `Button`'s `progress` (0-100): a hairline along the bottom edge, no track, next to the spinner. `progressTone` is the brand colour of the tool doing the work (`daz`, `houdini`, `unreal`), else the accent. Without a real measure, only the spinner. No hand-built bar inside a button.

## Which control

- `Button` for anything that reads as a button. `Pressable` for a click target that doesn't: a row, a chip, a card, a disclosure header, a drag handle. It brings `type="button"` and the focus ring; its classes are the caller's.
- `Checkbox` for checkboxes and pick-one radios, with `tone` for a tool's brand colour. `Input`, `Textarea`, `Select`, `Switch` for the rest.
- No raw `<button>`, `<input>`, `<select>` or `<textarea>` in product code.

## Which section

- `Section`: a titled card. Title, `info` (the "i" popup, labelled from the title), `description`, `actions` on the right. Every card on Settings, Tools and the character page is one. `size="lg"` for the character page's main blocks. No hand-built `rounded-lg border bg-card p-5`.
- A section's own actions (Rescan, a switch) go in `actions`, on the right of the title. No hand-built header row.
- A card with no heading of its own is a `Section` with no title.
- The page itself is the app's: its sticky header is `FormHeader` (`apps/web/src/components/form-header.tsx`) on Settings and Tools and the character editor's own header. The kit has no page or page-header component.
- A linked file (Daz scene, Houdini project, Unreal project) is a `LinkedAssetCard`. There is no second card for tools.

## Which status display

- `StatusIndicator`: an inline line, a tone-coloured icon and text. `size="sm"` in dense panels (where the surrounding text is `text-xs`). It is inline; pass `className="flex"` where it replaces a paragraph, plus margins. No hand-built `<p className="text-destructive">`.
- An error with a Retry button is a `Notice` with an `action`, not a status line.
- `Notice`: a tinted callout that needs reading or has an action.
- `EmptyState`: the dashed box that stands where a list, a card or a result would be. `busy` while it loads, `tone="error"` when the file or folder it stands for is missing. It may hold a path, a button or a second paragraph. No hand-built `border-dashed` box.
- `DropOverlay`: the dashed overlay while a file is dragged over a drop target. `cover="page"` for the window, `cover="area"` for one panel (`FileDropZone` uses it).
- Dashed borders that stay hand-built: the image upload target, the "Export only" switch frame and the missing-scene rows of the project scan. They are controls or list rows, not placeholders.

Tones: `success`, `warning`, `error`, `info`, `neutral`.

## What stays in a feature

A component one feature needs stays in that feature. When a second feature needs it, it moves here. Anything that touches Tauri, the router or the filesystem never belongs in the kit; inject it through `UiConfigProvider`.

## Demos and screens

- Every component has a `<name>.demo.tsx` next to it; each exported function is one state or variant. `export const height` fixes the frame height for overlays and animated content.
- A new UI state gets a screen (`*.screens.tsx` in the feature), a new component or variant gets a demo. `pnpm check:design-system` fails if any of them throws on render, even when a route error boundary would swallow it.
- Demos use inline styles with `var(--token)` and no Tailwind classes: they sit outside the app's Tailwind scan, so classes would silently not apply.
