export type RgbColor = {
  r: number
  g: number
  b: number
}

export type HsvColor = {
  h: number
  s: number
  v: number
}

export type HslColor = {
  h: number
  s: number
  l: number
}

export const clamp = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

const normalizeHue = (h: number): number => {
  const mod = h % 360
  return mod < 0 ? mod + 360 : mod
}

const chromaToRgb = (h: number, c: number, m: number): RgbColor => {
  const hue = normalizeHue(h)
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))

  let r1 = 0
  let g1 = 0
  let b1 = 0

  if (hue < 60) {
    r1 = c
    g1 = x
  } else if (hue < 120) {
    r1 = x
    g1 = c
  } else if (hue < 180) {
    g1 = c
    b1 = x
  } else if (hue < 240) {
    g1 = x
    b1 = c
  } else if (hue < 300) {
    r1 = x
    b1 = c
  } else {
    r1 = c
    b1 = x
  }

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255)
  }
}

const rgbToHue = (r: number, g: number, b: number, max: number, delta: number): number => {
  if (delta === 0) return 0
  let h = 0
  if (max === r) {
    h = 60 * (((g - b) / delta) % 6)
  } else if (max === g) {
    h = 60 * ((b - r) / delta + 2)
  } else {
    h = 60 * ((r - g) / delta + 4)
  }
  return normalizeHue(h)
}

export const hsvToRgb = (hsv: HsvColor): RgbColor => {
  const s = clamp(hsv.s, 0, 100) / 100
  const v = clamp(hsv.v, 0, 100) / 100
  const c = v * s
  return chromaToRgb(hsv.h, c, v - c)
}

export const rgbToHsv = (rgb: RgbColor): HsvColor => {
  const r = clamp(rgb.r, 0, 255) / 255
  const g = clamp(rgb.g, 0, 255) / 255
  const b = clamp(rgb.b, 0, 255) / 255

  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)

  return {
    h: rgbToHue(r, g, b, max, delta),
    s: max === 0 ? 0 : (delta / max) * 100,
    v: max * 100
  }
}

export const rgbToHsl = (rgb: RgbColor): HslColor => {
  const r = clamp(rgb.r, 0, 255) / 255
  const g = clamp(rgb.g, 0, 255) / 255
  const b = clamp(rgb.b, 0, 255) / 255

  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min
  const l = (max + min) / 2
  const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1))

  return {
    h: Math.round(rgbToHue(r, g, b, max, delta)),
    s: Math.round(s * 100),
    l: Math.round(l * 100)
  }
}

export const hslToRgb = (hsl: HslColor): RgbColor => {
  const s = clamp(hsl.s, 0, 100) / 100
  const l = clamp(hsl.l, 0, 100) / 100
  const c = (1 - Math.abs(2 * l - 1)) * s
  return chromaToRgb(hsl.h, c, l - c / 2)
}

const toHexByte = (value: number): string =>
  clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0').toUpperCase()

export const formatHex = (rgb: RgbColor): string =>
  `#${toHexByte(rgb.r)}${toHexByte(rgb.g)}${toHexByte(rgb.b)}`

export const formatRgb = (rgb: RgbColor): string =>
  `rgb(${clamp(Math.round(rgb.r), 0, 255)}, ${clamp(Math.round(rgb.g), 0, 255)}, ${clamp(Math.round(rgb.b), 0, 255)})`

export const formatHsl = (rgb: RgbColor): string => {
  const hsl = rgbToHsl(rgb)
  return `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`
}

export const parseHexInput = (input: string): RgbColor | null => {
  const cleaned = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    const [r, g, b] = cleaned.split('').map((ch) => parseInt(ch + ch, 16))
    return { r, g, b }
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    return {
      r: parseInt(cleaned.slice(0, 2), 16),
      g: parseInt(cleaned.slice(2, 4), 16),
      b: parseInt(cleaned.slice(4, 6), 16)
    }
  }
  return null
}

export const parseRgbInput = (input: string): RgbColor | null => {
  const match = input
    .trim()
    .match(/^(?:rgb\s*\(\s*)?(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\)?$/i)
  if (!match) return null
  const r = Number(match[1])
  const g = Number(match[2])
  const b = Number(match[3])
  if (
    !Number.isFinite(r) ||
    !Number.isFinite(g) ||
    !Number.isFinite(b) ||
    r < 0 ||
    r > 255 ||
    g < 0 ||
    g > 255 ||
    b < 0 ||
    b > 255
  ) {
    return null
  }
  return { r: Math.round(r), g: Math.round(g), b: Math.round(b) }
}

export const parseHslInput = (input: string): RgbColor | null => {
  const match = input
    .trim()
    .match(
      /^(?:hsl\s*\(\s*)?(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)%?\s*,\s*(\d+(?:\.\d+)?)%?\s*\)?$/i
    )
  if (!match) return null
  const h = Number(match[1])
  const s = Number(match[2])
  const l = Number(match[3])
  if (
    !Number.isFinite(h) ||
    !Number.isFinite(s) ||
    !Number.isFinite(l) ||
    h < 0 ||
    h > 360 ||
    s < 0 ||
    s > 100 ||
    l < 0 ||
    l > 100
  ) {
    return null
  }
  return hslToRgb({ h, s, l })
}

export const compositeOverWhite = (r: number, g: number, b: number, a: number): RgbColor => {
  const alpha = clamp(Math.round(a), 0, 255)
  if (alpha === 255) {
    return {
      r: clamp(Math.round(r), 0, 255),
      g: clamp(Math.round(g), 0, 255),
      b: clamp(Math.round(b), 0, 255)
    }
  }
  const mix = (channel: number) =>
    Math.round((clamp(channel, 0, 255) * alpha + 255 * (255 - alpha)) / 255)
  return {
    r: mix(r),
    g: mix(g),
    b: mix(b)
  }
}
