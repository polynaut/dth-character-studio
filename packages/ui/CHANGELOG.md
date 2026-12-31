# @dth/ui

## 0.101.0

No changes in this release.

## 0.100.0

No changes in this release.

## 0.99.0

No changes in this release.

## 0.98.0

No changes in this release.

## 0.97.0

No changes in this release.

## 0.96.0

## 0.95.1

No changes in this release.

## 0.95.0

No changes in this release.

## 0.94.0

No changes in this release.

## 0.93.0

## 0.92.8

## 0.92.7

No changes in this release.

## 0.92.6

No changes in this release.

## 0.92.5

No changes in this release.

## 0.92.4

No changes in this release.

## 0.92.3

No changes in this release.

## 0.92.2

No changes in this release.

## 0.92.1

No changes in this release.

## 0.92.0

## 0.91.0

## 0.90.0

## 0.89.0

## 0.88.4

## 0.88.3

## 0.88.2

## 0.88.1

## 0.88.0

## 0.87.0

## 0.86.1

## 0.86.0

## 0.85.0

## 0.84.0

## 0.83.2

## 0.83.1

## 0.83.0

## 0.82.1

## 0.82.0

## 0.81.0

## 0.80.0

## 0.79.2

## 0.79.1

## 0.79.0

## 0.78.0

### Patch Changes

