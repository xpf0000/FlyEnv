import assert from 'node:assert/strict'
import {
  compositeOverWhite,
  formatHex,
  formatHsl,
  formatRgb,
  hslToRgb,
  hsvToRgb,
  parseHexInput,
  parseHslInput,
  parseRgbInput,
  rgbToHsl,
  rgbToHsv
} from '../src/render/components/Tools/ColorPicker/color'
import {
  isSupportedImageFile,
  samplePixel
} from '../src/render/components/Tools/ColorPicker/imageCanvas'

// Reference colors from mockup & edge cases
const blue = { r: 59, g: 130, b: 246 }
assert.equal(formatHex(blue), '#3B82F6')
assert.equal(formatRgb(blue), 'rgb(59, 130, 246)')
assert.equal(formatHsl(blue), 'hsl(217, 91%, 60%)')

const amber = { r: 245, g: 158, b: 11 }
assert.equal(formatHex(amber), '#F59E0B')
assert.equal(formatRgb(amber), 'rgb(245, 158, 11)')
assert.equal(formatHsl(amber), 'hsl(38, 92%, 50%)')

const black = { r: 0, g: 0, b: 0 }
assert.equal(formatHex(black), '#000000')
assert.deepEqual(rgbToHsv(black), { h: 0, s: 0, v: 0 })
assert.deepEqual(rgbToHsl(black), { h: 0, s: 0, l: 0 })
assert.deepEqual(hsvToRgb({ h: 200, s: 0, v: 0 }), black)

const white = { r: 255, g: 255, b: 255 }
assert.equal(formatHex(white), '#FFFFFF')
assert.deepEqual(rgbToHsv(white), { h: 0, s: 0, v: 100 })
assert.deepEqual(rgbToHsl(white), { h: 0, s: 0, l: 100 })
assert.deepEqual(hsvToRgb({ h: 120, s: 0, v: 100 }), white)

const red = { r: 255, g: 0, b: 0 }
assert.deepEqual(rgbToHsv(red), { h: 0, s: 100, v: 100 })
assert.deepEqual(hsvToRgb({ h: 360, s: 100, v: 100 }), red)
assert.deepEqual(hslToRgb({ h: 0, s: 100, l: 50 }), red)

// Manual input parsing
assert.deepEqual(parseHexInput('#3B82F6'), blue)
assert.deepEqual(parseHexInput('  3b82f6 '), blue)
assert.deepEqual(parseHexInput('#38f'), { r: 51, g: 136, b: 255 })
assert.deepEqual(parseHexInput('fff'), white)
assert.equal(parseHexInput('#12345'), null)
assert.equal(parseHexInput('zzzzzz'), null)

assert.deepEqual(parseRgbInput('rgb(59, 130, 246)'), blue)
assert.deepEqual(parseRgbInput('59, 130, 246'), blue)
assert.equal(parseRgbInput('256, 0, 0'), null)
assert.equal(parseRgbInput('rgb(10, 20)'), null)

assert.deepEqual(parseHslInput('hsl(0, 100%, 50%)'), red)
assert.deepEqual(parseHslInput('0, 100, 50'), red)
assert.equal(parseHslInput('400, 50, 50'), null)
assert.equal(parseHslInput('120, 101, 50'), null)

// Alpha compositing over white
assert.deepEqual(compositeOverWhite(0, 0, 0, 0), white)
assert.deepEqual(compositeOverWhite(59, 130, 246, 255), blue)
assert.deepEqual(compositeOverWhite(0, 0, 0, 128), { r: 127, g: 127, b: 127 })

// Exact RGB -> HSV -> RGB round-trip (regression for #E8887C -> #E8887B)
const rose = { r: 232, g: 136, b: 124 }
assert.equal(formatHex(hsvToRgb(rgbToHsv(rose))), '#E8887C')
assert.equal(formatHex(hsvToRgb(rgbToHsv(blue))), '#3B82F6')
assert.equal(formatHex(hsvToRgb(rgbToHsv(amber))), '#F59E0B')

let roundTripMismatches = 0
for (let r = 0; r <= 255; r += 5) {
  for (let g = 0; g <= 255; g += 5) {
    for (let b = 0; b <= 255; b += 5) {
      const res = hsvToRgb(rgbToHsv({ r, g, b }))
      if (res.r !== r || res.g !== g || res.b !== b) {
        roundTripMismatches += 1
      }
    }
  }
}
assert.equal(roundTripMismatches, 0)

// Image pixel sampling & format validation
const pixels = new Uint8ClampedArray([
  59,
  130,
  246,
  255, // (0,0) opaque blue
  0,
  0,
  0,
  128 // (1,0) semi-transparent black
])
assert.deepEqual(samplePixel(pixels, 2, 1, 0, 0), blue)
assert.deepEqual(samplePixel(pixels, 2, 1, 1, 0), { r: 127, g: 127, b: 127 })
assert.equal(samplePixel(pixels, 2, 1, -1, 0), null)
assert.equal(samplePixel(pixels, 2, 1, 2, 0), null)

assert.equal(isSupportedImageFile({ type: 'image/png', name: 'a.png' }), true)
assert.equal(isSupportedImageFile({ type: 'image/jpeg', name: 'a.jpg' }), true)
assert.equal(isSupportedImageFile({ type: 'image/webp', name: 'a.webp' }), true)
assert.equal(isSupportedImageFile({ type: 'image/gif', name: 'a.gif' }), false)
assert.equal(isSupportedImageFile({ type: 'image/svg+xml', name: 'a.svg' }), false)
assert.equal(isSupportedImageFile({ type: '', name: 'photo.JPEG' }), true)
assert.equal(isSupportedImageFile({ type: '', name: 'icon.ico' }), false)

console.log('color-picker-test: all assertions passed')
