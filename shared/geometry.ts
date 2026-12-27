// Sheet geometry in millimetres. The browser preview and the print renderer both use this file,
// which is what keeps the preview and the paper identical.
import type { Item, Layout, Paper, Photo, Project, Settings } from './types.ts'

export interface Rect { x: number; y: number; w: number; h: number }
export interface Slot extends Rect { caption?: Rect }
export interface Placed { item: Item; photo: Photo; slot: Slot }
export interface Sheet { width: number; height: number; landscape: boolean; placed: Placed[] }

const GRIDS: Partial<Record<Layout, [cols: number, rows: number]>> = {
  grid2: [1, 2], grid4: [2, 2], grid6: [2, 3], grid9: [3, 3],
}

export function photosPerSheet(layout: Layout): number {
  const grid = GRIDS[layout]
  return grid ? grid[0] * grid[1] : 1
}

export function isBorderless(paper: Paper, settings: Settings): boolean {
  return settings.borderless && !!paper.borderless
}

/** Width lost at each edge, as a fraction of the page, because the driver enlarges borderless pages. */
export function trimFraction(paper: Paper, settings: Settings): number {
  if (!isBorderless(paper, settings)) return 0
  return (1 - 1 / paper.borderless!.scale) / 2
}

export function slotsFor(paper: Paper, settings: Settings, landscape: boolean): Slot[] {
  const W = landscape ? paper.height : paper.width
  const H = landscape ? paper.width : paper.height
  const unprintable = isBorderless(paper, settings) ? 0 : paper.unprintable
  if (settings.layout === 'full') {
    return [{ x: unprintable, y: unprintable, w: W - 2 * unprintable, h: H - 2 * unprintable }]
  }
  // A margin can never take more than a quarter of the short side, so slots stay usable.
  const m = Math.min(Math.max(settings.margin, unprintable), Math.min(W, H) / 4)
  if (settings.layout === 'border') return [{ x: m, y: m, w: W - 2 * m, h: H - 2 * m }]
  if (settings.layout === 'instant') {
    const strip = Math.max(H * 0.17, m)
    const w = W - 2 * m
    return [{ x: m, y: m, w, h: H - m - strip, caption: { x: m, y: H - strip, w, h: strip } }]
  }
  const [c, r] = GRIDS[settings.layout]!
  const [cols, rows] = landscape ? [r, c] : [c, r]
  const gap = Math.min(settings.gap, Math.min(W, H) / 10)
  const w = (W - 2 * m - gap * (cols - 1)) / cols
  const h = (H - 2 * m - gap * (rows - 1)) / rows
  return Array.from({ length: cols * rows }, (_, i) => ({
    x: m + (i % cols) * (w + gap), y: m + Math.floor(i / cols) * (h + gap), w, h,
  }))
}

/** Photo size after the user's rotation. */
export function rotatedSize(photo: Photo, item: Item): { w: number; h: number } {
  return item.rotation % 180 === 0
    ? { w: photo.width, h: photo.height }
    : { w: photo.height, h: photo.width }
}

/** Where the whole rotated photo lands on the sheet. The slot clips whatever is outside it. */
export function placePhoto(photo: Photo, item: Item, slot: Rect): Rect {
  const size = rotatedSize(photo, item)
  const sx = slot.w / size.w
  const sy = slot.h / size.h
  const scale = (item.fit === 'fill' ? Math.max(sx, sy) : Math.min(sx, sy)) * item.zoom
  const w = size.w * scale
  const h = size.h * scale
  return {
    x: slot.x + (slot.w - w) / 2 + item.panX * Math.max(0, (w - slot.w) / 2),
    y: slot.y + (slot.h - h) / 2 + item.panY * Math.max(0, (h - slot.h) / 2),
    w, h,
  }
}

export function effectiveDpi(photo: Photo, item: Item, slot: Rect): number {
  return rotatedSize(photo, item).w / (placePhoto(photo, item, slot).w / 25.4)
}

/** How badly photo shapes disagree with slot shapes. 0 means no cropping and no empty space. */
function mismatch(entries: { item: Item; photo: Photo }[], slots: Slot[]): number {
  return entries.reduce((sum, { item, photo }, i) => {
    const size = rotatedSize(photo, item)
    return sum + Math.abs(Math.log((size.w / size.h) / (slots[i].w / slots[i].h)))
  }, 0)
}

export function buildSheets(project: Project, photos: Photo[], paper: Paper): Sheet[] {
  const { settings } = project
  const byId = new Map(photos.map((p) => [p.id, p]))
  const queue = project.items.flatMap((item) => {
    const photo = byId.get(item.photoId)
    return photo ? Array.from({ length: item.copies }, () => ({ item, photo })) : []
  })
  const portrait = slotsFor(paper, settings, false)
  const landscape = slotsFor(paper, settings, true)
  const sheets: Sheet[] = []
  for (let i = 0; i < queue.length; i += portrait.length) {
    const group = queue.slice(i, i + portrait.length)
    const wide = settings.orientation === 'auto'
      ? mismatch(group, landscape) < mismatch(group, portrait)
      : settings.orientation === 'landscape'
    const slots = wide ? landscape : portrait
    sheets.push({
      width: wide ? paper.height : paper.width,
      height: wide ? paper.width : paper.height,
      landscape: wide,
      placed: group.map((g, n) => ({ ...g, slot: slots[n] })),
    })
  }
  return sheets
}

export const CAPTION_FONT = 'Helvetica Neue, Helvetica, Arial, sans-serif'

/** Font size in millimetres that keeps a caption on one line. */
export function captionSize(text: string, box: Rect): number {
  return Math.min(box.h * 0.32, box.w / (0.6 * Math.max(1, text.length)))
}
