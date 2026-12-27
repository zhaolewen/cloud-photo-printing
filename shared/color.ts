import type { Adjust } from './types.ts'

/** 3 rows of [r, g, b, offset] on 0..1 sRGB values. Used by SVG in the preview and by pixels in print. */
export type ColorMatrix = [number[], number[], number[]]

export function isNeutral(a: Adjust): boolean {
  return !a.brightness && !a.contrast && !a.saturation && !a.warmth
}

export function colorMatrix(a: Adjust): ColorMatrix {
  const gain = 1 + 0.5 * a.brightness
  const contrast = 1 + 0.6 * a.contrast
  const offset = 0.5 * (1 - contrast)
  const sat = 1 + a.saturation
  const luma = [0.2126, 0.7152, 0.0722]
  const tint = [1 + 0.15 * a.warmth, 1, 1 - 0.15 * a.warmth]
  // Order: brightness, contrast, saturation, warmth. Saturation keeps greys, so the offset passes through it.
  return tint.map((t, row) => [
    ...luma.map((l, col) => t * gain * contrast * (l * (1 - sat) + (row === col ? sat : 0))),
    t * offset,
  ]) as ColorMatrix
}

/** Applies the matrix in place to 8-bit RGB pixels. */
export function applyMatrix(px: Uint8Array, m: ColorMatrix): void {
  const [[a, b, c, d], [e, f, g, h], [i, j, k, l]] = m
  const d8 = d * 255 + 0.5, h8 = h * 255 + 0.5, l8 = l * 255 + 0.5
  const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)
  for (let p = 0; p < px.length; p += 3) {
    const r = px[p], gr = px[p + 1], bl = px[p + 2]
    px[p] = clamp(a * r + b * gr + c * bl + d8)
    px[p + 1] = clamp(e * r + f * gr + g * bl + h8)
    px[p + 2] = clamp(i * r + j * gr + k * bl + l8)
  }
}
