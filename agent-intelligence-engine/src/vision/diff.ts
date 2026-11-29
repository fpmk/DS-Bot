import type { VisionBox } from './types.ts'

export interface RgbaImage {
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface DiffOptions {
  /** Largest per-channel difference treated as unchanged (0–255). */
  tolerance?: number
  ignore?: VisionBox[]
  /** Cell size for region grouping, in pixels. */
  cell?: number
}

export interface DiffResult {
  changed: boolean
  ratio: number
  regions: VisionBox[]
}

function inside(box: VisionBox, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height
}

function ignored(ignore: VisionBox[], x: number, y: number): boolean {
  return ignore.some(box => inside(box, x, y))
}

/**
 * Compare two decoded screenshots in code. This is the deterministic half of visual
 * change detection: a model is never asked whether two images differ.
 */
export function visualDiff(before: RgbaImage, after: RgbaImage, options: DiffOptions = {}): DiffResult {
  if (before.width !== after.width || before.height !== after.height) {
    return { changed: true, ratio: 1, regions: [{ x: 0, y: 0, width: after.width, height: after.height }] }
  }
  const tolerance = Math.max(0, options.tolerance ?? 0)
  const ignore = options.ignore ?? []
  const cell = Math.max(1, options.cell ?? 32)
  const { width, height } = before
  const columns = Math.ceil(width / cell)
  const rows = Math.ceil(height / cell)
  const changedCells = new Set<number>()
  let changedPixels = 0

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (ignored(ignore, x, y)) continue
      const offset = (y * width + x) * 4
      const delta = Math.max(
        Math.abs((before.data[offset] ?? 0) - (after.data[offset] ?? 0)),
        Math.abs((before.data[offset + 1] ?? 0) - (after.data[offset + 1] ?? 0)),
        Math.abs((before.data[offset + 2] ?? 0) - (after.data[offset + 2] ?? 0)),
        Math.abs((before.data[offset + 3] ?? 0) - (after.data[offset + 3] ?? 0)),
      )
      if (delta <= tolerance) continue
      changedPixels += 1
      changedCells.add(Math.floor(y / cell) * columns + Math.floor(x / cell))
    }
  }

  const regions: VisionBox[] = []
  const visited = new Set<number>()
  for (const start of changedCells) {
    if (visited.has(start)) continue
    const queue = [start]
    visited.add(start)
    let minX = columns
    let minY = rows
    let maxX = 0
    let maxY = 0
    while (queue.length > 0) {
      const current = queue.pop() as number
      const cx = current % columns
      const cy = Math.floor(current / columns)
      minX = Math.min(minX, cx)
      minY = Math.min(minY, cy)
      maxX = Math.max(maxX, cx)
      maxY = Math.max(maxY, cy)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = cx + dx
        const ny = cy + dy
        if (nx < 0 || ny < 0 || nx >= columns || ny >= rows) continue
        const next = ny * columns + nx
        if (!changedCells.has(next) || visited.has(next)) continue
        visited.add(next)
        queue.push(next)
      }
    }
    regions.push({
      x: minX * cell,
      y: minY * cell,
      width: Math.min(width, (maxX + 1) * cell) - minX * cell,
      height: Math.min(height, (maxY + 1) * cell) - minY * cell,
    })
  }

  if (regions.length === 0) return { changed: false, ratio: 0, regions: [] }
  const total = width * height - ignore.reduce((sum, box) => sum + Math.max(0, Math.min(width, box.x + box.width) - Math.max(0, box.x)) * Math.max(0, Math.min(height, box.y + box.height) - Math.max(0, box.y)), 0)
  return { changed: true, ratio: total <= 0 ? 0 : Math.round((changedPixels / total) * 1e6) / 1e6, regions }
}
