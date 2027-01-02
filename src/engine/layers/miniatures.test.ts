import { afterEach, describe, expect, it } from 'vitest';
import { haversineKm } from '../geo.js';
import { resetTokenColors } from './colors.js';
import {
  BATTLESHIP_ROW_BERTHS,
  BATTLESHIP_ROW_HULLS,
  buildMiniatureLayers,
  LIEGE_FORTS,
  miniaturesFor,
  type BattleshipRowBerthId,
} from './miniatures.js';

function metersBetween(a: readonly [number, number], b: readonly [number, number]): number {
  return haversineKm([a[0], a[1]], [b[0], b[1]]) * 1000;
}

afterEach(() => {
  document.documentElement.removeAttribute('style');
  resetTokenColors();
});

describe('miniaturesFor', () => {
  it('returns the Battleship Row hulls for 1941-pearl-harbor and its Oahu zoom-in', () => {
    const byPack = miniaturesFor({ packId: '1941-pearl-harbor' });
    const byFocus = miniaturesFor({ focusId: '1941-pearl-harbor:oahu' });
    expect(byPack).toEqual(byFocus);
    expect(BATTLESHIP_ROW_HULLS).toHaveLength(8);
    expect(byPack.every((p) => p.site === 'battleship-row')).toBe(true);

    // Every moored hull produces stacked base + mid tiers, and battleships add crown towers
    const ids = new Set(byPack.map((p) => p.id));
    expect(ids.has('uss-arizona#hull')).toBe(true);
    expect(ids.has('uss-arizona#super')).toBe(true);
    expect(ids.has('uss-arizona#bridge')).toBe(true);
    expect(ids.has('uss-vestal#hull')).toBe(true);
    expect(ids.has('uss-vestal#super')).toBe(true);
    expect(ids.has('uss-vestal#bridge')).toBe(false);

    // All polygons are valid closed rings in Pearl Harbor's East Loch off Ford Island
    for (const piece of byPack) {
      expect(piece.ring.length).toBeGreaterThanOrEqual(4);
      expect(piece.ring[0]).toEqual(piece.ring.at(-1));
      expect(piece.height).toBeGreaterThan(piece.base);
      for (const [lng, lat] of piece.ring) {
        expect(lng).toBeGreaterThan(-157.97);
        expect(lng).toBeLessThan(-157.93);
        expect(lat).toBeGreaterThan(21.35);
        expect(lat).toBeLessThan(21.38);
      }
    }
  });

  it('places every Battleship Row hull within tight metric tolerance of its surveyed F-3..F-8 berth', () => {
    // Independent reference coordinates from NOAA ENC / HAER HI-53 concrete mooring
    // quay pair midpoints and USGS SIR 2013-5096 Table 6 differential GPS (USS Arizona).
    const SURVEYED_QUAYS: Record<BattleshipRowBerthId, [number, number]> = {
      'F-8': [-157.94879, 21.36621],
      'F-7': [-157.95038, 21.365],
      'F-6': [-157.952, 21.36379],
      'F-5': [-157.9536, 21.36254],
      'F-3': [-157.95816, 21.35968],
    };
    const USGS_ARIZONA_MIDPOINT: [number, number] = [-157.950125, 21.364779];
    const USGS_ARIZONA_HEADING_DEG = 234.5;
    const F5_MISSOURI_BERTH: [number, number] = [-157.95344, 21.36209];

    // Every berth records a primary geographic source
    for (const berth of Object.values(BATTLESHIP_ROW_BERTHS)) {
      expect(berth.source.length).toBeGreaterThan(15);
    }

    // Berth-to-berth spacing along F-8 → F-7 → F-6 → F-5 matches ~700 ft (~215 m)
    const straightLine: BattleshipRowBerthId[] = ['F-8', 'F-7', 'F-6', 'F-5'];
    for (let i = 0; i < straightLine.length - 1; i++) {
      const a = BATTLESHIP_ROW_BERTHS[straightLine[i]!].quayCenter;
      const b = BATTLESHIP_ROW_BERTHS[straightLine[i + 1]!].quayCenter;
      const spacingM = metersBetween(a, b);
      expect(spacingM).toBeGreaterThan(210);
      expect(spacingM).toBeLessThan(220);
    }

    const byId = new Map(BATTLESHIP_ROW_HULLS.map((h) => [h.id, h]));

    // Every inboard hull lies 25–40 m SE outboard of its surveyed quay midpoint;
    // every outboard hull lies 55–80 m SE outboard of its quay midpoint and clear of its partner.
    for (const hull of BATTLESHIP_ROW_HULLS) {
      const quay = SURVEYED_QUAYS[hull.berth];
      const distM = metersBetween(hull.center, quay);
      if (hull.position === 'inboard') {
        expect(distM).toBeGreaterThan(25);
        expect(distM).toBeLessThan(40);
      } else {
        expect(distM).toBeGreaterThan(55);
        expect(distM).toBeLessThan(80);
        const partner = BATTLESHIP_ROW_HULLS.find(
          (other) => other.berth === hull.berth && other.position === 'inboard',
        )!;
        const pairSepM = metersBetween(hull.center, partner.center);
        expect(pairSepM).toBeGreaterThan((hull.beamM + partner.beamM) / 2);
        expect(pairSepM).toBeLessThan(42);
      }
      // Every hull sits SE of its concrete quay (in East Loch, not on Ford Island)
      expect(hull.center[0]).toBeGreaterThan(quay[0]);
      expect(hull.center[1]).toBeLessThan(quay[1]);
    }

    // USS Arizona matches USGS SIR 2013-5096 Table 6 differential GPS midpoint within 10 m
    // and aligns within 4° of the surveyed 234.5° wreck axis (pre-attack quay axis is 231.3°).
    const arizona = byId.get('uss-arizona')!;
    expect(metersBetween(arizona.center, USGS_ARIZONA_MIDPOINT)).toBeLessThan(10);
    expect(Math.abs(arizona.headingDeg - USGS_ARIZONA_HEADING_DEG)).toBeLessThan(4);

    // USS Maryland & USS Oklahoma lie directly at Berth F-5 (within 35 m of the modern F-5 pier berth)
    expect(metersBetween(byId.get('uss-maryland')!.center, F5_MISSOURI_BERTH)).toBeLessThan(35);
    expect(metersBetween(byId.get('uss-oklahoma')!.center, F5_MISSOURI_BERTH)).toBeLessThan(35);

    // USS California lies at Berth F-3 (within 40 m of the F-3 quays) and follows F-3's ~210° shore curve
    const california = byId.get('uss-california')!;
    expect(metersBetween(california.center, SURVEYED_QUAYS['F-3'])).toBeLessThan(40);
    expect(california.headingDeg).toBeGreaterThan(205);
    expect(california.headingDeg).toBeLessThan(215);
  });

  it('returns all twelve polygonal Brialmont forts for 1914-schlieffen-marne and Liège', () => {
    const byPack = miniaturesFor({ packId: '1914-schlieffen-marne' });
    const byFocus = miniaturesFor({ focusId: '1914:liege' });
    expect(byPack).toEqual(byFocus);
    expect(LIEGE_FORTS).toHaveLength(12);
    // 12 forts × 3 stacked tiers (glacis, massif, cupola)
    expect(byPack).toHaveLength(36);
    expect(byPack.every((p) => p.site === 'liege-forts')).toBe(true);

    for (const fort of LIEGE_FORTS) {
      const tiers = byPack.filter((p) => p.id.startsWith(`${fort.id}#`));
      expect(tiers.map((t) => t.tier)).toEqual(['base', 'mid', 'crown']);
      expect(tiers[0]!.base).toBe(0);
      expect(tiers[1]!.base).toBe(tiers[0]!.height);
      expect(tiers[2]!.base).toBe(tiers[1]!.height);
      expect(tiers[2]!.height).toBeGreaterThan(tiers[1]!.height);
    }

    // All fort coordinates lie tightly within the Liège fortress ring
    for (const piece of byPack) {
      expect(piece.ring[0]).toEqual(piece.ring.at(-1));
      for (const [lng, lat] of piece.ring) {
        expect(lng).toBeGreaterThan(5.44);
        expect(lng).toBeLessThan(5.73);
        expect(lat).toBeGreaterThan(50.54);
        expect(lat).toBeLessThan(50.73);
      }
    }
  });

  it('returns nothing for eras without flagship 3D miniatures', () => {
    expect(miniaturesFor({ packId: '1917-russian-revolution' })).toEqual([]);
    expect(miniaturesFor({})).toEqual([]);
  });
});

