# Gotchas — Web app & smoke suite

Part of the gotchas set — `.ai/gotchas.md` is the index. Learned by measurement or painful debugging; verify details against the current code, but assume the *lesson* still holds. New facts in this area land HERE, in the same PR that earned them.

## Web app

- **A dead hython can exit with NOTHING — no traceback, no Houdini crash log,
  no WER entry — and the death-reason must not then quote a stale warning.**
  Measured 2026-08-21: the headless export died mid "exporting animation
  curves" (never reproduced — GUI and a byte-identical headless re-run both
  passed), and the only error-shaped line in the console was a benign HDA
  load-time warning (`error binding handle sidefx_hud_button`), which the old
  `houdiniDeathReason` served as the cause. The rule since: a run that kept
  printing step lines (`DazToHue: …` / `DTH Character Studio: …`) AFTER its
  newest error-shaped line did not die of that line — name the last step
  reached instead, plus the child's exit code, which `launch_houdini_job`'s
  spawn used to discard entirely (`houdini_job_exit_code` keeps it now;
  negative codes are NTSTATUS — the hex spelling is the searchable one).

- **A finish report's failure count is a SUM of deduped channels — a new
  channel that skips the dedupe breaks the healthy scenes, not the dead one.**
  The DTH Export finish counts `failed` (Runner rows) + `scriptFailures` (the
  ROM run log) + the export-landed guard's dead sets, and the first two are
  deduped by normalized scene key on purpose (`scriptRunFailures` drops any
  scene already in a failed row). The third was added on top without joining
  that dedupe, and the overlap is routine rather than exotic: `rom-export`
  stamps the run log BEFORE the export block, so a scene whose ROM leg errored
  and whose export then crashed appears in both. Counted twice, `failedTotal`
  is capped at `run.total` — the report reads "2 of 2 scenes failed" and
  `continuing` goes false, so a HEALTHY sibling scene silently loses its
  Houdini leg. Any fourth channel must exclude the scenes already counted
  (`run.failedScenes` + `scriptFailures[].scene`), and must exclude them from
  the Houdini scope too: a scene that failed OUT LOUD has a folder that looks
  landed, because the script's failure path renames the sweep's `.dthprev`
  backups back over it — passing it on imports the PREVIOUS export under this
  run's green checkmark.

- **A `@keyframes` property declared only at `100%` animates for the WHOLE
  run, not from where you wrote it.** The missing `0%` is filled in implicitly
  from the element's own computed value, so a "fade first, THEN collapse"
  two-beat needs every collapsing property restated at the earlier stops —
  otherwise the collapse starts on frame 1 while the fade is still going.
  Measured in Chromium on `dth-task-retire` (styles.css): with `padding-block`
  and `margin-block-start` written once at `100%`, the row was already 25.09px
  of its natural 28px by the moment the fade ended. `max-height` masked it in
  review — that one WAS pinned at `0%`/`45%`, so the animation looked staged
  while the box was quietly shrinking underneath. A browser check that only
  asserts the animation is *running* cannot catch this; sample the height.

- **A row that retires from a live list needs MEMORY, and a smoke spec must
  not assert on its transient.** The DTH Export task list drops a `done` row
  1.1 s after its tick (`useRetiringTasks`, export-pipeline-panel.tsx). Two
  things bite. The run keeps re-reporting every finished job as `done` on each
  2.5 s poll for the rest of the run, so "already retired?" cannot be derived
  from the props — without a remembered set the row retires, the next poll
  re-adds it, and the list blinks. And the remembered set has to be FORGOTTEN
  when an id leaves `tasks` (a leg cleared wholesale, a second run in the same
  panel), or that scene's row never appears again. On the test side, `done` is
  now a state that lasts ~1.5 s: a Playwright assertion on
  `data-task-status="done"` is a race by construction (it cost the one such
  assertion in `houdini-export.smoke.ts`). Assert the retirement — `toHaveCount(0)`
  — and leave the dwell to the panel's own fake-timer unit tests.

- **A picker built from the OUTPUT folder can only ever re-pick the past.**
  Reported 2026-08-13 on the DTH Export dialog's Unreal section: under the
  project rows sat a tick list of export sets, read from the character's
  `export/` folder — i.e. from what an EARLIER run wrote. Running the THICK
  variant (whose Houdini project writes `LaraClassic_THICK` /
  `LaraNaked_THICK`) offered `LaraClassic` and `LaraNaked` to tick, because
  those were the folders on disk; the sets the run was about to make appeared
  nowhere, and a ticked project with no ticked set held Start. The list made
  its own reason for existing — a FIRST import into an Unreal project —
  impossible. The fix is not a better list but a different question: the dialog
  now WORKS OUT what the run puts in play (the checked Houdini projects' scanned
  `exportSets`, or the folder's contents under *Skip Houdini*, which is not a
  prediction) and asks nothing — the run's task cards name each set and whether
  it is a re-import once Start is pressed. A read-only version of the same list
  was built first and dropped on the same report: the clutter was the list, not
  only its checkboxes. Generalises: when a control's options come
  from a past run's artifacts, it cannot express the thing that has not
  happened yet — and forward-looking work is usually the point. Watch for the
  tell: an empty selection that is BOTH the default and a blocker.
  Second lesson from the same fix: "the studio cannot say" and "the answer is
  nothing" must not collapse into the same empty array — `[]` reaches
  `startUnrealImport` as *every set in the export folder*, so a run believed to
  produce nothing would have handed over a stale export (`sendSets: null` vs
  `[]`, dth-export.tsx). The same collapse hides in a PROBE's failure path:
  answering a rejected `fetchUnrealSendPlan` with `{sets: [], located: {}}` made
  "could not look" identical to "looked, found nothing", which then disabled the
  rows and stated *"nothing exported yet"* about something never read. A failed
  probe leaves the state unset; null already means "cannot say" everywhere
  downstream.
  Third, and it outlived both the tick list and the read-only list that briefly
  replaced it: **a lookup table only answers about the keys it was given —
  absence is not evidence of absence.** `UnrealSendPlan.located` is built by
  probing each Unreal project for *the export folder's* set names, and the
  pre-tick reads a missing entry as "that project does not hold this set". For a
  set the run is about to CREATE — not on disk yet, which is the whole reported
  case — the entry was missing because nobody had asked, so a genuine re-import
  of a variant the project already held read as a first import and did not
  pre-tick. Fix: probe the names you intend to report on (`extraSets` on
  `fetchUnrealSendPlan`, fed by the stored Houdini scans). The tell is a record
  built from one source being queried with keys from another; if the two
  sources cannot drift, there is no bug, and here drifting IS the feature.
- **A default set in an effect can be cancelled by a handler somewhere else in
  the same component — and nothing fails when it is.** The Utils drawer ticked
  the opened card's nodes on open (#690). #691 made every tab switch clear the
  target selection (it is per node KIND), and #706 made the drawer land on
  General, which shows no node list — so from #706 on, the only way to reach a
  tickable list was through a switch that wiped the ticks first. The preselect
  ran, wrote state nothing displayed, and was then thrown away, for four
  releases, while its own comment AND the guide kept promising it. No test
  caught it because every spec that needed a target ticked one itself. What
  caught it was a REGENERATED SCREENSHOT: the guide shot showed the box empty
  under a caption saying it starts selected. Two rules out of it — when a
  feature's default lives in one place and its reset in another, one of them is
  dead and only the rendered UI says which; and a screenshot suite is a
  behaviour assertion, so read what comes out of it, don't just commit it.
- **Every window loads the SAME document, so the start URL never says which
  project it is for.** The config window starts on `/` — which the Home route
  matches — and a runtime window (`WebviewUrl::App("index.html")`) on
  `/index.html`, which matches no route; the window→project mapping only comes
  back from Rust's `active_project_file`. Mounting the router before that answer
  arrives therefore made "recents for half a second, then a jump" the DESIGNED
  boot order of every project window, not a race occasionally lost: Home's
  loader is one small local read while the project's is a manifest read plus a
  character scan, so Home won every time (and got slower to correct the more
  characters a project had). `main.tsx` resolves the destination, `router.load()`s
  it, and only THEN calls `createRoot().render()` — the window shows its own dark
  `backgroundColor` (tauri.conf.json) until the finished screen is ready. Anything
  new on the boot path belongs INSIDE `resolveStartRoute`, before the render, and
  independent lookups there belong in its `Promise.all` rather than stacked in
  front of each other. Guarded by `apps/web/smoke/project-window-boot.smoke.ts`.
