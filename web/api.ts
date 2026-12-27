import type { GoogleStatus, JobStatus, Photo, Printer, Project } from '../shared/types.ts'

async function call(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init).catch(() => {
    throw new Error('The app\'s server is not running. Start it again with "npm start".')
  })
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: string } | null
    throw new Error(body?.error ?? `Request failed (${res.status})`)
  }
  return res
}

const get = async <T>(url: string) => (await call(url)).json() as Promise<T>
const send = (method: string, url: string, body?: unknown) => call(url, {
  method, ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
})

export const api = {
  load: () => get<{ project: Project; photos: Photo[] }>('/api/project'),
  save: (project: Project) => send('PUT', '/api/project', project),
  printers: () => get<Printer[]>('/api/printers'),
  upload: async (file: File) =>
    (await call(`/api/photos?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file })).json() as Promise<Photo>,
  remove: (id: string) => send('DELETE', `/api/photos/${id}`),
  google: () => get<GoogleStatus>('/api/google/status'),
  googleClient: (value: unknown) => send('PUT', '/api/google/client', value),
  googleRemoveClient: () => send('DELETE', '/api/google/client'),
  googleCancel: () => send('POST', '/api/google/cancel'),
  googleDisconnect: () => send('POST', '/api/google/disconnect'),
  pdf: async (project: Project) => (await send('POST', '/api/render', project)).blob(),
  print: async (project: Project) => (await send('POST', '/api/print', project)).json() as Promise<{ id: string }>,
  job: (id: string) => get<JobStatus>(`/api/jobs/${encodeURIComponent(id)}`),
  cancelJob: (id: string) => send('DELETE', `/api/jobs/${encodeURIComponent(id)}`),
}
