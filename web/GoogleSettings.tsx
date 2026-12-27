import { useEffect, useRef, useState } from 'react'
import type { GoogleStatus } from '../shared/types.ts'
import { api } from './api.ts'

const Link = ({ to, children }: { to: string; children: string }) =>
  <a href={to} target="_blank" rel="noreferrer">{children}</a>

export function GoogleSettings({ status, onStatus, onClose }: {
  status: GoogleStatus; onStatus: (s: GoogleStatus) => void; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current?.showModal() }, [])

  const run = async (work: () => Promise<unknown>) => {
    setError('')
    try {
      await work()
      onStatus(await api.google())
    } catch (e) {
      setError(e instanceof SyntaxError ? 'That file is not JSON.' : (e as Error).message)
    }
  }
  const own = status.registration === 'own'

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="google-title">
      <h2 id="google-title">Google Photos</h2>
      <p>
        {status.connected ? 'You are signed in to Google. ' : 'You are not signed in to Google. '}
        {own && 'The app uses your own Google registration.'}
        {status.registration === 'shared' && 'The app uses the registration that came with it, so there is nothing to set up.'}
        {status.registration === 'none' && 'This copy of the app has no Google registration, so you need to add your own.'}
      </p>
      <div className="row actions">
        {status.connected && <button onClick={() => { void run(api.googleDisconnect) }}>Sign out of Google</button>}
        {own && <button onClick={() => { void run(api.googleRemoveClient) }}>
          {status.sharedAvailable ? 'Use the app\'s registration' : 'Remove my registration'}
        </button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      <details open={status.registration === 'none'}>
        <summary>{own ? 'Replace my Google registration' : 'Use my own Google registration'}</summary>
        <ol>
          <li><Link to="https://console.cloud.google.com/projectcreate">Create a Google Cloud project</Link>. It is free and any name works.</li>
          <li><Link to="https://console.cloud.google.com/apis/library/photospicker.googleapis.com">Enable the Google Photos Picker API</Link> in that project.</li>
          <li><Link to="https://console.cloud.google.com/auth/overview">Open the Google Auth Platform</Link>, click Get started and fill in the form. Choose External as the audience.</li>
          <li>On the <Link to="https://console.cloud.google.com/auth/audience">Audience page</Link>, add your Google address under Test users.</li>
          <li><Link to="https://console.cloud.google.com/auth/clients/create">Create a client</Link> of type Desktop app and download its JSON file.</li>
          <li>Choose that file here:</li>
        </ol>
        <input type="file" accept=".json,application/json" aria-label="Google client JSON file" onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void run(async () => { await api.googleClient(JSON.parse(await file.text())) })
          e.target.value = ''
        }} />
        <p className="hint">The file stays on this Mac.</p>
      </details>
      <form method="dialog"><button>Close</button></form>
    </dialog>
  )
}
