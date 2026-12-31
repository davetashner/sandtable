import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  easeInOut,
  easeOut,
  EASING_CURVES,
  MOTION,
  motionDuration,
  prefersReducedMotion,
  REDUCED_MOTION_QUERY,
} from './motion.js';

function walkCss(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkCss(full));
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out.sort();
}

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

const MOTION_PROP =
  /\b(transition|transition-duration|transition-delay|transition-timing-function|animation|animation-duration|animation-delay|animation-timing-function|animation-iteration-count)\s*:\s*([^;{}]+);/g;

/**
 * Find every CSS block with its enclosing `@media` condition (if any), so the
 * audit can verify that `@keyframes` animations are opt-in under
 * `prefers-reduced-motion: no-preference`.
 */
function parseMotionDeclarations(css: string): {
  prop: string;
  value: string;
  media: string | undefined;
}[] {
  const clean = stripComments(css);
  const out: { prop: string; value: string; media: string | undefined }[] = [];
  const stack: { media: string | undefined }[] = [];
  let i = 0;
  let pendingMedia: string | undefined;
  let chunkStart = 0;

  const scanChunk = (chunk: string, media: string | undefined) => {
    for (const m of chunk.matchAll(MOTION_PROP)) {
      out.push({ prop: m[1]!, value: m[2]!.trim(), media });
    }
  };

  while (i < clean.length) {
    const ch = clean[i]!;
    if (ch === '{') {
      const header = clean.slice(chunkStart, i).trim();
      const mediaMatch = header.match(/@media\s+([^{]+)/);
      if (mediaMatch) {
        pendingMedia = mediaMatch[1]!.replace(/\s+/g, ' ').trim();
      } else {
        // Declarations before `{` (if any) belong to the enclosing block.
        scanChunk(clean.slice(chunkStart, i), stack.at(-1)?.media);
      }
      stack.push({ media: pendingMedia ?? stack.at(-1)?.media });
      pendingMedia = undefined;
      chunkStart = i + 1;
    } else if (ch === '}') {
      scanChunk(clean.slice(chunkStart, i), stack.at(-1)?.media);
      stack.pop();
      chunkStart = i + 1;
    }
    i++;
  }
  return out;
}

describe('motion tokens and curves (sand-neh.4)', () => {
  it('syncs every duration and easing token into src/styles/tokens.css', () => {
    const css = readFileSync('src/styles/tokens.css', 'utf8');
    expect(css).toContain(`--dur-fast: ${MOTION.duration.fast}ms;`);
    expect(css).toContain(`--dur-base: ${MOTION.duration.base}ms;`);
    expect(css).toContain(`--dur-stagger: ${MOTION.duration.stagger}ms;`);
    expect(css).toContain(`--dur-pulse: ${MOTION.duration.pulse}ms;`);
    expect(css).toContain(`--dur-camera: ${MOTION.duration.camera}ms;`);
    expect(css).toContain(`--dur-camera-narrated: ${MOTION.duration.cameraNarrated}ms;`);
    expect(css).toContain(`--ease-out: ${MOTION.easing.out};`);
    expect(css).toContain(`--ease-in-out: ${MOTION.easing.inOut};`);
  });

  it('easeOut and easeInOut are monotonic, bounded [0, 1], with zero overshoot', () => {
    for (const fn of [easeOut, easeInOut]) {
      expect(fn(-1)).toBe(0);
      expect(fn(0)).toBe(0);
      expect(fn(1)).toBe(1);
      expect(fn(2)).toBe(1);
      let prev = -1;
      for (let step = 0; step <= 20; step++) {
        const y = fn(step / 20);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(1);
        expect(y).toBeGreaterThanOrEqual(prev);
        prev = y;
      }
    }
    // easeOut departs briskly and settles gently.
    expect(easeOut(0.5)).toBeGreaterThan(0.5);
    // easeInOut is symmetrical about 0.5 across the whole domain.
    expect(easeInOut(0.5)).toBeCloseTo(0.5, 10);
    for (const t of [0.1, 0.25, 0.4]) {
      expect(easeInOut(t) + easeInOut(1 - t)).toBeCloseTo(1, 9);
    }
  });

  it('matches the CSS cubic-bezier tokens in tokens.css point-for-point', () => {
    const css = readFileSync('src/styles/tokens.css', 'utf8');
    const parseBezier = (token: string): [number, number, number, number] => {
      const m = css.match(
        new RegExp(
          `${token}:\\s*cubic-bezier\\(\\s*([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)\\s*\\);`,
        ),
      );
      expect(m, `${token} must be a cubic-bezier(...) in tokens.css`).not.toBeNull();
      return [Number(m![1]), Number(m![2]), Number(m![3]), Number(m![4])];
    };
    const bezierPoint = (
      u: number,
      [x1, y1, x2, y2]: readonly [number, number, number, number],
    ) => {
      const mt = 1 - u;
      return {
        x: 3 * mt * mt * u * x1 + 3 * mt * u * u * x2 + u * u * u,
        y: 3 * mt * mt * u * y1 + 3 * mt * u * u * y2 + u * u * u,
      };
    };

    const pairs: [string, readonly [number, number, number, number], (t: number) => number][] = [
      ['--ease-out', EASING_CURVES.out, easeOut],
      ['--ease-in-out', EASING_CURVES.inOut, easeInOut],
    ];
    for (const [token, points, fn] of pairs) {
      const parsed = parseBezier(token);
      expect(parsed).toEqual([...points]);
      for (let step = 0; step <= 20; step++) {
        const { x, y } = bezierPoint(step / 20, parsed);
        expect(fn(x)).toBeCloseTo(y, 8);
      }
    }
    // --ease-in-out control points are themselves symmetrical around (0.5, 0.5).
    const [ix1, iy1, ix2, iy2] = parseBezier('--ease-in-out');
    expect(ix1 + ix2).toBeCloseTo(1, 10);
    expect(iy1 + iy2).toBeCloseTo(1, 10);
  });

  describe('prefersReducedMotion and motionDuration', () => {
    const originalMatchMedia = window.matchMedia;
    afterEach(() => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    });

    it('returns false and preserves positive durations when matchMedia is absent or false', () => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: undefined,
      });
      expect(prefersReducedMotion()).toBe(false);
      expect(motionDuration(MOTION.duration.camera)).toBe(MOTION.duration.camera);
      expect(motionDuration(0)).toBe(0);
      expect(motionDuration(-50)).toBe(0);
    });

    it('reads prefers-reduced-motion live and zeroes durations under reduce', () => {
      let reduced = false;
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: (q: string) => ({ matches: q === REDUCED_MOTION_QUERY && reduced, media: q }),
      });
      expect(prefersReducedMotion()).toBe(false);
      expect(motionDuration(MOTION.duration.base)).toBe(MOTION.duration.base);

      reduced = true;
      expect(prefersReducedMotion()).toBe(true);
      expect(motionDuration(MOTION.duration.base)).toBe(0);
      expect(motionDuration(MOTION.duration.camera)).toBe(0);
    });
  });
});

