/**
 * The scene list, the DOM audit, and the driver that walks one against the
 * other. Shared by the two things that look at the built app in a browser:
 *
 *   scripts/visual-review.mjs  the on-demand design review — real assets,
 *                              long settles, screenshots for a human to read
 *                              (docs/design-review.md)
 *   scripts/visual-check.mjs   the CI gate — assets stubbed, short settles,
 *                              the audit compared against a committed
 *                              baseline (ADR 0011)
 *
 * One list of scenes, one audit, two purposes: a scene added for the review
 * is a scene the gate walks the next time it runs.
 */
import { mkdirSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const T0 = '1914-08-04T06:00:00Z';
const T20 = '1914-08-24T12:00:00Z';
const T35 = '1914-09-08T12:00:00Z';

/**
 * Campaign day 0/20/35, both zoom-in kinds, the epilogue chapter with a window
 * of its own (ADR 0015), one of every card — including the bibliography, which
 * is the longest card in the app and therefore the one most likely to overflow
 * a phone, and the contested point, which is the densest structure in one —
 * the layer switches off their defaults, one campaign view of every era, and
 * the component gallery.
 *
 * Every scene is a URL and nothing else. The URL is the whole view (ADR
 * 0009), so a scene is reproduced by opening it, never by clicking into it —
 * which is what makes the walk repeatable. `layers=` carries only the
 * switches that differ from their default, so `layers-off-default` is the one
 * scene that renders the commander portraits and hides a "Meanwhile" field.
 */
export const SCENES = [
  // The campaign's opening view names its era, because `/` is the atlas now
  // (ADR 0024). The scenes below it deliberately do not: a URL with view state
  // and no `pack` is the shape of every link written before that record, and
  // walking them is how the gate keeps that path alive.
  ['opening', '?pack=1914-schlieffen-marne'],
  ['campaign-day0', `?t=${T0}`],
  ['campaign-day20', `?t=${T20}`],
  ['campaign-day35', `?t=${T35}`],
  ['battle-marne', `?t=${T35}&focus=1914:marne`],
  ['battle-liege', `?t=1914-08-06T12:00:00Z&focus=1914:liege`],
  ['chapter-origins', `?t=${T0}&focus=1914:origins`],
  ['july-crisis', `?t=1914-07-05T12:00:00Z&focus=1914:july-crisis`],
  ['chapter-epilogue', `?t=1915-11-25T00:00:00Z&focus=1914:meanwhile-epilogue`],
  ['card-person', `?t=${T20}&card=1914:cast-kluck-alexander-von`],
  ['card-tech', `?t=${T20}&card=1914:tech-heavy-siege-artillery`],
  ['card-formation', `?t=${T20}&card=1914:army-de-1`],
  ['card-document', `?t=${T20}&card=1914:document-afgg-instruction-generale-2-1914-08-25`],
  ['card-decision', `?t=1914-08-30T12:00:00Z&card=1914:decision-1914-08-30-kluck-wheel`],
  ['card-historiography', `?t=${T35}&card=1914:historiography-hentsch-authority`],
  ['card-casualty', `?t=${T35}&card=1914:casualties-marne`],
  ['card-vignette', `?t=${T35}&card=1914:vignette-taxis`],
  ['card-causal', `?t=${T20}&card=1914:link-wheel-to-marne`],
  ['card-science', `?t=${T20}&card=1914:science-manifesto-of-the-93`],
  ['card-bibliography', `?t=${T20}&card=bibliography`],
  ['card-source', `?t=${T20}&card=source:edmonds-1933`],
  ['tour-step', `?tour=1914:tour-the-campaign`],
  ['layers-off-default', `?t=${T20}&layers=-commanders,-meanwhile.physics`],
  // First Ypres, the level that ends the campaign (`sand-23b.55`). The hour is
  // the Worcesters' counter-attack at Gheluvelt — the one moment in the level
  // written in hours rather than days, so it is the one worth pinning.
  ['battle-ypres', '?t=1914-10-31T14:00:00Z&focus=1914:ypres'],
  // One scene per era (`sand-pmz.9.1`). A page load is one era (ADR 0018), and
  // until this list grew, four of the five had never been walked in either
  // theme at either width — so no gate had confirmed they render at all, and
  // the screenshot artifact a reviewer opens did not contain the Pacific.
  // That is how PR #161's antimeridian routes shipped through a green run.
  // Each is a campaign view at a date inside the pack's own `timeRange`.
  ['era-1915', '?pack=1915-attrition&t=1915-05-09T12:00:00Z'],
  ['era-1917', '?pack=1917-russian-revolution&t=1917-03-12T12:00:00Z'],
  ['era-1918', '?pack=1918-russian-civil-war&t=1920-08-16T12:00:00Z'],
  ['era-1941', '?pack=1941-pearl-harbor&t=1941-12-07T18:00:00Z'],
  // The one zoom-in outside 1914 worth a scene of its own: the Oahu level is
  // the assault scale ADR 0002 cut a dedicated z13 archive for, and it is the
  // view the antimeridian defect was next door to.
  ['battle-oahu', '?pack=1941-pearl-harbor&t=1941-12-07T18:00:00Z&focus=1941-pearl-harbor:oahu'],
  ['gallery', 'gallery.html'],
  // The home page, which is the atlas (ADR 0024). `/atlas.html` still serves
  // the same page and is what the boot failure states link to; this walks the
  // address a reader actually arrives at.
  ['atlas', ''],
];

export const VIEWPORTS = [
  ['desktop', { width: 1440, height: 900 }],
  ['phone', { width: 390, height: 844 }],
];

export const SCHEMES = ['light', 'dark'];

/** Runs in the page. Returns the defects visible in the rendered DOM. */
export const AUDIT = () => {
  const problems = [];
  const de = document.documentElement;
  if (de.scrollWidth > de.clientWidth + 1) {
    problems.push({ kind: 'page-h-overflow', detail: `${de.scrollWidth} > ${de.clientWidth}` });
  }
  const seen = new Set();
  const add = (kind, el, detail) => {
    const key = `${kind}:${el}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push({ kind, el, detail });
  };
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    // The visually-hidden idiom is a clipped 1×1 box; it is not a defect.
    if (r.width <= 2 && r.height <= 2) continue;
    const tag = el.tagName.toLowerCase();
    const cls = typeof el.className === 'string' ? el.className : '';
    const id = `${tag}.${cls.split(' ').filter(Boolean).slice(0, 2).join('.')}`;
    const clipped = (o) => o === 'hidden' || o === 'clip';
    if (clipped(cs.overflowX) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) {
      add('clipped-x', id, `${el.scrollWidth}>${el.clientWidth}`);
    }
    if (clipped(cs.overflowY) && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2) {
      add('clipped-y', id, `${el.scrollHeight}>${el.clientHeight}`);
    }
    if (r.right > window.innerWidth + 2 && r.left < window.innerWidth) {
      add('overflows-right', id, `right=${Math.round(r.right)} vw=${window.innerWidth}`);
    }
    const fs = parseFloat(cs.fontSize);
    const hasText = [...el.childNodes].some(
      (n) => n.nodeType === 3 && n.textContent.trim().length > 1,
    );
    if (hasText && fs < 11) add('tiny-text', id, `${fs}px "${el.textContent.trim().slice(0, 40)}"`);
    // `summary` is a control and was not in this list, so every details/summary
    // in the app was invisible to the floor (`sand-pmz.21`): PR #123 caught
    // `.causal__debate summary` at 25.25px only by reading the CSS, and
    // `.dossier__about summary` had the same shape and was never measured.
    if (
      ['button', 'a', 'input', 'select', 'summary'].includes(tag) &&
      (r.height < 24 || r.width < 24)
    ) {
      add(
        'small-target',
        id,
        `${Math.round(r.width)}x${Math.round(r.height)} "${el.textContent.trim().slice(0, 30)}"`,
      );
    }
  }
  // Timeline markers & cluster pills: check actual rendered bounding rectangles
  // for non-overlap and track-edge containment (sand-vys.6).
  for (const row of document.querySelectorAll('.timeline__markers')) {
    const rowRect = row.getBoundingClientRect();
    if (rowRect.width === 0 || rowRect.height === 0) continue;
    const buttons = [...row.querySelectorAll(':scope > .timeline__marker')]
      .map((el) => ({ el, rect: el.getBoundingClientRect() }))
      .filter((item) => item.rect.width > 0 && item.rect.height > 0)
      .sort((a, b) => a.rect.left - b.rect.left);
    for (let i = 0; i < buttons.length; i++) {
      const { el, rect } = buttons[i];
      if (rect.left < rowRect.left - 1 || rect.right > rowRect.right + 1) {
        add(
          'marker-overflow',
          'button.timeline__marker',
          `[${Math.round(rect.left)},${Math.round(rect.right)}] outside [${Math.round(rowRect.left)},${Math.round(rowRect.right)}]`,
        );
      }
      if (i > 0 && rect.left < buttons[i - 1].rect.right - 0.5) {
        add(
          'marker-overlap',
          'button.timeline__marker',
          `${(buttons[i - 1].rect.right - rect.left).toFixed(1)}px overlap between "${buttons[i - 1].el.textContent.trim()}" and "${el.textContent.trim()}"`,
        );
      }
    }
  }
  return problems;
};

/**
 * A 1×1 fully transparent PNG. Stands in for every archive photograph when the
 * assets bucket is stubbed: the `<img>` keeps the layout box its CSS gives it,
 * which is all the DOM audit reads, nothing crosses the network, and the
 * screenshot shows the frame the photograph would have sat in rather than a
 * coloured block over it.
 */
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAA' +
    'DUlEQVR42mNgYGBgAAAABQABeqhXUAAAAABJRU5ErkJggg==',
  'base64',
);

/**
 * A valid, empty PMTiles v3 archive: the 127-byte header, a root directory of
 * zero entries, and `{}` for metadata.
 *
 * A 404 would be simpler and is the wrong shape of lie — the pmtiles client
 * throws on it, and a gate that has to ignore an exception it caused itself
 * cannot also assert "no console errors". An archive with no tiles in it is a
 * truthful answer to every range request: the map builds its style, reports
 * ready, lays out its labels, and draws no basemap.
 */
function emptyPmtiles() {
  const h = Buffer.alloc(127);
  h.write('PMTiles', 0, 'ascii');
  h.writeUInt8(3, 7); // spec version
  const u64 = (v, at) => h.writeBigUInt64LE(BigInt(v), at);
  u64(127, 8); // root directory offset / length
  u64(1, 16);
  u64(128, 24); // metadata offset / length
  u64(2, 32);
  u64(130, 40); // leaf directories, tile data: empty, at the end
  u64(0, 48);
  u64(130, 56);
  u64(0, 64);
  u64(0, 72); // addressed tiles, tile entries, tile contents
  u64(0, 80);
  u64(0, 88);
  h.writeUInt8(1, 96); // clustered
  h.writeUInt8(1, 97); // internal compression: none
  h.writeUInt8(1, 98); // tile compression: none
  h.writeUInt8(1, 99); // tile type: MVT
  h.writeUInt8(0, 100); // min zoom / max zoom
  h.writeUInt8(14, 101);
  h.writeInt32LE(-1800000000, 102); // bounds, E7 — the whole world
  h.writeInt32LE(-850511287, 106);
  h.writeInt32LE(1800000000, 110);
  h.writeInt32LE(850511287, 114);
  h.writeUInt8(0, 118); // centre zoom / lon / lat
  h.writeInt32LE(0, 119);
  h.writeInt32LE(0, 123);
  return Buffer.concat([h, Buffer.from([0]), Buffer.from('{}')]);
}

const PMTILES = emptyPmtiles();

/**
 * Build a minimal, spec-valid 1-tile Terrarium RGB PNG PMTiles v3 archive
 * (`z0/0/0`, 256x256 sea-level elevation) for auditing the uploaded DEM path
 * without external network access (`sand-4ft.7`).
 */
function minimalRasterDemPmtiles() {
  const pngChunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.byteLength, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])) >>> 0, 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  };
  const width = 256;
  const height = 256;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rowBytes = 1 + width * 3;
  const raw = Buffer.alloc(height * rowBytes);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowBytes;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x++) {
      // Terrarium sea-level RGB (128, 0, 0) -> 0 m elevation
      raw[rowStart + 1 + x * 3] = 128;
    }
  }
  const png = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);

  const varint = (n) => {
    const out = [];
    let v = n;
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80);
      v = Math.floor(v / 0x80);
    }
    out.push(v);
    return out;
  };
  // Single entry: tileId=0 (z=0,x=0,y=0), runLength=1, length=png.byteLength, offset=0 (+1 encoded)
  const rootDir = Buffer.from([1, 0, 1, ...varint(png.byteLength), 1]);
  const meta = Buffer.from(
    JSON.stringify({
      format: 'png',
      encoding: 'terrarium',
      minzoom: '0',
      maxzoom: '0',
      bounds: '-180,-85.05112878,180,85.05112878',
    }),
    'utf8',
  );

  const h = Buffer.alloc(127);
  h.write('PMTiles', 0, 'ascii');
  h.writeUInt8(3, 7);
  const u64 = (v, at) => h.writeBigUInt64LE(BigInt(v), at);
  const rootOffset = 127;
  const metaOffset = rootOffset + rootDir.byteLength;
  const tileOffset = metaOffset + meta.byteLength;
  u64(rootOffset, 8);
  u64(rootDir.byteLength, 16);
  u64(metaOffset, 24);
  u64(meta.byteLength, 32);
  u64(tileOffset, 40); // leaf directories: empty
  u64(0, 48);
  u64(tileOffset, 56); // tile data
  u64(png.byteLength, 64);
  u64(1, 72); // addressedTilesCount
  u64(1, 80); // tileEntriesCount
  u64(1, 88); // tileContentsCount
  h.writeUInt8(1, 96); // clustered
  h.writeUInt8(1, 97); // internalCompression: none
  h.writeUInt8(1, 98); // tileCompression: none
  h.writeUInt8(2, 99); // tileType: PNG
  h.writeUInt8(0, 100); // minZoom
  h.writeUInt8(0, 101); // maxZoom
  h.writeInt32LE(-1800000000, 102);
  h.writeInt32LE(-850511287, 106);
  h.writeInt32LE(1800000000, 110);
  h.writeInt32LE(850511287, 114);
  h.writeUInt8(0, 118); // centerZoom
  h.writeInt32LE(0, 119); // centerLon
  h.writeInt32LE(0, 123); // centerLat
  return Buffer.concat([h, rootDir, meta, png]);
}

const DEM_PMTILES = minimalRasterDemPmtiles();

/** Answer a `Range:` request honestly — the pmtiles client reads by range. */
function serveRange(route, body, contentType) {
  const m = /bytes=(\d+)-(\d+)?/.exec(route.request().headers()['range'] ?? '');
  if (!m) return route.fulfill({ status: 200, contentType, body });
  const start = Number(m[1]);
  const end = Math.min(m[2] === undefined ? body.length - 1 : Number(m[2]), body.length - 1);
  if (start > end) return route.fulfill({ status: 416, contentType, body: Buffer.alloc(0) });
  return route.fulfill({
    status: 206,
    contentType,
    body: body.subarray(start, end + 1),
    headers: { 'content-range': `bytes ${start}-${end}/${body.length}`, 'accept-ranges': 'bytes' },
  });
}

/**
 * Serve `/assets/*` from inside the browser instead of the network.
 *
 * The assets bucket holds the PMTiles basemap, the historical borders and the
 * media (ADR 0004); `vite preview` proxies it to production, and PMTiles range
 * requests through that proxy can fail. Anything that depends on it is
 * therefore not reproducible — which is fine for a review a human reads, and
 * fatal for a gate.
 *
 * Webfonts (`/fonts/*`), MapLibre sprites (`/map/sprites/*`), and MapLibre
 * glyphs (`pack-glyphs://`) are all self-hosted / generated client-side by the
 * app itself (`sand-4ft.1`), so nothing external is stubbed or hidden here:
 * real production fonts and sprites are served from `dist/` on the local
 * origin, and any unexpected external request fails `watchForLeaks`.
 */
export async function stubAssets(ctx) {
  await ctx.route('**/assets/**', (route) => {
    const url = route.request().url().split('?')[0];
    if (/\.pmtiles$/i.test(url)) return serveRange(route, PMTILES, 'application/octet-stream');
    if (/\.(png|jpe?g|webp|avif|gif|svg)$/i.test(url)) {
      return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL });
    }
    if (/\.(geo)?json$/i.test(url)) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"type":"FeatureCollection","features":[]}',
      });
    }
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'stubbed' });
  });
}

