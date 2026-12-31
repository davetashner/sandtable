/**
 * The visual gate (sand-pmz.2, ADR 0011; tiers added by sand-pmz.9).
 *
 * Walks every scene in `scripts/lib/visual-scenes.mjs` — the same list the
 * design review walks — in two themes at desktop and phone width, and sorts
 * what it finds into **two outcomes over three severities**:
 *
 *   BLOCKING   breakage    a scene that did not render at all, or an error the
 *                          app itself raised on the console. Unambiguous: the
 *                          app is broken and nothing should merge over it.
 *              structural  a layout defect `scripts/visual-baseline.json` does
 *                          not allow — a page that scrolls sideways, a box
 *                          clipping content it is not scrolling, an element
 *                          past the right edge, a tap target under the floor.
 *                          The reason this gate exists.
 *   REPORTED   advisory    printed on every run and never fatal, because the
 *                          rule behind it has documented exemptions this audit
 *                          cannot see (`tiny-text`, ADR 0010).
 *
 * The split is the point (sand-pmz.9): the gate is being made a required check
 * on `main`, and a required check has to be red for reasons everybody already
 * agreed are reasons. Making the tiers legible here — in the sections below
 * and in the exit code — is what leaves phase 2 a repository-settings change
 * and nothing more.
 *
 *   exit 0  nothing blocking. Reported findings may still have been printed.
 *   exit 1  BLOCKING · breakage — a dead scene or an error the app raised.
 *   exit 2  BLOCKING · structural — a layout defect off the baseline.
 *   exit 3  the gate could not run, or is not configured: no build to serve,
 *           or a defect kind with no severity. Not a finding about the app.
 *
 * CI needs none of that resolution — any non-zero fails the job — but a human
 * reading a log, and anyone who later wraps this, can tell "the app is broken"
 * from "the layout drifted" without parsing prose.
 *
 * It does not diff pixels, and ADR 0011 says why: the map is a WebGL render of
 * vector tiles fetched over the network, and the chrome around it is
 * rasterised by whatever fonts the runner happens to have, so a pixel baseline
 * taken on a laptop is red on a runner for reasons that have nothing to do
 * with the change under review. What it does instead is make the walk
 * hermetic — `/assets/*` is served from inside the browser, so no PMTiles
 * range request, no S3, no CloudFront — and assert the invariants that survive
 * that: structure, not colour.
 *
 * **What that leaves uncaught is written down**, in ADR 0011 under "What a
 * green run does not prove". Read it before trusting this. The short version:
 * everything the map draws lives inside one `<canvas>`, and this audit reads
 * the boxes of DOM elements, so a route drawn the long way round the planet is
 * a scene that renders successfully with no structural defect and a green
 * gate. That happened, on PR #161.
 *
 * The pixels are still taken. `--shots <dir>` writes one screenshot per cell
 * for a human to look at; in CI they are an artifact of the run, never a
 * comparison.
 *
 *   npm run build
 *   npx playwright install chromium
 *   npm run visual:check                        # the gate
 *   npm run visual:check -- --shots visual-check
 *   npm run visual:check -- --update            # rewrite the baseline
 *   npm run visual:check -- --timings           # where the time goes
 *
 * `BASE=<url>` walks a deployment instead of an in-process `vite preview`; the
 * stub still applies, so the answer means the same thing either way. `PORT=`
 * moves the preview server it stands up otherwise.
 *
 * `--timings` exists because the obvious reading of the clock is wrong. The
 * wall time around `page.evaluate(AUDIT)` is not the audit: the app's first
 * map render is a single main-thread task of about five seconds — software-GL
 * shader compilation, once per load — and whatever the harness asks the page
 * for next queues behind it. The audit's own work, on the page's own clock, is
 * under three milliseconds, and the table prints it on its own line
 * (`sand-pmz.2.6`, ADR 0011).
 */
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import {
  auditGlobeInteractions,
  auditInteractiveStates,
  auditTerrainDegradation,
  LAUNCH_ARGS,
  newTimings,
  rollUp,
  walk,
  walkNarrated,
} from './lib/visual-scenes.mjs';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

/**
 * The severity of every defect kind the DOM audit can report.
 *
 * `structural` blocks; `reported` is printed and never fatal. A kind in
 * neither column stops the run rather than defaulting to either, which is the
 * same argument ADR 0023 makes for a warning with no ceiling: defaulting to
 * blocking enforces a rule nobody wrote, and defaulting to reported lets a new
 * class of defect land the day it is invented. Classifying one is a line here
 * and a sentence saying why.
 */
