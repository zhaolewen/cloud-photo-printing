import { z } from 'zod'
import { LAYOUTS, type Project } from '../shared/types.ts'

const unit = z.number().min(-1).max(1)
const option = z.string().max(100)

export const projectSchema: z.ZodType<Project> = z.object({
  settings: z.object({
    printer: option, paper: option, media: option, quality: option, source: option,
    borderless: z.boolean(),
    layout: z.enum(LAYOUTS),
    orientation: z.enum(['auto', 'portrait', 'landscape']),
    margin: z.number().min(0).max(50),
    gap: z.number().min(0).max(30),
  }),
  items: z.array(z.object({
    photoId: z.string().regex(/^[0-9a-f]{24}$/),
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    fit: z.enum(['fill', 'fit']),
    zoom: z.number().min(1).max(5),
    panX: unit,
    panY: unit,
    adjust: z.object({ brightness: unit, contrast: unit, saturation: unit, warmth: unit }),
    caption: z.string().max(120),
    copies: z.number().int().min(1).max(50),
  })).max(5000),
})