function normalizeOrigin(value) {
  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
}

/**
 * Tracks whether the app's self-hosted webfonts (`/fonts/fonts.css` and
 * `/fonts/*.woff2`) actually arrived and loaded with HTTP 200 (`sand-pmz.2.7`,
 * self-hosted in `sand-4ft.1`).
 *
 * Serving the real woff2 faces from the app's own origin eliminates both
 * external font egress and the macOS/Linux fallback-font discrepancy
 * documented in `sand-pmz.2.7`; verifying that both the stylesheet and woff2
 * binaries arrive with non-empty 2xx responses guarantees typography is truly
 * audited rather than silently falling back to system fonts. Every failed
 * `/fonts/*` request (including `requestfailed` aborts) increments `bad` and,
 * when `details` is provided, records its HTTP status or `req.failure()` error
 * text and path (`sand-za6`).
 */
export function watchFontHealth(page, origin, health, opts = {}) {
  const { details = null } = opts;
  const ownOrigin = normalizeOrigin(origin);
  const fontPath = (url) => {
    try {
      const u = new URL(url);
      if (u.origin !== ownOrigin || !u.pathname.startsWith('/fonts/')) return null;
      return u.pathname;
    } catch {
      return null;
    }
  };
  const bump = (key) => health.set(key, (health.get(key) ?? 0) + 1);
  const recordFailure = (reason) => {
    if (!details) return;
    details.set(reason, (details.get(reason) ?? 0) + 1);
  };

  page.on('requestfinished', async (req) => {
    const p = fontPath(req.url());
    if (!p) return;
    try {
      const res = await req.response();
      const lenHeader = res?.headers()?.['content-length'];
      const nonEmpty = lenHeader === undefined || Number(lenHeader) > 0;
      const ok = Boolean(res && res.status() >= 200 && res.status() < 400 && nonEmpty);
      bump(ok ? 'ok' : 'bad');
      if (ok) {
        if (/\.css$/i.test(p)) bump('css');
        if (/\.woff2$/i.test(p)) bump('woff2');
      } else {
        const status = res ? `HTTP ${res.status()}` : 'no response';
        const size = lenHeader !== undefined ? `, ${lenHeader}B` : '';
        recordFailure(`requestfinished (${status}${size}) ${p}`);
      }
    } catch {
      /* unreadable after navigation is not a failure */
    }
  });
  page.on('requestfailed', (req) => {
    const p = fontPath(req.url());
    if (!p) return;
    const failure = req.failure();
    bump('bad');
    recordFailure(`requestfailed (${failure?.errorText ?? 'unknown'}) ${p}`);
  });
}

/**
 * Records every request that left the app's own origin, so zero-external-network
 * hermeticity is verified on every run rather than asserted in a document
 * (`sand-pmz.2.7`, tightened to zero external origins in `sand-4ft.1`).
 *
 * No external origin is stubbed or exempted: fonts (`/fonts/*`), sprites
 * (`/map/sprites/*`), and glyphs (`pack-glyphs://`) are all self-hosted, so
 * navigation-aborted sprite fetches stay same-origin and never enter this
 * watcher, while any external request (finished with `serverAddr()` or failed,
 * including `net::ERR_ABORTED`) counts as a leak. When `details` is provided,
 * each counted leak records its `requestfinished` status or
 * `req.failure().errorText` and URL (`sand-za6`).
 */
export function watchForLeaks(page, origin, into, opts = {}) {
  const { details = null } = opts;
  const ownOrigin = normalizeOrigin(origin);
  const foreign = (url) => {
    if (!url || url.startsWith('data:') || url.startsWith('blob:')) return null;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') return null;
      if (parsed.origin === ownOrigin) return null;
      return parsed.origin;
    } catch {
      return null;
    }
  };
  const recordLeak = (key, reason) => {
    into.set(key, (into.get(key) ?? 0) + 1);
    if (!details) return;
    let byReason = details.get(key);
    if (!byReason) {
      byReason = new Map();
      details.set(key, byReason);
    }
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
  };

  page.on('requestfinished', async (req) => {
    const key = foreign(req.url());
    if (!key) return;
    try {
      const res = await req.response();
      const addr = res ? await res.serverAddr() : null;
      if (addr) {
        const host = addr.ipAddress ? `, ${addr.ipAddress}` : '';
        recordLeak(key, `requestfinished (HTTP ${res.status()}${host}) ${req.url()}`);
      }
    } catch {
      /* a response that cannot be read is not evidence of a network hop */
    }
  });
  page.on('requestfailed', (req) => {
    const key = foreign(req.url());
    if (!key) return;
    const failure = req.failure();
    recordLeak(key, `requestfailed (${failure?.errorText ?? 'unknown'}) ${req.url()}`);
  });
}

/**
 * The one thing the stub cannot answer well: `content/shared/media/index.json`
 * and its kin are served as an empty FeatureCollection, and a request for an
 * asset this era does not have is a real 404. Both surface as a browser
 * resource message rather than an app error.
 */
const STUB_NOISE = /\/assets\/|ERR_FAILED|Failed to load resource|net::/i;