const SEVERITY = {
  // The document scrolls sideways. Never deliberate, never on the baseline.
  'page-h-overflow': 'structural',
  // A box hides content it is not offering to scroll. Six of the design
  // review's eight findings were this shape (ADR 0011).
  'clipped-x': 'structural',
  'clipped-y': 'structural',
  // An element crosses the left or right edge of the viewport.
  'overflows-left': 'structural',
  'overflows-right': 'structural',
  // A row of the dossier runs past the dossier, over whatever is under it. Only
  // `walkNarrated` looks for it, and it is never deliberate.
  overlap: 'structural',
  // Adjacent timeline markers or cluster pills overlap in rendered bounding boxes,
  // or extend past the horizontal bounds of the timeline track (sand-vys.6).
  'marker-overlap': 'structural',
  'marker-overflow': 'structural',
  // Text in a chapter popover entry ran past the entry, over its neighbour
  // (sand-vys.6).
  'entry-overflow': 'structural',
  // An interactive popover failed to open when toggled.
  'popover-missing': 'structural',
  // Two interactive overlays (e.g. expanded SideKey and keyboard MapObjects)
  // overlapped on screen (sand-vys.6).
  'panel-overlap': 'structural',
  // Expanded disclosure content overflowed the 100dvh shell instead of
  // scrolling internally (sand-vys.6).
  'shell-overflow': 'structural',
  // Native 3D globe style, hit-testing, or perspective horizon regression
  // (`sand-4ft.1`).
  'globe-interaction': 'structural',
  // Native 3D globe antimeridian framing regression (`sand-4ft.1`).
  'globe-framing': 'structural',
  // Self-hosted DEM terrain planned/missing archive silent degradation (`sand-4ft.7`).
  'terrain-degradation': 'structural',
  // Under the 24×24px target floor. Fatal since sand-pmz.4, and only because
  // that bead wrote the rule down first: 24×24px with the two inline cases
  // WCAG names by name allowed on the baseline in writing
  // (docs/accessibility.md). A rule with a written record is a rule a gate may
  // hold; this one was correctly advisory until it had one.
  'small-target': 'structural',
  // Under ADR 0010's type floor. Reported, because the audit cannot see the
  // floor's own exemptions — one of the marks still under it is a label inside
  // an authored SVG rather than type on a page, and a gate red on that is
  // enforcing a rule nobody agreed to.
  'tiny-text': 'reported',
  // One path spanning half the planet (`sand-pmz.9.2`). Structural because the
  // rule was written before the gate held it: `unwrapLngs` guarantees no step
  // between neighbours exceeds 180°, so a path at or over that is a path the
  // unwrap did not reach — PR #161's 317.7°. Measured across every scene on a
  // healthy tree the widest is 55.6°, so the limit is a bright line rather
  // than a tuned one, and it is three times clear of the worst honest case.
  'map-path-span': 'structural',
  // A scene whose layers were all handed nothing. Reported, not blocking:
  // `era-1915` is a two-beat pack with no collections, so it legitimately
  // draws no geometry today, and a gate red on that enforces a rule nobody
  // wrote. It is worth printing because "a layer that silently draws nothing"
  // is the other family of bugs that renders successfully.
  'map-drew-nothing': 'reported',
};

/**
 * Half the planet, in degrees of longitude. See `map-path-span` above: this is
 * the invariant `unwrapLngs` establishes, not a number chosen to fit.
 */
const MAX_PATH_SPAN = 180;

const blocking = (kind) => SEVERITY[kind] === 'structural';

const EXIT = { clean: 0, breakage: 1, structural: 2, misconfigured: 3 };

const BASELINE = fileURLToPath(new URL('./visual-baseline.json', import.meta.url));
const SHOTS = opt('shots') ?? process.env.SHOTS ?? null;
const UPDATE = flag('update');
const GLOBE_ONLY = flag('globe');
const SETTLE = Number(process.env.SETTLE ?? 1200);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 2);

