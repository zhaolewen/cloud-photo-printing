// Talks to the macOS print system (CUPS). Options come from each printer's installed driver file (PPD).
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { Choice, JobStatus, Media, Paper, Printer, Settings } from '../shared/types.ts'

const run = promisify(execFile)
const cups = async (cmd: string, ...args: string[]) =>
  (await run(cmd, args, { env: { ...process.env, LC_ALL: 'C' } })).stdout

const mm = (pt: number) => (pt / 72) * 25.4

interface Driver { options: Map<string, Choice[]>; printer: Printer }

/** `10<2F>12` style escapes in driver labels. */
const decodeLabel = (s: string) =>
  s.replace(/<([0-9A-Fa-f]{2})>/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).trim()

const BORDERLESS = /\.(NMgn|Fullbleed)$/

export function parseDriver(ppd: string, name: string, label: string, isDefault: boolean): Driver {
  const options = new Map<string, Choice[]>()
  const values = new Map<string, string>()
  for (const [, key, id, text, value] of ppd.matchAll(/^\*(\w+) ([^\s/:]+)(?:\/([^:]*))?:\s*"([^"]*)"/gm)) {
    const list = options.get(key) ?? []
    if (!list.some((c) => c.id === id)) list.push({ id, label: decodeLabel(text ?? id) })
    options.set(key, list)
    values.set(`${key} ${id}`, value)
  }

  const papers: Paper[] = []
  for (const { id, label: text } of options.get('PageSize') ?? []) {
    // Dotted ids are variants (borderless, rear slot, CD tray) of a base size.
    if (id.includes('.') && !/^\d+(\.\d+)?x\d+(\.\d+)?$/.test(id)) continue
    if (/^Env/i.test(id) || /holes/.test(text)) continue
    const [w, h] = (values.get(`PaperDimension ${id}`) ?? '').split(/\s+/).map(Number)
    if (!w || !h || w > h) continue
    const [l, b, r, t] = (values.get(`ImageableArea ${id}`) ?? '').split(/\s+/).map(Number)
    const variant = options.get('PageSize')!.find((c) => c.id.startsWith(`${id}.`) && BORDERLESS.test(c.id))
    const scale = variant && /cupsBorderlessScalingFactor ([\d.]+)/.exec(values.get(`PageSize ${variant.id}`) ?? '')
    papers.push({
      id, label: text, width: mm(w), height: mm(h),
      unprintable: mm(Math.max(l, b, w - r, h - t)) || 0,
      ...(variant && { borderless: { id: variant.id, scale: scale ? Number(scale[1]) : 1 } }),
    })
  }
  papers.sort((a, b) => a.width * a.height - b.width * b.height)

  // Epson's "Photo on <paper>" presets name the best quality for each paper type.
  const recommended = new Map<string, string>()
  for (const [, body] of ppd.matchAll(/^\*APPrinterPreset Preset_[^:]*: "([^"]*)"/gm)) {
    const media = /EPIJ_Medi (\S+)/.exec(body)?.[1]
    const quality = /EPIJ_Qual (\S+)/.exec(body)?.[1]
    if (media && quality) recommended.set(media, quality)
  }
  const media: Media[] = (options.get('MediaType') ?? [])
    .filter((m) => !/envelope|letterhead|CD\/DVD/i.test(m.label))
    .map((m) => ({ ...m, ...(recommended.has(m.id) && { quality: recommended.get(m.id) }) }))

  return {
    options,
    printer: {
      name, label, isDefault, real: true, papers, media,
      qualities: options.get('EPIJ_Qual') ?? options.get('cupsPrintQuality') ?? [],
      sources: options.get('EPIJ_FdSo') ?? options.get('InputSlot') ?? [],
    },
  }
}

const paper = (id: string, label: string, width: number, height: number): Paper =>
  ({ id, label, width, height, unprintable: 3, borderless: { id, scale: 1 } })

const NO_PRINTER: Printer = {
  name: '', label: 'No printer (PDF only)', isDefault: true, real: false,
  papers: [
    paper('4x6', '10 x 15 cm (4 x 6 in)', 101.6, 152.4), paper('5x7', '13 x 18 cm (5 x 7 in)', 127, 177.8),
    paper('A4', 'A4', 210, 297), paper('Letter', 'US Letter', 215.9, 279.4),
  ],
  media: [], qualities: [], sources: [],
}

