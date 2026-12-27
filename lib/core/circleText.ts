/**
 * Letters around a circle, placed one glyph at a time.
 *
 * Replaces Skia's <TextPath>. In react-native-skia 2.2.12 its native code
 * loops over the text's UTF-8 *bytes* but reads a list holding one width per
 * *glyph*. "·" is two bytes, so every Core readout read past the end of that
 * list, got a garbage distance and threw on the UI thread, which closes the app.
 */
export interface GlyphPlacement {
  glyph: number;
  /** Rotation and position, in Skia's RSXform order. */
  scos: number;
  ssin: number;
  tx: number;
  ty: number;
}

/** Clockwise from 3 o'clock, stopping before the text would meet its own start. */
export function glyphsOnCircle(glyphs: number[], widths: number[], c: number, r: number): GlyphPlacement[] {
  if (!(r > 0) || !Number.isFinite(c)) return [];
  const round = 2 * Math.PI * r;
  const placed: GlyphPlacement[] = [];
  let start = 0;
  for (let i = 0; i < glyphs.length; i += 1) {
    const width = widths[i];
    if (width === undefined || !Number.isFinite(width) || width < 0) break;
    if (start + width > round) break;
    const angle = (start + width / 2) / r;
    const scos = -Math.sin(angle);
    const ssin = Math.cos(angle);
    placed.push({
      glyph: glyphs[i]!,
      scos,
      ssin,
      tx: c + r * Math.cos(angle) - (width / 2) * scos,
      ty: c + r * Math.sin(angle) - (width / 2) * ssin,
    });
    start += width;
  }
  return placed;
}
