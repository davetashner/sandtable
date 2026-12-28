/**
 * The performance measurement harness (`sand-pmz.3`, ADR 0016).
 *
 * Four numbers, taken separately because they are not equally trustworthy:
 *
 *   bundle   what the browser must download before anything is on screen,
 *            split into what index.html asks for, the content bundle fetched
 *            alongside it, and what the app fetches later. Read off `dist/`; deterministic, and the one thing CI
 *            gates (`scripts/bundle-budget.mjs`).
 *   boot     navigation → first contentful paint → seed pack parsed → the map
 *            reporting its style live, per scene, from the marks in
 *            `src/engine/perf.ts`.
 *   frames   the frame interval, idle and while the clock is playing, sampled
 *            with requestAnimationFrame.
 *   tiles    what the PMTiles basemap actually costs over the wire: how many
 *            range requests, how many bytes, how long, and whether the CDN
 *            served them from cache.
 *
 * **Hermetic vs. live.** By default `boot` and `frames` run against a
 * `vite preview` of `dist/` with `/assets/*` answered from inside the browser
 * exactly as the visual gate answers it (ADR 0011) — no S3, no CloudFront, no
 * proxy. That makes them repeatable and makes them *lower bounds*: the map has
 * no tiles to decode. `--live` drops the stub and walks a real deployment
 * instead, which is the only way `tiles` means anything; those numbers move
 * with the network and are reported, never gated. `--live` on its own is
 * usually what you want: the build in `dist/` served by `vite preview`, whose
 * `/assets/*` proxies to the real bucket, so the tiles are real and the marks
 * are this build's. `--base` at a deployment measures what is actually
 * published, marks and all — a deployment older than the marks reports blanks.
 *
 *   npm run build
 *   npm run perf                                   # hermetic, local preview
 *   npm run perf -- --live                         # local build, real bucket
 *   npm run perf -- --live --base https://sandtable.davetashner.com
 *   npm run perf -- --throttle mobile --live --base https://…   # sand-pmz.17
 *   npm run perf -- --throttle slow-3g --live --base https://…
 *   npm run perf -- --phone                        # phone viewport, fast link
 *   npm run perf -- --runs 5 --json perf.json
 *   npm run perf -- --headed          # a real GPU instead of SwiftShader
 *
 * Everything a headless runner produces here is software GL. A laptop with a
 * GPU is two to four times faster on the same build; the point of the number
 * is the delta between two builds, not the absolute.
 *
 * **`--throttle` is the one that answers ADR 0016's own blind spot**
 * (`sand-pmz.17`). Every timing that record and ADR 0018 published was taken
 * on loopback or a CI runner, where the bytes the budget governs arrive in
 * single-digit milliseconds — so the local number cannot say whether moving
 * 277 kB off the cold path bought a reader anything. `--throttle` applies a
 * DevTools network profile and a CPU multiplier over CDP and moves the
 * viewport to a phone. It is an emulation and not a handset: no radio wake-up,
 * no thermal throttling, no phone GPU, so read it as a floor on the misery.
 */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { preview } from 'vite';
import { bundleReport, chunkOrigins, distFreshness, stamp } from './lib/bundle-size.mjs';
import { LAUNCH_ARGS, stubAssets } from './lib/visual-scenes.mjs';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(`--${n}`);
const opt = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};

const LIVE = flag('live');

/**
 * Network and CPU profiles for `--throttle` (`sand-pmz.17`).
 *
 * ADR 0016 gated a bundle size and measured first paint on a developer machine
 * and a CI runner, both on a fast link. That is precisely the case the budget
 * does not exist for: 155 kB arrives from loopback in single-digit
 * milliseconds, so the local number is blind to whether moving it mattered.
 * ADR 0018 then moved 277.4 kB off the cold-load path and halved FCP on
 * loopback, and nobody could say what that bought a reader on a phone.
 *
 * The numbers are Chrome DevTools' own presets, and `mobile` is Lighthouse's
 * default mobile profile — the closest thing to a published standard, so the
 * figure can be compared with a Lighthouse run rather than only with itself.
 *
 * This is an emulation, not a handset. It throttles the transport and the CPU
 * and it does not reproduce a phone's radio wake-up, its thermal behaviour or
 * its GPU, so it is a *floor* on the misery rather than a measurement of it.
 * It is still the difference between a number taken on a fast link and one
 * that is not.
 */
