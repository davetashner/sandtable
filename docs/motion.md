# Motion language

Sandtable moves like instruments on a General Staff map table: brass tokens
pushed along routes on the clock, a map sheet settled into place with no
overshoot, and a quiet spotlight that lets what matters come forward while the
rest steps back. Motion carries information — time passing, attention shifting,
scale changing — and never decorates an idle screen (`sand-neh.4`).

## Where motion tokens live

- **Source of truth:** [`src/styles/motion.ts`](../src/styles/motion.ts) holds
  the duration table (`MOTION.duration`), the shared cubic-Bézier control
  points (`EASING_CURVES`) and CSS easing strings (`MOTION.easing`), the camera
  flight arc (`MOTION.cameraCurve`), the highlight pulse limit
  (`MOTION.pulseCount`), the JS easing curves (`easeOut`, `easeInOut` —
  evaluating the exact same `EASING_CURVES` as CSS), and the live
  reduced-motion helpers (`prefersReducedMotion`, `motionDuration`).
- **Generated CSS:** [`src/styles/tokens.ts`](../src/styles/tokens.ts) derives
  every `--dur-*` and `--ease-*` custom property from `MOTION`, and
  `npm run tokens` writes [`src/styles/tokens.css`](../src/styles/tokens.css).
- **React hook:** `useReducedMotion` in
  [`src/engine/useMediaQuery.ts`](../src/engine/useMediaQuery.ts) subscribes to
  `(prefers-reduced-motion: reduce)` so components react immediately if the
  system setting changes while a session is open.
- **Enforcement:** [`src/styles/motion.test.ts`](../src/styles/motion.test.ts)
  checks that `tokens.css` matches `MOTION`, verifies the curve math, and audits
  every stylesheet in `src/` so raw millisecond/second literals, raw easing
  keywords, `infinite` animations, and unguarded `@keyframes` entrances fail CI.

## Durations and easings

| Token / export                              | Value                            | Use                                                                                                   |
| ------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `--dur-fast` / `MOTION.duration.fast`       | `120ms`                          | Hover/focus state shifts, tooltip fades, gauge fills, floating popovers and map tool cards            |
| `--dur-base` / `MOTION.duration.base`       | `260ms`                          | Dossier beat/card/tour/vignette entrances, lightbox open, bottom-sheet detents, photo tone, spotlight |
| `--dur-stagger` / `MOTION.duration.stagger` | `70ms`                           | Per-line stagger on the opening sequence display headline                                             |
| `--dur-pulse` / `MOTION.duration.pulse`     | `700ms`                          | One cycle of the map highlight ring pulse (`MOTION.pulseCount = 2` cycles, then holds still)          |
| `--dur-camera` / `MOTION.duration.camera`   | `1400ms`                         | Map camera flight (`flyTo` / `fitRegion`) on chapter step, battle zoom-in, tour step, opening         |
| `--dur-camera-narrated` / `cameraNarrated`  | `2400ms`                         | Slower map flight during voice narration choreography (`mapCues`), while the narrator is speaking     |
| `--ease-out` / `easeOut(t)`                 | `cubic-bezier(0.2, 0.7, 0.2, 1)` | Brisk start, unhurried settle, zero overshoot — UI transitions, entrances, highlight pulse            |
| `--ease-in-out` / `easeInOut(t)`            | `cubic-bezier(0.42, 0, 0.58, 1)` | Symmetrical ease-in-out, zero velocity at both ends — map camera flights and spotlight crossfades     |
| `MOTION.cameraCurve`                        | `1.3`                            | MapLibre `flyTo` / `fitBounds` zoom-arc factor (flatter than default `1.42`, avoiding orbital swoops) |

## When motion is allowed — and when it is not

**Allowed:**

1. **Clock-driven history on the map** — tokens advancing along routes and
   trails revealing behind them while the reader plays or scrubs the timeline.
2. **Deliberate spatial shifts** — camera flights when the reader steps to a
   chapter (with "Follow the story" on), enters or leaves a battle zoom-in,
   follows a guided tour, or listens to a narrated beat with `mapCues`.
