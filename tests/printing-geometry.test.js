import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MM_TO_PT,
  containRectMm,
  fieldRectMm,
  fieldTopPt,
  lineTopPt,
  mmPerPixel,
  pageSizePt,
  qrBoxPt,
  snapMm,
} from '../shared/printGeometry.js'

const close = (actual, expected, message) => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: expected ${expected}, got ${actual}`)
}

test('a field is measured down from the top-left and converted to points', () => {
  const definition = { x: 35, y: 40, width: 80, size: 11, maxLines: 2 }
  close(fieldTopPt(definition), 40 * MM_TO_PT, 'top of the field')
  assert.equal(fieldRectMm(definition).y, 40, 'template y is not mirrored')
  // Second wrapped line sits exactly one 1.2 line box below the first.
  close(lineTopPt(definition, null, 1), 40 * MM_TO_PT + 11 * 1.2, 'second line top')
})

test('printer offsets move every field in the same direction', () => {
  const definition = { x: 35, y: 40, width: 80, size: 11 }
  const printer = { offset_x_mm: -1.5, offset_y_mm: 2 }
  const rect = fieldRectMm(definition, printer)
  assert.equal(rect.x, 33.5)
  assert.equal(rect.y, 42)
  close(fieldTopPt(definition, printer), 42 * MM_TO_PT, 'offset top')
})

test('the QR box keeps its size and position in points', () => {
  const definition = { type: 'qr', x: 150, y: 40, width: 30 }
  const box = qrBoxPt(definition)
  close(box.xPt, 150 * MM_TO_PT, 'QR x')
  close(box.topPt, 40 * MM_TO_PT, 'QR top')
  close(box.sizePt, 30 * MM_TO_PT, 'QR size')
})

test('page sizes land on the expected paper dimensions', () => {
  const a4 = pageSizePt({ pageWidthMm: 210, pageHeightMm: 297 })
  close(a4.widthPt, 595.2755905511812, 'A4 width')
  close(a4.heightPt, 841.8897637795277, 'A4 height')
  const letter = pageSizePt({ pageWidthMm: 215.9, pageHeightMm: 279.4 })
  close(letter.widthPt, 612, 'Letter width')
  close(letter.heightPt, 792, 'Letter height')
})

test('the preview line box is the point height converted back to millimetres', () => {
  const rect = fieldRectMm({ x: 10, y: 20, width: 50, size: 10, maxLines: 3 })
  close(rect.height, (3 * 10 * 1.2) / MM_TO_PT, 'line box height')
})

test('a dragged box converts pixels to millimetres and snaps to a tidy step', () => {
  close(mmPerPixel(700, 210), 0.3, 'millimetres per rendered pixel')
  assert.equal(mmPerPixel(0, 210), 0, 'a hidden page cannot be dragged')
  assert.equal(snapMm(12.34, 0.5), 12.5, 'half-millimetre snap')
  assert.equal(snapMm(12.34, 0.1), 12.3, 'tenth-millimetre snap')
  assert.equal(snapMm(-1.24, 0.5), -1, 'snap keeps the sign')
})

test('the form scan is fitted inside the page and centred', () => {
  const wide = containRectMm(1000, 500, 210, 297)
  close(wide.width, 210, 'wide scan fills the width')
  close(wide.height, 105, 'wide scan keeps its ratio')
  close(wide.x, 0, 'wide scan starts at the left edge')
  close(wide.y, 96, 'wide scan is centred vertically')

  const tall = containRectMm(500, 1000, 210, 297)
  close(tall.height, 297, 'tall scan fills the height')
  close(tall.width, 148.5, 'tall scan keeps its ratio')
  close(tall.x, 30.75, 'tall scan is centred horizontally')
  close(tall.y, 0, 'tall scan starts at the top edge')

  const unknown = containRectMm(0, 0, 210, 297)
  close(unknown.width, 210, 'an unreadable scan falls back to the page')
  close(unknown.height, 297, 'an unreadable scan falls back to the page height')
})
