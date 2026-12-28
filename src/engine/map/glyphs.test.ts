import { PbfReader } from 'pbf';
import { describe, expect, it } from 'vitest';
import { PACK_LAYERS } from '../layers/pack-layers.js';
import { encodeGlyphs, transformRequest } from './glyphs.js';
import { buildStyle } from './style.js';

describe('transformRequest', () => {
  const ask = (font: string) =>
    transformRequest(
      buildStyle().glyphs!.replace('{fontstack}', font).replace('{range}', '256-511'),
      'Glyphs',
    );

  it('answers here for every face a pack layer is set in', () => {
    const fonts = PACK_LAYERS.flatMap(
      (l) => (l.layout as { 'text-font'?: string[] } | undefined)?.['text-font'] ?? [],
    );
    expect(new Set(fonts).size).toBe(3);
    for (const font of fonts) expect(ask(font)).toEqual({ url: `pack-glyphs://${font}/256-511` });
    expect(ask('IBM%20Plex%20Sans%20Medium')?.url).toBe(
      'pack-glyphs://IBM Plex Sans Medium/256-511',
    );
  });

  it("leaves the basemap's faces, and everything that is not a glyph, alone", () => {
    expect(ask('Noto Sans Italic')).toBeUndefined();
    expect(transformRequest('https://x.test/IBM Plex Sans Medium/0-255.pbf', 'Tile')).toBe(
      undefined,
    );
  });
});

describe('encodeGlyphs', () => {
  it('writes the protocol buffer a glyph server would', () => {
    const glyph = {
      id: 0x2248, // ≈, two bytes of varint
      bitmap: Uint8Array.from({ length: 200 }, (_, i) => i),
      width: 14,
      height: 4,
      left: -1,
      top: -13,
      advance: 14,
    };
    const read = { name: '', range: '', glyphs: [] as Record<string, unknown>[] };
    new PbfReader(encodeGlyphs('Plex', '8704-8959', [glyph])).readFields((tag, _, pbf) => {
      if (tag !== 1) return;
      pbf.readMessage((field, out, p) => {
        if (field === 1) out.name = p.readString();
        else if (field === 2) out.range = p.readString();
        else if (field === 3) {
          const g: Record<string, unknown> = {};
          p.readMessage((k, o, q) => {
            if (k === 1) o['id'] = q.readVarint();
            else if (k === 2) o['bitmap'] = Uint8Array.from(q.readBytes());
            else if (k === 3) o['width'] = q.readVarint();
            else if (k === 4) o['height'] = q.readVarint();
            else if (k === 5) o['left'] = q.readSVarint();
            else if (k === 6) o['top'] = q.readSVarint();
            else if (k === 7) o['advance'] = q.readVarint();
          }, g);
          out.glyphs.push(g);
        }
      }, read);
    }, null);
    expect(read).toEqual({ name: 'Plex', range: '8704-8959', glyphs: [glyph] });
  });
});
