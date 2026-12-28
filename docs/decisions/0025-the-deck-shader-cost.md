# 0025 — The four-second freeze is deck.gl compiling, and moving it does not help

- **Status:** accepted
- **Date:** 2026-08-29
- **Bead:** `sand-pmz.39` (measured under `sand-pmz.36`)

## Context

A reader on a phone waits about twelve and a half seconds for a map they can
touch. `sand-pmz.36` took that apart into two costs of similar size: a download
chain that does not start fetching the 400 kB map chunk until React has
rendered, and one main-thread task of roughly four and a half seconds during
which the page answers nothing — no scroll, no tap, no frame.

`sand-pmz.23` attributed that task to "MapLibre's and deck.gl's shader programs
compiling" and left the split between the two unmeasured. `sand-pmz.39` proposed
the obvious remedy: take deck.gl off the path to a first map, so MapLibre draws
the basemap, the borders, the front line and the place labels while the deck
stack is still arriving.

This record exists because that remedy was implemented, measured, and **does not
work** — and the reason it does not work is worth writing down, because it will
occur to the next person too.

## What was measured

Harness throughout: local `vite preview` (which proxies `/assets` to
production) under 4× CPU throttling and 1.6 Mbps/150 ms, 390×844, campaign view
of the 1914 pack. It reproduces the live deployment within about 10%.

**First: the split, by attaching the overlay and then not attaching it at all.**

|                  | blocked total | worst single task |
| ---------------- | ------------- | ----------------- |
| overlay attached | 7402 ms       | **4364 ms**       |
| overlay detached | 1861 ms       | **620 ms**        |

deck.gl is not a share of the shader cost. It is nearly all of it. MapLibre
alone compiles in 620 ms. The app builds **five** distinct deck layer types
across fifteen instantiations — `ScatterplotLayer` (6), `TextLayer` (4),
`IconLayer` (3), `TripsLayer` (1) and `PathLayer` (1) — and it is the distinct
types that each bring their own programs, not the instances.

**Then: deferring the attach to an idle callback with a 400 ms floor.**

|          | map-ready | overlay-ready | freeze starts | worst task |
| -------- | --------- | ------------- | ------------- | ---------- |
| before   | 8177 ms   | —             | 8840 ms       | 4364 ms    |
| deferred | 8127 ms   | 8483 ms       | 9022 ms       | 4341 ms    |

The freeze moved **182 ms later** on a 4.3 s task. That is noise.

## Why it does not work

The premise was that the freeze sat between the reader and the map. It does
not, and never did: `map-ready` was already at 8177 ms and the task already
started at 8840 ms. **The map had always painted before deck compiled.** Deck's
programs are built on the overlay's first render, which is necessarily after
the map's first paint whether the overlay is attached in the same effect or an
idle callback later.

So the deferral moves the compile from just-after-first-paint to
slightly-more-just-after-first-paint, and the reader's experience — a map, then
four and a half seconds of nothing — is unchanged.

**Deferring further would make it worse, not better.** A 4.3 s freeze during
page load is a slow load. The same freeze moved past the point where the map
looks usable lands while somebody is panning, which is a broken app rather than
a slow one. There is no delay that turns this cost into a good experience; the
cost has to get smaller.

## Decision

**Do not defer the overlay.** The attach stays where it is, in the effect that
constructs the map. The implementation was written, measured and reverted; this
record is what survives it, so the next person does not spend the afternoon
again.

**`sandtable:map-ready` keeps its current meaning** — MapLibre's style is live
and the deck overlay can project. There was going to be a second mark,
`sandtable:overlay-ready`, to name the newly-separated moment. With no
separation there is no second moment, and an extra mark whose value is always
within noise of another one is a number that invites false conclusions.

## Where the cost can actually go

Two levers, neither taken here, both now grounded rather than guessed:

**Compile less.** Five layer types is five program sets. `TripsLayer` is a
`PathLayer` subclass with its own shaders and is used once; `TextLayer` is a
composite that pulls in more than it looks like. An audit of what each type
earns is the most direct route to a smaller number, and it is content-visible
work rather than plumbing.

**Overlap the compile with the wait.** The waterfall has a structural oddity
worth naming: the main thread is essentially idle from about 4.2 s to 8.1 s,
waiting on the network, and deck's code does not arrive until 7.8 s. The window
with free CPU is exactly the window without the code. Getting the chunk in
earlier would create the chance to warm the programs during the wait — but
`sand-pmz.36` measured that a `modulepreload` buys map latency by spending
content latency (era JSON 3661 → 5200 ms), so the two halves have to be taken
together or not at all. That is a real experiment and nobody has run it.