/** Open the scene, dismissing the opening sequence unless it is the subject. */
async function open(page, base, name, qs) {
  await page.goto(base + '/' + qs, { waitUntil: 'load', timeout: 30000 });
  if (name === 'opening') return;
  const skip = page.locator('.opening__skip');
  if (await skip.count())
    await skip
      .first()
      .click({ timeout: 4000 })
      .catch(() => {});
}

/**
 * Chromium throttles timers and animation frames in a page it thinks nobody
 * is looking at, and with several pages open only one is ever in front. The
 * map's resize and its label layout both hang off that clock.
 */
export const LAUNCH_ARGS = [
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
];

/**
 * Asks the app to publish what the map drew (`src/engine/map-probe.ts`,
 * `sand-pmz.9.2`). This runs before the document exists, which is the point:
 * it is a switch the harness can reach and a reader cannot, so the probe costs
 * a real page load nothing and the URL contract is left alone.
 */
const PROBE_INIT = () => {
  window.__sandtableProbe = true;
};

/** Reads what the app published, or null on a page with no map. */
export const PROBE = () => window.__sandtableMap ?? null;

/** A context with the console wired up and, optionally, `/assets/*` stubbed. */
async function newContext(
  browser,
  viewport,
  scheme,
  stub,
  base,
  leaks,
  fontHealth,
  { leakDetails = null, fontFailures = null } = {},
) {
  const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 1 });
  await ctx.addInitScript(PROBE_INIT);
  if (stub) await stubAssets(ctx);
  const page = await ctx.newPage();
  const origin = new URL(base).origin;
  if (leaks) watchForLeaks(page, origin, leaks, { details: leakDetails });
  if (fontHealth) watchFontHealth(page, origin, fontHealth, { details: fontFailures });
  const errs = [];
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 200)));
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + String(e).slice(0, 200)));
  return { ctx, page, errs };
}

function record(errs, problems, stub, probe) {
  const seen = [...new Set(errs)];
  return {
    problems,
    consoleErrs: stub ? seen.filter((e) => !STUB_NOISE.test(e)) : seen,
    ...(stub ? { stubbedErrs: seen.filter((e) => STUB_NOISE.test(e)).length } : {}),
    ...(probe ? { probe } : {}),
  };
}

/**
 * The faithful walk: one context per viewport × scheme, one navigation per
 * scene, long settles, a screenshot of each. What a human reviews.
 */
async function walkFaithful(browser, vpName, viewport, scheme, opts) {
  const { base, scenes, settleMs, shots, stub, leaks, leakDetails, fontHealth, fontFailures } =
    opts;
  const out = {};
  const { ctx, page, errs } = await newContext(
    browser,
    viewport,
    scheme,
    stub,
    base,
    leaks,
    fontHealth,
    { leakDetails, fontFailures },
  );
  for (const [name, qs] of scenes) {
    const key = `${name}__${vpName}__${scheme}`;
    errs.length = 0;
    try {
      await open(page, base, name, qs);
      // The map settles on its own schedule; the label layout runs after it.
      await page.waitForTimeout(settleMs(name));
      const problems = await page.evaluate(AUDIT);
      const probe = await page.evaluate(PROBE);
      if (shots) await page.screenshot({ path: `${shots}/${key}.png` });
      out[key] = record(errs, problems, stub, probe);
    } catch (e) {
      out[key] = { error: String(e).slice(0, 300) };
    }
  }
  await ctx.close();
  return out;
}

/**
 * Wait for the resize to have finished travelling.
 *
 * `page.setViewportSize` moves the shell immediately; MapLibre resizes its
 * canvas from a `ResizeObserver`, on a frame that — on a machine running two
 * of these at once — arrives whenever it arrives. The condition below is what
 * "arrived" means: every canvas matches its container's width and
 * `.mapview__canvas` height, and `.mapview__canvas` has no transient scroll
 * overflow. It is polled on animation frames, so it is answered by the same
 * clock the observer is on, and it is bounded: on timeout the walk audits
 * anyway, and whatever the audit then sees is reported rather than hidden.
 *
 * ADR 0011 recorded an earlier attempt at this that waited on the *container*
 * and failed, because the container had already resized and the canvas had
 * not. Waiting on the canvas is the fix.
 */
async function settleResize(page) {
  await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll('canvas')].every((c) => {
          const p = c.parentElement;
          // A window can change height alone (sand-vys.6). The canvas's own
          // parent has no height to compare; the map's container does.
          const map = c.closest('.mapview__canvas');
          if (p && Math.abs(c.clientWidth - p.clientWidth) > 1) return false;
          if (!map) return true;
          if (Math.abs(c.clientHeight - map.clientHeight) > 1) return false;
          return map.scrollWidth <= map.clientWidth + 1 && map.scrollHeight <= map.clientHeight + 1;
        }),
      undefined,
      { timeout: 15000, polling: 'raf' },
    )
    .catch(() => {});
  // And for the transitions the new width started. A card that moves between
  // the dossier and the sheet is re-mounted and fades in; measured on the way
  // through, its box is a fraction of a pixel short of the box it settles at,
  // which is enough to invent a `small-target` finding that nothing on a fresh
  // load ever reports. Endless animations — anything that pulses — are not
  // waited for, because they never end.
  await page
    .waitForFunction(
      () =>
        !document
          .getAnimations()
          .some(
            (a) => a.playState === 'running' && a.effect?.getTiming?.().iterations !== Infinity,
          ),
      undefined,
      { timeout: 5000, polling: 'raf' },
    )
    .catch(() => {});
  // One more frame, so a layout that reacts to the canvas has had its turn.
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

/**
 * The matrix walk: one navigation per scene, every viewport and every theme
 * audited off that one load.
 *
 * Booting the app is the whole cost and it is not the audit's. Measured with
 * `--timings` (sand-pmz.2.6): the audit's own work inside the page is about
 * 3ms, and the first render of the map is a *single* main-thread task of
 * roughly five seconds — software-GL shader compilation, once per WebGL
 * context, once per load. Whatever the harness asks the page for next waits on
 * that task and is billed for it, which is how PR #119 came to read the cost
 * of the app's boot off the audit's stopwatch.
 *
 * So the lever is loads, and there are two ways to spend fewer of them.
 * The theme is a change of custom properties, nothing more: `emulateMedia`
 * recolours the page without moving a box. The viewport does move boxes, and
 * ADR 0011 gave it a fresh load for a reason — the resize lottery, a different
 * handful of `overflows-right` on `canvas.maplibregl-canvas` every run. That
 * reason is answered by `settleResize` above rather than by another load:
 * wait on the canvas, not on the container. Both halvings were verified cell
 * by cell against a fresh-load walk of the same tree.
 *
 * **The narrowest viewport gets the load**, and the wider ones are reached by
 * resizing up. Not arbitrary: the phone layout is the one with a component
 * that exists only at phone width — the bottom sheet — and a sheet reached by
 * resize is a sheet that has already had a settled desktop layout to grow out
 * of, which is not the sheet a reader gets. Verified: with the load at
 * desktop, `card-source__phone` stopped reporting the `clipped-y section.sheet`
 * that a fresh phone load reports; with the load at phone, every cell matches
 * a fresh-load walk.
 *
 * One thing does widen: the console is cleared per load rather than per cell,
 * so an error raised at one width is attributed to every cell off that load.
 * It over-reports and never hides — any console error still fails the gate,
 * and it names one more cell than it strictly should while doing it.
 */
async function walkMatrix(browser, scenes, unordered, opts) {
  const {
    base,
    schemes,
    settleMs,
    shots,
    stub,
    timings,
    leaks,
    leakDetails,
    fontHealth,
    fontFailures,
  } = opts;
  const out = {};
  const viewports = [...unordered].sort((a, b) => a[1].width - b[1].width);
  const [[, firstViewport]] = viewports;
  const { ctx, page, errs } = await newContext(
    browser,
    firstViewport,
    schemes[0],
    stub,
    base,
    leaks,
    fontHealth,
    { leakDetails, fontFailures },
  );
  for (const [name, qs] of scenes) {
    errs.length = 0;
    try {
      await page.emulateMedia({ colorScheme: schemes[0] });
      await page.setViewportSize(firstViewport);
      await time(timings, 'goto', () => open(page, base, name, qs));
      if (timings) timings.loads += 1;
      await time(timings, 'settle', () => page.waitForTimeout(settleMs(name)));
      for (const [vpName, viewport] of viewports) {
        if (viewport !== firstViewport) {
          await time(timings, 'resize', async () => {
            await page.setViewportSize(viewport);
            await settleResize(page);
          });
        }
        for (const scheme of schemes) {
          await time(timings, 'theme', () => page.emulateMedia({ colorScheme: scheme }));
          const key = `${name}__${vpName}__${scheme}`;
          const problems = await time(timings, 'audit', () => page.evaluate(AUDIT));
          if (timings) timings.audits += 1;
          if (timings) timings.auditInPageMs += await auditSelfTime(page);
          // Re-read per cell: the resize changes what the map drew, so a probe
          // taken once per scene would describe the wrong viewport.
          const probe = await page.evaluate(PROBE);
          if (shots)
            await time(timings, 'shot', () => page.screenshot({ path: `${shots}/${key}.png` }));
          out[key] = record(errs, problems, stub, probe);
        }
      }
    } catch (e) {
      for (const [vpName] of viewports)
        for (const scheme of schemes)
          out[`${name}__${vpName}__${scheme}`] = { error: String(e).slice(0, 300) };
    }
  }
  await ctx.close();
  return out;
}

/**
 * The sizes at which the narrated dossier has least room: each side of the
 * 700px and 1100px breakpoints, a desktop window too short for the locked
 * shell, and the shortest one that gets it.
 */
const NARRATED_VIEWPORTS = [
  ['tablet-narrow', { width: 700, height: 900 }],
  ['tablet', { width: 768, height: 1024 }],
  ['tablet-landscape', { width: 1024, height: 768 }],
  ['desktop-short', { width: 1100, height: 600 }],
  ['desktop-locked', { width: 1100, height: 700 }],
];

/**
 * Runs in the page. The dossier's rows that run past the box they are laid out
 * in. Where the page scrolls the dossier is given room for every row, so the
 * box is its own height. Where the shell is locked to 100dvh the dossier
 * scrolls instead (sand-vys.6), so there the box is what it can scroll to —
 * provided it does scroll, and no row lies over the next one.
 */