async function loadDrivers(): Promise<Driver[]> {
  const names = (await cups('/usr/bin/lpstat', '-e').catch(() => '')).split('\n').map((s) => s.trim())
  const fallback = await cups('/usr/bin/lpstat', '-d').catch(() => '')
  const current = /destination: (\S+)/.exec(fallback)?.[1]
  const drivers: Driver[] = []
  for (const name of names) {
    if (!/^[\w.-]+$/.test(name)) continue
    const ppd = await readFile(`/etc/cups/ppd/${name}.ppd`, 'utf8').catch(() => null)
    if (!ppd) continue
    const driver = parseDriver(ppd, name, name.replaceAll('_', ' '), name === current)
    if (driver.printer.papers.length) drivers.push(driver)
  }
  return drivers.sort((a, b) => Number(b.printer.isDefault) - Number(a.printer.isDefault))
}

export async function listPrinters(): Promise<Printer[]> {
  const printers = (await loadDrivers()).map((d) => d.printer)
  return printers.length ? printers : [NO_PRINTER]
}

export function printOptions({ options, printer }: Driver, s: Settings): Record<string, string> {
  const size = printer.papers.find((p) => p.id === s.paper)
  if (!size) throw new Error('This printer does not offer the chosen paper size')
  const borderless = s.borderless && size.borderless
  const out: Record<string, string> = { PageSize: borderless ? borderless.id : size.id, 'print-scaling': 'none' }
  const set = (key: string, id: string | undefined) => {
    if (id && options.get(key)?.some((c) => c.id === id)) out[key] = id
  }
  set('MediaType', s.media)
  if (options.has('EPIJ_Medi')) {
    // Epson's driver reads its own copies of the standard options, so both must be set.
    set('EPIJ_Size', options.get('EPIJ_Size')?.find((c) => c.label === size.label)?.id)
    set('EPIJ_PSrc', borderless ? '3' : '2')
    set('EPIJ_Medi', s.media)
    set('EPIJ_FdSo', s.source)
    set('EPIJ_Ink_', '1')
    const quality = s.quality || printer.media.find((m) => m.id === s.media)?.quality
    if (quality) {
      set('EPIJ_Mode', '3')
      set('EPIJ_Qual', quality)
      set('Resolution', Number(quality) >= 304 && quality !== '308' ? '720x720dpi' : '360x360dpi')
    }
  } else {
    set('cupsPrintQuality', s.quality)
    set('InputSlot', s.source)
  }
  return out
}

const cancelled = new Set<string>()
const JOB = /^([\w.-]+)-(\d+)$/

export async function print(settings: Settings, pdf: string): Promise<string> {
  const driver = (await loadDrivers()).find((d) => d.printer.name === settings.printer)
  if (!driver) throw new Error('The chosen printer is no longer available on this Mac')
  const flags = Object.entries(printOptions(driver, settings)).flatMap(([k, v]) => ['-o', `${k}=${v}`])
  const out = await cups(process.env.LP_COMMAND ?? '/usr/bin/lp', '-d', driver.printer.name, '-t', 'Photo print', ...flags, pdf)
  const id = /request id is (\S+)/.exec(out)?.[1]
  if (!id) throw new Error('The print system did not accept the job')
  return id
}

export async function jobStatus(id: string): Promise<JobStatus> {
  const printer = JOB.exec(id)?.[1]
  if (!printer) throw new Error('Unknown job')
  const entry = async (which: string) => {
    const text = await cups('/usr/bin/lpstat', '-l', '-W', which, '-o', printer)
    const block = text.split(/\n(?=\S)/).find((b) => b.split(/\s/)[0] === id)
    return block && {
      status: /Status: *(.*)/.exec(block)?.[1].trim() ?? '',
      alerts: /Alerts: *(.*)/.exec(block)?.[1].trim() ?? '',
    }
  }
  const active = await entry('not-completed')
  if (active) {
    const queue = await cups('/usr/bin/lpstat', '-p', printer).catch(() => '')
    const paused = /disabled/.test(queue)
    return {
      id, state: 'active',
      detail: paused ? 'The printer is paused in macOS. Resume it in System Settings > Printers.' : active.status,
    }
  }
  if (cancelled.has(id)) return { id, state: 'cancelled', detail: '' }
  const past = await entry('completed')
  if (past && /aborted/.test(past.alerts)) return { id, state: 'failed', detail: past.status }
  return { id, state: 'finished', detail: '' }
}

export async function cancelJob(id: string): Promise<void> {
  if (!JOB.test(id)) throw new Error('Unknown job')
  await cups('/usr/bin/cancel', id)
  cancelled.add(id)
}
