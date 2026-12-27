import { useEffect, useState } from 'react'
import { isBorderless } from '../shared/geometry.ts'
import { NO_ADJUST, type Adjust, type Choice, type Item, type JobStatus, type Layout, type Photo, type Printer, type Project, type Settings } from '../shared/types.ts'
import { api } from './api.ts'

function Select({ label, value, options, onChange }: { label: string; value: string; options: Choice[]; onChange: (id: string) => void }) {
  return (
    <label className="field"><span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    </label>
  )
}

function Slider({ label, value, min, max, step, show, onChange }: {
  label: string; value: number; min: number; max: number; step: number; show: string; onChange: (v: number) => void
}) {
  return (
    <label className="field slider"><span>{label}<output>{show}</output></span>
      <input type="range" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}

function Segments<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: [T, string][]; onChange: (v: T) => void
}) {
  return (
    <div className="field" role="group" aria-label={label}><span>{label}</span>
      <div className="segments">
        {options.map(([id, text]) => <button key={id} aria-pressed={id === value} onClick={() => onChange(id)}>{text}</button>)}
      </div>
    </div>
  )
}

// Slot rectangles on a 20 x 30 page, for the layout buttons.
const LAYOUT_ICONS: [Layout, string, number[][]][] = [
  ['full', 'Full page', [[0, 0, 20, 30]]],
  ['border', 'White border', [[2.5, 2.5, 15, 25]]],
  ['instant', 'Instant photo', [[2, 2, 16, 20]]],
  ['grid2', '2 per page', [[2, 2, 16, 12.5], [2, 15.5, 16, 12.5]]],
  ['grid4', '4 per page', [2, 10.5].flatMap((x) => [2, 15.5].map((y) => [x, y, 7.5, 12.5]))],
  ['grid6', '6 per page', [2, 10.5].flatMap((x) => [2, 11, 20].map((y) => [x, y, 7.5, 8]))],
  ['grid9', '9 per page', [2, 7.7, 13.4].flatMap((x) => [2, 11, 20].map((y) => [x, y, 4.7, 8]))],
]

type OnSettings = (patch: Partial<Settings>) => void

export function LayoutPanel({ settings: s, printer, onChange }: { settings: Settings; printer: Printer; onChange: OnSettings }) {
  const paper = printer.papers.find((p) => p.id === s.paper)
  return (
    <>
      <Select label="Paper size" value={s.paper} options={printer.papers} onChange={(id) => onChange({ paper: id })} />
      <div className="field" role="group" aria-label="Layout"><span>Layout</span>
        <div className="layouts">
          {LAYOUT_ICONS.map(([id, label, rects]) => (
            <button key={id} aria-pressed={id === s.layout} onClick={() => onChange({ layout: id })}>
              <svg viewBox="-1 -1 22 32" aria-hidden="true">
                <rect className="page" width="20" height="30" />
                {rects.map(([x, y, w, h], i) => <rect key={i} className="cell" x={x} y={y} width={w} height={h} />)}
              </svg>
              {label}
            </button>
          ))}
        </div>
      </div>
      <Segments label="Orientation" value={s.orientation} onChange={(orientation) => onChange({ orientation })}
        options={[['auto', 'Automatic'], ['portrait', 'Portrait'], ['landscape', 'Landscape']]} />
      {s.layout !== 'full' && (
        <Slider label="Margin" value={s.margin} min={0} max={30} step={1} show={`${s.margin} mm`} onChange={(margin) => onChange({ margin })} />
      )}
      {s.layout.startsWith('grid') && (
        <Slider label="Gap between photos" value={s.gap} min={0} max={20} step={1} show={`${s.gap} mm`} onChange={(gap) => onChange({ gap })} />
      )}
      {paper?.borderless && <BorderlessToggle settings={s} onChange={onChange} />}
      {paper && isBorderless(paper, s) && paper.borderless!.scale > 1 && (
        <p className="hint">The printer enlarges borderless prints slightly. Anything outside the dashed line may be cut off.</p>
      )}
    </>
  )
}

function BorderlessToggle({ settings, onChange }: { settings: Settings; onChange: OnSettings }) {
  return (
    <label className="check">
      <input type="checkbox" checked={settings.borderless} onChange={(e) => onChange({ borderless: e.target.checked })} />
      Print borderless
    </label>
  )
}

const ADJUSTMENTS: [keyof Adjust, string][] = [
  ['brightness', 'Brightness'], ['contrast', 'Contrast'], ['saturation', 'Saturation'], ['warmth', 'Warmth'],
]