const DOSSIER_OVERRUN = () => {
  const dossier = document.querySelector('.surface--dossier .dossier');
  if (!dossier) throw new Error('no dossier on the page');
  const box = dossier.getBoundingClientRect();
  const locked = getComputedStyle(document.querySelector('.app')).overflowY === 'hidden';
  const scrolls = locked && /^(auto|scroll)$/.test(getComputedStyle(dossier).overflowY);
  const limit = scrolls ? box.top - dossier.scrollTop + dossier.scrollHeight : box.bottom;
  const rows = [...dossier.children];
  const found = rows.flatMap((el, i) => {
    const { bottom } = el.getBoundingClientRect();
    const over = Math.round(bottom - limit);
    const next = rows[i + 1]?.getBoundingClientRect();
    const onto = next ? Math.round(bottom - next.top) : 0;
    const name = `.${el.classList[0]}`;
    return [
      ...(over > 1 ? [{ kind: 'overlap', el: name, detail: `${over}px past the dossier` }] : []),
      ...(onto > 1 ? [{ kind: 'overlap', el: name, detail: `${onto}px over the row below` }] : []),
    ];
  });
  // The scroller is only an answer while it is inside the locked shell itself.
  const outside = Math.round(box.bottom - window.innerHeight);
  if (scrolls && outside > 1)
    found.push({ kind: 'overlap', el: '.dossier', detail: `${outside}px below the window` });
  return found;
};

/**
 * Runs in the page. The parts of the shell that must never lie over each other
 * (sand-vys.6): the two halves of the header, and the map and the timeline.
 * None of it is a clip or an overflow, so `AUDIT` cannot see it.
 */
const SHELL_COLLISIONS = () => {
  const pairs = [
    ['.chapter-index__toggle', '.app__header-controls'],
    ['.crumbs__trail', '.chapter-index__toggle'],
    ['.mapview', '.surface--timeline'],
    ['.surface--dossier', '.surface--timeline'],
  ];
  return pairs.flatMap(([a, b]) => {
    const [ra, rb] = [a, b].map((s) => document.querySelector(s)?.getBoundingClientRect());
    if (!ra || !rb) return [];
    const x = Math.round(Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left));
    const y = Math.round(Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top));
    return x > 1 && y > 1
      ? [{ kind: 'panel-overlap', el: a, detail: `${x}×${y}px over ${b}` }]
      : [];
  });
};

/**
 * The dossier with a narration player in it, at the widths between the two the
 * scenes are walked at (sand-vys.15). A scene is a URL, and no URL gives a beat
 * a recording while no pack has one, so this lends every beat the pack's first
 * cue on its way to the page. Each size is measured at rest and again with the
 * player's error message showing, which is the player at its tallest.
 */
export async function walkNarrated(
  browser,
  { base, stub, leaks, leakDetails = null, fontHealth, fontFailures = null, shots },
) {
  const out = {};
  const [, first] = NARRATED_VIEWPORTS[0];
  const { ctx, page, errs } = await newContext(
    browser,
    first,
    'light',
    stub,
    base,
    leaks,
    fontHealth,
    { leakDetails, fontFailures },
  );
  await ctx.route('**/pack/*.json', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const cue = json.shared?.audio.entries.find((e) => e.sources.length > 0)?.id;
    for (const beat of json.beats ?? []) beat.data.narration ??= cue;
    await route.fulfill({ response, json });
  });
  try {
    await open(page, base, 'narrated', `?t=${T0}`);
    // No player means nothing below measures anything, so it is a dead scene.
    await page.locator('.narration').waitFor({ timeout: 20000 });
    for (const state of ['rest', 'error']) {
      if (state === 'error') {
        // The stubbed bucket has no recording to give.
        await page.locator('.narration__button--play').click();
        await page.locator('.narration__status:not(:empty)').waitFor({ timeout: 10000 });
      }
      for (const [vpName, viewport] of NARRATED_VIEWPORTS) {
        await page.setViewportSize(viewport);
        await settleResize(page);
        const key = `narrated-${state}__${vpName}__light`;
        const problems = [
          ...(await page.evaluate(AUDIT)),
          ...(await page.evaluate(DOSSIER_OVERRUN)),
          ...(await page.evaluate(SHELL_COLLISIONS)),
        ];
        if (shots) await page.screenshot({ path: `${shots}/${key}.png` });
        out[key] = record(errs, problems, stub, await page.evaluate(PROBE));
      }
    }
  } catch (e) {
    out['narrated__tablet__light'] = { error: String(e).slice(0, 300) };
  }
  await ctx.close();
  return out;
}

/** Time one phase into the accumulator, or just run it. */
async function time(timings, phase, fn) {
  if (!timings) return fn();
  const t = Date.now();
  try {
    return await fn();
  } finally {
    timings[phase] = (timings[phase] ?? 0) + (Date.now() - t);
  }
}

/**
 * How long the audit takes *inside* the page, measured by the page's own
 * clock — the number the wall time around `page.evaluate(AUDIT)` does not
 * give you, because that wall time is mostly the queue in front of it.
 */
async function auditSelfTime(page) {
  return page
    .evaluate((src) => {
      const f = new Function('return (' + src + ')')();
      const t = performance.now();
      f();
      return performance.now() - t;
    }, AUDIT.toString())
    .catch(() => 0);
}

/** A fresh accumulator for `walk({ timings })`. */
export const newTimings = () => ({ loads: 0, audits: 0, auditInPageMs: 0 });

/**
 * Walk every scene across every viewport and scheme. `reuse` picks the matrix
 * walk over the faithful one; `concurrency` splits the work across that many
 * pages of the one browser. Pass `timings` (see `newTimings`) to have each
 * phase's wall time accumulated into it.
 */
export async function walk(browser, opts = {}) {
  const {
    base = 'http://localhost:4174',
    scenes = SCENES,
    viewports = VIEWPORTS,
    schemes = SCHEMES,
    settleMs = (name) => (name === 'opening' ? 3000 : 9000),
    shots = null,
    stub = false,
    reuse = false,
    concurrency = 1,
    timings = null,
  } = opts;
  if (shots) mkdirSync(shots, { recursive: true });
  // One map for the whole walk: origin -> how many requests left for it.
  const leaks = opts.leaks ?? null;
  const leakDetails = opts.leakDetails ?? null;
  const fontHealth = opts.fontHealth ?? null;
  const fontFailures = opts.fontFailures ?? null;
  const shared = {
    base,
    scenes,
    viewports,
    schemes,
    settleMs,
    shots,
    stub,
    timings,
    leaks,
    leakDetails,
    fontHealth,
    fontFailures,
  };

  // The matrix walk shards by scene and covers every viewport off one load;
  // the faithful walk takes a context per viewport × scheme.
  const jobs = reuse
    ? shard(scenes, concurrency).map((chunk) => () => walkMatrix(browser, chunk, viewports, shared))
    : viewports.flatMap(([vpName, viewport]) =>
        schemes.map((scheme) => () => walkFaithful(browser, vpName, viewport, scheme, shared)),
      );

  const report = {};
  for (let i = 0; i < jobs.length; i += concurrency) {
    for (const r of await Promise.all(jobs.slice(i, i + concurrency).map((j) => j())))
      Object.assign(report, r);
  }
  return report;
}

/** Deal `items` round-robin into `n` piles, dropping any that stay empty. */
function shard(items, n) {
  const piles = Array.from({ length: Math.max(1, n) }, () => []);
  items.forEach((item, i) => piles[i % piles.length].push(item));
  return piles.filter((p) => p.length);
}

/**
 * Tablet and responsive interactive layout check (`sand-vys.6`): opens the
 * chapter popover at tablet (700–1099px), desktop and phone widths and checks
 * actual rendered bounding rectangles for both the popover (including every
 * entry) and the clustered timeline markers.
 */
export const INTERACTIVE_VIEWPORTS = [
  ['phone-390', { width: 390, height: 844 }],
  ['tablet-700', { width: 700, height: 900 }],
  ['tablet-768', { width: 768, height: 1024 }],
  ['tablet-900', { width: 900, height: 900 }],
  ['tablet-1099', { width: 1099, height: 900 }],
  ['desktop-1100', { width: 1100, height: 900 }],
  ['desktop-1280', { width: 1280, height: 800 }],
  ['desktop-1440', { width: 1440, height: 900 }],
];

/**
 * The chapter popovers to open: `[scene, query, viewports]`, every viewport
 * when the last is left out. 1914 is walked at each width. The other three
 * hold the longest entries: 1917's dual-calendar dates, and the counterfactual
 * branches, whose beats carry a "Hypothetical" label beside the date.
 */
const POPOVER_TEXT_VIEWPORTS = ['phone-390', 'desktop-1100', 'desktop-1440'];
const CHAPTER_INDEX_SCENES = [
  ['chapter-index-open', `?t=${T20}`],
  [
    'chapter-index-1917',
    '?pack=1917-russian-revolution&t=1917-03-12T12:00:00Z',
    POPOVER_TEXT_VIEWPORTS,
  ],
  [
    'chapter-index-counterfactual-1914',
    '?branch=1914:schlieffen-success&t=1914-08-25T12:00:00Z',
    POPOVER_TEXT_VIEWPORTS,
  ],
  [
    'chapter-index-counterfactual-1941',
    '?pack=1941-pearl-harbor&branch=1941-pearl-harbor:third-wave&t=1941-12-07T18:00:00Z',
    POPOVER_TEXT_VIEWPORTS,
  ],
];