describe('component library CSS motion audit (sand-neh.4)', () => {
  it('global.css holds the single reduced-motion reset and shared panel-enter keyframe', () => {
    const css = stripComments(readFileSync('src/styles/global.css', 'utf8'));
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('animation-duration: 0.001ms !important');
    expect(css).toContain('animation-delay: 0ms !important');
    expect(css).toContain('animation-iteration-count: 1 !important');
    expect(css).toContain('transition-duration: 0.001ms !important');
    expect(css).toContain('transition-delay: 0ms !important');
    expect(css).toContain('scroll-behavior: auto !important');
    expect(css).toContain('@keyframes panel-enter');
  });

  it('uses only motion tokens (no raw durations, raw easings, or infinite loops) and gates animations', () => {
    const violations: string[] = [];
    for (const file of walkCss('src')) {
      if (file === 'src/styles/tokens.css') continue;
      const css = readFileSync(file, 'utf8');
      for (const { prop, value, media } of parseMotionDeclarations(css)) {
        // The single global reduced-motion reset in global.css is allowed to
        // write literal 0.001ms / 0ms / 1.
        if (file === 'src/styles/global.css' && media?.includes('prefers-reduced-motion: reduce')) {
          continue;
        }
        if (/\binfinite\b/i.test(value)) {
          violations.push(`${file}: infinite animation forbidden (${prop}: ${value})`);
        }
        if (/\b\d+(?:\.\d+)?m?s\b/.test(value)) {
          violations.push(`${file}: raw duration literal — use var(--dur-*) (${prop}: ${value})`);
        }
        if (/(?:^|[\s,])(ease|ease-in|ease-out|ease-in-out|linear)(?=$|[\s,])/.test(value)) {
          violations.push(`${file}: raw easing keyword — use var(--ease-*) (${prop}: ${value})`);
        }
        if (/cubic-bezier\(/i.test(value)) {
          violations.push(`${file}: raw cubic-bezier — use var(--ease-*) (${prop}: ${value})`);
        }
        if (prop === 'animation' && value !== 'none') {
          if (!media?.includes('prefers-reduced-motion: no-preference')) {
            violations.push(
              `${file}: animation must be gated inside @media (prefers-reduced-motion: no-preference) (${prop}: ${value})`,
            );
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
