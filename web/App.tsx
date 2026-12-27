import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { buildSheets, trimFraction } from '../shared/geometry.ts'
import { newItem, type GoogleStatus, type Item, type Photo, type Printer, type Project, type Settings } from '../shared/types.ts'
import { api } from './api.ts'
import { GoogleSettings } from './GoogleSettings.tsx'
import { LayoutPanel, PhotoPanel, PrintPanel } from './panels.tsx'
import { SheetView } from './SheetView.tsx'

type Tab = 'layout' | 'photo' | 'print'
const TABS: [Tab, string][] = [['layout', 'Layout'], ['photo', 'Photo'], ['print', 'Print']]

/** Keeps saved choices that the printer still offers and fills in the rest. */
function fitToPrinter(s: Settings, printers: Printer[]): Settings {
  const printer = printers.find((p) => p.name === s.printer) ?? printers[0]
  const keep = (id: string, list: { id: string }[], fallback: string) => (list.some((c) => c.id === id) ? id : fallback)
  const glossy = printer.media.find((m) => /premium glossy/i.test(m.label)) ?? printer.media.find((m) => /gloss/i.test(m.label))
  const postcard = printer.papers.find((p) => Math.abs(p.width - 101.6) < 1 && Math.abs(p.height - 152.4) < 1)
  return {
    ...s, printer: printer.name,
    paper: keep(s.paper, printer.papers, (postcard ?? printer.papers[0]).id),
    media: keep(s.media, printer.media, (glossy ?? printer.media[0])?.id ?? ''),
    quality: keep(s.quality, printer.qualities, ''),
    source: keep(s.source, printer.sources, printer.sources[0]?.id ?? ''),
  }
}

/** Gives every stored photo a place in the job, and drops places whose photo is gone. */
function withPhotos(project: Project, photos: Photo[]): Project {
  const known = new Set(project.items.map((i) => i.photoId))
  const stored = new Set(photos.map((p) => p.id))
  return {
    ...project,
    items: [
      ...project.items.filter((i) => stored.has(i.photoId)),
      ...photos.filter((p) => !known.has(p.id)).map((p) => newItem(p.id)),
    ],
  }
}