export async function auditInteractiveStates(browser, opts = {}) {
  const {
    base = 'http://localhost:4174',
    stub = false,
    leaks = null,
    leakDetails = null,
    fontHealth = null,
    fontFailures = null,
    settleMs = 1200,
    shots = null,
    viewports = INTERACTIVE_VIEWPORTS,
  } = opts;
  const out = {};
  const [[, firstViewport]] = viewports;
  const { ctx, page, errs } = await newContext(
    browser,
    firstViewport,
    'light',
    stub,
    base,
    leaks,
    fontHealth,
    { leakDetails, fontFailures },
  );
  try {
    for (const [scene, qs, only] of CHAPTER_INDEX_SCENES) {
      const sizes = only ? viewports.filter(([name]) => only.includes(name)) : viewports;
      errs.length = 0;
      await open(page, base, scene, qs);
      await page.waitForTimeout(settleMs);
      for (const [vpName, viewport] of sizes) {
        const key = `${scene}__${vpName}__light`;
        errs.length = 0;
        try {
          await page.setViewportSize(viewport);
          await settleResize(page);
          const toggle = page.locator('.chapter-index__toggle');
          await toggle.click();
          await page.locator('.chapter-index__panel').waitFor({ state: 'visible', timeout: 5000 });
          await page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
          );
          const problems = await page.evaluate(AUDIT);
          const popoverProblems = await page.evaluate(() => {
            const outProblems = [];
            const panel = document.querySelector('.chapter-index__panel');
            if (!panel) {
              outProblems.push({
                kind: 'popover-missing',
                el: 'div.chapter-index__panel',
                detail: 'chapter index panel did not render after clicking toggle',
              });
              return outProblems;
            }
            const pr = panel.getBoundingClientRect();
            if (pr.left < -1) {
              outProblems.push({
                kind: 'overflows-left',
                el: 'div.chapter-index__panel',
                detail: `left=${Math.round(pr.left)} vw=${window.innerWidth}`,
              });
            }
            if (pr.right > window.innerWidth + 1) {
              outProblems.push({
                kind: 'overflows-right',
                el: 'div.chapter-index__panel',
                detail: `right=${Math.round(pr.right)} vw=${window.innerWidth}`,
              });
            }
            for (const entry of panel.querySelectorAll('.chapter-index__entry')) {
              const er = entry.getBoundingClientRect();
              if (er.width === 0 || er.height === 0) continue;
              if (er.left < -1) {
                outProblems.push({
                  kind: 'overflows-left',
                  el: 'button.chapter-index__entry',
                  detail: `left=${Math.round(er.left)} vw=${window.innerWidth}`,
                });
                break;
              }
              if (er.right > window.innerWidth + 1) {
                outProblems.push({
                  kind: 'overflows-right',
                  el: 'button.chapter-index__entry',
                  detail: `right=${Math.round(er.right)} vw=${window.innerWidth}`,
                });
                break;
              }
            }
            // Text may stay inside the window and still run out of its own entry,
            // over the next column. A line of text has no box of its own to
            // compare, so measure the rendered lines.
            for (const entry of panel.querySelectorAll('.chapter-index__entry')) {
              const er = entry.getBoundingClientRect();
              const text = document.createRange();
              text.selectNodeContents(entry);
              const right = Math.max(...[...text.getClientRects()].map((r) => r.right));
              if (right > er.right + 1) {
                outProblems.push({
                  kind: 'entry-overflow',
                  el: 'button.chapter-index__entry',
                  detail: `${Math.round(right - er.right)}px past "${entry.textContent.trim().slice(0, 40)}"`,
                });
                break;
              }
            }
            return outProblems;
          });
          // At phone width the dossier is a sheet over the page on purpose.
          if (viewport.width >= 700)
            popoverProblems.push(...(await page.evaluate(SHELL_COLLISIONS)));
          for (const p of popoverProblems) {
            if (!problems.some((x) => x.kind === p.kind && x.el === p.el)) problems.push(p);
          }
          const probe = await page.evaluate(PROBE);
          if (shots) await page.screenshot({ path: `${shots}/${key}.png` });
          out[key] = record(errs, problems, stub, probe);
          await toggle.click();
          await page.locator('.chapter-index__panel').waitFor({ state: 'hidden', timeout: 5000 });
        } catch (e) {
          out[key] = { error: String(e).slice(0, 300) };
        }
      }
    }

    // Desktop interactive regressions (sand-vys.6):
    // 1. Expanding the 1914 "What success required" branch disclosure must
    //    scroll internally without clipping inside the 100dvh desktop shell.
    // 2. Opening the SideKey and tabbing into / opening MapObjects must not
    //    produce overlapping panels.
    const desktopChecks = [
      ['desktop-1280x800', { width: 1280, height: 800 }],
      ['desktop-1440x900', { width: 1440, height: 900 }],
    ];

    // 1. Expanded "What success required" branch disclosure at 1280×800 and 1440×900.
    errs.length = 0;
    await open(
      page,
      base,
      'branch-disclosure-open',
      '?branch=1914:schlieffen-success&t=1914-08-25T12:00:00Z',
    );
    await page.waitForTimeout(settleMs);
    for (const [vpName, viewport] of desktopChecks) {
      const key = `branch-disclosure-open__${vpName}__light`;
      errs.length = 0;
      try {
        await page.setViewportSize(viewport);
        await settleResize(page);
        const about = page.locator('.dossier__about');
        await about.waitFor({ state: 'visible', timeout: 5000 });
        const isOpen = await about.evaluate((el) => el.hasAttribute('open'));
        if (!isOpen) await page.locator('.dossier__badge').click();
        await page.locator('.dossier__about-body').waitFor({ state: 'visible', timeout: 5000 });
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        const problems = await page.evaluate(AUDIT);
        const disclosureProblems = await page.evaluate(() => {
          const found = [];
          const app = document.querySelector('.app');
          if (app && app.scrollHeight > app.clientHeight + 2) {
            found.push({
              kind: 'shell-overflow',
              el: 'div.app',
              detail: `${app.scrollHeight}>${app.clientHeight} with expanded branch disclosure`,
            });
          }
          const aboutBody = document.querySelector('.dossier__about-body');
          if (!aboutBody) {
            found.push({
              kind: 'popover-missing',
              el: 'div.dossier__about-body',
              detail: 'expanded branch disclosure body not rendered',
            });
          } else {
            const cs = getComputedStyle(aboutBody);
            const scrollable = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
            if (!scrollable || aboutBody.scrollHeight <= aboutBody.clientHeight) {
              found.push({
                kind: 'shell-overflow',
                el: 'div.dossier__about-body',
                detail: `overflowY=${cs.overflowY} scroll=${aboutBody.scrollHeight} client=${aboutBody.clientHeight}`,
              });
            }
          }
          const dossier = document.querySelector('.dossier');
          const beat = document.querySelector('.dossier__beat');
          if (dossier && beat) {
            const cs = getComputedStyle(dossier);
            const canScroll = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
            const br = beat.getBoundingClientRect();
            if (!canScroll && dossier.scrollHeight > dossier.clientHeight + 2) {
              found.push({
                kind: 'shell-overflow',
                el: 'aside.dossier',
                detail: `dossier overflows without scrolling (${dossier.scrollHeight}>${dossier.clientHeight})`,
              });
            }
            if (br.height < 279) {
              found.push({
                kind: 'shell-overflow',
                el: 'article.dossier__beat',
                detail: `reading pane starved to ${Math.round(br.height)}px (<280px)`,
              });
            }
          }
          return found;
        });
        for (const p of disclosureProblems) {
          if (!problems.some((x) => x.kind === p.kind && x.el === p.el)) problems.push(p);
        }
        const probe = await page.evaluate(PROBE);
        if (shots) await page.screenshot({ path: `${shots}/${key}.png` });
        out[key] = record(errs, problems, stub, probe);
      } catch (e) {
        out[key] = { error: String(e).slice(0, 300) };
      }
    }

    // 2. Expanded SideKey + MapObjects keyboard roster at 1280×800 and 1440×900.
    errs.length = 0;
    await open(page, base, 'side-key-map-objects', `?t=${T20}`);
    await page.waitForTimeout(settleMs);
    for (const [vpName, viewport] of desktopChecks) {
      const key = `side-key-map-objects__${vpName}__light`;
      errs.length = 0;
      try {
        await page.setViewportSize(viewport);
        await settleResize(page);
        const sideKey = page.locator('.side-key');
        await sideKey.waitFor({ state: 'visible', timeout: 5000 });
        const keyOpen = await sideKey.evaluate((el) => el.hasAttribute('open'));
        if (!keyOpen) await page.locator('.side-key__summary').click();
        await page.locator('.side-key__body').waitFor({ state: 'visible', timeout: 5000 });
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        const enter = page.locator('.map-objects__enter');
        await enter.focus();
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        const enterOverlap = await page.evaluate(() => {
          const found = [];
          const keyEl = document.querySelector('.map-overlay--key');
          const enterEl = document.querySelector('.map-objects__enter');
          if (!keyEl || !enterEl) {
            found.push({
              kind: 'popover-missing',
              el: 'button.map-objects__enter',
              detail: 'SideKey or MapObjects entry button missing',
            });
            return found;
          }
          const kr = keyEl.getBoundingClientRect();
          const er = enterEl.getBoundingClientRect();
          if (er.top < kr.bottom - 0.5 && er.left < kr.right - 0.5 && er.right > kr.left + 0.5) {
            found.push({
              kind: 'panel-overlap',
              el: 'button.map-objects__enter',
              detail: `enter top=${Math.round(er.top)} overlaps expanded key bottom=${Math.round(kr.bottom)}`,
            });
          }
          return found;
        });
        await enter.click();
        await page.locator('.map-objects__panel').waitFor({ state: 'visible', timeout: 5000 });
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        const problems = await page.evaluate(AUDIT);
        const panelProblems = await page.evaluate(() => {
          const found = [];
          const keyEl = document.querySelector('.map-overlay--key');
          const panelEl = document.querySelector('.map-objects__panel');
          const mapEl = document.querySelector('.mapview');
          if (!keyEl || !panelEl || !mapEl) {
            found.push({
              kind: 'popover-missing',
              el: 'div.map-objects__panel',
              detail: 'expanded SideKey or MapObjects panel did not render',
            });
            return found;
          }
          const kr = keyEl.getBoundingClientRect();
          const pr = panelEl.getBoundingClientRect();
          const mr = mapEl.getBoundingClientRect();
          if (pr.top < kr.bottom - 0.5 && pr.left < kr.right - 0.5 && pr.right > kr.left + 0.5) {
            found.push({
              kind: 'panel-overlap',
              el: 'div.map-objects__panel',
              detail: `roster top=${Math.round(pr.top)} overlaps expanded key bottom=${Math.round(kr.bottom)}`,
            });
          }
          if (pr.bottom > mr.bottom + 1) {
            found.push({
              kind: 'clipped-y',
              el: 'div.map-objects__panel',
              detail: `roster bottom=${Math.round(pr.bottom)} exceeds map bottom=${Math.round(mr.bottom)}`,
            });
          }
          return found;
        });
        for (const p of [...enterOverlap, ...panelProblems]) {
          if (!problems.some((x) => x.kind === p.kind && x.el === p.el)) problems.push(p);
        }
        const probe = await page.evaluate(PROBE);
        if (shots) await page.screenshot({ path: `${shots}/${key}.png` });
        out[key] = record(errs, problems, stub, probe);
        // Close MapObjects before the next viewport pass.
        await page.keyboard.press('Escape');
        await page.locator('.map-objects__panel').waitFor({ state: 'hidden', timeout: 5000 });
      } catch (e) {
        out[key] = { error: String(e).slice(0, 300) };
      }
    }
  } finally {
    await ctx.close();
  }
  return out;
}

/**
 * Offline browser regression for native MapLibre 3D globe interactions
 * (`sand-4ft.1`). Uses the actual built app and real globe style (with assets
 * stubbed offline — zero tile/sprite egress) to verify:
 *
 *   1. Native globe style (`projection: { type: 'globe' }`, `graticule` layer,
 *      `data-projection="globe"`, non-interactive `.mapview__vignette`).
 *   2. Real WebGL hit-testing: clicks an actual rendered selectable feature on
 *      the 3D globe canvas (`queryRenderedFeatures` → real `page.mouse.click`)
 *      and verifies the matching dossier card opens.
 *   3. Real antimeridian Pacific framing: verifies both the opening Pacific
 *      campaign view and live `fitRegion([99, -12, -155, 52])` (triggered by
 *      exiting the Oahu battle zoom-in) keep the camera centered over the
 *      Pacific with Tokyo strictly left of Pearl Harbor inside the viewport.
 *   4. Perspective-horizon occlusion parity against MapLibre's live globe
 *      transform for points within the 90° near hemisphere yet beyond the
 *      visible horizon at varying camera distance and pitch.
 */
