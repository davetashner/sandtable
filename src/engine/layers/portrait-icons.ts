/**
 * Circular portrait icons for the commander layer (sand-1l0.27).
 *
 * The map draws icons from images, and the portraits in the media index are
 * rectangles. Cropping them round with `object-fit` is a CSS trick and there
 * is no CSS on a WebGL canvas, so each portrait is drawn once into an
 * offscreen canvas under a circular clip and its pixels handed to the map.
 * Done once per person and cached: the layer rebuilds on every tick.
 *
 * The focal point from the manifest is honoured, so a face stays in the
 * circle rather than being centred on a subject's chest — the same framing
 * the person cards use.
 */
import type { MapImage } from './pack-layers.js';

/** Across the token, in screen pixels: `COMMANDER_RADIUS` twice. */
const ACROSS = 26;

/**
 * Drawn at the size it will be shown. MapLibre's icon atlas has no mipmaps, so
 * a portrait much larger than its token would shimmer as the map moves.
 */
const pixelRatio = () =>
  Math.max(2, Math.ceil(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1));

export interface PortraitSource {
  /** Widest-enough derivative to draw from. */
  src: string;
  /** 0–1, from the manifest; defaults to the portrait rule of thirds. */
  focalPoint?: { x: number; y: number } | undefined;
}

/**
 * Loads and masks portraits, one per person, and calls `onReady` as each
 * lands so the caller can re-render. Everything is cached, including the
 * failures — a portrait that 404s must not be retried on every tick.
 */
export function createPortraitIcons(onReady: () => void) {
  const icons = new Map<string, MapImage>();
  const started = new Set<string>();

  const draw = (
    img: HTMLImageElement,
    focal: { x: number; y: number },
    ratio: number,
  ): ImageData | undefined => {
    const size = ACROSS * ratio;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.save();
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    // cover: scale so the shorter side fills, then slide to the focal point
    const scale = Math.max(size / img.width, size / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    const dx = (size - w) * focal.x;
    const dy = (size - h) * focal.y;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, dx, dy, w, h);
    ctx.restore();
    return ctx.getImageData(0, 0, size, size);
  };

  return {
    /** The masked portrait for a person, or undefined until it is ready. */
    get(personId: string): MapImage | undefined {
      return icons.get(personId);
    },
    /** Ask for a portrait; safe to call every render. */
    request(personId: string, source: PortraitSource | undefined) {
      if (!source || started.has(personId)) return;
      started.add(personId);
      if (typeof document === 'undefined') return;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const ratio = pixelRatio();
        const pixels = draw(img, source.focalPoint ?? { x: 0.5, y: 0.3 }, ratio);
        if (pixels) {
          icons.set(personId, {
            id: `portrait ${personId}`,
            pixelRatio: ratio,
            pixels: () => pixels,
          });
          onReady();
        }
      };
      // A portrait that will not load leaves the commander as a coloured disc;
      // `started` keeps it from being asked for again on the next tick.
      img.onerror = () => {};
      img.src = source.src;
    },
  };
}

export type PortraitIcons = ReturnType<typeof createPortraitIcons>;
