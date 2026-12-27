// Google sign-in (OAuth with PKCE) and the Google Photos Picker API.
import { createHash, randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import type { GoogleStatus } from '../shared/types.ts'
import { addPhoto, DATA, listPhotos, photoId, readJson, writeJson } from './store.ts'

const CLIENT = path.join(DATA, 'google-client.json')
const TOKEN = path.join(DATA, 'google-token.json')
const SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly'
const PICKER = 'https://photospicker.googleapis.com/v1'

/** Registration shipped with the app, if this build has one. A registration the user adds takes priority. */
const SHARED_CLIENT = process.env.GOOGLE_SHARED_CLIENT

const clientSchema = z.object({ client_id: z.string().min(1), client_secret: z.string().min(1) })
const clientFile = z.union([
  z.object({ web: clientSchema }).transform((f) => ({ ...f.web, type: 'web' as const })),
  z.object({ installed: clientSchema }).transform((f) => ({ ...f.installed, type: 'desktop' as const })),
])
/** clientId is missing in tokens saved before v0.2. */
interface Token { access: string; refresh: string; expires: number; clientId?: string }
interface Session {
  id: string; pickerUri: string; mediaItemsSet?: boolean
  pollingConfig?: { pollInterval?: string; timeoutIn?: string }
}
interface PickedItem {
  id: string; type?: string
  mediaFile?: { baseUrl: string; mimeType?: string; filename?: string }
}

/** Thrown when the user has to go through Google sign-in (again). */
export class NeedsSignIn extends Error {}

let token = await readJson<Token>(TOKEN)
let progress: Omit<GoogleStatus, 'registration' | 'sharedAvailable' | 'connected'> = idle()
let current: AbortController | null = null
let picked = () => {}
export function onPicked(callback: () => void): void {
  picked = callback
}
let login: { state: string; verifier: string; redirect: string } | null = null

function idle() {
  return { phase: 'idle' as GoogleStatus['phase'], total: 0, done: 0, failed: 0, skippedVideos: 0, message: '' }
}

async function readClient(file: string | undefined) {
  const parsed = clientFile.safeParse(file && await readJson(file))
  return parsed.success ? parsed.data : null
}

async function client() {
  const own = await readClient(CLIENT)
  if (own) return { ...own, registration: 'own' as const }
  const shared = await readClient(SHARED_CLIENT)
  return shared && { ...shared, registration: 'shared' as const }
}

export async function saveClient(body: unknown): Promise<void> {
  if (!clientFile.safeParse(body).success) {
    throw new Error('This is not a Google OAuth client file. Download the JSON from the Clients page in Google Cloud.')
  }
  await disconnect() // A sign-in only works with the registration that created it.
  await writeJson(CLIENT, body)
}

/** Goes back to the shared registration, if there is one. */
export async function removeClient(): Promise<void> {
  await disconnect()
  await rm(CLIENT, { force: true })
}

export async function status(): Promise<GoogleStatus> {
  return {
    ...progress, registration: (await client())?.registration ?? 'none',
    sharedAvailable: !!(await readClient(SHARED_CLIENT)), connected: !!token,
  }
}

async function forgetToken() {
  token = null
  await rm(TOKEN, { force: true })
}

export async function signInUrl(port: number): Promise<string> {
  const c = await client()
  if (!c) throw new Error('Google Photos is not set up yet')
  // Web clients need the exact address registered with Google; desktop clients may use any local port.
  const redirect = `http://${c.type === 'web' ? 'localhost' : '127.0.0.1'}:${port}/api/google/callback`
  const verifier = randomBytes(32).toString('base64url')
  login = { state: randomBytes(16).toString('hex'), verifier, redirect }
  progress = { ...idle(), phase: 'waiting' } // The app keeps watching while the user signs in.
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: c.client_id, redirect_uri: redirect, response_type: 'code', scope: SCOPE,
    access_type: 'offline', prompt: 'consent', state: login.state, code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  })}`
}

async function requestToken(params: Record<string, string>): Promise<Token> {
  const c = await client()
  if (!c) throw new Error('Google Photos is not set up yet')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: c.client_id, client_secret: c.client_secret, ...params }),
  })
  const body = await res.json() as {
    access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string
  }
  if (!res.ok || !body.access_token) {
    if (body.error === 'invalid_grant') throw new NeedsSignIn('Google sign-in has expired')
    throw new Error(`Google sign-in failed: ${body.error_description ?? body.error ?? res.status}`)
  }
  return {
    access: body.access_token, refresh: body.refresh_token ?? params.refresh_token ?? '',
    expires: Date.now() + (body.expires_in ?? 3600) * 1000, clientId: c.client_id,
  }
}

export async function finishSignIn(code: string, state: string): Promise<void> {
  const attempt = login
  login = null
  if (!attempt || attempt.state !== state) throw new Error('This sign-in link is no longer valid. Start again from the app.')
  token = await requestToken({
    grant_type: 'authorization_code', code, code_verifier: attempt.verifier, redirect_uri: attempt.redirect,
  })
  await writeJson(TOKEN, token)
}

async function accessToken(): Promise<string> {
  if (!token) throw new NeedsSignIn('Sign in to Google first')
  if (token.clientId && token.clientId !== (await client())?.client_id) {
    await forgetToken() // An app update can bring a new shared registration.
    throw new NeedsSignIn('Sign in to Google again')
  }
  if (token.expires < Date.now() + 60_000) {
    try {
      token = await requestToken({ grant_type: 'refresh_token', refresh_token: token.refresh })
    } catch (e) {
      if (e instanceof NeedsSignIn) await forgetToken()
      throw e
    }
    await writeJson(TOKEN, token)
  }
  return token.access
}

export async function disconnect(): Promise<void> {
  cancelPick()
  if (token) {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST', body: new URLSearchParams({ token: token.refresh || token.access }),
    }).catch(() => {})
  }
  await forgetToken()
}

async function api<T>(route: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${PICKER}${route}`, {
    ...init, headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
  })
  if (res.status === 401) {
    await forgetToken()
    throw new NeedsSignIn('Google sign-in has expired')
  }
  const body = await res.json().catch(() => ({})) as T & { error?: { message?: string } }
  if (!res.ok) throw new Error(`Google Photos: ${body.error?.message ?? `error ${res.status}`}`)
  return body
}

