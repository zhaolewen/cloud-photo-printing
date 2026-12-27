// The Mac app: runs the server inside the app and shows the interface in a window.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, session, shell } from 'electron'

const PREFERRED_PORT = 5178 // Registrations of type "Web application" only work on this port.

let origin = ''
let win: BrowserWindow | null = null

function isGooglePick(url: string): boolean {
  return url === `${origin}/api/google/pick`
}

app.on('web-contents-created', (_event, contents) => {
  contents.on('will-navigate', (event) => {
    if (new URL(event.url).origin !== origin) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url }) => {
    // Google refuses sign-in inside app windows, so Google and other websites open in the user's browser.
    if (isGooglePick(url) || url.startsWith('https://')) {
      void shell.openExternal(url)
      return { action: 'deny' }
    }
    // The PDF preview starts as a blank window.
    if (url === 'about:blank') {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 800, height: 900, title: 'Print preview' } }
    }
    return { action: 'deny' }
  })
})

function dataDir(): string {
  const dir = path.join(app.getPath('userData'), 'data')
  // The app was first called "Photo Printing": take over the photos and sign-in saved under that name.
  const old = path.join(app.getPath('userData'), '..', 'Photo Printing', 'data')
  if (!existsSync(dir) && existsSync(old)) {
    mkdirSync(path.dirname(dir), { recursive: true })
    renameSync(old, dir)
  }
  return dir
}

async function start(): Promise<void> {
  process.env.PHOTO_DATA_DIR ??= dataDir()
  const shared = path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'build'), 'google-client.json')
  if (existsSync(shared)) process.env.GOOGLE_SHARED_CLIENT ??= shared

  // Loaded here because the server reads those settings as it loads.
  const { startServer } = await import('../server/app.ts')
  const key = randomBytes(32).toString('hex')
  const options = {
    dist: path.join(app.getAppPath(), 'dist'), key,
    onPicked: () => {
      app.focus({ steal: true })
      win?.show()
    },
  }
  const port = await startServer({ ...options, port: PREFERRED_PORT }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') throw e
    return startServer({ ...options, port: 0 })
  })
  origin = `http://127.0.0.1:${port}`

  session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false))
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${origin}/*`] }, ({ requestHeaders }, done) => {
    done({ requestHeaders: { ...requestHeaders, 'x-app-key': key } })
  })

  win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 720, minHeight: 520, backgroundColor: '#c9c9c9',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  win.on('closed', () => { win = null })
  await win.loadURL(origin)
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(start).catch((e: Error) => {
    dialog.showErrorBox('Cloud Photo Printing could not start', e.message)
    app.exit(1)
  })
} else {
  app.quit()
}