- **A `disabled` button still RECEIVES pointer events in Chromium** — only
  click/activation is suppressed. So `fieldset[disabled]` does NOT stop
  dnd-kit's `onPointerDown` drag handles: a read-only ROM section stayed
  reorderable until the fieldset's read-only classes added
  `[&_button]:pointer-events-none` (the forbidden cursor survives — a
  pointer-events-none element takes its ancestor's cursor). Any future
  pointer-listener control inside the read-only fieldset needs the same
  treatment (`rom-sections.tsx`).
- **A disabled kit `Button` is `pointer-events: none`, so no pointer event ever
  names it** — `mouseover` reports what lies beneath. Its `title` (nearly always
  the reason it is disabled) therefore never reached the tooltip, on any
  blocked hint in the app, from the kit's first button until 2026-12-23.
  `TooltipHost` now finds such a control by its RECT on `mousemove`, among the
  disabled descendants of the element that did get the event, and hides when
  the pointer leaves that rect (the control emits no `mouseleave`). A test
  that asserts the attribute alone proves nothing here — hover with
  `page.mouse.move` and assert the `tooltip` role
  (`houdini-generate.smoke.ts`).
- **TanStack Table v9 (`useTable`, #773) exposes only REGISTERED features.** The
  pose grid's `poseFeatures` (`pose-table.tsx`) lists `columnVisibilityFeature`;
  drop it and `row.getVisibleCells` is a type error, but `state.columnVisibility`
  still compiles and is silently ignored (measured). A new table API → register
  its feature there. Also: v8's `useReactTable` tripped
  `react/incompatible-library`, which made the compiler lint SKIP `GroupCard`;
  `useTable` doesn't, so the whole component is linted now (its old
  focus-new-row effect became `autoFocus` via the table meta — no disables).
- **The table's `data` must be referentially stable** (written against v8's
  `useReactTable`; the memo stays under v9's `useTable`). A derived rows array
  built inline in render (the override grid's merged `displayPoses`) fed the
  table a new identity every render and — once a row's content actually differed —
  tipped React into an **endless synchronous re-render loop** that hard-froze the
  window (~9,500 self-renders in 5s, no error, no yield). jsdom tests never catch
  it; only the browser smoke did. Memoize derived table data AND keep the memo's
  inputs stable (memoized Maps, shared `EMPTY_…` constants instead of fresh `[]`
  per call) — see `group-card.tsx` `displayPoses` / `rom-sections.tsx`
  `overriddenById`.
- **The ui kit's TooltipHost rewrites a hovered control's `title` into
  `data-tooltip` + `aria-label`.** Playwright `getByTitle` therefore silently
  stops matching any control the test already hovered/clicked — locate by ROLE
  (accessible name survives the rewrite). Documented in
  `apps/web/smoke/override.smoke.ts`.
- **A Playwright drag must `scrollIntoViewIfNeeded()` BEFORE it measures, or it
  drags nothing and says nothing.** `boundingBox()` reports viewport
  coordinates even for an element below the fold — it happily returns
  `y: 743` in a 720px-tall viewport — while `mouse.move` CLAMPS to the
  viewport. So the press lands on whatever is at the clamped point (usually
  nothing), no sensor ever activates, and the failure surfaces only as "the
  order did not change": no error, no missed-click warning, nothing pointing at
  the coordinates. Measured 2026-08-18 while covering the card-reorder grip —
  `document.elementFromPoint` at the measured spot returning `null` is what
  named it. Two more things that gesture needs, both dnd-kit's doing: clear the
  4px activation constraint in its OWN move first (droppables are measured when
  the drag activates, so one uninterrupted sweep can arrive before there is
  anything to collide with), and put a beat between moves — a burst of
  synthetic moves in one task reads as a jump, not a travelling pointer. The
  worked example is `apps/web/smoke/card-drag-reorder.smoke.ts`; the pose
  tables' row drag has no smoke and would need the same recipe.
- **A second `EditableTitle` on a page collides with the header's accessible
  name, and the collision is the DEFAULT, not an edge case.** The button says
  `Rename — <name>`, so making Houdini project cards renamable put two buttons
  announcing the identical *"Rename — Kira"* on the character page — because
  since #809 a generated project takes the CHARACTER's own name. Only position
  distinguished them: an a11y defect, and a Playwright strict-mode violation in
  `studio.smoke.ts` (a spec about character rename, nothing to do with the
  feature). Two lessons. **The fix is the accessible name, not the locator** —
  `EditableTitle` takes an optional `subject` ("Houdini project") woven into the
  button, and `LinkedAssetCard` derives it plus its input's label from one
  `renameSubject`; re-scoping the spec would have left two identical names in
  the product. And **a new rename affordance means auditing every OTHER editable
  title on the same screen**, because the names that collide are data-dependent
  and a unit test on either component alone cannot see the pair. Only the FULL
  smoke run caught it — a single-spec run passed, since the ambiguity depends on
  which cards happen to be seeded.
- **`behavior: 'smooth'` scrolling degrades to an instant jump** when Windows'
  reduced-motion setting is on (WebView2 honors `prefers-reduced-motion`).
  Deliberate glides are rAF-driven instead — `smoothScrollToTop` in the character
  route (wheel/touch cancels it).
- **`routeTree.gen.ts` is generated** — adding/removing a route *file* requires
  `pnpm generate-routes`; forgetting it is a silent 404. Its import ORDER follows
  the installed router-cli version: after a tooling bump the dev-server watcher
  rewrites it with a different ordering — **commit the regenerated file** (it's
  the new canonical output; restoring the old one just fights the watcher, which
  can even re-dirty it fast enough to block a `git pull` while `pnpm dev` runs).
- **Settings saves merge by baseline** — only fields changed on that page win,
  the rest re-read from disk (multi-window safety). A new settings field must be
  added to `studioSettingsSchema` AND covered by the page's `dirty` flag, or its
  value never reaches disk.
- **Character page sticky stack:** the character header (`sticky top-0`) has a
  DYNAMIC height (it collapses on scroll), published live as
  `--sticky-header-h` on `:root` by `useStickyHeaderInset`
  (`packages/ui/src/hooks/use-sticky-header-inset.ts`, called from
  `editor-header.tsx` / `form-header.tsx`). ROM section titles pin at
  `calc(var(--sticky-header-h, 128px) + var(--override-bar-h, 0px))`
  (`rom-sections.tsx`), pose-table column headers at that `+ 48px`
  (`group-card.tsx`). Any new fixed-top element must READ the var — a
  hardcoded px silently drifts as the design changes. The guide-screenshot
  suite no longer compensates per shot: it un-sticks all sticky/fixed chrome
  before shooting.
- **The guide SITE build (`scripts/build-guide-site.mjs`) is a separate pipeline
  from the screenshot suite's coverage guard.** Each guide asset dir
  (`screenshots/`, `clips/`) must be BOTH `cpSync`'d into `site/guide/`
  AND reference-guarded. This shipped broken: `clips/` (animated `.webp`
  interaction clips) was referenced and coverage-checked but never copied, so
  `path-chip-copy.webp` 404'd **only on the deployed Pages site** — `pnpm build:guide`
  and the vitest coverage test both stayed green because they read `docs/guide`, not
  the built output. The build now re-checks the referenced sets against the OUTPUT
  (`site/guide/`), so a dropped or mis-pathed copy step fails the build. Adding a new
  guide asset dir needs its own `cpSync`; the output check then covers it.
- **Immediate-persist flows go through `useCharacterDraft.persistPatch` — never a
  bare `saveCharacter` + settle from a component.** The audited bug class: scene/
  Houdini-link, avatar, and product-store flows persisted without `validate()`,
  without the `saving` single-flight, without regenerating artifacts, then wiped
  the dirty signal — silently committing invalid drafts with stale artifacts.
  `persistPatch` owns all of it (guards → optimistic patch → persist → regenerate
  → interim-edit-safe settle → rollback of exactly the patched fields on failure);
  side-effecting steps (file copies/moves) belong INSIDE its async patch producer
  so they run only past the guards. The form stays editable during a save, so
  `save()` snapshots the draft and only replaces it on settle if unchanged
  (`settleAfterSave`) — otherwise interim keystrokes are reverted. The hook has
  its own test suite (`use-character-draft.test.tsx`) — extend it with any new
  settle semantics. Round-two refinements: the baseline settles the moment the
  PERSIST lands (a generate failure warns and never rolls back a landed save),
  the pre-patch snapshot is taken AFTER the async producer resolves (edits typed
  during a slow producer survive), and even the inline rename rides persistPatch
  (`previousName`/`rethrow` options) — no flow holds save state by hand.
- **`Number('') === 0`, not `NaN`** — a numeric input that commits on blur via
  `Number(draft)` silently commits 0 when the user clears the field; an
  empty/whitespace draft must revert instead (NumberField, test-pinned).
- **A map keyed by `normalizeSceneKey` must normalize AT THE ACCESSOR — never
  trust callers to.** `sceneDthPath` looked up `sceneExportFolderRel`'s
  lowercase-keyed map with the caller's raw scene path; the export panel passes
  the character's STORED paths, and every real Windows path has a capital letter
  in it, so every lookup missed — "Export too" built an empty job and died on
  "none of these scenes has an export path" on every real run. The pure tests
  stayed green the whole time because they fed themselves pre-normalized keys,
  the one spelling no real caller ever uses — which is exactly how it shipped
  broken (#637, fixed in #641). Apply the fold inside the accessor
  (`sceneDthPath`/`buildHoudiniJob` do now) and give any normalized-key lookup
  at least one RAW-spelling test case (`houdini-jobs.test.ts` pins both).
- **`readManifest` throws on a CORRUPT `.dcsp`** (an existing file that won't
  parse) rather than returning defaults — else the next save writes defaults over
  the real settings, and `fetchProject` can never 404. It also throws a typed
  **`ProjectUnreachableError`** for a MISSING/OFFLINE project folder (an offline
  network share must not render as a phantom empty project); only an EXISTING
  folder without a `.dcsp` still reads defaults. Every multi-project loop over
  recents must therefore try/catch per project (findCharacterAcrossProjects/
  fetchAllCharacters/sweepTargets do).
- **Radix's modal `Dialog` sets `pointer-events: none` on `<body>`, and
  `document.elementsFromPoint` skips pointer-events-disabled elements** — so a
  modal Radix overlay silently breaks `lib/file-drop.ts`'s drop-through
  hit-testing. That's why `SidePanel` is built from the `radix-ui/internal`
  primitives (`FocusScope` + `DismissableLayer` — the exact pieces Dialog
  composes) instead of Dialog itself. Related: `DismissableLayer`'s Escape is a
  document-CAPTURE listener, so React `stopPropagation` (bubble phase) can never
  block a surrounding Radix layer's dismissal. The working counter (MultiSelect):
  a WINDOW-level capture listener registered while the widget is open — capture
  visits window before document, beating Radix regardless of registration order.
  An IME-cancel Escape (`isComposing`) must be CLAIMED there too —
  `stopImmediatePropagation` with no `preventDefault` and no action — or it
  falls through and closes the surrounding dialog mid-composition (Radix checks
  only `event.key`).
- **The click that re-focuses the app window must never backdrop-dismiss an
  overlay** — with a dialog open and the native window unfocused, the user's
  click back into the app often lands on the backdrop. Both kit overlays route
  `onPointerDownOutside` through `packages/ui/src/refocus-click.ts` (a
  blur/focus/pointerdown state machine — identity-marks the first pointerdown
  after a window blur if it lands within 400 ms of the `focus` event, or before
  it); any new dismissable overlay must do the same. Measured Radix detail:
  modal `Dialog` DEFERS the outside dismiss to the *click* after the
  pointerdown (`deferPointerDownOutside`), but `detail.originalEvent` is still
  the pointerdown — so the identity guard works for both, and a jsdom test must
  fire `pointerDown` **and** `click` to dismiss a Dialog (SidePanel's bare
  `DismissableLayer` dismisses on pointerdown alone).
- **A floating layer that renders ABOVE the overlays must be SWEPT when one
  opens — hit-testing at show time is not enough.** The kit stacks dialogs and
  side panels at z-50, InfoPopups at `z-[60]` and tooltips at `z-[100]`; the two
  upper layers are deliberately above so they stay usable INSIDE a dialog, which
  also means anything left over from the control that opened the dialog floats
  on top of it. Both overlays therefore call `closeFloatingLayers()`
  (`primitives/overlay-sweep.ts` — one call, not two exported closers, so a site
  can't remember half the sweep) in a **`useLayoutEffect`**: a passive effect is
  deferred until after paint, which is one frame of the new overlay with the old
  tooltip still on top of it.
  The host's toasts (sonner, top-center) also stack above z-50 and outlive the
  action that raised them; **SidePanel additionally sweeps those** via the
  `dismissToasts` config seam (`config.tsx` — the kit has no sonner dependency;
  provider-less default no-op, wired to `toast.dismiss()` in `__root.tsx`).
  Deliberately SidePanel-only: a modal is a short-lived confirm where a toast
  on top is tolerable, a drawer is a workspace the user settles into.
  **Modal/SidePanel do NOT cover the whole app** — `update-prompt.tsx` is
  hand-rolled and sweeps itself, and it is the case that matters most: it is the
  only overlay that appears with *no user gesture* (an update check finishing),
  so the host's own `pointerdown` hide — which quietly covers every click-opened
  dialog — never fires. Any future hand-rolled overlay owes the same call.
  `TooltipHost.show()` does hit-test (`elementFromPoint`
  at the anchor's centre, skipped on a 0×0 rect so jsdom can't trip it), but that
  only guards the *moment of showing*: a tooltip already up, or a hover delay
  still counting down, never re-runs it. Same reason the host hides on window
  `blur` + `visibilitychange` — launching Daz/Unreal/Houdini or revealing a path
  in Explorer moves the pointer nowhere, so neither `mouseleave` nor the anchor's
  `blur` fires and the tooltip stays painted over the app while the other tool is
  in front. Deliberately NOT a `document.hasFocus()` guard inside `show()`: a
  missed hide is cosmetic, a `hasFocus()` reading false in some webview state
  would suppress every tooltip in the app.
  **A sweep closes what is OPEN; the thing that bites is what is about to be.**
  `closeAllInfoPopups` registered from an effect guarded on `open`, so a hover
  peek still on its 90 ms `delay.open` was invisible to it: the overlay swept
  nothing, the timer fired, and the popup painted at `z-[60]` over the fresh
  z-50 dialog. A tooltip there is cosmetic (`pointer-events-none`, hit-testing
  skips it); an InfoPopup is INTERACTIVE and swallows the clicks aimed at the
  dialog underneath — a `locator.click` that never becomes actionable. Fixed by
  registering EVERY mounted popup and having the sweep mark a pending open
  stale. **Any floating layer with an open DELAY needs both halves**: close the
  open ones, and cancel the ones counting down.
  **And scope that cancellation to the hover reason.** The sweep marks every
  mounted popup stale, and the flag is cleared by `mouseenter` or a click —
  neither of which a keyboard user performs. Refusing every reason therefore
  left every "i" on the page unopenable by Tab after the session's first dialog
  (`useFocus` opens with reason `'focus'`), which is a permanent a11y
  regression traded for a transient cosmetic one. There is nothing to cancel
  there anyway: only a DELAYED open can outlive a sweep, and focus opens
  synchronously. Caught by a fail-then-pass test, not by review.
- **A click inside the host's toast layer must never backdrop-dismiss an
  overlay either — `onPointerDownOutside` owes BOTH
  `isRefocusPointerDown` and `isOverlayExemptPointerDown`.** A separate hole
  from the refocus click above, with a separate guard. sonner (2.0.8) renders
  **in place, no portal** (`createPortal` appears nowhere in its dist), so
  `__root.tsx` mounts the `<Toaster/>` outside the Radix layer a
  `Modal`/`SidePanel` opens — and Radix reads a click on a toast's own ✕ as an
  outside pointerdown. Measured 2026-08-26: dismissing Rescan's success toast
  closed the Houdini utils drawer that raised it; `Modal` had the same hole.
  The counter is an ATTRIBUTE contract, not a sonner dependency —
  `packages/ui/src/overlay-exempt.ts` exports `OVERLAY_DISMISS_EXEMPT_ATTR`
  (`data-overlay-dismiss-exempt`) and the host wraps its toast layer in a div
  carrying it, so any new host-level layer that outlives the overlay under it
  (a future notification rail) owes the attribute. The check runs at
  *pointerdown* time, so a toast that removes itself on click is still attached
  when Radix asks. Note this is the OPPOSITE direction from the `dismissToasts`
  sweep above: that clears STALE toasts when a drawer opens, this protects a
  LIVE toast the open drawer's own action raised.
- **floating-ui's `useFocus` must stay enabled while an InfoPopup is pinned**
  (its escape-key handler arms the block-focus guard that stops the
  return-focus from re-peeking the popup) — but that also leaves its reference
  BLUR-close live, so `handleOpenChange` must ignore closes with
  `reason === 'focus'` while pinned, or Shift+Tabbing out silently drops the
  pin. Gating the hook off while pinned reintroduces the Escape re-peek loop;
  both edges are test-pinned in `info-popup.test.tsx` (with a switchable
  `:focus-visible` stub — a permanently-mouse stub masks the re-peek bug).
- **An InfoPopup longer than the room under its "i" used to run off the bottom
  of the window, unreachably.** Measured 2026-08-20 on the Houdini-refresh
  offer's `OfferInfo` (1088 characters, the longest in the app — the next is
  872): a **664 px** panel in a 900 px window, bottom edge at 1082 px, with the
  paragraph that says to close Houdini first sitting 57 px below the fold; at
  768 px and 700 px it was worse. Nothing recovers it — `shift()` only moves
  along the CROSS axis, so it cannot pull a tall panel up, and the floating
  element is portaled and absolutely positioned, so scrolling the page just
  makes `autoUpdate` re-anchor it to the "i". The panel had `max-w-xs` and no
  height cap at all, which is why 51 short popups never found it.
  Fixed in `info-popup.tsx` with floating-ui's `size` middleware capping an
  INNER scroller at `availableHeight`. Two details that are not decoration: the
  scroller is a child rather than the floating element itself, because
  `FloatingArrow` is positioned outside the padding box and an `overflow` on
  that element clips it away; and the scroller becomes a tab stop
  (`tabIndex = scrollHeight > max ? 0 : -1`) only when it actually overflows, so
  a keyboard user can scroll it without adding a pointless focus stop to every
  popup that fits.
  **The lesson beyond the primitive:** `toBeVisible()` passed the entire time —
  the element was rendered, unclipped and non-transparent, 282 px below the
  window. Content that has to be READ needs `toBeInViewport({ ratio: 1 })`;
  visibility is not readability. The regression test is in
  `tools-houdini-refresh.smoke.ts` (fail-then-pass verified) rather than
  `info-popup.test.tsx`, because jsdom has no layout and `availableHeight` there
  is meaningless.
- **`role="combobox"` removes an input from `getByRole('textbox')` queries** —
  after the morph-autocomplete a11y work, tests locate those cells by
  `combobox`/`option` roles (rom-sections tests hit this). The JCM **bone** field
  (`bone-name-cell.tsx`) is a second such combobox — same query rule applies.
- **The `Build_Genesis_Index` index feeds TWO autocompletes, from ONE file per
  generation.** `DthScanMorphs.dsa` writes `morphs_<G>.json` (in app-data) with both
  a `morphs` array (morph dials) and, since index version 2 / RUNTIME_VERSION 34, a
  `bones` array (every `DzBone`'s `{ name, label }`). `fetchMorphIndex`/`fetchBoneIndex`
  read the two arrays from that same file, cached separately. Bones are otherwise
  skipped by the morph scan (they carry no morph dials). An old (v1) or
  never-scanned file just yields empty lists — re-run Build_Genesis_Index in Daz.
  Since runtime v39 ONE run writes all four generations (index `version: 3`, with a
  `figures` array naming what was scanned); the readers only ever look at `morphs` +
  `bones`, so the metadata is free to change. The BUILD path owns the scene — it
  clears between generations and again after the last one (v41), so a run ends
  empty; the "scan the open scene" branch must never clear, it is the user's own
  scene and the only way third-party grafts/clothing get indexed.
- **The morph autocomplete reads TWO files per generation, and they must stay
  separate.** Since runtime v53 `morphs_<G>.json` (the stock figures) has a
  sibling `morphs_scenes_<G>.json` (what individual SCENES add: fitted clothing,
  hair, third-party grafts), merged by `fetchMorphIndex` so callers still see one
  index. They are separate FILES on purpose — the base build rewrites its file
  wholesale per generation, so merging scene finds into it would lose them on
  every rebuild. Consequences worth knowing:
  - A scene entry carries `scenes: [<normalizeSceneKey>…]`; a base entry has NO
    `scenes` field, and that absence IS the "always offer it" signal.
    `MorphIndexProvider` drops every scene entry whose list doesn't hold the
    SELECTED scene — including when no scene is selected at all.
  - The reader dedups base-first, so a scene entry can never shadow a base one
    (otherwise a dial the figure genuinely carries would vanish from the
    autocomplete whenever its scene wasn't selected).
  - `fetchMorphIndex` returns EMPTY when the base file is missing, even if a
    scene index exists — a scene index alone means the generation was never
    indexed, and offering only clothing dials would be worse than silence.
  - The scan filters itself against the base index IN DAZ — it reports what a
    scene adds by SUBTRACTING that index — so **the base row must run before
    the scene rows** in a bulk batch (`startProjectScan` enqueues it first).
    With nothing to subtract, the whole stock figure files itself as "what this
    scene adds". That was harmless while only the Tools batch scanned scenes;
    runtime v55 put the scene scan on EVERY generated ROM/export script
    (`DthScanSceneMorphsQuiet`, right after the wrong-scene guard —
    `indexSyncSnippet` in `packages/rom/src/dsa.ts`, pinned by
    `index-sync.test.ts`), which put it in front of anyone who had never built
    the index: a plain export silently filed thousands of stock G9 dials under
    that scene and the autocomplete drowned in them. **Fixed in runtime v58**
    (#675): `dthHasBaseIndex` gates `DthScanSceneMorphs`, which now refuses
    rather than misfiles — a `throw` under `bulk` (so the quiet wrapper logs
    and the export row still succeeds), a dialog interactively. An index
    holding ZERO morphs counts as missing, since subtracting it misfiles
    identically. Nothing is lost by refusing: a later scan REPLACES a scene's
    contribution wholesale (next bullet), so the first run after the base index
    exists files it correctly. `dthBaseIndexKeys` itself still returns an empty
    filter set for a missing index — the refusal is the caller's, deliberately,
    so the two concerns stay separable.
  - A re-scan REPLACES that scene's contribution (`dthWriteSceneIndex` strips
    the scene out of every stored entry first, dropping entries left with no
    scene). Without that, clothing removed from a scene would haunt its
    autocomplete forever. Pinned in `runtime.test.ts`.
- **`projectId` is the project FOLDER PATH everywhere, never `ProjectInfo.id`.**
  `resolveProject(projectDir)` takes the path and returns a record whose `id` is
  the `.dcsp` manifest's own id — a different value that resolves to nothing.
  The route param is the path, so route-scoped code gets this right by accident;
  code reading the ACTIVE project (`fetchActiveProject()`, e.g. the Tools →
  Scan project panel) must pass `project.path`. Measured: passing `.id` made the
  panel's plan probe throw, which the `.catch` turned into a permanently
  disabled button with no error anywhere — caught only by a smoke test.
  `storage.productScanDir(project.id, …)` is the exception that proves it: that
  one genuinely wants the manifest id.
- **The shell.open scope regex is anchored by the PLUGIN, not the config.**
  `tauri-plugin-shell` wraps the configured `plugins.shell.open` validator as
  `^{validator}$` before compiling (see the plugin's `lib.rs`), so the app's
  pattern in `tauri.conf.json` need not carry `^…$` — and an audit that reads only
  the `is_match` call in the plugin's `scope.rs` will wrongly conclude it's
  unanchored. It is anchored: only URLs, the allow-listed extensions, and
  trailing-separator folder paths match — NOT arbitrary `.exe`. The real residual
  is that `.dsa` IS allow-listed (it must be, to open a generated ROM script), and
  a `.dsa` executes in Daz — so `openNoteMedia`/attachments keep their OWN
  extension allowlist rather than trusting the broad shell scope.
- **A `.duf` frame count is deterministic per file version** — `measureFrames`
  caches it by `path|mtime:size`, so hover-preloads/generation don't re-parse tens
  of MB of DSON JSON. Resolved avatar data URLs cache by their content-versioned
  filename. Both are self-invalidating; follow this pattern, don't add TTLs.
- **Literal-char footgun when scripting edits:** writing a raw U+2028/U+2029 (or a
  NUL) via an editor tool that decodes `\uXXXX` escapes lands a real control byte in
  the source (grep then reports "binary file"; a raw U+2028 can even break the JS
  parse, since it's a line terminator there too). Emit the escape-sequence TEXT
  instead (author `\\u2028` so the file receives the escape sequence as text), or do the
  replace with a `String.fromCharCode`-based Node script. A printable delimiter like
  `|` (illegal in Windows paths) is a safe cache-key separator — never a NUL.
- **An `overflow-x-auto` rail clips its descendants to the PADDING box** (and
  forces `overflow-y` to `auto`). Anything a child draws OUTSIDE its own border —
  a Tailwind `ring` (box-shadow) or a negative-offset overlay like a hover-✕ — is
  cut off at the rail's first/last item, and can spawn a stray vertical scrollbar.
  Reserve rail padding equal to the overshoot: the docked scene/Unreal docks use
  `px-1.5 py-2` so the selected card's ring and the corner ✕ stay inside the clip
  region (`scene-footer.tsx` / `unreal-projects-field.tsx`). Playwright's overlay
  scrollbars hide the vertical half of this — assert the visible geometry (ring
  edge vs rail box, `scrollHeight <= clientHeight`), not just element presence.
- **`scrollbar-gutter: stable` on the root stops a viewport-fixed `inset-x-0` bar
  from reaching the window edge.** The reserved gutter sits outside the fixed
  element's containing block, so on a scrollbar-LESS page a docked footer lands a
  scrollbar-width short (measured 1265 vs a 1280 viewport), leaving an empty strip
  the bar can't cover. Dropped `stable` so the docks reach the edge — the accepted
  trade-off is the ~1-scrollbar sideways nudge between a tall tab and a short one
  that the reservation used to hide. `width: 100vw` "fixes" the gap in Playwright's
  overlay-scrollbar harness but re-introduces the classic 100vw horizontal-scroll
  bug under real (Windows/WebView2) scrollbars — measure both states before trusting a fix.
- **A CSS `scale`/`transform: scale()` rasterises the element at its LAYOUT size,
  then GPU-upscales that texture** — so an image shown via an up-scale is soft /
  aliased even from a high-res source. The header avatar once rested at
  `scale: 1.55` (204px laid out → a 204px texture stretched to ~316px). Fix: lay
  the element out at the painted size and rest at `scale: 1` so the browser
  resamples the 768px source straight to size; animate the zoom FROM 1
  (currently a 168×224 portrait wrapper clipping a 254×254 image at
  `-ml-[45px] -mt-[45px]` — see `editor-header.tsx` + `dth-avatar-zoom`). Two
  traps when sizing an `<img>` up: Tailwind preflight's
  `img { max-width: 100% }` silently CAPS an explicit width back to the container
  (needs `max-w-none`), and a `%` width on the replaced `<img>` was ignored
  outright — use fixed px. Verify with computed `getBoundingClientRect`, not the eye.
- **Hand the webview a large image to shrink and its edges ALIAS, not just soften.**
  The header avatar (a 256px Daz tip xBRZ-upscaled to a 768px master with hard
  edges) looked jagged when the browser scaled 768 down to the ~208px painted size
  in the composited scroll layer — the GPU path doesn't low-pass hard edges. The fix
  is to pre-resize server-side to the EXACT painted size × the screen DPR with a real
  low-pass and paint 1:1: a Rust `image`-crate **Lanczos3** pass (`downscale_avatar_png`
  in `avatar.rs`) returning raw PNG bytes (`tauri::ipc::Response` → an ArrayBuffer, not
  a JSON number array), resolved by `resolveImageSrcAtSize` and requested via
  `Avatar renderPx` (currently 254 in the character header). A canvas `imageSmoothingQuality:'high'` pass is NOT good enough
  here — it came out mushy; Lanczos was the one that read crisp. Diagnostic tell: if a
  static side-by-side shows the browser downsample ≈ a hand pass, the defect is
  aliasing (missing low-pass), not the resample quality.
- **A custom property used in `@keyframes` must be REGISTERED (`@property`) or
  carry a `var()` fallback — otherwise it has no value where you inspect it.**
  Unregistered and fallback-less, `translateY(var(--dth-avatar-pan-from))` has
  nothing to resolve against outside an element context, and the Styles pane
  reports "`--dth-avatar-pan-from` is not defined" over a variable that is
  defined and animating on the element. Indistinguishable from a real bug: it
  cost two rounds of "the vars aren't working" on #860, and the variable was
  correct throughout (measured in dev AND the minified bundle — `11%` on the
  wrapper and the inherited image, painting `matrix(1,0,0,1,0,27.94)` on a 254px
  element). `@property` with `syntax`/`inherits`/
  `initial-value` gives it a computed value everywhere, which is the actual gap;
  a fallback in the `var()` closes it locally. **This is a note on how to write
  the technique, NOT a reason to avoid it** — the first version of this entry
  said "don't parameterise keyframes", which was the wrong lesson drawn from one
  badly-written instance. (Whether registration also changes what DevTools
  prints is unverified — the resolution gap is the part that is understood.)
  The avatar pan ended up as literal percentages regardless. **Inspect the
  ELEMENT, never the keyframe**: `getComputedStyle($0).transform`.
- **`translate`, `scale` and `transform` are three separate properties, and
  which one you land in decides whether a percentage is scaled.** CSS composes
  them as `translate · rotate · scale · transform`, so `transform` is applied to
  the element FIRST (innermost — the `scale` property multiplies it) and
  `translate` LAST (outermost — untouched by it). Measured in Chromium
  (2026-08-18) on a 133px-tall image at `scale: 2.3`: an added
  `transform: translateY(10%)` moved it **30.59px** — 10% of the 305.9px PAINTED
  height — while an added `translate: 0 10%` moved it **13.30px**, 10% of the
  laid-out height. That is half the mechanism behind `character.imageOffsetY`
  (lib/avatar-offset): the same stored % has to mean the same fraction of the
  picture in a 224px header portrait and a 32px scene chip, so it goes in the
  slot the variant's own zoom multiplies. It also means an avatar crop and a
  per-character nudge can share an element WITHOUT a merge step — Tailwind v4
  spends `translate` + `scale` on the crop utilities and leaves `transform` free,
  which is exactly the slot the offset wants.
- **A `translateY` percentage is a percentage of the ELEMENT, and under
  `object-cover` the element is not the picture — use `cqmax`.** A square source
  in an `object-cover` box paints a square as tall as the box's LONGER side, so
  in a portrait frame `translateY(n%)` happens to be n% of the picture and in a
  landscape one it is n% × height/width of it. Shipped exactly that (2026-08-18):
  `imageOffsetY: 7` measured **7.00%** on the 3:4 scene cards and **4.20%** on
  the 64×40 landscape chips — the two families disagreed, the correction
  under-shot in every landscape tile, and it took a human's eye to notice. The
  fix is `translateY(calc(<n> * 1cqmax))` with `container-type: size` on the
  frame: `cqmax` is 1% of the LARGER container axis, which IS the painted picture
  height for both shapes, so the browser computes what a per-variant table would
  otherwise have to hardcode (and drift from). Re-measured: 7.000% in both.
  Two costs to know: `container-type: size` brings size containment, so a frame
  using it must be explicitly sized or it collapses — `Portrait` therefore only
  emits it when there IS an offset; and the character header cannot use it at
  all (its `cqmax` would be the 168×224 wrapper, not the 254px image), which is
  fine because there the element already IS the picture.
  Pinned by `smoke/avatar-offset.smoke.ts`, which asserts the RATIO — it survives
  retuning the crops and fails only if the offset stops landing where it should.
- **Overriding which keyframes an element runs: swap `animation-name`, NEVER the
  `animation` shorthand.** The shorthand resets `animation-timeline` to `auto`,
  which silently takes a scroll-driven element OFF its timeline and freezes it at
  the resting value — measured on #860, where a rule that swapped the avatar pan
  by shorthand froze the portrait while its resting assertion kept passing. (It
  is the same reason the base rule declares `animation-timeline` AFTER its
  shorthand.) The trap for the test: an element frozen at rest still
  reports the correct RESTING offset, so a spec that only checks the rest state
  passes over a completely dead animation. Assert both ends — scroll past the
  range and read the transform again.

## `prefers-reduced-motion: reduce` is ON for this dev machine — and it is NOT `MinAnimate` (measured 2026-08-14)

**A busy/loading indicator must never `animation: none` under reduced motion.**
Shipped exactly that on the Houdini card's busy accent bar and the reporter saw
a bar with stripes that never moved — the pattern rendered (it is a
`background-image`) while the only thing carrying the MEANING, the motion, was
switched off by our own accessibility rule. A stopped indicator does not read as
"reduced motion", it reads as decoration, and the signal that work is happening
is gone. Slow it instead (the bar runs 0.7s → 2.1s); reserve `animation: none`
for decorative motion, or pair it with a state that is still visibly distinct
from idle the way `.refresh-pulse` holds a lit fill.

**Diagnosing it is the trap.** Windows exposes two different animation flags and
Chromium reads the one you probably didn't check:

- `HKCU:\Control Panel\Desktop\WindowMetrics\MinAnimate` — window
  minimize/maximize animations. **Not what Chromium reads.** It was `1` on the
  machine that showed the frozen bar, which is why the first check cleared the
  media query wrongly.
- **`SPI_GETCLIENTAREAANIMATION` (`0x1042`)** — Settings → Accessibility →
  Visual effects → **Animation effects**. THIS is what Chromium maps
  `prefers-reduced-motion` from, and it was `False`.

```powershell
Add-Type '…[DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a,uint b,ref bool c,uint d);'
$anim = $true; [void][SPI]::SystemParametersInfo(0x1042, 0, [ref]$anim, 0)   # False => reduce
```

Consequence for verification: **Playwright's default context is
`reducedMotion: 'no-preference'`**, so a spec proves nothing about the branch
the developer's own machine takes. Assert the reduced path explicitly with
`test.use({ reducedMotion: 'reduce' })` whenever an indicator has one.

## The smoke fake's `stat` mtime (measured 2026-08-07)

`tauri-mock`'s `stat` must return a **`Date`**, stamped **once when the fake is
installed** — not a number, and not a fixed date in the past. Both wrong forms
shipped within an hour of each other:

- A **number** (`Date.now()`) means every `.getTime()` in the studio throws, so
  no mtime-keyed cache is ever exercised in smoke. A cache that never hits looks
  exactly like a cache that works.
- A **fixed past date** makes every file in the fake world read as months old,
  and `sweepStaleRunFiles` (material-util run files, 1h cutoff) compares against
  the REAL clock — so it deleted the request file the studio had just written,
  hython got nothing, and the Utils drawer reported "0 projects read".

Stable-but-current satisfies both. It is exposed as `__tauriMock.mtimeMs` so a
spec can seed an mtime-keyed cache entry that reads as fresh.

The wider lesson: three fixes were aimed at plausible causes before anyone dumped
the drawer's own text, which had the error string in it the whole time. When a UI
assertion fails, print what the UI actually says before theorising.

## A modifier-revealed control that RELAYS OUT under the cursor is untestable in Playwright (measured 2026-08-13)

`useModifierHeld` re-syncs from every `mousemove`/`mouseover`: pointer events
carry the live modifier bits, and that is how it self-heals a missed keyup (Alt
on Windows, where the native menu bar swallows key events). Fine in the app —
and a trap under CDP.

CDP's `Input.dispatchKeyEvent` does **not** update the modifier state the browser
stamps onto its OWN generated events. So when a Ctrl press changes the layout
under a stationary cursor, the browser fires `mouseover` on whatever is now
there, that event says `ctrlKey: false`, the store clears, the layout reverts —
and the two states flip-flop. `toBeVisible()` still passes (it polls and catches
a transient true); `.click()` hangs to the test timeout, because it needs a
stable target. Real users are unaffected: their Ctrl genuinely is down.

Measured while adding **Interrupt** beside the export progress button, whose Ctrl
branch then rendered one button where the normal branch rendered two. Those two
modifier hatches are gone now (v0.77 — Interrupt replaced them), so the export
buttons no longer hit this, but `useModifierHeld` is still behind the path chips
and the Unreal card's open button. If a spec has to hold a modifier:

- park the pointer off the affected element first (`page.mouse.move(0, 0)`), and
- design the reveal so it does not move anything: **a modifier may swap what a
  control does, never how much space it takes.**
- **A figure's source asset is on the OBJECT, not reliably on the node — and in
  Daz Studio 4 the node answers nothing.** `node.getAssetUri()` returns a usable
  path in DS6 and empty in DS4, which silently disabled every generation
  detection built on it: the scene morph scan skipped all of DS4 with "No
  Genesis 3, 8, 8.1 or 9 figure could be found" while the same run keyed morphs
  on `Genesis8_1Female` seven seconds later (measured 2026-08-10). The identity
  is reachable — the product scan had always walked node → `getObject()` →
  `getCurrentShape()` → `getGeometry()` and resolves assets fine in DS4 — so
  `dthNodeAssetPath` (DthUtils, runtime v68) does the same walk, plus
  `getAssetFileInfo()` where `getAssetUri()` is absent. Two lessons: an
  identity probe gets the WHOLE chain, never one accessor; and a detection that
  can fail needs a fallback the caller can supply (the studio passes the
  character's declared generation), because "we could not read it" and "it is
  not there" are different answers that had been collapsed into one message.
- **DS4 exporter 2.0.2's scripted `doExport` goes STATIC when its output files
  already exist.** Measured 2026-08-11 (DS 4.24, the exporter DLL installed
  2026-08-09 08:00): with the target files present, the whole per-frame ROM
  walk is skipped — the run drops from 3.5 min to 26 s, the viewport never
  plays, and the Alembic is rewritten with the FULL time range but every
  sample identical (8 MB instead of 332 MB for the same 240-frame scene).
  Fresh mtimes, clean run log, no error on any channel — the only tells are
  the file size and the missing frame walk. Into an EMPTY folder the same
  build exports correctly, and DS6's build never skipped. Since runtime v69
  the export block deletes the set's own name patterns (`<name>.dth/.abc/
  .fbx`, `_base`/`_experimental_rom.fbx`, `_pose_asset.csv`,
  `_Hair_*_grooms.abc`, `Reference Skeletons/<name>_frame_*`) before calling
  `doExport`, which both forces the real walk and stops stale grooms/reference
  skeletons from outliving a rename or a frame-layout change. Verification
  pattern that caught it: hython `alembicTimeRange` + a two-frame
  `pointFloatAttribValues('P')` compare (set the Alembic SOP's `frame` parm
  explicitly — `hou.setFrame` alone does not re-cook the packed prims).
  **UPDATE (runtime v99): this bug is FIXED in the current plugin, and the
  block STAYED anyway** — for its other, un-planned effect. PR #901 proposed
  deleting it outright now the skip-guard is obsolete, which is sound on the
  guard and wrong on the rest: v85 turned the delete into a MOVE-ASIDE
  (`.dthprev`), and that parking is the only thing standing between a
  half-written export and the previous one. Measured 2026-08-19 — the DTH
  Exporter aborted with "Could not create alembic archive", leaving a 0-byte
  `.dth` and a 29 MB fragment of an 807 MB Alembic; the real export, both
  `.fbx`s and the PoseAsset CSV survived only as `.dthprev`. So when a
  workaround is retired, check what it started doing by accident before
  deleting the code: the two reasons this block existed retire on completely
  different schedules.
- **Modal → SidePanel un-blocks the page BEHIND the overlay: file drops land on
  it again.** Measured 2026-08-14 while moving the DTH Export picker off `Modal`
  onto the drawer. `Modal` is Radix Dialog, whose `disableOutsidePointerEvents`
  puts `pointer-events: none` on `<body>`; `SidePanel` deliberately is NOT that
  Dialog (the app's file-drop hit-testing must keep working through a drawer's
  backdrop — see its doc comment). Same probe, same spot (`elementsFromPoint` at
  8% viewport width, mid-height, the app's own `zoneIdAt` walk from
  `lib/file-drop.ts`), overlay open: under `Modal` the stack is `[DIV, HTML]`
  and no zone is found; under `SidePanel` it returns the character route's
  `data-filedrop-id`. So with the export drawer open a `.duf`/`.hip`/`.dcsc.zip`
  dropped on the dimmed editor links a scene, links a project, or opens the
  overwrite-import wizard — all inert while it was a `Modal`. Nothing about the
  drawer says this, and the two mount-only probes in `dth-export.tsx` had
  "the panel is modal" written up as their REASON. The general shape: swapping
  overlay primitives silently changes what the page underneath can still
  receive, and any comment that leans on modality has to be re-read, not just
  the visible layout.

## An overlay's focus RESTORE re-shows the tooltip its sweep just hid (measured 2026-08-20)

`Modal` / `SidePanel` sweep the floating layers on open (`closeFloatingLayers`)
precisely because tooltips are `z-[100]`, above the z-50 overlay. The other end
of the same interaction undid it: Radix `FocusScope` restores focus to the
control that opened the overlay on unmount, `TooltipHost` shows on `focusin`
with **no delay** (700 ms is hover only), and the pointer has not moved — so
closing a drawer put the opener's tooltip straight back over the app.

Measured in Chromium with the smoke fake: hover a card's Utils button → tooltip
shows → click → swept → close with the ✕ → **`display: block` again**, focus on
the button, `:focus-visible` **false**. Closing with **Escape** gives
`:focus-visible` **true** — the modality split is the whole answer.

The fix is a `keyboardInput` flag in the host (set in its existing `keydown` /
`pointerdown` capture listeners), gating the `focusin` show. Deliberately NOT
`el.matches(':focus-visible')`, which was tried first:

- **jsdom's answer is not stable across a test file.** It is not "`:focus` with
  a different name" — it tracks modality too, so a `mouseDown` in an *earlier*
  test leaves the document in pointer modality and the next test's real
  `.focus()` reports `false`. The keyboard test passed alone and failed in the
  file. `fireEvent.pointerDown` does **not** flip it back; `fireEvent.mouseDown`
  does. Own the flag and both branches are one `fireEvent` away.
- `matches` **throws** on a pseudo the engine doesn't know, and this runs inside
  a document-level listener — one throw takes every tooltip in the app with it.

Testing note for the smoke half: a single `hover()` onto a control that is
`opacity-0` until its card is hovered does not arm the tooltip in Playwright.
Hover the **card** first, then the control — which is also the real gesture.

## A mount-only read of an eventually-consistent store is a permanent lie — and un-freezing it stomps the user (measured 2026-08-22)

The Houdini scan store fills in the background (`scanCharacterHoudiniProjects`,
tens of seconds per `.hip`), and the DTH Export dialog read it **once** per
mount. Anything scanned after that mount — the sweep landing, a manual
**Rescan** — was invisible for the rest of that component's life, so the panel
showed the honest empty state forever: no **Networks** chips, no scene→project
auto-tick, and a single task row for a `.hip` that exports two networks. The
store was correct throughout. It only became visible when `SCAN_ANSWER_VERSION`
was bumped, which invalidates every stored scan at once and makes the gap as
wide as it gets — i.e. **the bug was always there and the version bump was the
witness, not the cause.** Anything reading a store that a background job fills
needs a second read; the two components here differ in where it hangs, and both
answers are forced by their lifetimes:

- The **panel** unmounts with the drawer, so a plain mount read already catches
  anything that landed while it was shut. What it needed was to catch a scan
  landing *during* its own life → join the sweep, then re-read.
- The **button** (`DthExportAction`) outlives every open — it is mounted with
  the character page — so its mount read is the ONLY one, and a Rescan between
  two opens could never reach it. It needs the read keyed on `open`. Nothing
  weaker works, and the difference is invisible in a spec that opens the dialog
  once: reverting `[open]` to `[]` left the whole first regression suite green.

The trap on the way out is bigger than the bug. Re-reading turns a value that
used to settle milliseconds after mount into one that changes **seconds later,
under the user's cursor** — and everything derived from it re-runs then. Here
`hipImports` feeds the scene→project auto-selection, whose `hipsForSelectedScenes`
re-adds a project the moment it learns the project imports a ticked scene. That
is right when the trigger is the user ticking that scene and wrong when the
trigger is a scan landing: untick a project in the unscanned window, wait, and
it ticks itself back on. Measured as a clean introduced regression — the same
spec passed on `main` and failed on the branch. The fix is to record hand
unticks and honour them until the SCENE selection changes (identity compare, so
a landed scan never reads as a fresh pick) — and the tracker has to sit **above**
the effect's early return, or its first real run still reads as a fresh pick and
throws the unticks away. Not every derived list wants that: the Unreal
pre-selection deliberately keeps re-seeding, because before the scan it can only
say "nothing" and the landed answer is strictly better.

So: **when you un-freeze a read, enumerate what re-runs on it and ask of each
one whether the new trigger carries the same intent the old one did.** A scan
arriving is not a user changing their mind.


## A leg that ends with a FILE WRITE has not ended (measured 2026-08-24)

The DTH Export run's third leg hands a job file to Unreal. The write is fast and
returns; the import behind it takes minutes, on an editor that may not even be
open yet. The run ended at the write — so a green "DTH Export finished in 8m 15s"
sat directly above a progress bar reading "workflow3d is importing — 50%". Two
wrong claims in one screenshot, and the second was a side effect of the first:
the report's `clearPipeline()` tore the panel down, and the leg's next status
change re-published into nothing, which renders a bar with **no task rows at
all** — a ghost of a run already declared over.

Three things worth keeping from it:

- **The code already knew.** `publishPipeline` carried the comment *"Queued is
  not done: the Unreal leg is done when the editor has imported it"* and gave the
  rows `active`; `refreshUnreal` said its outcome *"ENDS the run"*. Both were
  true of the ROWS and false of the REPORT, and nothing reconciled them. When two
  comments in one file disagree about when something is over, one of them is
  describing code that never got written.
- **A torn-down panel is not an inert panel.** `publishPipeline` publishes a
  status line even with zero tasks, so "clear it and forget it" is not a state —
  anything that can still publish has to check the panel still exists first.
- **Deferring an outcome makes its poll load-bearing.** The Unreal poll's
  interval is armed by `unrealRun !== null`, and a failed READ used to null that
  state — survivable while the report had already fired, fatal once the report
  waits behind the leg. Read failure and "no such job" must be different values
  the moment anything depends on the poll surviving. And **three** values, not
  two: a real "no such job" (dismissed, wiped, lost with the folder) also
  disarms that poll, so it cannot be passed through either — it has to RELEASE
  the held report, saying the import's outcome is unknown rather than green.
  The general rule: every way the awaited answer can fail to arrive needs its
  own exit, or the thing waiting on it waits forever.
- **A deferred report has to leave behind whatever the panel was rendering
  FROM.** `publishPipeline` derives the Daz and Houdini rows from the run
  report — `report.daz` is what makes a Daz row done, `report.houdini.length`
  is how many projects are behind us, `report.houdini[n].failed` is the only
  thing that keeps a failed leg red — and `emitFinalReport` clears that ref as
  the run's facts become the toast. Fine while the report also tore the panel
  down; wrong the moment it doesn't, because the leg still republishes into
  that panel for minutes. Every finished row came back `waiting`: a project
  that had just exported read as pending work for the whole import, a FAILED
  one lost its red (and failed rows never retire, so it simply sat there), and
  the bar counting them unfinished ran backwards. Caught by the grill, not by
  the spec written with the fix — that spec asserted the Unreal rows and the
  report, which is what the fix was ABOUT. **When you make a teardown
  conditional, the question is not "does the new path work" but "what did the
  teardown used to guarantee to everything else".**

Shape of the fix: one gate (`finishOrHoldReport`) that every end-of-run path goes
through, because "is the run over" and "has the last leg answered" are the same
question. A leg that armed no watch (a refused send, no project selected) reports
immediately — there is nothing to wait for — and the held report is superseded by
a new run exactly like the toast it would have been.

## An mtime freshness verdict must never HIDE an affordance (measured 2026-08-25)

The scene card's open menu used to hide **"Generate new ROM"** whenever the saved
`rom-animations/<stem>_ROM.duf` read *current* — `romMtime >= sceneMtime &&
romMtime >= scriptMtime` (`api/execute/scans.ts`, `fetchRomAnimations`) — with
**Ctrl** as the escape hatch that forced it back. Wrong twice over:

- **The heuristic has no ground truth outside our own writes.** It assumes an
  mtime is an EDIT time, which Perforce breaks flat: in
  `D:\Perforce\playground__assets` a sync wrote the scenes at 07:29 and
  `rom-animations/` at 07:36, so every primary scene read "current" and lost its
  rebuild row. The tell it was a sync and not a build: the character JSON was
  Aug 25 and its `.Build_ROM_Animation.dsa` Aug 21 — impossible through the app,
  where every save runs save → generate (`use-character-draft.ts`).
- **A hidden row teaches nothing.** A greyed row with a tooltip says "not now,
  and here's why"; an absent one is indistinguishable from a broken build. The
  Ctrl hatch only helps whoever already knows the row exists.

The rule: **existence of the artifact gates the row that OPENS it; nothing gates
the row that REBUILDS it.** Freshness survives as tooltip text on the open row
("saved by an earlier run") — the honest use of a soft signal: inform the
choice, never remove it.

## The design system site is its own Vite root, and that breaks three assumptions (measured 2026-11-05)

- **Tailwind's source detection is rooted at the Vite root**, not at the file
  that imports the CSS. With the root at `apps/web/design-system`, importing
  `src/styles.css` rendered the real routes with no app utilities at all (no
  padding, no centring). `design-system/frame.css` imports `../src/styles.css`
  and adds an explicit `@source "../src"`; the frame imports that, never
  `#/styles.css`. `packages/ui` still reaches Tailwind through the `@source` in
  `styles.css`.
- **Demos and the site use inline styles with `var(--token)`, not classes.**
  `*.demo.tsx` and the site pages are outside what Tailwind scans for the app,
  so a class there silently does nothing and the demo looks plausible but wrong.
  Tokens still work because `:root` is global.
- **`clickByName` (`design-system/drive.ts`) dispatches the full pointer
  sequence** (`pointerdown`, `mousedown`, `pointerup`, `mouseup`, `click`).
  `el.click()` alone did not activate a Radix tab (`aria-selected` stayed
  false). It also matches only interactive elements, so a regex can't land on a
  dialog or tablist ancestor whose text contains the name.
- **Playwright clears `outputDir` at run start.** Smoke's `test-results/` is
  also what CI uploads as evidence, so `playwright.design-system.config.ts`
  writes to `test-results-design-system/`. Sharing the directory wipes smoke
  traces whenever the check runs after it.

## The posed Golden Palace vagina axis is local +Z (measured 2026-12-29)

The contact plugin first treated `gp9_vagina` local +Y as forward, from a bind-pose
read, and used the opposite as inward. On the live 012 pose in UE 5.8, local +Z
pointed toward the pelvis (dot 0.9995 to 0.9996) and the Dicktator shaft followed
that axis. The tip stayed 10 to 16 cm from the vagina bone while `dk9_shaft_07`
came within 0.9 cm, because the shaft had already passed the opening. A contact
read on local -Y therefore saw a lateral miss and left `genVaginaOpen` at 0.
Editor-world bone reads during Simulate are not the live pose: one such read
showed a 33 cm gap while the Simulate pose matched the source at 8.1 cm. Read
contact from the game world while the clips are playing.

## Guide a shaft after the post-process, on the same frame (measured 2026-12-30)

`SkeletalMeshComponent` has no bone-write API, and `GetComponentSpaceTransforms`
is const. A `ControlRigComponent` driving the visible mesh replaced its
`AnimSingleNodeInstance`, so the user saw no clip on the figure. A native
`UAnimInstance` cannot be a post-process either: the engine feeds the input
pose only to `DefaultLinkedInstanceInputNode`, which is private and filled
from a compiled anim blueprint. Hence the generated wrapper blueprint.

- The override is transient, so it is applied in every play session.
  `InitializeAnimScriptInstance` respawns a single-node instance; restore
  clip, rate and position.
- `UAnimGraphNode_LinkedAnimGraph` only creates its input pin when the
  protected `FunctionReference` is set. Set it through reflection.
- Solving outside the animation graph lags a frame: with rotations computed in
  a Python tick, tip lateral was max 1.66 cm at rate 1. Inside the graph, with
  the opening passed one frame late, max 0.26 cm. With the male mesh ticking
  after the female one (`AddTickPrerequisiteComponent`) and the node reading
  the opening in `PreUpdate`, it measured 0.000 cm over a 3 s run.
- At one held frame the wrapper produced the same 74 nonzero curves and body
  bone positions as the DazToHue blueprint alone.

## The Dicktator bone chain is not a straight line (measured 2026-12-30)

The anim node rotates only the `dk9_shaft_*` joints, on purpose. An
earlier solver took every bone from `dk9_penis_root` to `dk9_glans_tip`:

- The bones between `dk9_shaft_10` and `dk9_glans_tip` zigzag in the reference
  pose (11.1 cm along the chain, 7.9 cm straight). Treated as a chain, the
  glans twisted by up to 126 degrees.
- `dk9_scrotum` hangs off `dk9_penis_root`. Rotating that root dragged the
  scrotum up to 3.6 cm.
- A polyline with a corner at the opening, fitted with FABRIK to the clip's
  depth, bent single joints by up to 82 degrees while the tip sat within
  0.3 cm of the axis. A small tip error says nothing about the shape; measure
  the bend per joint. The Bezier solver measured at most 15 degrees on the
  same clip.

## Unreal Python does not ship (checked 2026-12-30)

`PythonScriptPlugin` is an `UncookedOnly` module in UE 5.8, so logic a
packaged game needs has to be C++ or Blueprint. `RunUAT BuildPlugin` for the
contact plugin took about a minute and produced 200 MB, 120 MB of it `.pdb`.

## Shaft diameter is readable from the skinned mesh (measured 2026-12-29)

On the live Matt mesh, vertices whose largest skin weight is a `dk9_shaft_*`
bone had a median diameter of 6.133 cm (6.135 cm from the reference pose in
C++). The median largest-weight on those vertices was 0.262, so a 0.5 weight
cutoff dropped the shaft. `dk9PenisScale` at 0 and at 1 left `dk9_shaft_07`
scale at 1. The measurement does not include morph targets.

Since plugin v10 the editor measures circumference instead: the convex hull
around a cut through the middle of each segment from `dk9_shaft_03` to
`dk9_shaft_10`, median of the seven. The same mesh gave 19.24 cm. The cut has
to include every triangle below `dk9_shaft_01`, because foreskin bones hold
the largest weight on most of the skin around `dk9_shaft_08`. Cuts before
`dk9_shaft_03` ran into the skin that blends into the body.

`genVaginaOpen` is whatever the character's art direction put on that frame.
On one Golden Palace export (`GP_Vagina_Open4` + `GP_Vagina_Open4_Stretch`,
both 1) the canal measured 9.2 × 4.8 cm and 23.1 cm around at weight 1 in the
reference pose, and 19.4 cm around at 0.78. The default
`FullOpenCircumference` is the shaft of that one test figure, so it is no fit
to any opening.

## The auto-attached contact component is hidden in Details (measured 2026-12-30)

`AutoAttach` creates `UDTHInteractComponent` with `NewObject` +
`RegisterComponent`. It runs, but the Details panel of a `SkeletalMeshActor`
in UE 5.8 Simulate does not list it. One added through **+ Add** is listed.

Measured 2026-12-31, plugin 2.12, Play in the playground project: a
component added during Play stayed unbound (`GetFigureMesh` none, partner
none). The hidden auto component kept the mesh, stayed on Vaginal and kept
guide weight 1. Changing Target Opening or Enabled on the visible component
did nothing. Plugin 2.13, same project, Play: a component added during
Play took the mesh, the auto component was gone, and the pair stayed
vaginal with guide weight 1. Setting Target Opening to Anal on that
component switched the pair to Anal and `genVaginaOpen` to 0. Enabled off
dropped guide weight from 1 to 0 and `genVaginaOpen` from 1 to 0. Enabled
on brought both back. A component already on the figure before Play was
the only one, with Anal active.

`Partner` is a `TObjectPtr<UDTHInteractComponent>`, and the Details panel
expands it inline: once paired, the partner's state rows come first, then the
selected component's own, followed by a second set of editable rows. The
**State** subcategory starts collapsed.

## The anal path runs along the rectum chain (measured 2026-12-30)

Measured on the FBX exports of one Golden Palace and one Dicktator figure:

- `rectum_01` sits within 0.03 cm of `anus_01`, at the entrance. `anus_02`
  lies about 1.2 cm outside it. `rectum_01..07` is a straight 9.3 / 9.9 cm
  chain, and the open canal stays within 0.2 cm of it.
- The local bone axes differ: the chain runs along +Z on Golden Palace and
  along +X on Dicktator. Hence the axis is taken from `rectum_01` to
  `rectum_07`.
- The morphs are `genAnusOpen` and `dk9AnusOpen`. `GP_Anus_Open` 0.9 gave
  22.1 cm around at weight 1 and 19.5 cm at 0.8. `DK_Anus_Open1` 0.9 only
  widened the entrance to about 1.5 cm.
- The openings lie 4.9 cm and 45 degrees apart (up to 62 in a clip), and
  their axes cross. On two vaginal clips a tip inside was at times
  nearer the anal axis than the vaginal one, while the miss of the whole
  shaft and its angle to the axis favoured the vaginal opening in every
  sampled frame. On the doggystyle clip meant for anal (playground
  animation 06, Simulate, UE 5.8, 2026-12-31, guide off, 8 samples) the
  same score chose Vaginal every time: vaginal cost 1.61–7.22, anal
  15.12–21.77; miss 1.55–1.94 cm against 4.04–6.20 cm. A score from the
  animated shaft is not a choice of opening. The plugin leaves that
  choice to the user and defaults to Vaginal.
- Same clip, plugin 2.12, Simulate, Target Opening Anal on the receiving
  figure, 8 samples over about 12 s: Active Opening Anal, `genVaginaOpen` 0,
  `genAnusOpen` 0–0.58, guide weight at most 0.09, lateral 8.9–12.6 cm.
  The vaginal pair in the same level stayed Vaginal with open 1 and guide 1.
  The miss was inside the 10 cm tolerance. Guidance stayed near 0 because
  the anal canal crosses the approach: `Dot(Dir, Axis)` was about 0.13 and
  the shaft base sat only about 1.6 cm outside the opening plane.
- Plugin 2.14, same clip, Play, UE 5.8, 2026-12-31. Guidance keeps the
  shaft pointing at the opening and no longer drops the weight when that
  canal crosses the approach. Target Opening Anal on `MattNaked_Interact_006`,
  8 samples: Active Opening Anal, guide 1, `genVaginaOpen` 0, `genAnusOpen` 1,
  tip on the anal axis (lateral 0), anal depth 6.5–17.0 cm, vaginal lateral
  1.8–7.6 cm. A hand-added component took the mesh and stayed on that anal
  guide. Switching the same component back to Project Default returned the
  tip to the vaginal axis (lateral 0, `genVaginaOpen` 1, anal lateral
  7.5–11.1 cm). Pair 012 stayed Vaginal with guide 1.
- Plugin 2.14 reached that anal guide by taking `max(Aligned, Miss)`, which
  also dropped the facing and outside checks for Vaginal. On the test's
  straight 28.6 cm chain a canal pointing back at the shaft then weighed 1
  and bent one joint by 140 degrees. Plugin 2.15 restores the earlier
  vaginal rule and, for Anal, fades facing over Dot -0.2..0.1 and outside
  over -1..1.6 cm, so the measured clip pose (Dot about 0.13, base 1.6 cm
  outside) still weighs 1 on that chain while a reversed canal weighs 0.
  The crossed pose still bends one joint of that chain by about 42 degrees.
- Plugin 2.15, same clip, Play, UE 5.8, 2026-12-31, Target Opening Anal:
  Active Opening stayed Anal and `genVaginaOpen` stayed 0, but guide weight
  fell between 0 and 0.67 and the tip sat 5.2–10.4 cm off the anal axis.
  With the guide off, 24 samples of the animated chain: `Dot(Dir, Axis)`
  -0.185..0.155, base -3.71..1.73 cm outside the opening plane, miss
  4.04–6.20 cm, `Dot(Dir, Shaft)` 0.80–0.98. The 2.15 anal outside fade
  ends at -1 cm and the facing fade at Dot -0.2, so the deep half of the
  stroke weighed 0 and the shaft returned to the animated path. Plugin
  2.16 keeps the vaginal rule and fades anal facing over Dot -0.50..-0.28
  and outside over -6.5..-4.5 cm, past that measured stroke. The straight
  chain still weighs 0 for a canal pointing back (Dot about -0.97) and for
  an opening 8 cm below the shaft.
- Plugin 2.16, same clip, Play, UE 5.8, 2026-12-31, Target Opening Anal on
  `MattNaked_Interact_006`, 20 samples: Active Opening Anal, guide 1,
  `genVaginaOpen` 0, `genAnusOpen` 1, tip on the anal axis (lateral 0),
  anal depth 5.75–17.17 cm. The guided base still reached 3.71 cm behind
  the opening plane. Pair 012 stayed Vaginal with guide 1, `genVaginaOpen`
  1 and tip lateral 0. The level was not saved.

## `RunUAT BuildPlugin` rewrites the `.uplugin` (measured 2026-12-30, UE 5.7)

The manifest that goes into the compile is not the one that comes out. The
packaged copy had `"Installed": true` and `"EngineVersion": "5.7.0"` added and
`EnabledByDefault` dropped; `Version` and `Modules` were kept. So a test on the
source manifest says nothing about those fields in a project, and the installed
copy carries an engine label the drawer must not read as proof (the BuildId is
the proof, see `gotchas-releases.md`). The same build: 63 to 88 s, 48 files,
69 MB after the `.pdb` files are removed, 68 MB of it `Intermediate`. An engine
folder with a space in its path (`D:\Unreal Library\UE_5.7`) compiled fine.

## Tick order between two figures (read in the UE 5.8 source, not run)

- `USceneComponent::AttachToComponent` makes the child tick after its parent
  (`SceneComponent.cpp`, `PrimaryComponentTick.AddPrerequisite(Parent, …)`). A
  skeletal mesh actor's root is its mesh, so one figure attached to the other
  already has an order.
- Adding the opposite prerequisite is a cycle. `TickTaskManager.cpp` then
  drops one of the two and logs *"could not use … because it would form a
  cycle"*, every time the tick is queued. Hence `OrderAfterPartner`: the shaft
  only waits for the opening when the opening does not already wait for it.
- Anim instances of one mesh update linked first, then the main one, then the
  post-process (`TickAnimInstances`). Re-creating the post-process instance
  from a node's `PreUpdate` therefore runs inside that update; the guide is
  only attached from the subsystem tick.
- `Editor` modules load whenever `GIsEditor`, the cook commandlet included.
  `UncookedOnly` loads wherever cooked data is not required, an uncooked
  `-game` run included (`ModuleDescriptor.cpp`). Cooking is not what tells
  them apart.
