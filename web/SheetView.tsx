import { useId, useRef, type PointerEvent } from 'react'
import { colorMatrix, isNeutral } from '../shared/color.ts'
import { CAPTION_FONT, captionSize, effectiveDpi, placePhoto, type Placed, type Sheet } from '../shared/geometry.ts'
import type { Item } from '../shared/types.ts'

interface Props {
  sheet: Sheet
  trim: number
  /** Screen pixels per millimetre. */
  scale: number
  selected: string | null
  onSelect: (photoId: string) => void
  onChange: (photoId: string, change: Partial<Item>) => void
}

/** A sheet drawn in millimetres, from the same geometry the printer output uses. */
export function SheetView({ sheet, trim, scale, selected, onSelect, onChange }: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const { width: W, height: H } = sheet
  return (
    <svg ref={svg} className="sheet" viewBox={`0 0 ${W} ${H}`} style={{ width: W * scale, aspectRatio: `${W} / ${H}` }}>
      {sheet.placed.map((placed, i) => (
        <PhotoSlot key={i} placed={placed} selected={placed.photo.id === selected} onSelect={onSelect} onChange={onChange}
          pixelsPerMm={() => (svg.current?.getBoundingClientRect().width ?? W) / W} />
      ))}
      {trim > 0 && (
        <rect className="trim" x={W * trim} y={H * trim} width={W * (1 - 2 * trim)} height={H * (1 - 2 * trim)} />
      )}
    </svg>
  )
}

function PhotoSlot({ placed, selected, onSelect, onChange, pixelsPerMm }: {
  placed: Placed; selected: boolean; pixelsPerMm: () => number
} & Pick<Props, 'onSelect' | 'onChange'>) {
  const { item, photo, slot } = placed
  const id = useId()
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const dest = placePhoto(photo, item, slot)
  const cx = dest.x + dest.w / 2
  const cy = dest.y + dest.h / 2
  // The image is laid out unrotated around its centre, then turned.
  const sideways = item.rotation % 180 !== 0
  const w = sideways ? dest.h : dest.w
  const h = sideways ? dest.w : dest.h

  const move = (e: PointerEvent) => {
    const start = drag.current
    if (!start) return
    const pan = (from: number, pixels: number, overflow: number) =>
      overflow < 0.01 ? from : Math.min(1, Math.max(-1, from + pixels / pixelsPerMm() / (overflow / 2)))
    onChange(photo.id, {
      panX: pan(start.panX, e.clientX - start.x, dest.w - slot.w),
      panY: pan(start.panY, e.clientY - start.y, dest.h - slot.h),
    })
  }

  return (
    <g>
      <clipPath id={`${id}c`}><rect x={slot.x} y={slot.y} width={slot.w} height={slot.h} /></clipPath>
      {!isNeutral(item.adjust) && (
        <filter id={`${id}f`} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
          <feColorMatrix values={[...colorMatrix(item.adjust).map(([r, g, b, o]) => `${r} ${g} ${b} 0 ${o}`), '0 0 0 1 0'].join(' ')} />
        </filter>
      )}
      <g clipPath={`url(#${id}c)`} className="slot" tabIndex={0} role="button" aria-label={`Edit ${photo.name}`}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(photo.id) } }}
        onPointerDown={(e) => {
          onSelect(photo.id)
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, panX: item.panX, panY: item.panY }
        }}
        onPointerMove={move} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
        <rect x={slot.x} y={slot.y} width={slot.w} height={slot.h} fill="#fff" />
        <image href={`/api/photos/${photo.id}/preview`} x={cx - w / 2} y={cy - h / 2} width={w} height={h}
          preserveAspectRatio="none" transform={`rotate(${item.rotation} ${cx} ${cy})`}
          filter={isNeutral(item.adjust) ? undefined : `url(#${id}f)`} />
      </g>
      {slot.caption && item.caption.trim() && (
        <text x={slot.caption.x + slot.caption.w / 2} textAnchor="middle" fill="#222" fontFamily={CAPTION_FONT}
          y={slot.caption.y + slot.caption.h / 2 + captionSize(item.caption, slot.caption) * 0.35}
          fontSize={captionSize(item.caption, slot.caption)}>{item.caption}</text>
      )}
      {selected && <rect className="picked" x={slot.x} y={slot.y} width={slot.w} height={slot.h} />}
      {effectiveDpi(photo, item, slot) < 150 && (
        <g className="lowres" transform={`translate(${slot.x + slot.w - 5} ${slot.y + 5})`}>
          <title>Low resolution: this photo may look soft at this size</title>
          <circle r="3" /><text textAnchor="middle" y="1.5" fontSize="4.4">!</text>
        </g>
      )}
    </g>
  )
}