const THROTTLE = {
  'slow-3g': { down: 400e3 / 8, up: 400e3 / 8, rtt: 2000, cpu: 4, label: 'Slow 3G, 4× CPU' },
  mobile: {
    down: 1638.4e3 / 8,
    up: 675e3 / 8,
    rtt: 150,
    cpu: 4,
    label: 'Lighthouse mobile (1.6 Mbps, 150 ms, 4× CPU)',
  },
  '4g': { down: 9e6 / 8, up: 9e6 / 8, rtt: 60, cpu: 2, label: '4G, 2× CPU' },
};

const THROTTLE_NAME = opt('throttle');
if (THROTTLE_NAME && !(THROTTLE_NAME in THROTTLE)) {
  console.error(
    `unknown --throttle "${THROTTLE_NAME}". One of: ${Object.keys(THROTTLE).join(', ')}`,
  );
  process.exit(3);
}
const THROTTLED = THROTTLE_NAME ? THROTTLE[THROTTLE_NAME] : null;
/** A throttled run is a phone run: the viewport moves with the link. */
const PHONE = flag('phone') || Boolean(THROTTLED);
const VIEWPORT = PHONE ? { width: 390, height: 844 } : { width: 1440, height: 900 };

/** Applies the profile to one page, before anything is navigated. */
async function throttlePage(ctx, page) {
  if (!THROTTLED) return;
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    downloadThroughput: THROTTLED.down,
    uploadThroughput: THROTTLED.up,
    latency: THROTTLED.rtt,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLED.cpu });
}
const RUNS = Number(opt('runs', 3));
const FRAME_MS = Number(opt('frame-ms', 6000));
/** How long to keep watching for long tasks after the map reports ready. */
const SETTLE_MS = Number(opt('settle-ms', 6000));
const JSON_OUT = opt('json');

const kb = (n) => (n / 1024).toFixed(1);
const ms = (n) => (n === null || n === undefined ? '   —' : Math.round(n).toString());

// ── bundle ─────────────────────────────────────────────────────────────────

function printBundle(r) {
  console.log('── bundle ' + '─'.repeat(60));
  console.log('  (gzip is what the wire carries; CloudFront compresses — ADR 0004)\n');
  for (const f of r.files) {
    console.log(
      `  ${f.eager ? '▶' : f.group === 'pack' ? '◆' : ' '} ${f.file.padEnd(38)}` +
        ` ${kb(f.raw).padStart(9)} kB  gzip ${kb(f.gzip).padStart(8)} kB`,
    );
  }
  console.log(
    `\n  ▶ eager (index.html + preloads): ${kb(r.eagerGzip)} kB gzip` +
      `\n  ◆ content bundle, fetched in parallel (ADR 0018): ${kb(r.packGzip)} kB gzip` +
      `\n    on demand (map surface, worker, gallery): ${kb(r.lazyGzip)} kB gzip` +
      `\n    everything: ${kb(r.totalGzip)} kB gzip`,
  );
  for (const f of r.files.filter((f) => f.gzip > 60 * 1024)) {
    const o = chunkOrigins(f.file);
    if (!o.length) continue;
    console.log(`\n  ${f.file} is made of:`);
    for (const [k, v] of o) console.log(`      ${kb(v).padStart(9)} kB source  ${k}`);
  }
  console.log('');
}

// ── in the browser ─────────────────────────────────────────────────────────

/** The scenes worth timing: the shell alone, the campaign map, a battle zoom. */
const BOOT_SCENES = [
  ['cold-open', ''],
  ['campaign-day20', '?t=1914-08-24T12:00:00Z'],
  ['battle-marne', '?t=1914-09-08T12:00:00Z&focus=1914:marne'],
];

/** Read the boot marks out of a page that has finished loading. */
/**
 * Collects long tasks from the first byte, so boot's own blocking is
 * measurable (`sand-pmz.23`). Installed with `addInitScript`, before the
 * document exists, because the task this exists to catch is the one the map
 * runs on its first render and a probe registered after load has missed it.
 *
 * A "long task" is the platform's own definition — a main-thread turn over
 * 50 ms, during which the page answers nothing: no scroll, no tap, no frame.
 * PR #127 measured one of 5,173 ms on the campaign and 1 ms on `gallery.html`,
 * which has no map, and named the cause: shader programs compiling, once per
 * WebGL context, once per load. Nearly all of it was deck.gl's, which is gone
 * (ADR 0025's second amendment).
 */