export async function auditGlobeInteractions(browser, opts = {}) {
  const {
    base = 'http://localhost:4174',
    stub = true,
    leaks = null,
    leakDetails = null,
    fontHealth = null,
    fontFailures = null,
    settleMs = 1200,
    shots = null,
  } = opts;
  const out = {};
  const viewport = { width: 1440, height: 900 };
  const { ctx, page, errs } = await newContext(
    browser,
    viewport,
    'dark',
    stub,
    base,
    leaks,
    fontHealth,
    { leakDetails, fontFailures },
  );
  // With the twins the spotlight draws receded features in (sand-4ft.3).
  const SELECTABLE = ['tally-markers', 'movement-tokens', 'commander-rings'].flatMap((id) => [
    id,
    `${id}-receded`,
  ]);
  const SELECTABLE_SOURCES = ['pack-tallies', 'pack-movement', 'pack-commanders'];
  const waitGlobeReady = () =>
    page.waitForFunction(
      () => {
        const map = window.__sandtableMapInstance;
        return Boolean(
          map &&
          map.isStyleLoaded?.() &&
          map.getProjection?.()?.type === 'globe' &&
          map.getLayer?.('graticule'),
        );
      },
      undefined,
      { timeout: 15000, polling: 'raf' },
    );

  try {
    // 1. Real native globe style + rendered feature hit-testing + initial Pacific framing
    const selectKey = 'globe-selection__desktop__dark';
    errs.length = 0;
    try {
      await open(page, base, 'globe-selection', '?pack=1941-pearl-harbor&t=1941-12-07T18:00:00Z');
      await waitGlobeReady();
      await page.waitForTimeout(settleMs);
      await page
        .waitForFunction(
          ({ layerIds, sourceIds }) => {
            const map = window.__sandtableMapInstance;
            if (!map) return false;
            const present = layerIds.filter((id) => map.getLayer(id));
            if (present.length === 0) return false;
            return sourceIds.some(
              (src) =>
                map.getSource(src) &&
                map
                  .querySourceFeatures(src)
                  .some(
                    (f) => present.includes(f.properties?.layer) && f.geometry?.type === 'Point',
                  ),
            );
          },
          { layerIds: SELECTABLE, sourceIds: SELECTABLE_SOURCES },
          { timeout: 10000, polling: 'raf' },
        )
        .catch(() => {});

      const problems = [];
      const inspect = await page.evaluate(
        ({ layerIds, sourceIds }) => {
          const map = window.__sandtableMapInstance;
          const region = document.querySelector('.mapview');
          const vignette = document.querySelector('.mapview__vignette');
          const canvas = map?.getCanvas?.();
          const rect = canvas?.getBoundingClientRect?.();
          const issues = [];

          if (region?.getAttribute('data-projection') !== 'globe') {
            issues.push({
              kind: 'globe-interaction',
              el: 'div.mapview',
              detail: `expected data-projection="globe", got "${region?.getAttribute('data-projection')}"`,
            });
          }
          if (!vignette || getComputedStyle(vignette).pointerEvents !== 'none') {
            issues.push({
              kind: 'globe-interaction',
              el: 'div.mapview__vignette',
              detail: 'war-room vignette missing or intercepts pointer events',
            });
          }
          if (!map || map.getProjection?.()?.type !== 'globe' || !map.getLayer?.('graticule')) {
            issues.push({
              kind: 'globe-interaction',
              el: 'canvas.maplibregl-canvas',
              detail: 'native globe projection or graticule layer missing from loaded style',
            });
            return { issues, target: null };
          }

          // Verify initial Pacific framing crosses the antimeridian properly.
          const center = map.getCenter();
          const tokyo = map.project([139.7, 35.7]);
          const pearl = map.project([-157.86, 21.31]);
          const inPacific = center.lng > 99 || center.lng < -155;
          const inside = (pt) =>
            pt.x >= 0 && pt.x <= rect.width && pt.y >= 0 && pt.y <= rect.height;
          if (!inPacific || !inside(tokyo) || !inside(pearl) || !(tokyo.x < pearl.x)) {
            issues.push({
              kind: 'globe-framing',
              el: 'canvas.maplibregl-canvas',
              detail: `opening Pacific globe misframed: center=(${center.lng.toFixed(1)},${center.lat.toFixed(1)}) tokyo=(${Math.round(tokyo.x)},${Math.round(tokyo.y)}) pearl=(${Math.round(pearl.x)},${Math.round(pearl.y)})`,
            });
          }

          // Locate an unobstructed rendered selectable feature via point query
          // (matching MapLibre's real pointer hit-test on the 3D globe).
          const present = layerIds.filter((id) => map.getLayer(id));
          const candidates = [];
          for (const src of sourceIds) {
            if (!map.getSource(src)) continue;
            for (const f of map.querySourceFeatures(src)) {
              if (present.includes(f.properties?.layer) && f.geometry?.type === 'Point') {
                candidates.push(f);
              }
            }
          }
          let target = null;
          for (const f of candidates) {
            const id = f.properties?.id;
            const coords = f.geometry.coordinates;
            if (!id || !coords) continue;
            const pt = map.project(coords);
            if (pt.x < 24 || pt.x > rect.width - 24 || pt.y < 24 || pt.y > rect.height - 24)
              continue;
            const clientX = rect.left + pt.x;
            const clientY = rect.top + pt.y;
            if (document.elementFromPoint(clientX, clientY) !== canvas) continue;
            const topHits = map.queryRenderedFeatures([pt.x, pt.y], { layers: present });
            if (String(topHits[0]?.properties?.id) !== String(id)) continue;
            target = { id: String(id), layer: String(f.properties.layer), clientX, clientY };
            break;
          }
          if (!target) {
            issues.push({
              kind: 'globe-interaction',
              el: 'canvas.maplibregl-canvas',
              detail: `no clickable rendered feature found across ${candidates.length} globe candidates`,
            });
          }
          return { issues, target };
        },
        { layerIds: SELECTABLE, sourceIds: SELECTABLE_SOURCES },
      );

      problems.push(...inspect.issues);

      if (inspect.target) {
        await page.mouse.click(inspect.target.clientX, inspect.target.clientY);
        const opened = await page
          .waitForFunction(
            (expectedId) => {
              const cardParam = new URLSearchParams(location.search).get('card');
              const cardEl = document.querySelector('.card');
              return cardParam === expectedId && Boolean(cardEl);
            },
            inspect.target.id,
            { timeout: 5000 },
          )
          .then(() => true)
          .catch(() => false);
        if (!opened) {
          const gotCard = await page.evaluate(() =>
            new URLSearchParams(location.search).get('card'),
          );
          problems.push({
            kind: 'globe-interaction',
            el: 'canvas.maplibregl-canvas',
            detail: `clicking rendered globe feature ${inspect.target.layer}:${inspect.target.id} did not open card (url card=${gotCard})`,
          });
        }
      }

      const probe = await page.evaluate(PROBE);
      if (shots) await page.screenshot({ path: `${shots}/${selectKey}.png` });
      out[selectKey] = record(errs, problems, stub, probe);
    } catch (e) {
      out[selectKey] = { error: String(e).slice(0, 300) };
    }

    // 2. Live antimeridian fitRegion (exiting Oahu zoom-in back to Pacific theatre)
    //    + live MapLibre perspective-horizon occlusion parity.
    const frameKey = 'globe-framing__desktop__dark';
    errs.length = 0;
    try {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(
        page,
        base,
        'globe-framing',
        '?pack=1941-pearl-harbor&t=1941-12-07T18:00:00Z&focus=1941-pearl-harbor:oahu',
      );
      await waitGlobeReady();
      await page.waitForFunction(
        () => {
          const map = window.__sandtableMapInstance;
          return Boolean(map && map.getZoom() > 6 && !map.isMoving());
        },
        undefined,
        { timeout: 10000, polling: 'raf' },
      );

      // Exit Oahu zoom-in → triggers MapSurface's handle.fitRegion([99, -12, -155, 52])
      await page.locator('.crumbs__exit').click();
      await page.waitForFunction(
        () => {
          const map = window.__sandtableMapInstance;
          return Boolean(map && map.getZoom() < 5 && !map.isMoving());
        },
        undefined,
        { timeout: 10000, polling: 'raf' },
      );
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );

      const problems = await page.evaluate(() => {
        const map = window.__sandtableMapInstance;
        const issues = [];
        if (!map) {
          issues.push({
            kind: 'globe-framing',
            el: 'canvas.maplibregl-canvas',
            detail: 'map instance missing after exiting Oahu zoom-in',
          });
          return issues;
        }
        const rect = map.getCanvas().getBoundingClientRect();
        const center = map.getCenter();
        const zoom = map.getZoom();
        const tokyo = map.project([139.7, 35.7]);
        const pearl = map.project([-157.86, 21.31]);
        const inPacific = center.lng > 99 || center.lng < -155;
        const inside = (pt) => pt.x >= 0 && pt.x <= rect.width && pt.y >= 0 && pt.y <= rect.height;
        if (!inPacific || !inside(tokyo) || !inside(pearl) || !(tokyo.x < pearl.x)) {
          issues.push({
            kind: 'globe-framing',
            el: 'canvas.maplibregl-canvas',
            detail: `post-fitRegion Pacific globe misframed: z=${zoom.toFixed(2)} center=(${center.lng.toFixed(1)},${center.lat.toFixed(1)}) tokyo=(${Math.round(tokyo.x)},${Math.round(tokyo.y)}) pearl=(${Math.round(pearl.x)},${Math.round(pearl.y)})`,
          });
        }

        // Verify the application's actual `projectOnMap` occlusion matches
        // MapLibre's live vertical-perspective transform across unpitched,
        // pitched, and rotated Pacific cameras. Fail explicitly if either
        // hook is unavailable so this parity check can never silently skip.
        const projectFn = window.__sandtableMapProject;
        const transform = map.transform ?? map._camera?.transform;
        if (typeof projectFn !== 'function') {
          issues.push({
            kind: 'globe-interaction',
            el: 'canvas.maplibregl-canvas',
            detail: 'application projection probe window.__sandtableMapProject missing',
          });
          return issues;
        }
        if (!transform || typeof transform.isLocationOccluded !== 'function') {
          issues.push({
            kind: 'globe-interaction',
            el: 'canvas.maplibregl-canvas',
            detail:
              'MapLibre live transform.isLocationOccluded unavailable for horizon parity audit',
          });
          return issues;
        }

        const cameras = [
          {
            label: 'z3-unpitched',
            cam: { center: [0, 0], zoom: 3, pitch: 0, bearing: 0 },
            points: [
              [0, 0],
              [60, 0],
              [75, 0],
              [180, 0],
            ],
            expectOccluded: [[75, 0]],
            expectVisible: [[60, 0]],
          },
          {
            label: 'z2.5-pitched-north',
            cam: { center: [0, 0], zoom: 2.5, pitch: 55, bearing: 0 },
            points: [
              [0, 0],
              [0, 60],
              [0, -60],
            ],
            expectOccluded: [[0, 60]],
            expectVisible: [[0, -60]],
          },
          {
            label: 'z2.8-pacific-pitched-rotated',
            cam: { center: [175, 25], zoom: 2.8, pitch: 45, bearing: 35 },
            points: [
              [175, 25],
              [139.7, 35.7],
              [-157.86, 21.31],
              [175, 78],
              [-5, -25],
            ],
            expectOccluded: [[-5, -25]],
            expectVisible: [
              [139.7, 35.7],
              [-157.86, 21.31],
            ],
          },
        ];

        let visibleChecked = 0;
        let occludedChecked = 0;
        for (const scenario of cameras) {
          map.jumpTo(scenario.cam);
          for (const [lng, lat] of scenario.points) {
            const liveOccluded = Boolean(transform.isLocationOccluded({ lng, lat }));
            const appProjected = projectFn([lng, lat]);
            const appOccluded = appProjected === null;
            if (liveOccluded) occludedChecked += 1;
            else visibleChecked += 1;
            if (appOccluded !== liveOccluded) {
              issues.push({
                kind: 'globe-interaction',
                el: 'canvas.maplibregl-canvas',
                detail: `${scenario.label} (${lng},${lat}): app projectOnMap occluded=${appOccluded} disagrees with live MapLibre transform occluded=${liveOccluded}`,
              });
            } else if (!liveOccluded && appProjected) {
              const raw = map.project([lng, lat]);
              const errPx = Math.hypot(appProjected[0] - raw.x, appProjected[1] - raw.y);
              if (!Number.isFinite(errPx) || errPx > 0.5) {
                issues.push({
                  kind: 'globe-interaction',
                  el: 'canvas.maplibregl-canvas',
                  detail: `${scenario.label} (${lng},${lat}): app projectOnMap=(${appProjected[0].toFixed(1)},${appProjected[1].toFixed(1)}) disagrees with map.project=(${raw.x.toFixed(1)},${raw.y.toFixed(1)})`,
                });
              }
            }
          }
          // Guard against a degenerate transform (e.g. silent Mercator fallback)
          // where both sides trivially report visible everywhere.
          for (const [lng, lat] of scenario.expectOccluded) {
            if (!transform.isLocationOccluded({ lng, lat })) {
              issues.push({
                kind: 'globe-interaction',
                el: 'canvas.maplibregl-canvas',
                detail: `${scenario.label} (${lng},${lat}): expected live globe transform to occlude point beyond perspective horizon`,
              });
            }
          }
          for (const [lng, lat] of scenario.expectVisible) {
            if (transform.isLocationOccluded({ lng, lat })) {
              issues.push({
                kind: 'globe-interaction',
                el: 'canvas.maplibregl-canvas',
                detail: `${scenario.label} (${lng},${lat}): expected live globe transform to keep point visible inside perspective horizon`,
              });
            }
          }
        }
        if (visibleChecked === 0 || occludedChecked === 0) {
          issues.push({
            kind: 'globe-interaction',
            el: 'canvas.maplibregl-canvas',
            detail: `horizon audit did not exercise both visible (${visibleChecked}) and occluded (${occludedChecked}) points`,
          });
        }
        return issues;
      });

      const probe = await page.evaluate(PROBE);
      if (shots) await page.screenshot({ path: `${shots}/${frameKey}.png` });
      out[frameKey] = record(errs, problems, stub, probe);
    } catch (e) {
      out[frameKey] = { error: String(e).slice(0, 300) };
    }
  } finally {
    await ctx.close();
  }
  return out;
}

