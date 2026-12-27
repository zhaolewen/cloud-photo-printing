// Photo files and the project, kept as plain files under data/.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { DEFAULT_SETTINGS, type Photo, type Project } from '../shared/types.ts'
import { projectSchema } from './schema.ts'

const run = promisify(execFile)
export const DATA = path.resolve(process.env.PHOTO_DATA_DIR ?? 'data')
const PHOTOS = path.join(DATA, 'photos')
const LIBRARY = path.join(DATA, 'library.json')
const PROJECT = path.join(DATA, 'project.json')

await mkdir(PHOTOS, { recursive: true, mode: 0o700 })

export async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  const tmp = `${file}.${randomUUID()}.tmp`
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  await rename(tmp, file)
}

let library: Photo[] = (await readJson<Photo[]>(LIBRARY)) ?? []
let saving: Promise<void> = Promise.resolve()
function saveLibrary(): Promise<void> {
  saving = saving.catch(() => {}).then(() => writeJson(LIBRARY, library))
  return saving
}

export const listPhotos = (): Photo[] => library

export const photoId = (key: string | Buffer): string =>
  createHash('sha256').update(key).digest('hex').slice(0, 24)

export const photoFile = (id: string, size: 'original' | 'preview' | 'thumb'): string =>
  path.join(PHOTOS, id, size === 'original' ? 'original' : `${size}.jpg`)

/** Stores a photo and its previews. The same id twice returns the photo already stored. */
export async function addPhoto(id: string, name: string, bytes: Buffer): Promise<Photo> {
  const existing = library.find((p) => p.id === id)
  if (existing) return existing
  const dir = path.join(PHOTOS, id)
  await mkdir(dir, { recursive: true })
  const original = photoFile(id, 'original')
  try {
    await writeFile(original, bytes)
    // sharp cannot decode iPhone HEIC files; macOS can.
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(bytes.toString('latin1', 8, 12))) {
      const heic = path.join(dir, 'source.heic')
      await rename(original, heic)
      await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '100', heic, '--out', original])
      await rm(heic)
    }
    const preview = await sharp(original).autoOrient().flatten({ background: '#fff' })
      .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb')
      .jpeg({ quality: 85 }).toFile(photoFile(id, 'preview'))
    await sharp(photoFile(id, 'preview')).resize(360, 360, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 }).toFile(photoFile(id, 'thumb'))
    const { width, height } = (await sharp(original).metadata()).autoOrient
    if (!width || !height || !preview.width) throw new Error('empty image')
    const photo: Photo = { id, name, width, height }
    if (!library.some((p) => p.id === id)) library = [...library, photo]
    await saveLibrary()
    return photo
  } catch (e) {
    if (!library.some((p) => p.id === id)) await rm(dir, { recursive: true, force: true })
    throw new Error(`Could not read "${name}" as a photo`, { cause: e })
  }
}

export async function removePhoto(id: string): Promise<void> {
  if (!library.some((p) => p.id === id)) return
  library = library.filter((p) => p.id !== id)
  await saveLibrary()
  await rm(path.join(PHOTOS, id), { recursive: true, force: true })
}

export async function loadProject(): Promise<Project> {
  const parsed = projectSchema.safeParse(await readJson(PROJECT))
  return parsed.success ? parsed.data : { settings: DEFAULT_SETTINGS, items: [] }
}

export const saveProject = (project: Project): Promise<void> => writeJson(PROJECT, project)