export function App() {
  const [project, setProject] = useState<Project | null>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [printers, setPrinters] = useState<Printer[]>([])
  const [google, setGoogle] = useState<GoogleStatus | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('layout')
  const [setup, setSetup] = useState(false)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(0)
  const [dropping, setDropping] = useState(false)
  const dragged = useRef<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const fail = useCallback((e: unknown) => setError((e as Error).message), [])

  const refresh = useCallback(async () => {
    const { photos: stored } = await api.load()
    setPhotos(stored)
    setProject((p) => p && withPhotos(p, stored))
  }, [])

  useEffect(() => {
    Promise.all([api.load(), api.printers(), api.google()]).then(([data, list, status]) => {
      setPhotos(data.photos)
      setPrinters(list)
      setGoogle(status)
      setProject(withPhotos({ ...data.project, settings: fitToPrinter(data.project.settings, list) }, data.photos))
    }).catch(fail)
  }, [fail])

  // Save shortly after the last change.
  useEffect(() => {
    if (!project) return
    const timer = setTimeout(() => { api.save(project).catch(fail) }, 400)
    return () => clearTimeout(timer)
  }, [project, fail])

  // Follow a Google Photos import while one is running.
  const busy = google?.phase === 'waiting' || google?.phase === 'importing'
  useEffect(() => {
    if (!busy) return
    const timer = setInterval(() => {
      Promise.all([api.google(), refresh()]).then(([status]) => {
        setGoogle(status)
        if (status.phase === 'done') return refresh()
      }).catch(fail)
    }, 1500)
    return () => clearInterval(timer)
  }, [busy, refresh, fail])

  const pick = () => {
    if (!google || google.registration === 'none') {
      setSetup(true)
      return
    }
    // The Mac app hands this address to the browser, so there is no window to get back.
    const popup = window.open('/api/google/pick', 'google-photos', 'popup,width=1100,height=800')
    if (!popup && !navigator.userAgent.includes('Electron/')) {
      setError('The browser blocked the Google Photos window. Allow pop-ups for this page and try again.')
      return
    }
    setGoogle({ ...google, phase: 'waiting', message: '' })
  }

  const upload = async (files: File[]) => {
    setError('')
    setUploading(files.length)
    const problems: string[] = []
    for (const file of files) {
      try {
        const photo = await api.upload(file)
        setPhotos((list) => (list.some((p) => p.id === photo.id) ? list : [...list, photo]))
        setProject((p) => p && (p.items.some((i) => i.photoId === photo.id) ? p : { ...p, items: [...p.items, newItem(photo.id)] }))
      } catch (e) {
        problems.push((e as Error).message)
      }
      setUploading((n) => n - 1)
    }
    if (problems.length) setError(problems.join('. '))
  }

  const change = useCallback((photoId: string, patch: Partial<Item>) => {
    setProject((p) => p && { ...p, items: p.items.map((i) => (i.photoId === photoId ? { ...i, ...patch } : i)) })
  }, [])
  const changeSettings = (patch: Partial<Settings>) => {
    setProject((p) => p && { ...p, settings: fitToPrinter({ ...p.settings, ...patch }, printers) })
  }
  const select = useCallback((id: string) => {
    setSelected(id)
    setTab('photo')
  }, [])

  const remove = async (id: string) => {
    try {
      await api.remove(id)
      setPhotos((list) => list.filter((p) => p.id !== id))
      setProject((p) => p && { ...p, items: p.items.filter((i) => i.photoId !== id) })
      if (selected === id) setSelected(null)
    } catch (e) {
      fail(e)
    }
  }

  const reorder = (target: string) => {
    const from = dragged.current
    if (!from || from === target) return
    setProject((p) => {
      if (!p) return p
      const items = [...p.items]
      const [moved] = items.splice(items.findIndex((i) => i.photoId === from), 1)
      const at = p.items.findIndex((i) => i.photoId === target)
      items.splice(at, 0, moved)
      return { ...p, items }
    })
  }

  const printer = printers.find((p) => p.name === project?.settings.printer)
  const paper = printer?.papers.find((p) => p.id === project?.settings.paper)
  const sheets = useMemo(() => (project && paper ? buildSheets(project, photos, paper) : []), [project, photos, paper])

  if (!project || !printer || !paper) {
    return <main className="loading">{error ? <p className="error" role="alert">{error}</p> : <p>Loading…</p>}</main>
  }

  const byId = new Map(photos.map((p) => [p.id, p]))
  const item = project.items.find((i) => i.photoId === selected)
  const photo = selected ? byId.get(selected) : undefined
  const longSide = sheets.length === 1 ? 600 : sheets.length <= 4 ? 420 : 300

  const addButtons = (
    <>
      <button className="primary" onClick={pick} disabled={busy}>Pick from Google Photos</button>
      <button onClick={() => fileInput.current?.click()}>Add from this Mac</button>
    </>
  )

  return (
    <div className={dropping ? 'app dropping' : 'app'}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false) }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        setDropping(false)
        void upload([...e.dataTransfer.files])
      }}>
      <input ref={fileInput} type="file" multiple hidden accept="image/*,.heic,.heif"
        onChange={(e) => { void upload([...(e.target.files ?? [])]); e.target.value = '' }} />

      <header>
        <h1>Cloud Photo Printing</h1>
        {project.items.length > 0 && addButtons}
        <div className="status" role="status">
          {uploading > 0 && `Adding ${uploading} ${uploading === 1 ? 'photo' : 'photos'}…`}
          {google && <GoogleProgress status={google} />}
          {busy && <button className="link" onClick={() => {
            api.googleCancel().then(() => api.google()).then(setGoogle).catch(fail)
          }}>Stop</button>}
        </div>
        {google && !busy && <button className="link" onClick={() => setSetup(true)}>Google settings</button>}
      </header>

      {error && <div className="banner" role="alert"><span>{error}</span><button className="link" onClick={() => setError('')}>Dismiss</button></div>}

      {project.items.length === 0 ? (
        <main className="empty">
          <h2>Add photos to print</h2>
          <p>Choose them in Google Photos, or drop files anywhere on this page.</p>
          <div className="row">{addButtons}</div>
        </main>
      ) : (
        <div className="workspace">
          <nav className="tray" aria-label="Photos">
            <ul>
              {project.items.map((i) => {
                const p = byId.get(i.photoId)
                return p && (
                  <li key={p.id} draggable onDragStart={() => { dragged.current = p.id }} onDragEnd={() => { dragged.current = null }}
                    onDragEnter={() => reorder(p.id)} onDragOver={(e) => { if (dragged.current) e.preventDefault() }}>
                    <button className="thumb" aria-pressed={p.id === selected} title={p.name} onClick={() => select(p.id)}>
                      <img src={`/api/photos/${p.id}/thumb`} alt={p.name} loading="lazy" draggable={false} />
                      {i.copies > 1 && <span className="count">×{i.copies}</span>}
                    </button>
                    <button className="remove" aria-label={`Remove ${p.name}`} onClick={() => { void remove(p.id) }}>×</button>
                  </li>
                )
              })}
            </ul>
          </nav>

          <main className="bench">
            {sheets.map((sheet, n) => (
              <figure key={n}>
                <SheetView sheet={sheet} trim={trimFraction(paper, project.settings)} selected={selected}
                  scale={longSide / Math.max(sheet.width, sheet.height)} onSelect={select} onChange={change} />
                <figcaption>Sheet {n + 1} of {sheets.length}</figcaption>
              </figure>
            ))}
          </main>

          <aside>
            <div className="tabs" role="tablist">
              {TABS.map(([id, label]) => (
                <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
              ))}
            </div>
            <div className="panel" role="tabpanel">
              {tab === 'layout' && <LayoutPanel settings={project.settings} printer={printer} onChange={changeSettings} />}
              {tab === 'photo' && (item && photo
                ? <PhotoPanel key={photo.id} item={item} photo={photo} layout={project.settings.layout} onChange={(patch) => change(photo.id, patch)} />
                : <p className="hint">Click a photo to edit it.</p>)}
              {tab === 'print' && <PrintPanel project={project} printers={printers} printer={printer} sheets={sheets.length} onChange={changeSettings} />}
            </div>
          </aside>
        </div>
      )}
      {setup && google && <GoogleSettings status={google} onStatus={setGoogle} onClose={() => setSetup(false)} />}
    </div>
  )
}

function GoogleProgress({ status: s }: { status: GoogleStatus }) {
  if (s.phase === 'waiting') return <>Waiting for you to pick photos in your browser…</>
  if (s.phase === 'importing') return <>Copying {s.done + s.failed} of {s.total} from Google Photos…</>
  if (s.phase === 'error') return <span className="error">{s.message}</span>
  if (s.phase === 'done') {
    return <>{s.done} added from Google Photos{s.skippedVideos > 0 && `, ${s.skippedVideos} skipped (videos)`}
      {s.failed > 0 && <span className="error">, {s.failed} could not be copied</span>}</>
  }
  return null
}