3. **Attention and focus cues** — per-feature spotlight crossfades, a finite
   two-pulse brass beacon when hovering or opening a map entity, and photograph
   tone-to-colour reveals on hover/focus.
4. **Surface and control transitions** — short, bounded (`4px`) entrances for
   beats, cards, popovers, and dialogs; bottom-sheet detent height changes; and
   crisp `120ms` feedback on interactive controls.

**Forbidden:**

1. **Endless decorative motion** — no `infinite` CSS animations, no ambient
   pulsing beacons, no idle camera drift, no parallax. Every non-clock
   animation finishes and holds still.
2. **Unrequested camera hijacking** — playing the clock, dragging the timeline
   scrubber, hovering a link, or opening a card never moves the camera
   ([ADR 0006](decisions/0006-information-architecture.md)). Panning or zooming
   by hand immediately disables "Follow the story" and yields narration
   choreography until the reader asks to resume.
3. **Delayed interactivity** — no control is gated behind an entrance animation.
   In the opening sequence, only the headline lines stagger in; the lede, claim
   link, Skip button, and primary actions are interactive on frame 0.
4. **Overshoot and bounce** — every curve is monotonic on `[0, 1]` with zero
   spring bounce.
5. **Animated layout chrome or focus rings** — shell grid tracks, theme swaps,
   scroll-to-top resets (`scrollTop = 0`), and `:focus-visible` outlines change
   instantaneously so keyboard tracking never lags.

## The five motion domains

### 1. Token movement

Formation and commander tokens move strictly with the simulation clock
([`src/engine/layers/movement.ts`](../src/engine/layers/movement.ts),
[`src/engine/clock.ts`](../src/engine/clock.ts)):

- **Linear between waypoints (`positionAt`):** positions interpolate linearly in
  time between dated waypoints rather than easing into and out of each point.
  Velocity on the map is historical evidence — a forced march, a pause, and a
  rail transfer read as different speeds only when the renderer does not invent
  acceleration at intermediate points.
- **Lifecycle visibility:** formations appear before their first waypoint only
  once `concentration.asOf` is reached (`existsAt`, rendered translucent until
  moving), hold at their final waypoint after arrival, vanish on `dissolved`
  (`dissolvedBy`), and appear only while under way (`phase === 'moving'`) on
  rail, sea, or air transfers (`isTransfer`).
- **Spotlight and highlight:** non-focused map features crossfade to
  `RECEDED_OPACITY` (`0.35`) per feature over `--dur-base` (`260ms`) with
  `easeInOut` via [`src/engine/layers/spotlight-fade.ts`](../src/engine/layers/spotlight-fade.ts),
  clamping each frame step to `50ms` so a heavy beat redraw never consumes the
  fade unseen. A highlighted entity rises inside a brass ring that pulses twice
  (`MOTION.duration.pulse` × `MOTION.pulseCount`, eased with `easeOut`) and then
  holds still.

### 2. Path reveal

Routes draw in two layers in
[`src/engine/layers/movement-layers.ts`](../src/engine/layers/movement-layers.ts):

- **Full route ghost (`movement-ghost`):** faint preview of the whole route at
  under half the formation's head width, dashed by movement mode (solid march,
  short-dash motor, long-dash rail/sea/air).
- **Travelled trail (`movement-trail` + `movement-arrows`):** cut cleanly at the
  clock by `travelledPath()`, interpolating the tip directly under the moving
  token so the trail never lags by a leg. The trail tapers in eight steps from
  40% width at the tail to the echelon-weighted head width (`forceWidth`),
  capped by a rotated arrowhead (`headingOf`) kept clear of the token, any
  approximate-position halo, and any highlight ring.

Scrubbing backward retracts the trail identically; there is no independent
stroke-draw animation detached from the clock.

### 3. Camera easing

All programmatic camera moves pass through `MapHandle.flyTo` and
`MapHandle.fitRegion` in [`src/engine/map/MapView.tsx`](../src/engine/map/MapView.tsx):

- **Standard moves** (chapter step, battle zoom-in/out, tour step, opening
  premise): `MOTION.duration.camera` (`1400ms`), `curve: MOTION.cameraCurve`
  (`1.3`), and `easing: easeInOut`.
