// Turns sheets into a PDF whose pages have the exact paper size.
import { readFile } from 'node:fs/promises'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import sharp, { type OverlayOptions } from 'sharp'
import { applyMatrix, colorMatrix, isNeutral } from '../shared/color.ts'
import { CAPTION_FONT, captionSize, placePhoto, type Placed, type Sheet } from '../shared/geometry.ts'
import { photoFile } from './store.ts'

const DPI = 360 // Epson photo printers work in multiples of 360.
const px = (mm: number) => Math.round((mm / 25.4) * DPI)
const SRGB_PROFILE = '/System/Library/ColorSync/Profiles/sRGB Profile.icc'

const escapeXml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')

async function renderPhoto({ item, photo, slot }: Placed): Promise<OverlayOptions> {
  // The visible part of the photo, on the sheet and then in the pixels of the rotated photo.
  const dest = placePhoto(photo, item, slot)
  const left = Math.max(dest.x, slot.x), top = Math.max(dest.y, slot.y)
  const right = Math.min(dest.x + dest.w, slot.x + slot.w), bottom = Math.min(dest.y + dest.h, slot.y + slot.h)

  const { data, info } = await sharp(photoFile(photo.id, 'original')).autoOrient()
    .flatten({ background: '#fff' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true })
  const raw = { width: info.width, height: info.height, channels: info.channels }
  const turned = item.rotation
    ? await sharp(data, { raw }).rotate(item.rotation).raw().toBuffer({ resolveWithObject: true })
    : { data, info }

  const { width: tw, height: th } = turned.info
  const within = (v: number, max: number) => Math.min(Math.max(Math.round(v), 0), max)
  const sx = within(((left - dest.x) / dest.w) * tw, tw - 1)
  const sy = within(((top - dest.y) / dest.h) * th, th - 1)
  const sw = Math.max(1, within(((right - dest.x) / dest.w) * tw, tw) - sx)
  const sh = Math.max(1, within(((bottom - dest.y) / dest.h) * th, th) - sy)
  const width = Math.max(1, px(right) - px(left)), height = Math.max(1, px(bottom) - px(top))

  const pixels = await sharp(turned.data, { raw: { width: tw, height: th, channels: turned.info.channels } })
    .extract({ left: sx, top: sy, width: sw, height: sh })
    .resize(width, height, { fit: 'fill' }).raw().toBuffer()
  if (!isNeutral(item.adjust)) applyMatrix(pixels, colorMatrix(item.adjust))
  return { input: pixels, raw: { width, height, channels: 3 }, left: px(left), top: px(top) }
}

function renderCaption({ item, slot }: Placed): OverlayOptions[] {
  if (!slot.caption || !item.caption.trim()) return []
  const { x, y, w, h } = slot.caption
  const size = captionSize(item.caption, slot.caption)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px(w)}" height="${px(h)}" viewBox="0 0 ${w} ${h}">
    <text x="${w / 2}" y="${h / 2 + size * 0.35}" text-anchor="middle" font-family="${CAPTION_FONT}"
      font-size="${size}" fill="#222">${escapeXml(item.caption)}</text></svg>`
  return [{ input: Buffer.from(svg), left: px(x), top: px(y) }]
}

export async function renderSheet(sheet: Sheet): Promise<Buffer> {
  const layers: OverlayOptions[] = []
  for (const placed of sheet.placed) {
    layers.push(await renderPhoto(placed), ...renderCaption(placed))
  }
  const page = await sharp({
    create: { width: px(sheet.width), height: px(sheet.height), channels: 3, background: '#fff' },
  }).composite(layers).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  // Printers feed paper in portrait, so a landscape sheet is turned here and not left to the driver.
  return sharp(page.data, { raw: { width: page.info.width, height: page.info.height, channels: 3 } })
    .rotate(sheet.landscape ? 90 : 0)
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()
}

export async function renderPdf(sheets: Sheet[]): Promise<Buffer> {
  const doc = await PDFDocument.create()
  doc.setTitle('Photo print')
  const profile = await readFile(SRGB_PROFILE).catch(() => null)
  const colorSpace = profile && doc.context.obj([
    PDFName.of('ICCBased'), doc.context.register(doc.context.flateStream(profile, { N: 3 })),
  ])
  for (const sheet of sheets) {
    const [w, h] = sheet.landscape ? [sheet.height, sheet.width] : [sheet.width, sheet.height]
    const size: [number, number] = [(w / 25.4) * 72, (h / 25.4) * 72]
    const image = await doc.embedJpg(await renderSheet(sheet))
    doc.addPage(size).drawImage(image, { x: 0, y: 0, width: size[0], height: size[1] })
    await image.embed()
    const stream = doc.context.lookup(image.ref)
    if (colorSpace && stream instanceof PDFRawStream) stream.dict.set(PDFName.of('ColorSpace'), colorSpace)
  }
  return Buffer.from(await doc.save())
}