/**
 * Serve the build in-process unless BASE points at something already up.
 *
 * The port is not fixed (`sand-pmz.29`): it used to be 4179 with
 * `strictPort`, so a second run on the same machine — which is now ordinary,
 * with several worktrees in flight — died with "Port 4179 is already in use"
 * instead of walking anything. Vite's default is to step up from a busy port,
 * and the URL is read back from the server rather than assumed.
 */
let server;
let base = process.env.BASE;
if (!base) {
  // Read it rather than test for it: a check followed by an act leaves a
  // window between them, and the read is the check.
  try {
    readFileSync(fileURLToPath(new URL('../dist/index.html', import.meta.url)));
  } catch {
    console.error('no dist/ — run `npm run build` first.');
    process.exit(EXIT.misconfigured);
  }
  server = await preview({ preview: { port: Number(process.env.PORT ?? 4179) } });
  base = server.resolvedUrls.local[0].replace(/\/$/, '');
}

const started = Date.now();
const timings = flag('timings') ? newTimings() : null;
/**
 * On macOS, headless Chromium rasterises WebGL in software unless told
 * otherwise, and the pages of one browser share that rasteriser: a whole walk
 * took ten minutes on an M5 Ultra, and one scene missed the 30s navigation
 * limit in one run and not in the next (`sand-vys.10`). On Metal the same walk
 * takes about 30s. The audit reads DOM boxes and the probe reads what the
 * layers were handed, so neither depends on which one draws. Linux, CI's
 * runner included, keeps Chromium's default. It is here and not in
 * `LAUNCH_ARGS` because `npm run perf` shares those, and its headless numbers
 * are SwiftShader's on purpose (ADR 0016).
 */
const GL_ARGS = process.platform === 'darwin' ? ['--use-angle=metal'] : [];
const browser = await chromium.launch({ args: [...LAUNCH_ARGS, ...GL_ARGS] });
/** origin -> external requests that left ours (zero permitted, `sand-4ft.1`). */
const leaks = new Map();
/** origin -> (diagnostic reason -> count), including `req.failure()` (`sand-za6`). */
const leakDetails = new Map();
/** Self-hosted `/fonts/*` request health (`ok`, `css`, `woff2`, `bad`). */
const fontHealth = new Map();
/** Diagnostic reason -> count for failed `/fonts/*` requests (`sand-za6`). */
const fontFailures = new Map();
const report = GLOBE_ONLY
  ? await auditGlobeInteractions(browser, {
      base,
      stub: true,
      leaks,
      leakDetails,
      fontHealth,
      fontFailures,
      settleMs: SETTLE,
      shots: SHOTS,
    })
  : await walk(browser, {
      base,
      stub: true,
      reuse: true,
      leaks,
      leakDetails,
      fontHealth,
      fontFailures,
      concurrency: CONCURRENCY,
      settleMs: () => SETTLE,
      shots: SHOTS,
      timings,
    });
if (!GLOBE_ONLY) {
  Object.assign(
    report,
    await walkNarrated(browser, {
      base,
      stub: true,
      leaks,
      leakDetails,
      fontHealth,
      fontFailures,
      shots: SHOTS,
    }),
    await auditInteractiveStates(browser, {
      base,
      stub: true,
      leaks,
      leakDetails,
      fontHealth,
      fontFailures,
      settleMs: SETTLE,
      shots: SHOTS,
    }),
    await auditGlobeInteractions(browser, {
      base,
      stub: true,
      leaks,
      leakDetails,
      fontHealth,
      fontFailures,
      settleMs: SETTLE,
      shots: SHOTS,
    }),
    await auditTerrainDegradation(browser, {
      base,
      stub: true,
      leaks,
      fontHealth,
      settleMs: SETTLE,
      shots: SHOTS,
    }),
  );
}
await browser.close();
await server?.close();

/**
 * What the map drew, folded into the same `problems` the DOM audit produces so
 * that it inherits the tiers, the baseline and the exit codes rather than
 * growing a second set of them (`sand-pmz.9.2`, `src/engine/map-probe.ts`).
 */