const LONGTASK_INIT = () => {
  window.__sandtableLongTasks = [];
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        window.__sandtableLongTasks.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    /* a browser without the entry type reports nothing rather than failing */
  }
};

const READ_MARKS = () => {
  const nav = performance.getEntriesByType('navigation')[0];
  const at = (n) => performance.getEntriesByName(n)[0]?.startTime ?? null;
  const fcp = performance
    .getEntriesByType('paint')
    .find((p) => p.name === 'first-contentful-paint');
  const res = performance.getEntriesByType('resource');
  return {
    domContentLoaded: nav?.domContentLoadedEventEnd ?? null,
    fcp: fcp?.startTime ?? null,
    packStart: at('sandtable:pack-start'),
    packReady: at('sandtable:pack-ready'),
    mapReady: at('sandtable:map-ready'),
    transferBytes: res.reduce((a, r) => a + (r.transferSize || 0), 0),
    requests: res.length,
    longTasks: window.__sandtableLongTasks ?? [],
  };
};

async function bootOnce(browser, base, qs, { stub }) {
  const ctx = await browser.newContext({
    viewport: VIEWPORT,
    ...(PHONE ? { isMobile: true, hasTouch: true, deviceScaleFactor: 3 } : {}),
  });
  if (stub) await stubAssets(ctx);
  await ctx.addInitScript(LONGTASK_INIT);
  const page = await ctx.newPage();
  // Before the navigation, or the first bytes arrive at full speed.
  await throttlePage(ctx, page);
  const t0 = Date.now();
  await page.goto(`${base}/${qs}`, { waitUntil: 'load', timeout: 60000 });
  // The map mark lands after load: the surface is a lazy import and MapLibre
  // builds its style asynchronously. Wait for the mark rather than a timeout,
  // so the number is the app's and not the harness's.
  const sawMark = await page
    .waitForFunction(() => performance.getEntriesByName('sandtable:map-ready').length > 0, null, {
      timeout: 20000,
    })
    .then(() => true)
    .catch(() => false);
  // Keep watching past the mark. `sandtable:map-ready` means MapLibre's style
  // is live and the map can project, which is BEFORE it
  // has compiled a shader — the cost `sand-pmz.23` is about lands on the first
  // actual draw. Reading the observer at the mark measured a window that
  // closes before the expensive turn and reported 58 ms against PR #127's
  // 5,173 ms; the difference was entirely when the question was asked.
  if (sawMark) await page.waitForTimeout(SETTLE_MS);
  const marks = await page.evaluate(READ_MARKS);
  const tasks = marks.longTasks ?? [];
  // The worst single turn, and the total the page spent unable to answer.
  marks.blockingMs = tasks.reduce((a, t) => a + t.dur, 0);
  marks.worstTaskMs = tasks.reduce((a, t) => Math.max(a, t.dur), 0);
  marks.longTaskCount = tasks.length;
  delete marks.longTasks;
  marks.sawMark = sawMark;
  marks.wallMs = Date.now() - t0;
  await ctx.close();
  return marks;
}

const median = (xs) => {
  const v = xs.filter((x) => x !== null && x !== undefined).sort((a, b) => a - b);
  if (!v.length) return null;
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};

async function measureBoot(browser, base, stub) {
  const out = {};
  for (const [name, qs] of BOOT_SCENES) {
    const runs = [];
    for (let i = 0; i < RUNS; i += 1) runs.push(await bootOnce(browser, base, qs, { stub }));
    out[name] = {
      runs,
      fcp: median(runs.map((r) => r.fcp)),
      packMs: median(runs.map((r) => (r.packReady ?? 0) - (r.packStart ?? 0))),
      mapReady: median(runs.map((r) => r.mapReady)),
      wallMs: median(runs.map((r) => r.wallMs)),
      transferKb: median(runs.map((r) => r.transferBytes)) / 1024,
      requests: median(runs.map((r) => r.requests)),
      blockingMs: median(runs.map((r) => r.blockingMs)),
      worstTaskMs: median(runs.map((r) => r.worstTaskMs)),
      longTaskCount: median(runs.map((r) => r.longTaskCount)),
    };
  }
  return out;
}