- **Narration choreography** ([`src/engine/map/choreography.ts`](../src/engine/map/choreography.ts)):
  `MOTION.duration.cameraNarrated` (`2400ms`), slower so the map stays calm
  while the voice continues.
- **Explicit instant cut:** passing `duration: 0` calls `map.jumpTo` or
  `map.fitBounds(..., { duration: 0 })`.

### 4. Panel transitions

All surface entrances share `@keyframes panel-enter` in
[`src/styles/global.css`](../src/styles/global.css): `opacity: 0` and
`transform: translateY(4px)` settling cleanly to rest with `--ease-out`. Every
`@keyframes` entrance is **opt-in** inside
`@media (prefers-reduced-motion: no-preference)`:

- **Primary surfaces (`--dur-base`, `260ms`):** dossier beat change
  (`.dossier[data-entering] .dossier__beat`, driven by `Dossier.tsx`), dossier
  cards (`.card`), guided tour panel (`.tour`), first-person vignettes
  (`.vignette`), and full-size photograph dialogs (`.lightbox[open]`).
- **Floating popovers and map cards (`--dur-fast`, `120ms`):** chapter index
  (`.chapter-index__panel`), expanded instruments panel
  (`.instruments__detail`), timeline marker cluster popover
  (`.timeline__cluster-popover`), score provenance popover (`.score__panel`),
  map tool cards (`.map-card`), and map keyboard roster (`.map-objects__panel`).
- **Phone bottom sheet (`--dur-base`, `260ms`):** `.sheet` transitions `height`
  between `peek`, `half`, and `full` detents with `--ease-out`.
- **Opening sequence (`--dur-base` + `--dur-stagger`):** `.opening__line` uses
  `@keyframes opening-line` (`6px` rise + fade) staggered by `70ms` per line so
  all four lines settle in under half a second.
- **Controls and photographs:** hover/focus states transition over `--dur-fast`
  (`120ms`); photograph tone-to-colour reveals transition `filter` over
  `--dur-base` (`260ms`) only inside `@media (hover: hover) and (pointer: fine)`
  ([ADR 0012](decisions/0012-photographs.md)).

### 5. Reduced motion (`prefers-reduced-motion`)

Reduced motion is enforced in two layers so nothing slips through CSS or WebGL:

1. **CSS layer:**
   - Every `@keyframes` entrance lives inside
     `@media (prefers-reduced-motion: no-preference)`, so under `reduce` the
     animation never registers or flashes.
   - Hover scale lift on portrait chips (`transform: scale(1.08)`) is likewise
     opt-in under `no-preference`, keeping the brass focus/hover ring without
     scaling; portrait name labels remove their vertical offset under `reduce`;
     and the opening overlay drops `backdrop-filter: blur(3px)`.
   - One global safety net in [`src/styles/global.css`](../src/styles/global.css)
     forces `animation-duration: 0.001ms`, `animation-delay: 0ms`,
     `animation-iteration-count: 1`, `transition-duration: 0.001ms`,
     `transition-delay: 0ms`, and `scroll-behavior: auto` across every page
     entry (`index.html`, `atlas.html`, `gallery.html`). Components do not
     duplicate duration resets; per-component `@media (prefers-reduced-motion:
reduce)` blocks exist only for non-duration effects.
2. **JavaScript and WebGL layer:**
   - `MapView` checks `motionDuration(...)` at call time: `flyTo` calls
     `map.jumpTo`, `fitRegion` passes `duration: 0`, and the spotlight fade
     applies in `0ms`.
   - `MapSurface` skips the highlight ring pulse (`useReducedMotion()`), showing
     the static brass ring immediately.
   - `MapSection` stamps `duration: 0` on opening and tour camera targets.
   - `Dossier` skips the `data-entering` state and its `setTimeout` on beat
     changes.
   - Reader-driven timeline playback and scrubbing remain available on demand:
     the reader explicitly triggers Play or drags the scrubber, and scrubbing
     places tokens directly at the chosen instant with no inertia.
