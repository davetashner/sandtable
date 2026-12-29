# src/features

What the campaign app does, a directory per feature. `src/App.tsx` is the frame
that mounts them; `src/ui/` holds the presentational components they render, and
knows nothing about the loaded pack; `src/engine/` holds the era-agnostic logic.
This is the layer that joins the three: a feature reads `seed` / `packIndex`,
the clock and the URL, and hands a component its props.

- `view/` — the URL's slots joined to the pack: `useBranch`, `useFocus`,
  `useCard`, and `useLabeller` for naming and opening an entity by id.
- `map/` — the map section, the key over it and the commanders switch.
- `dossier/` — the panel, its card for whatever family is open and the way back
  through linked ones, the chips, the cast, and stepping from beat to beat. The
  card views are fetched when idle (`dossier-card-loader.ts`), not at boot.
- `timeline/` — the strip, its gauges, and the "Meanwhile" science layer.
- `highlight/` — what the map rings: the entity pointed at in the dossier, else
  the open card. Anything that names an entity carries `data-entity`, and one
  `EntityScope` round the dossier listens for all of them.
- `framing/` — where the map goes when the reader steps to a beat or a chapter,
  and the switch that turns it off. A pan or zoom by hand turns it off too.
- `tour/` — the guided tour: `tour-state.ts` is the reducer, `tour-rules.ts` the
  rules, `TourRunner.tsx` the leaf that runs them. It narrates in the dossier's
  place (`dossier/TourStage.tsx`).
- `narration/` — a beat or tour step read aloud, where there is a recording.
  `src/engine/narration-context.ts` tells the score to duck and the tour to wait,
  and tells the map how far in the voice is (`src/engine/map/choreography.ts`).
- `opening/`, `focus/`, `decisions/`, `score/` — the premise on a cold arrival,
  zoom-ins, the pause at a decision point, the background score.

**Do not read `now` in anything with children.** While the clock plays it
changes every animation frame, and the component that subscribes re-renders with
everything under it. Select the slice you draw (`useClockSelector`), read
`clock.get().now` inside a handler, or put the subscription in a leaf that
renders nothing, as `TourRunner` and `DecisionPauser` do.
`src/App.renders.test.tsx` counts the renders.