## Consequences

- No code changes. `src/engine/map/MapView.tsx` is untouched.
- `sand-pmz.39` is closed by this record rather than by an implementation, and
  the two levers above are filed as their own work.
- The measurements in `sand-pmz.36` and here are the standing account of the
  boot path. Anyone proposing to move the map cost around should reproduce the
  harness first — the numbers here were all produced with it, and the one
  conclusion that mattered was the opposite of the one that looked obvious.

## Amendment — 2026-08-29: the first lever, taken (`sand-pmz.40`)

The per-type audit this record asked for was run the same day, one build with
a `?dropDeck=` filter and seven probes. No single type dominates — removing any
one saves roughly 0.9 s of a 4342 ms task, except `IconLayer` at 335 ms — so
"find the expensive layer" is dead as a strategy, which is worth knowing.

`TripsLayer` was the exception worth taking, not because it was the most
expensive but because it was **free to remove**: it ran with `fadeTrail: false`
and an unbounded `trailLength`, so every property distinguishing it from a path
was switched off. It is now a `PathLayer` over a path sliced at the clock.

|        | worst task                |
| ------ | ------------------------- |
| before | 4342 ms                   |
| after  | 3412 / 3394 ms (two runs) |

The frame-rate cost that swap looked certain to have does not exist: 16.5 fps
playing before, 18.3 after, frames over 50 ms falling from 99 to 80. Uploading
a short sliced path is cheaper than deriving the same trail from timestamps in
the shader every frame.

The consequence nobody was aiming at is the larger one. `@deck.gl/geo-layers`
was in the tree for that one symbol, and it carried the `@luma.gl/gltf` →
`@loaders.gl/textures` → `texture-compressor` → `image-size` chain that
`docs/dependency-advisories.md` had accepted as unfixable. Removing the layer
removed the package: **`npm audit --omit=dev` goes from eight high-severity
production advisories to none**, and the permanent Dependabot push warning is
gone. That document had already named this exact escape as "cheapest we
control"; it was taken for performance reasons and collected the advisories on
the way past.

## Amendment — 2026-12-28: deck.gl is gone (`sand-vys.12`)

"Compile less" had an end point this record did not name: compile none of it.
No pack draws more than a few hundred features, which is well inside what
MapLibre's own GeoJSON sources and layers are for, so every deck layer is now a
native one (`src/engine/layers/pack-layers.ts`) and `@deck.gl/*` has left the
tree, with luma.gl, math.gl and loaders.gl behind it.

Measured before and after on one machine and one Chromium, medians of three,
local `vite preview` with the assets bucket stubbed, 1914 campaign view.
"Phone" is 390×844 at 4× CPU and 1.6 Mbps/150 ms.

|                            | before   | after    |
| -------------------------- | -------- | -------- |
| phone, worst single task   | 15556 ms | 1259 ms  |
| phone, blocked total       | 16702 ms | 3908 ms  |
| desktop, worst single task | 15637 ms | 1686 ms  |
| desktop, blocked total     | 16321 ms | 3337 ms  |
| `code`, gzip               | 839.3 kB | 653.7 kB |

That browser compiles shaders in software, which is why the "before" is several
times the 3.4 s the last amendment recorded: read the ratio, not the seconds.
The whole campaign map now links eight programs.

Three things hold that number down, and are easy to undo by accident:

- **One paint per layer type.** MapLibre builds a program per shape of paint.
  Colour, radius and width are feature properties read by an expression, so all
  the circle layers share a program. A test counts the distinct paints.
- **`setData` only when something changed.** Every tick and every camera move
  rebuilds the layers; `syncPackLayers` compares before it sends.
- **Our own label placement stays.** MapLibre's collision index holds symbols
  only, so it cannot keep a label off a token, nor rank an army over a town
  across sources. `placeLabels` still chooses the slot, and the pack's labels
  are entered in the index so the basemap's give way to them.

Two workarounds went too: the getter that put MapLibre 6's private camera back
on `map.transform` for `@deck.gl/mapbox`, and waiting for `idle` before drawing
the front line, which a playing clock would now hold off for ever. Everything
mounts on `style.load`.

One was added. A style has one glyph server, ours has no IBM Plex, and the
pack's labels are set in it; `src/engine/map/glyphs.ts` draws those ranges from
the web font through MapLibre's `transformRequest` and `addProtocol`.
