import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseDriver, printOptions } from '../server/printers.ts'
import { DEFAULT_SETTINGS } from '../shared/types.ts'

// A cut-down copy of the options in Epson's ET-8500 driver file.
const PPD = `
*PageSize A4/A4: "<</PageSize[595.20 841.80]>>setpagedevice"
*PageSize EPKG/10 x 15 cm (4 x 6 in): "<</PageSize[288.00 432.00]>>setpagedevice"
*PageSize EPKG.NMgn/10 x 15 cm (4 x 6 in) (Borderless): "<</PageSize[288.00 432.00]/cupsBorderlessScalingFactor 1.06>>setpagedevice"
*PageSize Env10/Envelope #10: "<</PageSize[297.00 684.00]>>setpagedevice"
*ImageableArea A4/A4: "8.40 8.40 586.80 833.40"
*ImageableArea EPKG/10 x 15 cm (4 x 6 in): "8.40 8.40 279.60 423.60"
*PaperDimension A4/A4: "595.20 841.80"
*PaperDimension EPKG/10 x 15 cm (4 x 6 in): "288.00 432.00"
*PaperDimension Env10/Envelope #10: "297.00 684.00"
*MediaType 0/Plain paper: ""
*MediaType 13/Epson Premium Glossy: ""
*MediaType 26/CD<2F>DVD: ""
*EPIJ_Medi 0/Plain paper: ""
*EPIJ_Medi 13/Epson Premium Glossy: ""
*EPIJ_Size 1/A4: ""
*EPIJ_Size 74/10 x 15 cm (4 x 6 in): ""
*EPIJ_PSrc 2/Standard: ""
*EPIJ_PSrc 3/Borderless: ""
*EPIJ_FdSo 11/Auto Select: ""
*EPIJ_FdSo 3/Cassette 2: ""
*EPIJ_Ink_ 1/Color: ""
*EPIJ_Mode 3/Custom: ""
*EPIJ_Qual 303/Normal: ""
*EPIJ_Qual 306/High Quality: ""
*Resolution 360x360dpi/360x360dpi: ""
*Resolution 720x720dpi/720x720dpi: ""
*APPrinterPreset Preset_13_1_3_0/Photo on Epson Premium Glossy: "
*EPIJ_Medi 13
*EPIJ_Qual 306
com.apple.print.preset.quality high"
`
const driver = parseDriver(PPD, 'EPSON', 'EPSON', true)

test('reads papers and paper types from the driver', () => {
  assert.deepEqual(driver.printer.papers.map((p) => p.id), ['EPKG', 'A4'])
  assert.deepEqual(driver.printer.papers[0].borderless, { id: 'EPKG.NMgn', scale: 1.06 })
  assert.deepEqual(driver.printer.media.map((m) => [m.id, m.quality]), [['0', undefined], ['13', '306']])
})

test('sets both the standard and the Epson options', () => {
  const s = { ...DEFAULT_SETTINGS, paper: 'EPKG', media: '13', source: '3' }
  assert.deepEqual(printOptions(driver, s), {
    PageSize: 'EPKG.NMgn', 'print-scaling': 'none', MediaType: '13', EPIJ_Size: '74', EPIJ_PSrc: '3',
    EPIJ_Medi: '13', EPIJ_FdSo: '3', EPIJ_Ink_: '1', EPIJ_Mode: '3', EPIJ_Qual: '306', Resolution: '720x720dpi',
  })
  const plain = printOptions(driver, { ...s, borderless: false, source: 'x; rm -rf' })
  assert.equal(plain.PageSize, 'EPKG')
  assert.equal(plain.EPIJ_PSrc, '2')
  assert.equal(plain.EPIJ_FdSo, undefined)
  assert.throws(() => printOptions(driver, { ...s, paper: 'nope' }))
})
