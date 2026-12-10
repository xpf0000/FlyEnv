import { compositeOverWhite, type RgbColor } from './color'

export const SUPPORTED_IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp'
export const SUPPORTED_IMAGE_LABEL = 'PNG, JPG, JPEG, WebP'
export const LOUPE_SIZE = 144

const SUPPORTED_EXT = /\.(png|jpe?g|webp)$/i
const SUPPORTED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp'])
const LOUPE_CELLS = 9
const LOUPE_CELL_PX = LOUPE_SIZE / LOUPE_CELLS

export type DecodedImage = {
  width: number
  height: number
  pixels: Uint8ClampedArray
  canvas: HTMLCanvasElement
}

export const isSupportedImageFile = (file: { type: string; name: string }): boolean => {
  if (file.type) {
    return SUPPORTED_MIME.has(file.type.toLowerCase())
  }
  return SUPPORTED_EXT.test(file.name)
}

export const samplePixel = (
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  px: number,
  py: number
): RgbColor | null => {
  if (px < 0 || py < 0 || px >= width || py >= height) {
    return null
  }
  const idx = (py * width + px) * 4
  return compositeOverWhite(pixels[idx], pixels[idx + 1], pixels[idx + 2], pixels[idx + 3])
}

export const decodeImageToPixels = async (file: File): Promise<DecodedImage> => {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Image decode failed'))
      el.src = url
    })

    const width = img.naturalWidth
    const height = img.naturalHeight
    if (width <= 0 || height <= 0) {
      throw new Error('Invalid image dimensions')
    }

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable')
    }
    ctx.drawImage(img, 0, 0, width, height)
    const { data: pixels } = ctx.getImageData(0, 0, width, height)
    return { width, height, pixels, canvas }
  } finally {
    URL.revokeObjectURL(url)
  }
}

export const renderLoupeCanvas = (
  canvas: HTMLCanvasElement,
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  centerX: number,
  centerY: number
): void => {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.imageSmoothingEnabled = false
  ctx.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE)

  const half = Math.floor(LOUPE_CELLS / 2)
  for (let dy = -half; dy <= half; dy++) {
    for (let dx = -half; dx <= half; dx++) {
      const cellX = (dx + half) * LOUPE_CELL_PX
      const cellY = (dy + half) * LOUPE_CELL_PX
      const sampled = samplePixel(pixels, width, height, centerX + dx, centerY + dy)

      if (sampled) {
        ctx.fillStyle = `rgb(${sampled.r}, ${sampled.g}, ${sampled.b})`
        ctx.fillRect(cellX, cellY, LOUPE_CELL_PX, LOUPE_CELL_PX)
      } else {
        const halfCell = LOUPE_CELL_PX / 2
        ctx.fillStyle = '#e2e8f0'
        ctx.fillRect(cellX, cellY, LOUPE_CELL_PX, LOUPE_CELL_PX)
        ctx.fillStyle = '#cbd5e1'
        ctx.fillRect(cellX, cellY, halfCell, halfCell)
        ctx.fillRect(cellX + halfCell, cellY + halfCell, halfCell, halfCell)
      }
    }
  }

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.16)'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let i = 1; i < LOUPE_CELLS; i++) {
    const pos = i * LOUPE_CELL_PX + 0.5
    ctx.moveTo(pos, 0)
    ctx.lineTo(pos, LOUPE_SIZE)
    ctx.moveTo(0, pos)
    ctx.lineTo(LOUPE_SIZE, pos)
  }
  ctx.stroke()

  const centerPos = half * LOUPE_CELL_PX
  ctx.strokeStyle = '#0f172a'
  ctx.lineWidth = 2
  ctx.strokeRect(centerPos + 1, centerPos + 1, LOUPE_CELL_PX - 2, LOUPE_CELL_PX - 2)
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 1
  ctx.strokeRect(centerPos + 2.5, centerPos + 2.5, LOUPE_CELL_PX - 5, LOUPE_CELL_PX - 5)
}
