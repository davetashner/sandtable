// @vitest-environment node
/**
 * The real content/ tree must validate, and the committed JSON Schema must
 * match what the Zod definitions generate. Run by `npm test`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateContent } from '../src/packs/validate/validate.js';
import { boxContains, wrapLng } from '../src/engine/geo.js';
import { dwellMs, tourMs } from '../src/engine/tour-length.js';
import { readContent } from './lib/read-content.js';
import { staleSchemas } from './generate-schema.js';

/**
 * The map canvas during a tour, in CSS px, as measured in the running app. The
 * campaign and zoom-in views differ by a few px; each size is the smaller.
 */
const TOUR_MAP_VIEWPORTS = [
  { name: 'desktop-1440x900', width: 934, height: 621, margin: 24 },
  { name: 'desktop-1280x800', width: 799, height: 521, margin: 24 },
  { name: 'phone-390x844', width: 368, height: 420, margin: 24 },
] as const;

/** MapLibre GL Web Mercator Y pixel coordinate (512 px base tile size). */
function mercatorY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  const world = 512 * 2 ** zoom;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * world;
}

/**
 * Pixel offset of `[lng, lat]` from the camera centre, in the projection the
 * pack is drawn in, or `null` when the point is behind the globe's horizon.
 */
function projectOffsetPx(
  point: readonly [number, number],
  camera: { center: readonly [number, number]; zoom: number },
  projection: string | undefined,
  viewportHeight: number,
): { dx: number; dy: number } | null {
  const { center, zoom } = camera;
  const world = 512 * 2 ** zoom;
  const dLng = wrapLng(point[0] - center[0]);
  if (projection !== 'globe') {
    return {
      dx: (dLng / 360) * world,
      dy: mercatorY(point[1], zoom) - mercatorY(center[1], zoom),
    };
  }
  // MapLibre's vertical perspective: a sphere sized so that the scale at the
  // centre matches Mercator's, seen from 1.5 viewport heights above it.
  const rad = Math.PI / 180;
  const [lat, lat0, lng] = [point[1] * rad, center[1] * rad, dLng * rad];
  const radius = world / (2 * Math.PI) / Math.cos(lat0);
  const x = Math.cos(lat) * Math.sin(lng);
  const y = Math.sin(lat) * Math.cos(lat0) - Math.cos(lat) * Math.sin(lat0) * Math.cos(lng);
  const z = Math.sin(lat) * Math.sin(lat0) + Math.cos(lat) * Math.cos(lat0) * Math.cos(lng);
  const distance = 1.5 * viewportHeight;
  // Past the tangent from the eye, the point is over the horizon.
  if (z < radius / (radius + distance)) return null;
  const scale = (radius * distance) / (distance + radius * (1 - z));
  return { dx: x * scale, dy: -y * scale };
}

/** Whether narration names a place: "The Putilov Works" matches "the Putilov works". */
function narrates(narration: string, placeName: string): boolean {
  const key = placeName.replace(/^The /, '').split(' ').slice(0, 2).join(' ').toLowerCase();
  // "Honolulu time" is a clock, not somewhere the camera has to go.
  return narration
    .replace(/\b\w+ time\b/g, '')
    .toLowerCase()
    .includes(key);
}

/** The moment or span an event covers overlaps `[t0, t1]`. */
function activeIn(
  ev: { at?: string | undefined; timeRange?: { start: string; end: string } | undefined },
  t0: number,
  t1: number,
): boolean {
  const start = ev.at ?? ev.timeRange?.start;
  const end = ev.at ?? ev.timeRange?.end;
  return !!start && !!end && Date.parse(end) >= t0 && Date.parse(start) <= t1;
}

