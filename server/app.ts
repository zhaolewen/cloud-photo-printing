import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'
import { buildSheets } from '../shared/geometry.ts'
import type { Project } from '../shared/types.ts'
import * as google from './google.ts'
import { cancelJob, jobStatus, listPrinters, print } from './printers.ts'
import { renderPdf } from './render.ts'
import { projectSchema } from './schema.ts'
import { addPhoto, listPhotos, loadProject, photoFile, photoId, removePhoto, saveProject } from './store.ts'

export interface ServerOptions {
  /** 0 picks any free port. */
  port: number
  /** Folder with the built web interface. */
  dist: string
  dev?: boolean
  /** When set, API calls must carry it in the x-app-key header, so other programs on this Mac cannot use the API. */
  key?: string
  /** Called when the user has finished picking in Google Photos. */
  onPicked?: () => void
}

let port = 0
let key: string | undefined

const app = express()
app.disable('x-powered-by')

// Only pages served by this app may use it: other websites could otherwise reach a local server.
app.use((req, res, next) => {
  const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`])
  const origin = req.headers.origin
  const foreign = origin !== undefined && !(origin.startsWith('http://') && hosts.has(origin.slice(7)))
  if (!hosts.has(req.headers.host ?? '') || foreign) {
    res.status(403).json({ error: 'Not allowed' })
    return
  }
  res.set({ 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' })
  next()
})

// The user's own browser opens these two for Google sign-in, so they cannot carry the key.
const BROWSER_ROUTES = new Set(['/api/google/pick', '/api/google/callback'])
app.use('/api', (req, res, next) => {
  if (key && req.headers['x-app-key'] !== key && !BROWSER_ROUTES.has(req.baseUrl + req.path)) {
    res.status(403).json({ error: 'Not allowed' })
    return
  }
  next()
})

const json = express.json({ limit: '5mb' })

function readProject(req: Request): Project {
  const parsed = projectSchema.safeParse(req.body)
  if (!parsed.success) throw new Error('The project data is not valid')
  return parsed.data
}

async function projectPdf(project: Project): Promise<Buffer> {
  const printers = await listPrinters()
  const printer = printers.find((p) => p.name === project.settings.printer)
  const paper = printer?.papers.find((p) => p.id === project.settings.paper)
  if (!paper) throw new Error('Choose a printer and a paper size first')
  const sheets = buildSheets(project, listPhotos(), paper)
  if (!sheets.length) throw new Error('Add at least one photo first')
  return renderPdf(sheets)
}

app.get('/api/project', async (_req, res) => {
  res.json({ project: await loadProject(), photos: listPhotos() })
})
app.put('/api/project', json, async (req, res) => {
  await saveProject(readProject(req))
  res.sendStatus(204)
})

app.post('/api/photos', express.raw({ type: () => true, limit: '200mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new Error('The file is empty')
  const name = String(req.query.name ?? 'Photo').slice(0, 200)
  res.json(await addPhoto(photoId(req.body), name, req.body))
})
app.delete('/api/photos/:id', async (req, res) => {
  await removePhoto(req.params.id)
  res.sendStatus(204)
})
app.get('/api/photos/:id/:size', (req, res) => {
  const { id, size } = req.params
  if (!listPhotos().some((p) => p.id === id) || (size !== 'thumb' && size !== 'preview')) {
    res.sendStatus(404)
    return
  }
  res.sendFile(photoFile(id, size), { maxAge: '1y', immutable: true, dotfiles: 'allow' })
})

app.get('/api/google/status', async (_req, res) => { res.json(await google.status()) })
app.put('/api/google/client', json, async (req, res) => {
  await google.saveClient(req.body)
  res.sendStatus(204)
})
app.delete('/api/google/client', async (_req, res) => {
  await google.removeClient()
  res.sendStatus(204)
})
app.post('/api/google/cancel', (_req, res) => {
  google.cancelPick()
  res.sendStatus(204)
})
app.post('/api/google/disconnect', async (_req, res) => {
  await google.disconnect()
  res.sendStatus(204)
})
app.get('/api/google/pick', popup(async (_req, res) => {
  try {
    res.redirect(await google.startPick())
  } catch (e) {
    if (!(e instanceof google.NeedsSignIn)) throw e
    res.redirect(await google.signInUrl(port))
  }
}))
app.get('/api/google/callback', popup(async (req, res) => {
  if (req.query.error) throw new Error('Google sign-in was cancelled')
  await google.finishSignIn(String(req.query.code ?? ''), String(req.query.state ?? ''))
  res.redirect('/api/google/pick')
}))

/** Popup pages show errors as a page, because no script is there to read JSON. */
function popup(handler: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response) => {
    try {
      await handler(req, res)
    } catch (e) {
      google.failPick((e as Error).message)
      const text = (e as Error).message.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)
      res.status(400).send(`<!doctype html><meta charset="utf-8"><title>Google Photos</title>
        <body style="font:16px system-ui;max-width:32rem;margin:4rem auto;padding:0 1rem">
        <h1 style="font-size:20px">Could not open Google Photos</h1><p>${text}</p><p>Close this window and try again.</p>`)
    }
  }
}

app.get('/api/printers', async (_req, res) => { res.json(await listPrinters()) })

app.post('/api/render', json, async (req, res) => {
  res.type('application/pdf').send(await projectPdf(readProject(req)))
})
app.post('/api/print', json, async (req, res) => {
  const project = readProject(req)
  const dir = await mkdtemp(path.join(tmpdir(), 'photo-print-'))
  try {
    const file = path.join(dir, 'print.pdf')
    await writeFile(file, await projectPdf(project), { mode: 0o600 })
    res.json({ id: await print(project.settings, file) }) // lp copies the file before it returns.
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
app.get('/api/jobs/:id', async (req, res) => { res.json(await jobStatus(req.params.id)) })
app.delete('/api/jobs/:id', async (req, res) => {
  await cancelJob(req.params.id)
  res.sendStatus(204)
})
app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found' }) })

/** Starts the server on this Mac only and returns its port. */
export async function startServer(options: ServerOptions): Promise<number> {
  key = options.key
  google.onPicked(options.onPicked ?? (() => {}))
  const server = createServer(app)
  if (options.dev) {
    const { createServer: createVite } = await import('vite')
    const vite = await createVite({ configFile: path.resolve('vite.config.ts'), server: { middlewareMode: true, hmr: { server } } })
    app.use(vite.middlewares)
  } else {
    app.use(express.static(options.dist))
  }
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err)
    if (!res.headersSent) res.status(400).json({ error: err.message })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port, '127.0.0.1', resolve)
  })
  port = (server.address() as AddressInfo).port
  return port
}