/**
 * Browser-level regression for self-hosted DEM terrain archives (`sand-4ft.7`).
 *
 * Isolates every scenario from production `terrain-manifest.json` statuses via
 * the visual-gate-only `window.__sandtableTerrainStatusOverrides` hook (which
 * is ignored unless `window.__sandtableProbe === true`) so flipping real
 * archives from `"planned"` to `"uploaded"` after running
 * `npm run terrain -- <name> --upload` never breaks this audit.
 *
 * Covers three distinct browser paths against `1941-pearl-harbor` (pack-level
 * `central-europe-dem-z10` + battle zoom-in `oahu-dem-z12`), checking every
 * cell against the unfiltered console stream (`stub: false`):
 *
 *   1. `terrain-planned-missing`: archives pinned to `"planned"` with 404 DEM
 *      routes — verifies zero network requests hit `*-dem-*.pmtiles`, zero
 *      console errors, and silent flat 2D degradation in both battle and
 *      campaign views.
 *   2. `terrain-uploaded-stub`: archives pinned to `"uploaded"` backed by the
 *      offline empty MVT PMTiles stub (`visual:check`'s normal stub) — verifies
 *      the runtime issues the 127-byte range probe, rejects the empty MVT
 *      header cleanly, emits zero console errors, and degrades to flat 2D.
 *   3. `terrain-uploaded-active`: archives pinned to `"uploaded"` backed by a
 *      genuine minimal Terrarium PNG PMTiles v3 archive — verifies distinct
 *      hillshade + 3D DEM sources mount with zero warnings/errors, pitched
 *      battle zoom-in engages, the 3D toggle switches cleanly to 2D shaded
 *      relief, and exiting to campaign view swaps to the pack DEM archive and
 *      flattens pitch back to 0°.
 */