/** Reports a problem that happened in the popup, before any import started. */
export function failPick(message: string): void {
  progress = { ...idle(), phase: 'error', message }
}

export function cancelPick(): void {
  current?.abort()
  current = null
  progress = idle()
}

/** Opens a picking session, starts watching it, and returns the address of Google's picker. */
export async function startPick(): Promise<string> {
  cancelPick()
  progress = { ...idle(), phase: 'waiting' }
  const session = await api<Session>('/sessions', { method: 'POST', body: '{}' })
  const run = new AbortController()
  current = run
  progress = { ...idle(), phase: 'waiting' }
  importPicked(session, run.signal).catch((e: Error) => {
    if (!run.signal.aborted) progress = { ...progress, phase: 'error', message: e.message }
  }).finally(() => {
    api(`/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' }).catch(() => {})
  })
  return `${session.pickerUri}/autoclose`
}

const seconds = (d: string | undefined, fallback: number) => (d ? parseFloat(d) || fallback : fallback)

async function importPicked(session: Session, signal: AbortSignal): Promise<void> {
  const deadline = Date.now() + seconds(session.pollingConfig?.timeoutIn, 1800) * 1000
  let state = session
  while (!state.mediaItemsSet) {
    if (Date.now() > deadline) throw new Error('No photos were picked in time. Try again.')
    await sleep(Math.max(1, seconds(state.pollingConfig?.pollInterval, 5)) * 1000, undefined, { signal })
    state = await api<Session>(`/sessions/${encodeURIComponent(session.id)}`)
  }

  picked()
  const items: PickedItem[] = []
  let pageToken = ''
  do {
    const query = new URLSearchParams({ sessionId: session.id, pageSize: '100', ...(pageToken && { pageToken }) })
    const page = await api<{ mediaItems?: PickedItem[]; nextPageToken?: string }>(`/mediaItems?${query}`)
    items.push(...(page.mediaItems ?? []))
    pageToken = page.nextPageToken ?? ''
  } while (pageToken)
  signal.throwIfAborted()

  const queue = items.filter((p) => p.type !== 'VIDEO' && p.mediaFile)
  progress = { ...idle(), phase: 'importing', total: queue.length, skippedVideos: items.length - queue.length }
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try {
        await importOne(item, signal)
        if (!signal.aborted) progress = { ...progress, done: progress.done + 1 }
      } catch (e) {
        signal.throwIfAborted()
        if (e instanceof NeedsSignIn) throw e
        console.error(e)
        progress = { ...progress, failed: progress.failed + 1 }
      }
      signal.throwIfAborted()
    }
  }
  await Promise.all([worker(), worker(), worker()])
  progress = { ...progress, phase: 'done' }
}

async function importOne(item: PickedItem, signal: AbortSignal): Promise<void> {
  const id = photoId(`google:${item.id}`)
  if (listPhotos().some((p) => p.id === id)) return
  const url = new URL(`${item.mediaFile!.baseUrl}=d`)
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.googleusercontent.com')) {
    throw new Error(`Unexpected download address: ${url.hostname}`)
  }
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { signal, headers: { Authorization: `Bearer ${await accessToken()}` } })
    if (res.ok) {
      await addPhoto(id, item.mediaFile!.filename ?? 'Photo', Buffer.from(await res.arrayBuffer()))
      return
    }
    if (attempt === 3 || (res.status < 500 && res.status !== 429)) throw new Error(`Download failed (${res.status})`)
    await sleep(1000 * attempt, undefined, { signal })
  }
}
