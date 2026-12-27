import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyMatrix, colorMatrix } from '../shared/color.ts'
import { buildSheets, effectiveDpi, placePhoto, slotsFor } from '../shared/geometry.ts'
import { DEFAULT_SETTINGS, LAYOUTS, newItem, NO_ADJUST, type Paper, type Photo } from '../shared/types.ts'

const paper: Paper = { id: 'P', label: 'P', width: 100, height: 150, unprintable: 3, borderless: { id: 'P.b', scale: 1.06 } }
const wide: Photo = { id: 'w', name: 'w', width: 3000, height: 2000 }
const tall: Photo = { id: 't', name: 't', width: 2000, height: 3000 }
const settings = { ...DEFAULT_SETTINGS }

test('slots stay on the page and do not overlap, in every layout', () => {
  for (const layout of LAYOUTS) for (const landscape of [false, true]) {
    const slots = slotsFor(paper, { ...settings, layout, margin: 50, gap: 30 }, landscape)
    const [W, H] = landscape ? [150, 100] : [100, 150]
    slots.forEach((s, i) => {
      assert.ok(s.w > 0 && s.h > 0 && s.x >= 0 && s.y >= 0 && s.x + s.w <= W + 1e-9 && s.y + s.h <= H + 1e-9, layout)
      for (const o of slots.slice(i + 1)) {
        assert.ok(s.x + s.w <= o.x + 1e-9 || o.x + o.w <= s.x + 1e-9 || s.y + s.h <= o.y + 1e-9 || o.y + o.h <= s.y + 1e-9)
      }
    })
  }
})

test('fill covers the slot at any pan; fit stays inside it', () => {
  const slot = { x: 5, y: 5, w: 80, h: 80 }
  for (const pan of [-1, 0, 1]) {
    const r = placePhoto(wide, { ...newItem('w'), panX: pan, panY: pan, zoom: 1.5 }, slot)
    assert.ok(r.x <= 5 + 1e-9 && r.y <= 5 + 1e-9 && r.x + r.w >= 85 - 1e-9 && r.y + r.h >= 85 - 1e-9)
  }
  const r = placePhoto(wide, { ...newItem('w'), fit: 'fit' }, slot)
  assert.ok(Math.abs(r.w - 80) < 1e-9 && r.h < 80)
})

test('automatic orientation follows the photo, including its rotation', () => {
  const turned = { ...newItem('w'), rotation: 90 as const }
  const sheets = buildSheets({ settings, items: [newItem('w'), newItem('t'), turned] }, [wide, tall], paper)
  assert.deepEqual(sheets.map((s) => s.landscape), [true, false, false])
})

test('copies flow across sheets and missing photos are ignored', () => {
  const items = [{ ...newItem('t'), copies: 5 }, newItem('gone')]
  const sheets = buildSheets({ settings: { ...settings, layout: 'grid4' }, items }, [tall], paper)
  assert.deepEqual(sheets.map((s) => s.placed.length), [4, 1])
})

test('dpi is measured on paper', () => {
  assert.ok(Math.abs(effectiveDpi(tall, newItem('t'), { x: 0, y: 0, w: 101.6, h: 152.4 }) - 500) < 0.01)
})

test('neutral settings keep colours; zero saturation gives grey', () => {
  const px = new Uint8Array([10, 128, 250])
  applyMatrix(px, colorMatrix(NO_ADJUST))
  assert.deepEqual([...px], [10, 128, 250])
  applyMatrix(px, colorMatrix({ ...NO_ADJUST, saturation: -1, contrast: 0.4 }))
  assert.ok(px[0] === px[1] && px[1] === px[2])
})
