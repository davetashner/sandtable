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
  through linked ones, the chips, the cast, and stepping from beat to beat.
- `timeline/` — the strip, its gauges, and the "Meanwhile" science layer.
- `tour/` — the guided tour: `tour-state.ts` is the reducer, `tour-rules.ts` the
  rules, `TourRunner.tsx` the leaf that runs them.
- `opening/`, `focus/`, `decisions/`, `score/` — the premise on a cold arrival,
  zoom-ins, the pause at a decision point, the background score.

**Do not read `now` in anything with children.** While the clock plays it
changes every animation frame, and the component that subscribes re-renders with
everything under it. Select the slice you draw (`useClockSelector`), read
`clock.get().now` inside a handler, or put the subscription in a leaf that
renders nothing, as `TourRunner` and `DecisionPauser` do.
`src/App.renders.test.tsx` counts the renders.