- [#832](https://github.com/polynaut/dth-character-studio/pull/832) [`a4ec3da`](https://github.com/polynaut/dth-character-studio/commit/a4ec3da38ff82d45c646168925b26da342b0c95e) Thanks [@polynaut](https://github.com/polynaut)! - **InfoPopup: a hover peek that was still counting down when a dialog opened could land on top of it — and swallow clicks.**

  The overlay sweep (`closeAllInfoPopups`, called by `Modal`/`SidePanel` on open) could only ever close popups that were ALREADY open: registration lived in an effect guarded on `open`. A hover peek sits on a 90 ms delay first, so a pointer resting on an "i" when an overlay opened left a timer the sweep could not see. It fired afterwards and painted the popup at `z-[60]`, over the z-50 dialog.

  Unlike a tooltip — which is `pointer-events-none` and can never take a click — the popup is interactive, so it did not merely look wrong: it intercepted clicks aimed at whatever sat beneath it.

  Every mounted popup now registers with the sweep, and the sweep marks a pending hover open as stale so it becomes a no-op. Re-armed by the next `mouseenter` or a deliberate click on the trigger, so it only ever eats the one stale peek — and only a peek: opening the "i" with the keyboard is never refused. `TooltipHost` has always guarded the same case on its own layer ("cancel one that is counting down to appear"); this is that rule for the other one.

  Pinned by a fail-then-pass regression test.

## 0.77.0

## 0.76.0

## 0.75.0

## 0.74.0

## 0.73.1

## 0.73.0

## 0.72.0

## 0.71.0

## 0.70.0

## 0.69.0

## 0.68.1

## 0.68.0

## 0.67.0

## 0.66.0

## 0.65.0

## 0.64.0

## 0.63.1

## 0.63.0

## 0.62.2

## 0.62.1

## 0.62.0

## 0.61.0

## 0.60.0

## 0.59.0

## 0.58.0

## 0.57.0

## 0.56.1

## 0.56.0

## 0.55.0

## 0.54.0

## 0.53.0

## 0.52.0

## 0.51.2

## 0.51.1

## 0.51.0

## 0.50.1

## 0.50.0

## 0.49.0

### Patch Changes

- [#568](https://github.com/polynaut/dth-character-studio/pull/568) [`6244016`](https://github.com/polynaut/dth-character-studio/commit/6244016df502ef936282a440caa06c4ac238e5e3) Thanks [@polynaut](https://github.com/polynaut)! - Clicking the app window to bring it back to the front no longer closes an open dialog or side panel when the click lands on the backdrop — the re-focusing click only focuses; the next click behaves normally.

## 0.48.3

## 0.48.2

### Patch Changes

- [#561](https://github.com/polynaut/dth-character-studio/pull/561) [`136c9f1`](https://github.com/polynaut/dth-character-studio/commit/136c9f1a5a174a07e204684c7968a2e1346c7672) Thanks [@polynaut](https://github.com/polynaut)! - LinkedAssetCard's select/open action moved from the body (which was a `<button>`) to a transparent cover button, so interactive content in the `extra` slot — like the scene cards' edit-to-move path chip — is no longer nested inside a button (invalid HTML). Behavior is unchanged; hover tints now key off the card group.

## 0.48.1

### Patch Changes

- [#560](https://github.com/polynaut/dth-character-studio/pull/560) [`cc17cae`](https://github.com/polynaut/dth-character-studio/commit/cc17cae4ff9207535bd679fb713be1c25a9f2dc1) Thanks [@polynaut](https://github.com/polynaut)! - The inline-rename input (character/project title) now grows with the text instead of cropping a long name at the fixed width — the whole name stays visible while editing (engines without `field-sizing` keep the previous fixed width).

## 0.48.0

## 0.47.0

## 0.46.2

## 0.46.1

## 0.46.0

## 0.45.7

## 0.45.6

## 0.45.5

### Patch Changes

- [#489](https://github.com/polynaut/dth-character-studio/pull/489) [`83a1482`](https://github.com/polynaut/dth-character-studio/commit/83a1482260501ce7c4b27943a9a38c0a8fdcd007) Thanks [@polynaut](https://github.com/polynaut)! - Restyle the toggle switches with a neumorphic look: a recessed pill track (inset
  shadow) cradling a raised, softly-domed knob (drop shadow + gradient). The green
  "override" variant is the same pill in Daz-green — one central switch style, two
  accents (orange for the default, green for an overridden boolean).

- [#511](https://github.com/polynaut/dth-character-studio/pull/511) [`a60d7a8`](https://github.com/polynaut/dth-character-studio/commit/a60d7a843b8d0e9c8dbae78180850b6ca25379ef) Thanks [@polynaut](https://github.com/polynaut)! - fix(ui): only show tooltips after a 700ms hover, with a stronger shadow

  The global `title` → floating-tooltip host now waits 700ms (was 350ms) before a
  hovered tooltip appears, so sweeping the pointer across the UI no longer flashes
  tooltips. Keyboard focus still shows its tooltip immediately. Tooltips also sit
  more elevated (`shadow-2xl`).

## 0.45.4

## 0.45.3

## 0.45.2

## 0.45.1

## 0.45.0

## 0.44.11

## 0.44.10

## 0.44.9

## 0.44.8

## 0.44.7

## 0.44.6

## 0.44.5

## 0.44.4

## 0.44.3

### Patch Changes

- [#354](https://github.com/polynaut/dth-character-studio/pull/354) [`98de896`](https://github.com/polynaut/dth-character-studio/commit/98de896b234423b327dbe1db868d8edd76fadd25) Thanks [@polynaut](https://github.com/polynaut)! - Keyboard and screen-reader accessibility sweep: a new `Modal` primitive (Radix Dialog — real focus trap, initial focus, focus restore, Escape/backdrop dismissal, proper dialog semantics) now backs every previously hand-rolled overlay (remove-asset, bulk-delete, scene-copy, avatar image, scene-copy prompt and the "Daz already open" notice — the avatar dialog gains Escape support it never had). The side panel manages focus properly instead of declaring `aria-modal` without containment. ROM section headers are real accordion buttons (focusable, Enter/Space, `aria-expanded`) instead of click-only divs. `Field` labels are programmatically associated with their controls and errors (`htmlFor`/`aria-describedby`). The linked-asset card's corner-open control works from the keyboard, `NumberField` commits on Enter, the editable page title keeps its heading semantics for assistive tech, the Home screen's "remove from recents" button becomes visible on keyboard focus, and the UI-config provider no longer re-renders all consumers on every host render.

- [#356](https://github.com/polynaut/dth-character-studio/pull/356) [`0b2c8dd`](https://github.com/polynaut/dth-character-studio/commit/0b2c8dd8739f2e6531d6c1dc9dac74a603337cb3) Thanks [@polynaut](https://github.com/polynaut)! - Opportunistic cleanups: the Deduplicate tool's shared-file groups gain the "Accept" button its help text always promised — marking a group as legitimately shared now actually persists (it stopped appearing on the next scan) instead of being a dead code path. The Settings route's release/exporter pickers and the network-drives section move into `components/settings/`, and the UI kit's public surface drops exports nothing consumes (the unused `Slider` primitive, plus internal-only helpers). Inside the generation core, the thrice-copied groom "hide-tree" DzScript snippet is extracted into one name-parameterised builder (byte-identical output, pinned by the existing tests). Two more Playwright smoke flows cover the character editor's inline rename end-to-end.

## 0.44.2

## 0.44.1

## 0.44.0

### Minor Changes

- [#345](https://github.com/polynaut/dth-character-studio/pull/345) [`05d3a78`](https://github.com/polynaut/dth-character-studio/commit/05d3a781f16303b3d929fe287bae5cec383305c1) Thanks [@polynaut](https://github.com/polynaut)! - The groom (hair) settings moved up under the Daz scene cards — the lists are per scene, so selecting a card now visibly swaps the hair list right beneath it. The list itself is a new multi-select combobox (new `MultiSelect` in `@dth/ui`): the selected items sit in one always-rendered field as removable pills, clicking into it lists the scene's remaining wearables (hair-ish first, type to filter), and a label the scan doesn't offer can still be typed and added. A pill whose label isn't found in the scene turns amber with a tooltip. The combobox implements the full ARIA pattern (active-descendant list, wrap-around arrow keys, Home/End, match highlighting) — pills are keyboard-reachable via ArrowLeft, Backspace asks twice before dropping one, and Escape closing the list won't also close a surrounding dialog.

## 0.43.1

## 0.43.0

## 0.42.6

## 0.42.5

## 0.42.4

## 0.42.3

## 0.42.2

## 0.42.1

### Patch Changes

- [#318](https://github.com/polynaut/dth-character-studio/pull/318) [`822ceaf`](https://github.com/polynaut/dth-character-studio/commit/822ceafafb2d9b12a8a97383a4676bdfd04c7651) Thanks [@polynaut](https://github.com/polynaut)! - Settings grew an "App Data" tab (app data folder + storage housekeeping, moved out of General/Tools), the Project tab leads in project windows, network drives got their own pane at the bottom of General, and the import picker's rows expand to a copyable path chip instead of a tooltip. Tooltips app-wide now wrap long paths correctly. The "Empty quarantine" button is gone — the dedup quarantine is a plain folder you manage yourself in Explorer.

## 0.42.0

## 0.41.42

## 0.41.41

## 0.41.40

## 0.41.39

### Patch Changes

- [#306](https://github.com/polynaut/dth-character-studio/pull/306) [`feafd91`](https://github.com/polynaut/dth-character-studio/commit/feafd9150fb1bbcf3f49fed6ed2c9eb020238736) Thanks [@polynaut](https://github.com/polynaut)! - The FACS detail / Flexion strength dials now show Daz-style percentages (0–100 %, with a % suffix) like every morph value field, and the Genesis 9 box got more breathing room between the tear-UV toggle and the dials. Stored values are unchanged (raw 1 = 100 %) — no migration needed.

## 0.41.38

## 0.41.37

## 0.41.36

## 0.41.35

## 0.41.34

## 0.41.33

## 0.41.32

## 0.41.31

## 0.41.30

## 0.41.29

## 0.41.28

### Patch Changes

- [#281](https://github.com/polynaut/dth-character-studio/pull/281) [`690844d`](https://github.com/polynaut/dth-character-studio/commit/690844d6e3ae0a38448892581eb2e4d25f2b04fb) Thanks [@polynaut](https://github.com/polynaut)! - Make input validation errors clearer. Invalid fields now show a **more visible red
  border** (a 2px destructive ring instead of a faint 1px border — both the ROM cell
  inputs and the shared `Input` primitive), and a field whose error lived in a `title`
  attribute (the ROM name/morph cells) now shows it in a proper **alert-style tooltip**
  (red background, light text) via a new `data-tooltip-variant="error"` on the global
  tooltip.

## 0.41.27

### Patch Changes

- [#279](https://github.com/polynaut/dth-character-studio/pull/279) [`b0125f0`](https://github.com/polynaut/dth-character-studio/commit/b0125f0baa6191c188f95a5fa6575b77ce7fb150) Thanks [@polynaut](https://github.com/polynaut)! - Stop tooltips floating above modal dialogs. The global tooltip (`z-100`) could show
  over a dialog (`z-50`) — e.g. the "Open in Daz" tooltip lingering above the
  "Daz Studio is already open" modal. The tooltip now stays hidden when its anchor is
  covered by an element in another subtree (a dialog overlay), while tooltips on
  elements inside a dialog still work.

## 0.41.26

## 0.41.25

## 0.41.24

## 0.41.23

## 0.41.22

## 0.41.21

## 0.41.20

## 0.41.19

## 0.41.18

## 0.41.17

## 0.41.16

## 0.41.15

## 0.41.14

## 0.41.13

## 0.41.12

## 0.41.11

## 0.41.10

## 0.41.9

## 0.41.8

## 0.41.7

## 0.41.6