function printBoot(boot, stub, renderer) {
  console.log('── boot ' + '─'.repeat(62));
  console.log(
    `  median of ${RUNS} run(s), ${stub ? 'assets stubbed (hermetic)' : 'live deployment'}\n` +
      `  ${renderer}\n` +
      `  ${VIEWPORT.width}×${VIEWPORT.height}${PHONE ? ' (mobile emulation)' : ''}, ` +
      `${THROTTLED ? THROTTLED.label : 'unthrottled — a fast link, which is not the case the budget exists for'}\n`,
  );
  console.log(
    '  scene              FCP    pack   map-ready   wall   transfer  reqs   blocked  worst\n' +
      '  ' +
      '-'.repeat(84),
  );
  for (const [name, r] of Object.entries(boot)) {
    console.log(
      `  ${name.padEnd(16)} ${ms(r.fcp).padStart(5)}  ${ms(r.packMs).padStart(5)}  ` +
        `${ms(r.mapReady).padStart(9)}  ${ms(r.wallMs).padStart(5)}  ` +
        `${kb(r.transferKb * 1024).padStart(7)} kB  ${String(r.requests).padStart(4)}  ` +
        `${ms(r.blockingMs).padStart(7)}  ${ms(r.worstTaskMs).padStart(5)}`,
    );
  }
  console.log('  all times ms from navigation start.');
  console.log(
    '  blocked: total main-thread time in tasks over 50 ms, during which the page\n' +
      '  answers nothing — no scroll, no tap, no frame. worst: the longest single\n' +
      '  one. `sand-pmz.23`: on the campaign this is shader compilation, and on\n' +
      '  gallery.html, which has no map, the same probe reads about 1 ms.',
  );
  if (Object.values(boot).some((r) => r.mapReady === null)) {
    console.log(
      '  a blank map-ready means the build under test has no `sandtable:map-ready`\n' +
        '  mark — an older deployment. Point --base at a build that carries it.',
    );
  }
  console.log('');
}

// ── frames ─────────────────────────────────────────────────────────────────

/** Sample requestAnimationFrame intervals in the page for `durationMs`. */
const SAMPLE_FRAMES = async (durationMs) => {
  const gaps = [];
  let last = performance.now();
  const end = last + durationMs;
  await new Promise((resolve) => {
    const tick = (t) => {
      gaps.push(t - last);
      last = t;
      if (t < end) requestAnimationFrame(tick);
      else resolve();
    };
    requestAnimationFrame(tick);
  });
  return gaps.slice(1);
};

function summarise(samples, durationMs) {
  if (!samples.length) return { error: 'no frames' };
  const sorted = [...samples].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  return {
    frames: samples.length,
    seconds: durationMs / 1000,
    fps: samples.length / (durationMs / 1000),
    medianMs: pct(50),
    p95Ms: pct(95),
    worstMs: sorted[sorted.length - 1],
    over50ms: samples.filter((g) => g > 50).length,
  };
}

/**
 * Frame intervals, idle and then while the clock plays.
 *
 * Both, because either alone is unreadable. The idle number is the ceiling
 * this browser can reach on this page at all — an empty page in the same
 * headless Chromium runs at ~120 fps, so anything well below that is the map
 * costing frames, not the harness. The playing number is what a reader sees
 * while the campaign runs.
 *
 * Playback is started through the Play button rather than by poking state, so
 * what is sampled is the path a reader takes. `prefers-reduced-motion` is left
 * alone: this measures the animated case on purpose, and the reduced-motion
 * case has no camera flight to sample.
 */
async function measureFrames(browser, base, stub) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (stub) await stubAssets(ctx);
  const page = await ctx.newPage();
  await page.goto(`${base}/?t=1914-08-24T12:00:00Z`, { waitUntil: 'load', timeout: 60000 });
  await page
    .waitForFunction(() => performance.getEntriesByName('sandtable:map-ready').length > 0, null, {
      timeout: 20000,
    })
    .catch(() => {});
  const skip = page.locator('.opening__skip');
  if (await skip.count())
    await skip
      .first()
      .click({ timeout: 4000 })
      .catch(() => {});
  await page.waitForTimeout(1500);
  const idle = summarise(await page.evaluate(SAMPLE_FRAMES, FRAME_MS), FRAME_MS);
  const play = page.locator('.timeline__button--play');
  if (!(await play.count())) {
    await ctx.close();
    return { error: 'no play button' };
  }
  await play.first().click();
  const playing = summarise(await page.evaluate(SAMPLE_FRAMES, FRAME_MS), FRAME_MS);
  await ctx.close();
  return { idle, playing };
}