export async function auditTerrainDegradation(browser, opts = {}) {
  const {
    base = 'http://localhost:4174',
    stub = true,
    leaks = null,
    fontHealth = null,
    settleMs = 1200,
    shots = null,
  } = opts;
  const out = {};
  const viewport = { width: 1440, height: 900 };
  const PACK_ARCHIVE = 'central-europe-dem-z10';
  const BATTLE_ARCHIVE = 'oahu-dem-z12';
  const OAHU_QS = '?pack=1941-pearl-harbor&t=1941-12-07T18:00:00Z&focus=1941-pearl-harbor:oahu';

  const injectPackTerrain = async (ctx) => {
    const state = { injectedPack: false, injectedBattle: false };
    await ctx.route('**/pack/*.json', async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      if (json.id === '1941-pearl-harbor' && json.pack && typeof json.pack === 'object') {
        json.pack.terrainTiles = PACK_ARCHIVE;
        state.injectedPack = true;
        const battles = json.collections?.['battles.json'];
        if (Array.isArray(battles)) {
          const oahu = battles.find((b) => b?.id === '1941-pearl-harbor:oahu');
          if (oahu) {
            oahu.terrainTiles = BATTLE_ARCHIVE;
            state.injectedBattle = true;
          }
        }
      }
      await route.fulfill({ response, json });
    });
    return state;
  };

  const inspectFlat = (page, contextLabel) =>
    page.evaluate((label) => {
      const map = window.__sandtableMapInstance;
      const issues = [];
      if (!map) {
        issues.push({
          kind: 'terrain-degradation',
          el: 'canvas.maplibregl-canvas',
          detail: `${label}: map instance missing during terrain audit`,
        });
        return issues;
      }
      if (map.getSource('terrain-dem') || map.getSource('terrain-hillshade-dem')) {
        issues.push({
          kind: 'terrain-degradation',
          el: 'canvas.maplibregl-canvas',
          detail: `${label}: DEM source mounted when terrain should degrade flat`,
        });
      }
      if (map.getLayer('terrain-hillshade')) {
        issues.push({
          kind: 'terrain-degradation',
          el: 'canvas.maplibregl-canvas',
          detail: `${label}: hillshade layer mounted when terrain should degrade flat`,
        });
      }
      if (map.getTerrain?.()) {
        issues.push({
          kind: 'terrain-degradation',
          el: 'canvas.maplibregl-canvas',
          detail: `${label}: 3D terrain mesh enabled when terrain should degrade flat`,
        });
      }
      const pitch = map.getPitch?.() ?? 0;
      if (Math.abs(pitch) > 0.5) {
        issues.push({
          kind: 'terrain-degradation',
          el: 'canvas.maplibregl-canvas',
          detail: `${label}: expected unpitched 2D camera, got pitch=${pitch.toFixed(1)}°`,
        });
      }
      const region = document.querySelector('.mapview');
      if (region?.hasAttribute('data-terrain')) {
        issues.push({
          kind: 'terrain-degradation',
          el: 'div.mapview',
          detail: `${label}: unexpected data-terrain="${region.getAttribute('data-terrain')}"`,
        });
      }
      if (document.querySelector('button[aria-label="3D terrain"]')) {
        issues.push({
          kind: 'terrain-degradation',
          el: 'button.mapview__layer-btn',
          detail: `${label}: 3D terrain toggle rendered despite unavailable terrain archive`,
        });
      }
      if (document.querySelector('.mapview__notice')) {
        issues.push({
          kind: 'terrain-degradation',
          el: 'p.mapview__notice',
          detail: `${label}: missing-basemap banner shown when only optional terrain is unavailable`,
        });
      }
      return issues;
    }, contextLabel);

  // ── 1. Planned archive path (isolated from production manifest) ──────────
  {
    const key = 'terrain-planned-missing__desktop__light';
    const { ctx, page, errs } = await newContext(
      browser,
      viewport,
      'light',
      stub,
      base,
      leaks,
      fontHealth,
    );
    const demRequests = [];
    try {
      await ctx.addInitScript(
        (overrides) => {
          window.__sandtableTerrainStatusOverrides = overrides;
        },
        { [PACK_ARCHIVE]: 'planned', [BATTLE_ARCHIVE]: 'planned' },
      );
      await ctx.route('**/assets/tiles/*-dem-*.pmtiles', (route) => {
        demRequests.push(route.request().url());
        return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' });
      });
      const inj = await injectPackTerrain(ctx);

      await page.emulateMedia({ reducedMotion: 'reduce' });
      errs.length = 0;
      await open(page, base, 'terrain-planned-missing', OAHU_QS);
      await page.waitForFunction(
        () => {
          const map = window.__sandtableMapInstance;
          return Boolean(map && map.isStyleLoaded?.() && map.getZoom() > 6 && !map.isMoving());
        },
        undefined,
        { timeout: 15000, polling: 'raf' },
      );
      await page.waitForTimeout(settleMs);

      const problems = [];
      if (!inj.injectedPack || !inj.injectedBattle) {
        problems.push({
          kind: 'terrain-degradation',
          el: 'pack.json',
          detail: `planned fixture injection failed (pack=${inj.injectedPack}, battle=${inj.injectedBattle})`,
        });
      }
      problems.push(...(await inspectFlat(page, 'planned-battle')));

      await page.locator('.crumbs__exit').click();
      await page.waitForFunction(
        () => {
          const map = window.__sandtableMapInstance;
          return Boolean(map && map.getZoom() < 5 && !map.isMoving());
        },
        undefined,
        { timeout: 10000, polling: 'raf' },
      );
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
      problems.push(...(await inspectFlat(page, 'planned-campaign')));

      if (demRequests.length > 0) {
        problems.push({
          kind: 'terrain-degradation',
          el: 'network',
          detail: `unexpected network request(s) for planned DEM archive: ${demRequests.join(', ')}`,
        });
      }

      const probe = await page.evaluate(PROBE);
      if (shots) await page.screenshot({ path: `${shots}/${key}.png` });
      out[key] = record(errs, problems, false, probe);
    } catch (e) {
      out[key] = { error: String(e).slice(0, 300) };
    } finally {
      await ctx.close();
    }
  }

  // ── 2. Uploaded archive + offline MVT stub degradation path ──────────────
  {
    const key = 'terrain-uploaded-stub__desktop__light';
    const { ctx, page, errs } = await newContext(
      browser,
      viewport,
      'light',
      stub,
      base,
      leaks,
      fontHealth,
    );
    const demRequests = [];
    try {
      await ctx.addInitScript(
        (overrides) => {
          window.__sandtableTerrainStatusOverrides = overrides;
        },
        { [PACK_ARCHIVE]: 'uploaded', [BATTLE_ARCHIVE]: 'uploaded' },
      );
      await ctx.route('**/assets/tiles/*-dem-*.pmtiles', (route) => {
        demRequests.push({
          url: route.request().url(),
          range: route.request().headers()['range'] ?? '',
        });
        return serveRange(route, PMTILES, 'application/octet-stream');
      });
      const inj = await injectPackTerrain(ctx);

      await page.emulateMedia({ reducedMotion: 'reduce' });
      errs.length = 0;
      await open(page, base, 'terrain-uploaded-stub', OAHU_QS);
      await page.waitForFunction(
        () => {
          const map = window.__sandtableMapInstance;
          return Boolean(map && map.isStyleLoaded?.() && map.getZoom() > 6 && !map.isMoving());
        },
        undefined,
        { timeout: 15000, polling: 'raf' },
      );
      await page.waitForTimeout(settleMs);

      const problems = [];
      if (!inj.injectedPack || !inj.injectedBattle) {
        problems.push({
          kind: 'terrain-degradation',
          el: 'pack.json',
          detail: `uploaded-stub fixture injection failed (pack=${inj.injectedPack}, battle=${inj.injectedBattle})`,
        });
      }
      problems.push(...(await inspectFlat(page, 'uploaded-stub-battle')));

      await page.locator('.crumbs__exit').click();
      await page.waitForFunction(
        () => {
          const map = window.__sandtableMapInstance;
          return Boolean(map && map.getZoom() < 5 && !map.isMoving());
        },
        undefined,
        { timeout: 10000, polling: 'raf' },
      );
      await page.waitForTimeout(300);
      problems.push(...(await inspectFlat(page, 'uploaded-stub-campaign')));

      const probedBattle = demRequests.some(
        (r) => r.url.includes(`${BATTLE_ARCHIVE}.pmtiles`) && r.range === 'bytes=0-126',
      );
      const probedPack = demRequests.some(
        (r) => r.url.includes(`${PACK_ARCHIVE}.pmtiles`) && r.range === 'bytes=0-126',
      );
      if (!probedBattle || !probedPack) {
        problems.push({
          kind: 'terrain-degradation',
          el: 'network',
          detail: `expected 127-byte range probes for uploaded DEM archives (battle=${probedBattle}, pack=${probedPack})`,
        });
      }

      const probe = await page.evaluate(PROBE);
      if (shots) await page.screenshot({ path: `${shots}/${key}.png` });
      out[key] = record(errs, problems, false, probe);
    } catch (e) {
      out[key] = { error: String(e).slice(0, 300) };
    } finally {
      await ctx.close();
    }
  }

  // ── 3. Uploaded archive + genuine raster-DEM mounting & 3D toggle path ───
  {
    const key = 'terrain-uploaded-active__desktop__light';
    const { ctx, page, errs } = await newContext(
      browser,
      viewport,
      'light',
      stub,
      base,
      leaks,
      fontHealth,
    );
    const demRequests = [];
    const terrainWarnings = [];
    page.on('console', (m) => {
      if (m.type() === 'warning' && /raster-dem|terrain|hillshade/i.test(m.text())) {
        terrainWarnings.push(m.text().slice(0, 200));
      }
    });
    try {
      await ctx.addInitScript(
        (overrides) => {
          window.__sandtableTerrainStatusOverrides = overrides;
        },
        { [PACK_ARCHIVE]: 'uploaded', [BATTLE_ARCHIVE]: 'uploaded' },
      );
      await ctx.route('**/assets/tiles/*-dem-*.pmtiles', (route) => {
        demRequests.push(route.request().url());
        return serveRange(route, DEM_PMTILES, 'application/vnd.pmtiles');
      });
      const inj = await injectPackTerrain(ctx);

      errs.length = 0;
      await open(page, base, 'terrain-uploaded-active', OAHU_QS);
      await page.waitForFunction(
        () => {
          const map = window.__sandtableMapInstance;
          return Boolean(
            map &&
            map.isStyleLoaded?.() &&
            map.getZoom() > 6 &&
            map.getLayer('terrain-hillshade') &&
            map.getTerrain?.() &&
            map.getPitch() >= 35 &&
            !map.isMoving(),
          );
        },
        undefined,
        { timeout: 15000, polling: 'raf' },
      );

      const problems = [];
      if (!inj.injectedPack || !inj.injectedBattle) {
        problems.push({
          kind: 'terrain-degradation',
          el: 'pack.json',
          detail: `uploaded-active fixture injection failed (pack=${inj.injectedPack}, battle=${inj.injectedBattle})`,
        });
      }

      problems.push(
        ...(await page.evaluate(() => {
          const map = window.__sandtableMapInstance;
          const issues = [];
          if (!map.getSource('terrain-hillshade-dem') || !map.getSource('terrain-dem')) {
            issues.push({
              kind: 'terrain-degradation',
              el: 'canvas.maplibregl-canvas',
              detail: 'expected distinct terrain-hillshade-dem and terrain-dem sources in 3D mode',
            });
          }
          if (map.getTerrain?.()?.source !== 'terrain-dem') {
            issues.push({
              kind: 'terrain-degradation',
              el: 'canvas.maplibregl-canvas',
              detail: `expected terrain mesh bound to terrain-dem, got ${JSON.stringify(map.getTerrain?.())}`,
            });
          }
          const region = document.querySelector('.mapview');
          if (region?.getAttribute('data-terrain') !== '3d') {
            issues.push({
              kind: 'terrain-degradation',
              el: 'div.mapview',
              detail: `expected data-terrain="3d", got "${region?.getAttribute('data-terrain')}"`,
            });
          }
          const btn = document.querySelector('button[aria-label="3D terrain"]');
          if (!btn || btn.getAttribute('aria-pressed') !== 'true') {
            issues.push({
              kind: 'terrain-degradation',
              el: 'button.mapview__layer-btn',
              detail: 'expected pressed 3D terrain toggle button when uploaded DEM is active',
            });
          }
          if (document.querySelector('.mapview__notice')) {
            issues.push({
              kind: 'terrain-degradation',
              el: 'p.mapview__notice',
              detail: 'unexpected missing-basemap banner with uploaded DEM active',
            });
          }
          return issues;
        })),
      );

      // Toggle 3D off -> 2D shaded relief flattens battle pitch and drops terrain-dem
      await page.locator('button[aria-label="3D terrain"]').click();
      await page.waitForFunction(
        () => {
          const map = window.__sandtableMapInstance;
          return Boolean(
            map && !map.getTerrain?.() && Math.abs(map.getPitch()) < 1 && !map.isMoving(),
          );
        },
        undefined,
        { timeout: 10000, polling: 'raf' },
      );

      problems.push(
        ...(await page.evaluate(() => {
          const map = window.__sandtableMapInstance;
          const issues = [];
          if (map.getSource('terrain-dem')) {
            issues.push({
              kind: 'terrain-degradation',
              el: 'canvas.maplibregl-canvas',
              detail: 'terrain-dem source remained mounted after toggling 3D terrain off',
            });
          }
          if (!map.getSource('terrain-hillshade-dem') || !map.getLayer('terrain-hillshade')) {
            issues.push({
              kind: 'terrain-degradation',
              el: 'canvas.maplibregl-canvas',
              detail: 'hillshade source/layer missing after switching to 2D shaded relief',
            });
          }
          const region = document.querySelector('.mapview');
          if (region?.getAttribute('data-terrain') !== '2d') {
            issues.push({
              kind: 'terrain-degradation',
              el: 'div.mapview',
              detail: `expected data-terrain="2d" after toggling off, got "${region?.getAttribute('data-terrain')}"`,
            });
          }
          return issues;
        })),
      );

      // Re-enable 3D and exit battle zoom-in -> campaign view switches to pack DEM and stays flat (pitch 0)
      await page.locator('button[aria-label="3D terrain"]').click();
      await page.waitForFunction(
        () => {
          const map = window.__sandtableMapInstance;
          return Boolean(map && map.getTerrain?.());
        },
        undefined,
        { timeout: 10000, polling: 'raf' },
      );
      await page.locator('.crumbs__exit').click();
      await page.waitForFunction(
        (packArchive) => {
          const map = window.__sandtableMapInstance;
          const srcUrl = map?.getSource('terrain-hillshade-dem')?.url ?? '';
          return Boolean(
            map &&
            map.getZoom() < 5 &&
            Math.abs(map.getPitch()) < 1 &&
            !map.isMoving() &&
            srcUrl.includes(`${packArchive}.pmtiles`),
          );
        },
        PACK_ARCHIVE,
        { timeout: 15000, polling: 'raf' },
      );

      if (
        !demRequests.some((u) => u.includes(`${BATTLE_ARCHIVE}.pmtiles`)) ||
        !demRequests.some((u) => u.includes(`${PACK_ARCHIVE}.pmtiles`))
      ) {
        problems.push({
          kind: 'terrain-degradation',
          el: 'network',
          detail: 'uploaded-active path did not fetch both battle and campaign DEM archives',
        });
      }
      if (terrainWarnings.length > 0) {
        problems.push({
          kind: 'terrain-degradation',
          el: 'console',
          detail: `unexpected MapLibre DEM warning(s): ${terrainWarnings.join('; ')}`,
        });
      }

      const probe = await page.evaluate(PROBE);
      if (shots) await page.screenshot({ path: `${shots}/${key}.png` });
      out[key] = record(errs, problems, false, probe);
    } catch (e) {
      out[key] = { error: String(e).slice(0, 300) };
    } finally {
      await ctx.close();
    }
  }

  return out;
}

/** Roll a report up by defect and element — one line per thing to fix. */
export function rollUp(report) {
  const agg = new Map();
  for (const v of Object.values(report)) {
    for (const p of v.problems ?? []) {
      const k = `${p.kind} ${p.el ?? ''}`;
      const e = agg.get(k) ?? { n: 0, kind: p.kind, el: p.el ?? '', detail: p.detail };
      e.n += 1;
      agg.set(k, e);
    }
  }
  return [...agg.values()].sort((a, b) => b.n - a.n);
}
