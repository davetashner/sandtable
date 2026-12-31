# Basemap archives

One PMTiles archive per region a pack may be drawn on, named in `pack.json`:

```json
{ "tiles": "central-pacific-z10" }
```

A pack names an **archive**, never a URL. `src/engine/map/tiles.ts` resolves the
name to `/assets/tiles/<name>.pmtiles`, which is where the assets bucket serves
it from (ADR 0002/0004) and where `scripts/tiles-extract.sh` puts it. That path
has already changed once; content that carried it would have carried the old one
forever.

**Nothing lives in this directory but the record.** The archives themselves are
hundreds of megabytes of OpenStreetMap data and are never tracked in git — they
are extracted from the Protomaps daily planet build and uploaded straight to the
bucket. `manifest.json` is what this repository knows about them: bbox, maximum
zoom, whether it has been uploaded, and what it serves.

## Adding one

1. Decide the bbox and the maximum zoom, and write both into
   `docs/decisions/0002-geography.md` with the packs they serve.
2. Add an entry here with `"status": "planned"`.
3. Add the name to `TILE_ARCHIVES` in `src/packs/schema/tiles.ts` and run
   `npm run schema`. The list is closed on purpose: an archive that is not on it
   is a typo, and the schema says so in the editor, in the validator and again in
   the browser. `src/engine/map/tiles.test.ts` fails if this file and that list
   disagree.
4. Run `scripts/tiles-extract.sh <name> <bbox> <maxzoom>` (needs the `pmtiles`
   CLI and the `sandtable-deployer` profile), then set `"status": "uploaded"` and
   record the size.

## Two scales

The Pacific packs need both, and they are not the same map at different zooms —
one is nearly all water and the other is nearly all beach:

- **theatre** (`z≤6`/`z≤10`) — the campaign: an ocean crossing, a front, a
  continent. Named by the pack.
- **assault** (`z≤13`/`z≤14`) — one island, a few tens of kilometres on a side.
  Named by the battle: `battles.json` carries its own `tiles`, because Betio at
  z14 is not inside `central-pacific-z10`.

`maxzoom` is a floor, not a ceiling on what a reader sees: MapLibre overzooms
past it, so z14 on Betio is crisp to about 1:15 000 and stretched below that.

## Before they are uploaded

The theatre-scale entries are `uploaded`; what is left `planned` is assault
scale, one archive per battle, run when that battle’s pack is authored
(`sand-lry.17`). Naming a planned one is still correct:
the request 404s, and the map says so — a line over the terrain reading that the
basemap for this campaign is not on the table, with the borders, places and
movement drawn without it. That is the intended degradation, and it is why a
pack should name the archive it wants rather than settle for the one that
happens to be in the bucket.

## Terrain (DEM) archives

A pack (`pack.json`) or battle zoom-in (`battles.json`) may also declare an
optional self-hosted elevation archive for shaded relief (`hillshade`) and
MapLibre 3D terrain (`sand-4ft.7`):

```json
{ "terrainTiles": "oahu-dem-z12" }
```

Like `tiles`, `terrainTiles` names an archive from a closed list
(`TERRAIN_TILE_ARCHIVES` in `src/packs/schema/tiles.ts`), mirrored by
`terrain-manifest.json` and resolved by `src/engine/map/tiles.ts` to
`/assets/tiles/<name>.pmtiles`. Unlike `tiles`, `terrainTiles` has no default
fallback — packs that omit it render a flat 2D map with zero DEM requests, and
archives not marked `"uploaded"` in `terrain-manifest.json` are gated before
any HTTP request is made so browsers never emit 404/403 console errors. After
running `npm run terrain -- <name> --upload`, flip that entry's `"status"` from
`"planned"` to `"uploaded"` in `terrain-manifest.json` to enable runtime
probing and mounting.

### Building and uploading a terrain archive

`scripts/fetch-terrain.ts` (`npm run terrain`) downloads open-data Terrarium
RGB elevation tiles (AWS Open Data Terrain Tiles — a composite of SRTM,
GMTED2010, USGS 3DEP, EU-DEM, ETOPO1 and others — or a local tile directory / custom template), deduplicates
identical tiles (such as flat ocean tiles), packs a valid PMTiles v3 raster
archive, and optionally uploads it to `s3://sandtable-assets-205074708100/tiles/`:

```bash
npm run terrain -- --list                      # show manifest entries and tile counts
npm run terrain -- oahu-dem-z12 --dry-run      # preview zoom grid without downloading
npm run terrain -- oahu-dem-z12                # build in a private temp dir (pass --out for a fixed path)
npm run terrain -- oahu-dem-z12 --upload       # build and upload with sandtable-deployer
npm run terrain -- --check                     # verify terrain-manifest.json matches schema
```

`--upload` replaces a live object in a prefix the basemaps share, so it refuses
any name that is not in `TERRAIN_TILE_ARCHIVES` (every one ends in
`-dem-z<maxzoom>`; no basemap does) and any `--bbox`, `--minzoom` or `--maxzoom`
that differs from the manifest entry. Custom names and extents are for local
builds. To publish a new archive, add it to the manifest and the schema list
first.

The `attribution` in `terrain-manifest.json` is what the map credits. It carries
the wording [the tile set's authors ask for](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
for the sources that reach the listed extents; extend it when a new extent
reaches another source, or when an archive is built from other data.

To build from local Copernicus DEM GeoTIFFs instead of AWS Terrain Tiles,
reproject the continuous elevation raster in meters first, encode it to
Terrarium RGB, and slice 256×256 PNG tiles with **XYZ** row numbering
(`--xyz`; `gdal2tiles.py` defaults to inverted TMS `y` coordinates) and
nearest-neighbor resampling (`--resampling=near`) so Terrarium `R`/`G`/`B`
carry boundaries are never blended across pixels:

```bash
# 1. Reproject continuous float elevation to Web Mercator in meter space
#    (bilinear resampling preserves smooth slopes; fill ocean/nodata with 0 m)
gdalwarp -t_srs EPSG:3857 -r bilinear -wo INIT_DEST=0 -dstnodata none \
  copernicus-dem.tif dem-3857.tif

# 2. Encode meters into Mapzen Terrarium RGB: elev = (R * 256 + G + B / 256) - 32768
rio rgbify -b -32768 -i 0.00390625 dem-3857.tif dem-terrarium.tif

# 3. Slice 256x256 XYZ PNG tiles (--xyz matches loadTileFromDir & PMTiles top-left Y=0;
#    --resampling=near preserves exact Terrarium RGB values without 256 m wrap spikes)
gdal2tiles.py --xyz --profile=mercator --tilesize=256 \
  --resampling=near --zoom=6-12 --webviewer=none \
  dem-terrarium.tif ./dem-tiles

# 4. Pack the offline XYZ directory into a self-hosted PMTiles v3 archive
npm run terrain -- oahu-dem-z12 --source-dir ./dem-tiles --out ./oahu-dem-z12.pmtiles
```

Only Terrarium encoding (`{z}/{x}/{y}.png` in Web Mercator XYZ layout) is
supported at runtime.
