// Runs the app in a normal browser: npm start, or npm run dev.
import { startServer } from './app.ts'

const port = await startServer({
  port: Number(process.env.PORT ?? 5178), dist: 'dist', dev: process.argv.includes('--dev'),
})
console.log(`Cloud Photo Printing is running at http://localhost:${port}`)