let probed = 0;
let widestSeen = { span: 0, layer: '—', cell: '—' };
for (const [cell, v] of Object.entries(report)) {
  const p = v.probe;
  if (!p) continue;
  probed += 1;
  if (p.widestPath && p.widestPath.span > widestSeen.span) {
    widestSeen = { span: p.widestPath.span, layer: p.widestPath.layer, cell };
  }
  if (p.widestPath && p.widestPath.span >= MAX_PATH_SPAN) {
    (v.problems ??= []).push({
      kind: 'map-path-span',
      el: p.widestPath.layer,
      detail: `${p.widestPath.span.toFixed(1)}° of longitude in one path, limit ${MAX_PATH_SPAN}°`,
    });
  }
  if (p.points === 0) {
    (v.problems ??= []).push({
      kind: 'map-drew-nothing',
      el: `${p.layers.length} layers`,
      detail: 'every layer was handed an empty list',
    });
  }
}

/**
 * A probe that published nothing everywhere is indistinguishable from a clean
 * one, so its absence is a misconfigured gate rather than a pass. The chrome
 * pages have no map and are expected to return null; if *no* cell published,
 * the app stopped publishing and the assertion above is checking nothing.
 */
const probeMissing = probed === 0;

const rolled = rollUp(report);

/** The committed allowances, or none the first time the file is written. */
function readBaseline() {
  try {
    return JSON.parse(readFileSync(BASELINE, 'utf8')).allow ?? [];
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}
const previous = readBaseline();

if (UPDATE) {
  // A kind with no severity is neither written to the baseline nor allowed by
  // it, so say so here rather than let `--update` look like it covered it.
  for (const k of [...new Set(rolled.map((e) => e.kind))].filter((k) => !(k in SEVERITY)))
    console.log(`unclassified defect kind "${k}" — give it a severity in scripts/visual-check.mjs`);
  const rows = rolled
    .filter((e) => blocking(e.kind))
    .map((e) => ({
      kind: e.kind,
      el: e.el,
      why:
        previous.find((a) => a.kind === e.kind && a.el === e.el)?.why ??
        'TODO: why this is deliberate, or the bead that will fix it',
    }));
  writeFileSync(
    BASELINE,
    JSON.stringify(
      {
        $comment:
          'Structural defects the DOM audit sees and we have decided to live with — ' +
          'the "Known and deliberate" list of docs/design-review.md, machine-readable. ' +
          'It holds the blocking tier only: a reported finding is printed on every run ' +
          'and needs no allowance. Regenerate with `npm run visual:check -- --update`, ' +
          'then write the "why" for every new row before committing it: a row with a ' +
          'TODO why is a row nobody has justified. `el` may be "*" to allow a kind ' +
          'anywhere. See ADR 0011.',
        allow: rows,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(
    `baseline rewritten: ${rows.length} allowance(s), ${Object.keys(report).length} cells`,
  );
  console.log('review every new row and write its "why" before committing.');
  process.exit(EXIT.clean);
}

// ── sort every finding into its tier ───────────────────────────────────────
/** BLOCKING · breakage: the app did not come up, or it shouted. */
const breakage = [];
for (const [cell, v] of Object.entries(report)) {
  if (v.error) breakage.push(`${cell}: did not render — ${v.error}`);
  for (const e of v.consoleErrs ?? []) breakage.push(`${cell}: console error — ${e}`);
}

const allowed = (p) =>
  previous.some((a) => a.kind === p.kind && (a.el === '*' || a.el === (p.el ?? '')));

/** Roll the per-cell findings of one tier up into one row per kind+element. */
function group(want) {
  const out = new Map();
  for (const [cell, v] of Object.entries(report)) {
    for (const p of v.problems ?? []) {
      if (!want(p)) continue;
      const k = `${p.kind} ${p.el ?? ''}`;
      const e = out.get(k) ?? { ...p, n: 0, cells: [] };
      e.n += 1;
      if (e.cells.length < 3) e.cells.push(cell);
      out.set(k, e);
    }
  }
  return [...out.values()].sort((a, b) => b.n - a.n);
}

/** A kind the audit reports and this file has never heard of — see SEVERITY. */
const unclassified = [...new Set(rolled.map((e) => e.kind))].filter((k) => !(k in SEVERITY));

/** BLOCKING · structural: a gated kind the baseline does not allow. */
const structural = group((p) => blocking(p.kind) && !allowed(p));
/** REPORTED: everything whose rule has exemptions this audit cannot see. */
const advisory = group((p) => SEVERITY[p.kind] === 'reported');

/** Allowances that no longer occur — hygiene, never fatal. */
const stale = GLOBE_ONLY
  ? []
  : previous.filter((a) => a.el !== '*' && !rolled.some((e) => e.kind === a.kind && e.el === a.el));

// ── output ─────────────────────────────────────────────────────────────────
const secs = ((Date.now() - started) / 1000).toFixed(0);
const cells = Object.keys(report).length;
console.log(`${cells} cells walked at ${base}, assets stubbed, ${secs}s\n`);

if (timings) {
  // Summed across the contending pages, so the columns add to more than the
  // wall clock; the point is the ratio between them, not the total.
  const rows = [
    ['goto → load', timings.goto, timings.loads],
    ['settle', timings.settle, timings.loads],
    ['viewport resize', timings.resize, timings.loads],
    ['theme (emulateMedia)', timings.theme, timings.audits],
    ['audit (wall)', timings.audit, timings.audits],
    ['audit (inside the page)', Math.round(timings.auditInPageMs), timings.audits],
    ...(timings.shot ? [['screenshots', timings.shot, timings.audits]] : []),
  ];
  console.log(`  phase, summed over ${timings.loads} loads on ${CONCURRENCY} pages:`);
  for (const [label, ms = 0, n] of rows)
    console.log(
      `    ${label.padEnd(26)}${String(ms).padStart(7)} ms   ${(ms / n).toFixed(1)} ms each`,
    );
  console.log(
    '\n    The audit is the last row, not the second-to-last: the wall time\n' +
      '    around page.evaluate(AUDIT) is mostly the queue in front of it —\n' +
      "    the map's first render is one main-thread task of several seconds.\n",
  );
}

const line = (row) => {
  console.log(`      ✗ ${row.kind.padEnd(16)} ${row.el}  ×${row.n}  | ${row.detail}`);
  console.log(`          seen in: ${row.cells.join(', ')}`);
};

console.log('  BLOCKING — a required check goes red on these\n');

console.log('    breakage    a scene that did not render, or an error the app raised');
if (breakage.length === 0)
  console.log('      ✓ none: every scene rendered, nothing on the console');
for (const f of breakage) console.log(`      ✗ ${f}`);

console.log('\n    structural  a layout defect off scripts/visual-baseline.json');
if (structural.length === 0) console.log('      ✓ none off the baseline');
for (const row of structural) line(row);

// Self-hosted fonts, sprites, and client-side SDF glyphs mean zero external
// origins are permitted and no external hosts are stubbed. We also verify that
// the self-hosted `/fonts/fonts.css` stylesheet and `.woff2` binaries actually
// arrived so macOS and Linux audit identical typography.
console.log('\n    isolated   what the walk reached, and whether the self-hosted type arrived');
if (leaks.size === 0) {
  console.log(
    '      \u2713 zero external network requests (self-hosted fonts, sprites, and local SDF glyphs)',
  );
} else {
  for (const [origin, n] of [...leaks.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`      \u2717 ${origin}  \u00d7${n}`);
    const reasons = leakDetails.get(origin);
    if (reasons) {
      for (const [reason, count] of [...reasons.entries()].sort((a, b) => b[1] - a[1]))
        console.log(`          ${reason}  \u00d7${count}`);
    }
  }
  console.log('        Any external origin means the app or gate depends on');
  console.log('        external egress. Self-host the asset or remove the fetch.');
}
const fontsOk = fontHealth.get('ok') ?? 0;
const fontsCss = fontHealth.get('css') ?? 0;
const fontsWoff2 = fontHealth.get('woff2') ?? 0;
const fontsBad = fontHealth.get('bad') ?? 0;
const fontsHealthy = fontsOk > 0 && fontsCss > 0 && fontsWoff2 > 0 && fontsBad === 0;
if (fontsHealthy) {
  console.log(
    `      \u2713 self-hosted webfonts arrived: ${fontsCss} stylesheet(s), ${fontsWoff2} woff2 face(s), none failed`,
  );
} else {
  console.log(
    `      \u2717 self-hosted webfonts did not arrive: ${fontsCss} css, ${fontsWoff2} woff2, ${fontsBad} failed`,
  );
  for (const [reason, count] of [...fontFailures.entries()].sort((a, b) => b[1] - a[1]))
    console.log(`          ${reason}  \u00d7${count}`);
  console.log('        The audit measures boxes and the face sizes them, so missing');
  console.log('        local fonts fall back to OS fonts that differ between macOS and Linux.');
}

// The probe reports on every run, clean or not: a probe that has silently
// stopped publishing looks exactly like a map with nothing wrong with it.
console.log('\n    map         what the map drew, not how it looks (sand-pmz.9.2)');
if (probeMissing) {
  console.log('      ✗ no cell published a probe — the app is not publishing, or');
  console.log('        window.__sandtableProbe is no longer read. The map assertion');
  console.log('        above is checking nothing. See src/engine/map-probe.ts.');
} else {
  console.log(
    `      ✓ ${probed} cell(s) probed; widest single path ${widestSeen.span.toFixed(1)}° ` +
      `of ${MAX_PATH_SPAN}° allowed`,
  );
  console.log(`        (${widestSeen.layer} in ${widestSeen.cell})`);
}

console.log('\n  REPORTED — printed every run, never fatal\n');
if (advisory.length === 0) {
  console.log('    ✓ none');
} else {
  const total = advisory.reduce((n, e) => n + e.n, 0);
  const kinds = [...new Set(advisory.map((e) => e.kind))];
  console.log(
    `    ${total} finding(s) across ${advisory.length} element(s), of ${kinds.length} kind(s):` +
      `\n      ${kinds.join(', ')}` +
      "\n    Each has exemptions the gate cannot see — ADR 0010's type floor" +
      '\n    (docs/accessibility.md), and a pack that has no geometry yet.',
  );
  for (const e of advisory)
    console.log(`      · ${e.kind.padEnd(16)} ${e.el}  ×${e.n}  | ${e.detail}`);
}
if (stale.length) {
  console.log(
    `\n    baseline    ${stale.length} allowance(s) no longer occur — drop them from` +
      '\n                scripts/visual-baseline.json:',
  );
  for (const a of stale) console.log(`      · ${a.kind} ${a.el}`);
}

if (unclassified.length) {
  console.log('\n  UNCLASSIFIED — the gate cannot rule on these\n');
  for (const k of unclassified) console.log(`      ? ${k}`);
  console.log(
    '\n    A defect kind with no entry in SEVERITY (scripts/visual-check.mjs).' +
      '\n    Give it one, with a sentence saying whether it blocks and why.',
  );
}

// ── the verdict ────────────────────────────────────────────────────────────
// Worst first, and breakage outranks a misconfigured gate: a dead scene is a
// dead scene whatever the severity table says, and it is the more actionable
// of the two. An unclassified kind outranks a structural finding, because
// until it is classified the structural tier is not known to be complete —
// and a silent probe joins it there for the same reason: an assertion that is
// checking nothing does not make the tier below it trustworthy.
const code = breakage.length
  ? EXIT.breakage
  : unclassified.length || probeMissing || leaks.size || !fontsHealthy
    ? EXIT.misconfigured
    : structural.length
      ? EXIT.structural
      : EXIT.clean;

const REPORT = opt('report');
if (REPORT) {
  writeFileSync(
    REPORT,
    JSON.stringify(
      {
        verdict: {
          exit: code,
          cells,
          blocking: { breakage: breakage.length, structural: structural.length },
          reported: advisory.reduce((n, e) => n + e.n, 0),
          unclassified,
          leaks: Object.fromEntries(leaks),
          leakDetails: Object.fromEntries(
            [...leakDetails.entries()].map(([origin, reasons]) => [
              origin,
              Object.fromEntries(reasons),
            ]),
          ),
          fonts: Object.fromEntries(fontHealth),
          fontFailures: Object.fromEntries(fontFailures),
        },
        blocking: { breakage, structural },
        reported: advisory,
        cells: report,
      },
      null,
      2,
    ) + '\n',
  );
}

if (code === EXIT.clean) {
  console.log(
    '\n  ✓ nothing blocking: every scene rendered, no console errors, no structural' +
      '\n    defect off the baseline. A green run does not prove the design is' +
      "\n    unchanged, or that what the map drew is right — ADR 0011, 'What a green" +
      "\n    run does not prove'.",
  );
  process.exit(EXIT.clean);
}

const n =
  code === EXIT.misconfigured
    ? unclassified.length + leaks.size + (probeMissing ? 1 : 0) + (fontsHealthy ? 0 : 1)
    : breakage.length + structural.length;
console.log(
  `\n${n} blocking problem(s), exit ${code}. If a structural one is a deliberate design` +
    '\ndecision, add it to scripts/visual-baseline.json with a reason; otherwise fix it.',
);
process.exit(code);
