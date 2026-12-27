// Before packaging: checks the shared Google registration that will be put inside the app.
import { existsSync, readFileSync } from 'node:fs'

const FILE = 'build/google-client.json'
if (!existsSync(FILE)) {
  console.warn(`\nNote: ${FILE} is missing. This build has no shared Google sign-in; each user must add a registration.\n`)
} else if (!JSON.parse(readFileSync(FILE, 'utf8')).installed?.client_id) {
  console.error(`\n${FILE} is not a client of type "Desktop app". Create one in Google Cloud and use its JSON file.\n`)
  process.exit(1)
}
