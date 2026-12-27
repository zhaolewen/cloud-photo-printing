// Before packaging: collects the licence texts of every library that ends up inside the app.
// Electron's and Chromium's own notices are added by electron-builder.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const OUT = 'build/THIRD-PARTY-LICENSES.txt'
const listed = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], { encoding: 'utf8' }).trim().split('\n').slice(1)
// The interface is bundled by Vite, so its libraries count as development dependencies.
const bundled = ['react', 'react-dom', 'scheduler'].map((name) => path.resolve('node_modules', name))

const sections = [...new Set([...listed, ...bundled])].sort().map((dir) => {
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string }
  const files = readdirSync(dir).filter((f) => /^(licen[sc]e|copying|notice)/i.test(f))
  let text = files.map((f) => readFileSync(path.join(dir, f), 'utf8').trim()).join('\n\n')
  if (pkg.name.startsWith('@img/sharp-libvips-')) {
    text = [
      `Source code and build scripts: https://github.com/lovell/sharp-libvips/tree/v${pkg.version}`,
      'You may replace this library with a modified version: it is a separate file inside the app, under',
      `Contents/Resources/app.asar.unpacked/node_modules/${pkg.name}/lib.`,
      '', readFileSync(path.join(dir, 'README.md'), 'utf8').trim(),
      '', readFileSync('build/licenses/lgpl-3.0.txt', 'utf8').trim(),
      '', readFileSync('build/licenses/gpl-3.0.txt', 'utf8').trim(),
    ].join('\n')
  }
  if (!text) throw new Error(`No licence text found for ${pkg.name}`)
  return `${'='.repeat(80)}\n${pkg.name} ${pkg.version} (${pkg.license ?? 'see below'})\n${'='.repeat(80)}\n\n${text}\n`
})
writeFileSync(OUT, `Cloud Photo Printing includes the libraries below. Each is used under its own licence.\n\n${sections.join('\n')}`)
console.log(`${OUT}: ${sections.length} libraries`)