export function PhotoPanel({ item, photo, layout, onChange }: {
  item: Item; photo: Photo; layout: Layout; onChange: (patch: Partial<Item>) => void
}) {
  const turn = (by: number) => onChange({ rotation: ((item.rotation + by + 360) % 360) as Item['rotation'], panX: 0, panY: 0 })
  return (
    <>
      <p className="filename" title={photo.name}>{photo.name}<small>{photo.width} × {photo.height} px</small></p>
      <div className="row">
        <button onClick={() => turn(-90)}>Rotate left</button>
        <button onClick={() => turn(90)}>Rotate right</button>
      </div>
      <Segments label="Framing" value={item.fit} onChange={(fit) => onChange({ fit, zoom: 1, panX: 0, panY: 0 })}
        options={[['fill', 'Fill the frame'], ['fit', 'Whole photo']]} />
      <Slider label="Zoom" value={item.zoom} min={1} max={4} step={0.01} show={`${Math.round(item.zoom * 100)}%`} onChange={(zoom) => onChange({ zoom })} />
      <p className="hint">Drag the photo on the sheet to choose what shows.</p>
      <hr />
      {ADJUSTMENTS.map(([key, label]) => (
        <Slider key={key} label={label} value={item.adjust[key]} min={-1} max={1} step={0.01} show={String(Math.round(item.adjust[key] * 100))}
          onChange={(v) => onChange({ adjust: { ...item.adjust, [key]: v } })} />
      ))}
      <div className="row">
        <button onClick={() => onChange({ adjust: { ...item.adjust, saturation: -1, warmth: 0 } })}>Black and white</button>
        <button onClick={() => onChange({ adjust: { ...NO_ADJUST } })}>Reset colours</button>
      </div>
      <hr />
      {layout === 'instant' && (
        <label className="field"><span>Caption</span>
          <input type="text" maxLength={120} value={item.caption} onChange={(e) => onChange({ caption: e.target.value })} />
        </label>
      )}
      <label className="field"><span>Copies</span>
        <input type="number" min={1} max={50} value={item.copies}
          onChange={(e) => onChange({ copies: Math.min(50, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
      </label>
    </>
  )
}

export function PrintPanel({ project, printers, printer, sheets, onChange }: {
  project: Project; printers: Printer[]; printer: Printer; sheets: number; onChange: OnSettings
}) {
  const s = project.settings
  const [working, setWorking] = useState<'' | 'pdf' | 'print'>('')
  const [job, setJob] = useState<JobStatus | null>(null)
  const [error, setError] = useState('')
  const paper = printer.papers.find((p) => p.id === s.paper)!
  const best = printer.media.find((m) => m.id === s.media)?.quality
  const bestLabel = printer.qualities.find((q) => q.id === best)?.label
  const count = `${sheets} ${sheets === 1 ? 'sheet' : 'sheets'}`

  const active = job?.state === 'active' ? job.id : null
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => { api.job(active).then(setJob).catch((e: Error) => setError(e.message)) }, 2000)
    return () => clearInterval(timer)
  }, [active])

  const attempt = async (kind: 'pdf' | 'print', work: () => Promise<void>) => {
    setError('')
    setWorking(kind)
    try {
      await work()
    } catch (e) {
      setError((e as Error).message)
    }
    setWorking('')
  }
  const openPdf = () => {
    const tab = window.open('', '_blank') // Opened during the click, or the browser blocks it.
    void attempt('pdf', async () => {
      try {
        const url = URL.createObjectURL(await api.pdf(project))
        if (tab) tab.location.href = url
        else throw new Error('The browser blocked the PDF tab. Allow pop-ups for this page and try again.')
      } catch (e) {
        tab?.close()
        throw e
      }
    })
  }

  return (
    <>
      <Select label="Printer" value={s.printer} options={printers.map((p) => ({ id: p.name, label: p.label }))} onChange={(id) => onChange({ printer: id })} />
      {printer.media.length > 0 && (
        <Select label="Paper type" value={s.media} options={printer.media} onChange={(media) => onChange({ media, quality: '' })} />
      )}
      {printer.sources.length > 0 && (
        <Select label="Paper tray" value={s.source} options={printer.sources} onChange={(source) => onChange({ source })} />
      )}
      {printer.qualities.length > 0 && (
        <Select label="Quality" value={s.quality} onChange={(quality) => onChange({ quality })}
          options={[{ id: '', label: bestLabel ? `Recommended (${bestLabel})` : 'Printer default' }, ...printer.qualities]} />
      )}
      {paper.borderless && <BorderlessToggle settings={s} onChange={onChange} />}
      <hr />
      <p>{count} of {paper.label}{isBorderless(paper, s) ? ', borderless' : ''}</p>
      <button onClick={openPdf} disabled={!!working}>{working === 'pdf' ? 'Preparing…' : 'Open as PDF'}</button>
      <button className="primary large" disabled={!!working || !!active || !printer.real || !sheets}
        onClick={() => { void attempt('print', async () => { setJob({ id: (await api.print(project)).id, state: 'active', detail: '' }) }) }}>
        {working === 'print' ? 'Preparing…' : `Print ${count}`}
      </button>
      {!printer.real && <p className="hint">Add your printer in System Settings &gt; Printers &amp; Scanners, then reload this page.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {job && (
        <div className="job" role="status">
          {job.state === 'active' && <>Printing… {job.detail}
            <button className="link" onClick={() => {
              api.cancelJob(job.id).then(() => api.job(job.id)).then(setJob).catch((e: Error) => setError(e.message))
            }}>Cancel print</button></>}
          {job.state === 'finished' && 'All sheets were sent to the printer.'}
          {job.state === 'cancelled' && 'Print cancelled.'}
          {job.state === 'failed' && `Printing failed. ${job.detail}`}
        </div>
      )}
    </>
  )
}