/** Waypoints and interpolated [t0, t1] boundary positions for an animated path segment. */
function samplePathInWindow(
  waypoints: readonly (readonly [number, number, string, ...unknown[]])[],
  t0: number,
  t1: number,
): [number, number][] {
  if (waypoints.length === 0) return [];
  const start = Date.parse(waypoints[0]![2]);
  const end = Date.parse(waypoints[waypoints.length - 1]![2]);
  if (end < t0 || start > t1) return [];

  const points: [number, number][] = [];
  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i]!;
    const ti = Date.parse(wp[2]);
    if (ti >= t0 && ti <= t1) points.push([wp[0], wp[1]]);
    if (i + 1 < waypoints.length) {
      const next = waypoints[i + 1]!;
      const tNext = Date.parse(next[2]);
      for (const boundary of [t0, t1]) {
        if (ti < boundary && boundary < tNext) {
          const frac = (boundary - ti) / (tNext - ti);
          const dLng = wrapLng(next[0] - wp[0]);
          points.push([wrapLng(wp[0] + dLng * frac), wp[1] + (next[1] - wp[1]) * frac]);
        }
      }
    }
  }
  return points;
}

describe('content/', () => {
  const { content, problems } = readContent('content');
  const report = validateContent(content);

  it('validates with no errors', () => {
    const errors = [...problems, ...report.errors].map(
      (e) => `${e.path}${e.id ? ` [${e.id}]` : ''}: ${e.message}`,
    );
    expect(errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(content.packs.length).toBeGreaterThan(0);
  });

  it('1917-russian-revolution covers its entire historical timeline with zero dead zones', () => {
    const pack1917 = report.content.packs.find((p) => p.dir === '1917-russian-revolution');
    expect(pack1917).toBeDefined();

    const mainBeats = pack1917!.beats
      .filter((b) => !b.focus && (!b.branch || b.branch === pack1917!.pack.defaultBranch))
      .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));

    expect(mainBeats.length).toBeGreaterThanOrEqual(11);
    expect(Date.parse(mainBeats[0]!.from)).toBe(Date.parse(pack1917!.pack.timeRange.start));
    expect(Date.parse(mainBeats[mainBeats.length - 1]!.to)).toBe(
      Date.parse(pack1917!.pack.timeRange.end),
    );

    for (let i = 1; i < mainBeats.length; i++) {
      expect(
        Date.parse(mainBeats[i]!.from),
        `gap or overlap between ${mainBeats[i - 1]!.id} and ${mainBeats[i]!.id}`,
      ).toBe(Date.parse(mainBeats[i - 1]!.to));
    }

    for (const battle of pack1917!.battles) {
      const chapterBeats = pack1917!.beats
        .filter((b) => b.focus === battle.id)
        .sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
      expect(chapterBeats.length).toBeGreaterThan(0);
      expect(Date.parse(chapterBeats[0]!.from)).toBe(Date.parse(battle.timeRange.start));
      expect(Date.parse(chapterBeats[chapterBeats.length - 1]!.to)).toBe(
        Date.parse(battle.timeRange.end),
      );
    }
  });

  it('1917-russian-revolution cites the Molyneux chronology for every date it supplies', () => {
    const { cast, beats } = report.content.packs.find((p) => p.dir === '1917-russian-revolution')!;
    const trotsky = cast.find((c) => c.person === 'person:trotsky-leon')!;
    expect(trotsky.bio).toContain('4 September (O.S.),[^molyneux-2017]');
    expect(trotsky.sources.map((s) => s.source)).toContain('source:molyneux-2017');
    expect(beats.filter((b) => b.body.includes('[^molyneux-2017]')).map((b) => b.id)).toEqual([
      '1917-russian-revolution:beat-the-july-days',
      '1917-russian-revolution:beat-kerensky-and-the-summer-deadlock',
    ]);
  });

  it('1941-pearl-harbor tour sources the sailing hour and reconciles the aircraft losses', () => {
    const { tours, links, decisions } = report.content.packs.find(
      (p) => p.dir === '1941-pearl-harbor',
    )!;
    const steps = tours[0]!.steps;
    const sailing = steps.find((s) => s.id === 'hitokappu-bay')!;
    // Monograph No. 97 gives the date and speed, not the hour.
    expect(sailing.narration).toContain('At 0600 on 26 November');
    expect(sailing.narration).toContain('[^pearl-harbor-attack-exhibit-8]');
    expect(links.find((l) => l.id === sailing.card)!.evidence.map((e) => e.source)).toContain(
      'source:pearl-harbor-attack-exhibit-8',
    );

    // The next step opens a card that says "about fifty"; this one must give both figures.
    const losses = steps.findIndex((s) => s.id === 'one-oclock-washington');
    expect(steps[losses]!.narration).toMatch(
      /29 Japan conceded,\[\^arakaki-kuborn-1991\].*about fifty.*\[\^morton-1962\]/,
    );
    const decision = decisions.find((d) => d.id === steps[losses + 1]!.card)!;
    expect(decision.question).toContain('about fifty aircraft');
  });

  it('1917-russian-revolution reader-facing prose has zero meta-leakage and concise beats', () => {
    const dir = 'content/eras/1917-russian-revolution';
    const files = [
      ...readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => join(dir, f)),
      ...readdirSync(join(dir, 'beats'))
        .filter((f) => f.endsWith('.md'))
        .map((f) => join(dir, 'beats', f)),
    ];

    const banned =
      /\b(?:this pack|the pack|pack's|this project|borrow-only|from here|pack README|pace check|sand-[a-z0-9]+|ADR|403)\b|docs\//i;
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      expect(text, `meta-leakage found in ${file}`).not.toMatch(banned);
    }

    // The bibliography prints the notes of every work the era cites.
    const cited = new Set(
      files.flatMap((file) =>
        [...readFileSync(file, 'utf8').matchAll(/\bsource:([a-z0-9-]+)/g)].map((m) => m[1]!),
      ),
    );
    expect(cited.size).toBeGreaterThan(15);
    const leaking = [...cited].filter((id) => {
      const source = JSON.parse(
        readFileSync(join('content/shared/sources', `${id}.json`), 'utf8'),
      ) as { notes?: string };
      return banned.test(source.notes ?? '');
    });
    expect(leaking, 'meta-leakage in the notes of cited sources').toEqual([]);

    const pack1917 = report.content.packs.find((p) => p.dir === '1917-russian-revolution');
    for (const beat of pack1917!.beats) {
      const words = beat.body
        .replace(/\[\^[^\]]+\]/g, '')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .trim()
        .split(/\s+/)
        .filter(Boolean).length;
      expect(words, `${beat.id} word count (${words})`).toBeGreaterThanOrEqual(180);
      expect(words, `${beat.id} word count (${words})`).toBeLessThanOrEqual(260);
    }
  });

  it.each(['1941-pearl-harbor', '1917-russian-revolution'])(
    '%s ships a 6-8 min map-choreographed guided tour with in-bounds cameras and verified pack sources',
    (dir) => {
      const pack = report.content.packs.find((p) => p.dir === dir);
      expect(pack).toBeDefined();
      expect(pack!.tours.length).toBeGreaterThanOrEqual(1);
      const tour = pack!.tours[0]!;
      // The whole auto-advance schedule: playback, card reveals, decisions, step ends.
      const minutes = tourMs(tour, pack!.decisions) / 60_000;
      expect(minutes, `${dir} minutes`).toBeGreaterThanOrEqual(6);
      expect(minutes, `${dir} minutes`).toBeLessThanOrEqual(8);
      // A shortened hold never moves on before the narration can be read.
      for (const step of tour.steps) {
        const onScreen = tourMs({ ...tour, steps: [step] }, pack!.decisions);
        expect(onScreen, `${dir}/${step.id} time on screen`).toBeGreaterThanOrEqual(
          dwellMs(step.narration),
        );
      }

      const battlesById = new Map(pack!.battles.map((b) => [b.id, b]));
      const placesById = new Map(report.content.shared.places.map((p) => [p.id, p]));
      const usedSources = new Set<string>();
      const misframed: string[] = [];
      let prevAt = -Infinity;

      for (const step of tour.steps) {
        const at = Date.parse(step.at);
        expect(at, `${dir}/${step.id} timestamp order`).toBeGreaterThanOrEqual(prevAt);
        prevAt = at;

        expect(step.camera, `${dir}/${step.id} explicit camera framing`).toBeDefined();
        const region = step.focus ? battlesById.get(step.focus)!.region : pack!.pack.region;
        expect(
          boxContains(region, step.camera!.center),
          `${dir}/${step.id} camera ${JSON.stringify(step.camera!.center)} inside region`,
        ).toBe(true);

        const end = step.playUntil ? Date.parse(step.playUntil) : at;

        const inFrame: { id: string; point: readonly [number, number] }[] = [];

        // Every animated campaign route/track visible during a campaign playback step.
        if (step.playUntil && !step.focus) {
          const branch = step.branch ?? pack!.pack.defaultBranch;
          const paths = [
            ...pack!.routes.map((r) => ({ id: r.id, branch: r.branch, waypoints: r.waypoints })),
            ...pack!.tracks.map((t) => ({ id: t.id, branch: undefined, waypoints: t.waypoints })),
          ];
          for (const path of paths) {
            if ((path.branch ?? pack!.pack.defaultBranch) !== branch) continue;
            for (const point of samplePathInWindow(path.waypoints, at, end)) {
              inFrame.push({ id: path.id, point });
            }
          }
        }

        // Every event under way during the step: a battle's own, and the pack's
        // where they fall inside the step's region. On the campaign map a span
        // can be running on the far side of the theatre, so there an event only
        // counts when the narration names its place.
        const battle = step.focus ? battlesById.get(step.focus)! : undefined;
        for (const ev of [...(battle?.events ?? []), ...pack!.events]) {
          if (!activeIn(ev, at, end)) continue;
          const place = ev.place ? placesById.get(ev.place) : undefined;
          const point = ev.lngLat ?? place?.lngLat;
          if (!point || !boxContains(region, point)) continue;
          if (!battle && !(place && narrates(step.narration, place.name))) continue;
          inFrame.push({ id: ev.id, point });
        }

        // Every place the battle links and this step's narration names, short of a
        // whole city: a close-up on one palace is still in Petrograd.
        for (const id of battle?.links?.places ?? []) {
          const place = placesById.get(id)!;
          if (place.kind !== 'city' && narrates(step.narration, place.name))
            inFrame.push({ id, point: place.lngLat });
        }

        if (dir === '1941-pearl-harbor' && step.id === 'wider-offensive') {
          // This battle embeds no events; without the pack's, nothing is checked.
          expect(inFrame.map((p) => p.id)).toContain('1941-pearl-harbor:event-wake-attacked');
        }

        for (const { id, point } of inFrame) {
          for (const vp of TOUR_MAP_VIEWPORTS) {
            const px = projectOffsetPx(point, step.camera!, pack!.pack.projection, vp.height);
            const maxX = vp.width / 2 - vp.margin;
            const maxY = vp.height / 2 - vp.margin;
            if (px && Math.abs(px.dx) <= maxX && Math.abs(px.dy) <= maxY) continue;
            const where = px
              ? `${Math.round(px.dx)},${Math.round(px.dy)}px (limit ${maxX},${maxY})`
              : 'behind the horizon';
            misframed.push(`${step.id}: ${id} ${JSON.stringify(point)} ${vp.name} ${where}`);
          }
        }

        for (const m of step.narration.matchAll(/\[\^([^\]\s]+)\]/g)) {
          usedSources.add(`source:${m[1]}`);
        }
      }

      expect(misframed, `${dir} points outside the tour camera`).toEqual([]);

      // Every declared tour source is cited in step narration and belongs to the pack's own sources.
      const eraText = [
        ...readdirSync(join('content/eras', dir))
          .filter((f) => f.endsWith('.json') && f !== 'tours.json')
          .map((f) => readFileSync(join('content/eras', dir, f), 'utf8')),
        ...readdirSync(join('content/eras', dir, 'beats'))
          .filter((f) => f.endsWith('.md'))
          .map((f) => readFileSync(join('content/eras', dir, 'beats', f), 'utf8')),
      ].join('\n');
      const packSources = new Set(eraText.match(/\bsource:[a-z0-9-]+\b/g) ?? []);

      for (const c of tour.sources) {
        expect(usedSources.has(c.source), `${dir} unused tour source ${c.source}`).toBe(true);
        expect(packSources.has(c.source), `${dir} tour source ${c.source} in pack`).toBe(true);
      }
    },
  );
});

describe('schema/', () => {
  it('is up to date with src/packs/schema (run `npm run schema`)', () => {
    expect(staleSchemas('schema')).toEqual([]);
  });
});