/** What is actually rasterising — SwiftShader on a runner, a real GPU headed. */
async function gpu(browser) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const name = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const d = gl?.getExtension('WEBGL_debug_renderer_info');
    return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown';
  });
  await ctx.close();
  return name;
}

function line(label, f) {
  if (f.error) return `    ${label.padEnd(8)} ${f.error}`;
  return (
    `    ${label.padEnd(8)} ${f.fps.toFixed(1).padStart(5)} fps · median ` +
    `${f.medianMs.toFixed(1).padStart(5)} ms · p95 ${f.p95Ms.toFixed(1).padStart(5)} ms · ` +
    `worst ${f.worstMs.toFixed(0).padStart(4)} ms · ${f.over50ms} frame(s) over 50 ms`
  );
}

function printFrames(f, stub) {
  console.log('── frames ' + '─'.repeat(60));
  if (f.error) return console.log(`  ${f.error}\n`);
  console.log(`  ${f.idle.seconds}s each, ${stub ? 'assets stubbed' : 'live'}\n`);
  console.log(line('idle', f.idle));
  console.log(line('playing', f.playing));
  console.log('');
}

// ── tiles ──────────────────────────────────────────────────────────────────

const TILES_URL = '/assets/tiles/central-europe-z10.pmtiles';

/**
 * Does the CDN honour a range request, and does it cache the answer?
 *
 * Three requests straight at the archive, no browser: the header the pmtiles
 * client reads first, an arbitrary interior slice, and the same slice again to
 * see whether the second one is an edge hit. If any of them answers 200 the
 * whole archive is coming down the wire on every read and PMTiles is the wrong
 * shape of decision (ADR 0002).
 */
async function probeRanges(origin) {
  const url = origin + TILES_URL;
  const probes = [
    ['header', 'bytes=0-16383'],
    ['interior', 'bytes=4194304-4210687'],
    ['interior again', 'bytes=4194304-4210687'],
  ];
  const out = [];
  for (const [what, range] of probes) {
    const t0 = Date.now();
    try {
      const res = await fetch(url, { headers: { range } });
      const body = await res.arrayBuffer();
      out.push({
        what,
        range,
        status: res.status,
        bytes: body.byteLength,
        ms: Date.now() - t0,
        contentRange: res.headers.get('content-range'),
        acceptRanges: res.headers.get('accept-ranges'),
        cacheControl: res.headers.get('cache-control'),
        edge: res.headers.get('x-cache'),
        age: res.headers.get('age'),
      });
    } catch (e) {
      out.push({ what, range, error: String(e).slice(0, 120) });
    }
  }
  return out;
}

/**
 * What the basemap costs over the wire while a reader looks at the campaign.
 * Only meaningful with `--live`: the stub answers range requests from a
 * 130-byte archive in memory.
 */
async function measureTiles(browser, base) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const reqs = [];
  const pending = new Map();
  page.on('response', (res) => {
    if (!/\.pmtiles/i.test(res.url())) return;
    pending.set(res.request(), {
      status: res.status(),
      range: res.request().headers()['range'] ?? null,
      bytes: Number(res.headers()['content-length'] ?? 0),
      edge: res.headers()['x-cache'] ?? null,
    });
  });
  // `requestfinished` is the only point at which the timing is complete.
  page.on('requestfinished', (req) => {
    const row = pending.get(req);
    if (!row) return;
    const t = req.timing();
    row.ms = t.responseEnd > 0 ? t.responseEnd - t.requestStart : null;
    reqs.push(row);
    pending.delete(req);
  });
  await page.goto(`${base}/?t=1914-08-24T12:00:00Z`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(12000);
  await ctx.close();
  const times = reqs.map((r) => r.ms).filter((x) => x !== null);
  return {
    probes: await probeRanges(new URL(base).origin),
    requests: reqs.length,
    partial: reqs.filter((r) => r.status === 206).length,
    full: reqs.filter((r) => r.status === 200).length,
    bytes: reqs.reduce((a, r) => a + r.bytes, 0),
    medianMs: median(times),
    slowestMs: times.length ? Math.max(...times) : null,
    hits: reqs.filter((r) => /Hit/i.test(r.edge ?? '')).length,
  };
}

