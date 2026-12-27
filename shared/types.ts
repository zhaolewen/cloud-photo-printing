/** A photo stored by the server. Sizes are in pixels, after EXIF orientation. */
export interface Photo {
  id: string
  name: string
  width: number
  height: number
}

/** All values run from -1 to 1; 0 leaves the photo unchanged. */
export interface Adjust {
  brightness: number
  contrast: number
  saturation: number
  warmth: number
}

/** How one photo is used in the job. The photo file itself is never changed. */
export interface Item {
  photoId: string
  rotation: 0 | 90 | 180 | 270
  fit: 'fill' | 'fit'
  zoom: number
  /** -1..1 of the available overflow; 0 is centred. */
  panX: number
  panY: number
  adjust: Adjust
  caption: string
  copies: number
}

export const LAYOUTS = ['full', 'border', 'instant', 'grid2', 'grid4', 'grid6', 'grid9'] as const
export type Layout = (typeof LAYOUTS)[number]

export interface Settings {
  printer: string
  paper: string
  borderless: boolean
  media: string
  quality: string
  source: string
  layout: Layout
  orientation: 'auto' | 'portrait' | 'landscape'
  /** Millimetres. */
  margin: number
  gap: number
}

export interface Project {
  settings: Settings
  items: Item[]
}

export interface Choice {
  id: string
  label: string
}

export interface Paper extends Choice {
  /** Portrait size in millimetres. */
  width: number
  height: number
  /** Edge the printer cannot reach without borderless mode, in millimetres. */
  unprintable: number
  /** Present if the driver can print this size borderless. */
  borderless?: { id: string; scale: number }
}

export interface Media extends Choice {
  /** Quality the driver recommends for photos on this paper. */
  quality?: string
}

export interface Printer {
  name: string
  label: string
  isDefault: boolean
  /** False for the stand-in used when the Mac has no printer. */
  real: boolean
  papers: Paper[]
  media: Media[]
  qualities: Choice[]
  sources: Choice[]
}

export interface GoogleStatus {
  /** Whose Google Cloud registration is in use. */
  registration: 'none' | 'shared' | 'own'
  sharedAvailable: boolean
  connected: boolean
  phase: 'idle' | 'waiting' | 'importing' | 'done' | 'error'
  total: number
  done: number
  failed: number
  skippedVideos: number
  message: string
}

export interface JobStatus {
  id: string
  state: 'active' | 'finished' | 'cancelled' | 'failed'
  detail: string
}

export const NO_ADJUST: Adjust = { brightness: 0, contrast: 0, saturation: 0, warmth: 0 }

export function newItem(photoId: string): Item {
  return {
    photoId, rotation: 0, fit: 'fill', zoom: 1, panX: 0, panY: 0,
    adjust: { ...NO_ADJUST }, caption: '', copies: 1,
  }
}

export const DEFAULT_SETTINGS: Settings = {
  printer: '', paper: '', borderless: true, media: '', quality: '', source: '',
  layout: 'full', orientation: 'auto', margin: 6, gap: 4,
}
