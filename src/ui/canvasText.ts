type Surface = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const FONT_PIXELS = 100;

export interface Lettering {
  x: number;
  y: number;
  size: number;
  weight: number;
}

/**
 * Runs `draw` with a font of `size` in the units of the drawing.
 * Asked for a font under a few pixels, Chrome on Linux rounds the advance of each letter and they pile up or spread out. So the font is always large and the matrix shrinks it.
 */
export function withFont(canvas: Surface, { x, y, size, weight }: Lettering, draw: (unit: number) => void): void {
  const shrink = size / FONT_PIXELS;
  canvas.save();
  canvas.translate(x, y);
  canvas.scale(shrink, shrink);
  canvas.font = `${weight} ${FONT_PIXELS}px "IBM Plex Mono", monospace`;
  draw(1 / shrink);
  canvas.restore();
}