function printTiles(t) {
  console.log('── PMTiles range requests ' + '─'.repeat(44));
  console.log(`  direct at the archive (${TILES_URL}):`);
  for (const p of t.probes) {
    if (p.error) {
      console.log(`    ${p.what.padEnd(15)} failed — ${p.error}`);
      continue;
    }
    console.log(
      `    ${p.what.padEnd(15)} ${p.status}  ${String(p.bytes).padStart(6)} B  ` +
        `${String(p.ms).padStart(5)} ms  ${p.edge ?? ''} ${p.age ? `age=${p.age}` : ''}`,
    );
  }
  console.log(`    accept-ranges: ${t.probes[0]?.acceptRanges ?? '—'}`);
  console.log(`    cache-control: ${t.probes[0]?.cacheControl ?? '—'}`);
  console.log(
    `\n  in the browser, 12s of the campaign view:\n` +
      `    ${t.requests} request(s): ${t.partial} answered 206 (range), ` +
      `${t.full} answered 200 (whole object)\n` +
      `    ${kb(t.bytes)} kB total · median ${ms(t.medianMs)} ms · slowest ${ms(t.slowestMs)} ms\n` +
      `    ${t.hits} served from the CloudFront edge\n`,
  );
  if (t.full > 0 || t.probes.some((p) => p.status === 200)) {
    console.log(
      '  ⚠ a 200 here means something read the whole archive instead of a range —\n' +
        '    check the origin honours Range and that the CDN forwards the header.\n',
    );
  }
}

// ── run ────────────────────────────────────────────────────────────────────

const result = { at: new Date().toISOString(), live: LIVE, runs: RUNS };

let bundle;
try {
  bundle = bundleReport();
} catch (e) {
  console.error(`no usable dist/ — run \`npm run build\` first (${e.message}).`);
  process.exit(2);
}
// A warning rather than a refusal, because this report is also run against a
// deployment (`--base`), where dist/ is only where the chunk names come from.
// The gate that refuses is `npm run bundle:budget` (sand-pmz.31).
{
  const f = process.env.CI ? { stale: false } : distFreshness();
  if (f.stale)
    console.error(
      `  ! dist/ was built ${stamp(f.builtAt)} and ${f.newest.path} changed at ` +
        `${stamp(f.newest.mtimeMs)}.\n    Every number below describes the older build — ` +
        'run `npm run build` first.\n',
    );
}
result.bundle = {
  eagerGzip: bundle.eagerGzip,
  packGzip: bundle.packGzip,
  lazyGzip: bundle.lazyGzip,
  totalGzip: bundle.totalGzip,
  files: bundle.files,
};
printBundle(bundle);

let server;
let base = process.env.BASE ?? opt('base');
if (!base) {
  server = await preview({ preview: { port: Number(opt('port', 4181)), strictPort: true } });
  base = server.resolvedUrls.local[0].replace(/\/$/, '');
}
console.log(`  measuring ${base}\n`);

const stub = !LIVE;
const browser = await chromium.launch({ args: LAUNCH_ARGS, headless: !flag('headed') });
result.renderer = await gpu(browser);
result.boot = await measureBoot(browser, base, stub);
printBoot(result.boot, stub, result.renderer);
result.frames = await measureFrames(browser, base, stub);
printFrames(result.frames, stub);
if (LIVE) {
  result.tiles = await measureTiles(browser, base);
  printTiles(result.tiles);
} else {
  console.log(
    '── PMTiles range requests ' +
      '─'.repeat(44) +
      '\n' +
      '  skipped: the stub answers ranges from memory. Re-run with --live\n' +
      '  --base https://sandtable.davetashner.com for the real cost.\n',
  );
}
await browser.close();
await server?.close();

if (JSON_OUT) {
  writeFileSync(JSON_OUT, JSON.stringify(result, null, 2) + '\n');
  console.log(`  wrote ${JSON_OUT}`);
}
