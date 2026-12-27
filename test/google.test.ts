// Runs sign-in, picking and import against a stand-in for Google.
import assert from 'node:assert/strict'
import { mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import sharp from 'sharp'

process.env.PHOTO_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'photo-test-'))
const shared = path.join(process.env.PHOTO_DATA_DIR, 'shared.json')
process.env.GOOGLE_SHARED_CLIENT = shared
const google = await import('../server/google.ts')
const store = await import('../server/store.ts')

const calls: string[] = []
const auth: (string | null)[] = []
let polls = 0
const jpeg = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#c33' } }).jpeg().toBuffer()
const item = (id: string, type = 'PHOTO', host = 'lh3.googleusercontent.com') =>
  ({ id, type, mediaFile: { baseUrl: `https://${host}/${id}`, mimeType: 'image/jpeg', filename: `${id}.jpg` } })

globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
  const url = new URL(input)
  calls.push(`${init.method ?? 'GET'} ${url.host}${url.pathname}`)
  if (url.host === 'oauth2.googleapis.com') return Response.json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 })
  auth.push(new Headers(init.headers).get('authorization'))
  if (url.host.endsWith('googleusercontent.com')) return new Response(new Uint8Array(jpeg))
  if (url.pathname === '/v1/mediaItems') {
    return Response.json(url.searchParams.get('pageToken')
      ? { mediaItems: [item('b'), item('evil', 'PHOTO', 'example.com')] }
      : { mediaItems: [item('a'), item('clip', 'VIDEO')], nextPageToken: 'n' })
  }
  const session = { id: 's1', pickerUri: 'https://photos.google.com/picker/s1', pollingConfig: { pollInterval: '1s', timeoutIn: '60s' } }
  return Response.json(init.method === 'DELETE' ? {} : { ...session, mediaItemsSet: init.method !== 'POST' && ++polls > 1 })
}) as typeof fetch

test('sign in, pick and import', async () => {
  await assert.rejects(google.saveClient({ hello: 1 }))
  await google.saveClient({ web: { client_id: 'id', client_secret: 'secret' } })
  await assert.rejects(google.startPick(), google.NeedsSignIn)

  const url = new URL(await google.signInUrl(5178))
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly')
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:5178/api/google/callback')
  assert.equal((await google.status()).phase, 'waiting')
  await google.finishSignIn('code', url.searchParams.get('state')!)
  await assert.rejects(google.finishSignIn('code', url.searchParams.get('state')!), /no longer valid/)
  assert.equal(statSync(path.join(store.DATA, 'google-token.json')).mode & 0o777, 0o600)

  assert.equal(await google.startPick(), 'https://photos.google.com/picker/s1/autoclose')
  for (let i = 0; i < 80 && (await google.status()).phase !== 'done'; i++) await sleep(100)
  const status = await google.status()
  assert.deepEqual([status.phase, status.done, status.failed, status.skippedVideos], ['done', 2, 1, 1])
  assert.deepEqual(store.listPhotos().map((p) => [p.name, p.width]).sort(), [['a.jpg', 60], ['b.jpg', 60]])
  assert.ok(!calls.some((c) => c.includes('example.com')), 'the token is never sent to another host')
  assert.ok(auth.every((a) => a === 'Bearer at'))
  assert.ok(calls.includes('DELETE photospicker.googleapis.com/v1/sessions/s1'))
})

test('shared registration, own registration, and switching between them', async () => {
  await google.removeClient()
  assert.deepEqual([(await google.status()).registration, (await google.status()).connected], ['none', false])
  await assert.rejects(google.signInUrl(6000), /not set up/)

  const signIn = async () => {
    const url = new URL(await google.signInUrl(6000))
    await google.finishSignIn('code', url.searchParams.get('state')!)
    return url.searchParams
  }
  writeFileSync(shared, JSON.stringify({ installed: { client_id: 'shared-1', client_secret: 's' } }))
  const first = await signIn()
  assert.equal(first.get('client_id'), 'shared-1')
  assert.equal(first.get('redirect_uri'), 'http://127.0.0.1:6000/api/google/callback')
  assert.deepEqual([(await google.status()).registration, (await google.status()).connected], ['shared', true])

  // A new shared registration after an update asks for sign-in again.
  writeFileSync(shared, JSON.stringify({ installed: { client_id: 'shared-2', client_secret: 's' } }))
  await assert.rejects(google.startPick(), google.NeedsSignIn)

  await signIn()
  await google.saveClient({ installed: { client_id: 'mine', client_secret: 's' } })
  assert.deepEqual([(await google.status()).registration, (await google.status()).connected], ['own', false])
  assert.equal((await signIn()).get('client_id'), 'mine')
  await google.removeClient()
  assert.deepEqual([(await google.status()).registration, (await google.status()).connected], ['shared', false])
})