describe('buildMiniatureLayers', () => {
  it('emits a single fill-extrusion layer styled from theme tokens in light and dark modes', () => {
    const paint = (brass: string, brassDim: string, ink: string, panel: string) => {
      const root = document.documentElement;
      root.style.setProperty('--brass', brass);
      root.style.setProperty('--brass-dim', brassDim);
      root.style.setProperty('--ink', ink);
      root.style.setProperty('--panel', panel);
      resetTokenColors();
    };

    paint('#745519', '#b7a97c', '#241f16', '#efe9d8');
    const light = buildMiniatureLayers({ packId: '1941-pearl-harbor', theme: 'light' });
    expect(light).toHaveLength(1);
    expect(light[0]!.id).toBe('miniature-extrusions');
    expect(light[0]!.images).toEqual([]);
    const lightColors = new Set(light[0]!.features.map((f) => f.properties['color']));
    expect(lightColors.size).toBe(3);

    paint('#c9a24b', '#6e6142', '#e9e1cb', '#1a2228');
    const dark = buildMiniatureLayers({ packId: '1941-pearl-harbor', theme: 'dark' });
    const darkColors = new Set(dark[0]!.features.map((f) => f.properties['color']));
    expect(darkColors.size).toBe(3);
    expect(darkColors).not.toEqual(lightColors);
  });

  it('returns an empty array when the era has no miniatures', () => {
    expect(buildMiniatureLayers({ packId: '1915-attrition', theme: 'light' })).toEqual([]);
  });
});
