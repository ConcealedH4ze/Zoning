/**
 * Certificate geometry shared by the server renderer and its tests.
 *
 * Template values are millimetres from the top-left of the page; PDFKit draws
 * from the top-left too, so only the unit conversion is applied. Keeping this
 * in one place is what stops the preview, the PDF and the calibration sheet
 * from drifting apart.
 */
export const MM_TO_PT = 72 / 25.4
export const LINE_HEIGHT = 1.2

export function fieldRectMm(definition, printer) {
  const heightPt = Number(definition.maxLines || 1) * Number(definition.size || 11) * LINE_HEIGHT
  return {
    x: Number(definition.x || 0) + Number(printer?.offset_x_mm || 0),
    y: Number(definition.y || 0) + Number(printer?.offset_y_mm || 0),
    width: Number(definition.width || 60),
    height: heightPt / MM_TO_PT,
  }
}

/** Top of a field in points, measured down from the top edge of the paper. */
export function fieldTopPt(definition, printer) {
  return fieldRectMm(definition, printer).y * MM_TO_PT
}

/** Top of each wrapped line: one 1.2× line box below the previous line. */
export function lineTopPt(definition, printer, index) {
  const size = Number(definition.size || 11)
  return fieldTopPt(definition, printer) + Number(index) * size * LINE_HEIGHT
}

export function qrBoxPt(definition, printer) {
  const rect = fieldRectMm(definition, printer)
  const sizeMm = Number(definition.qrSize || definition.width || 30)
  return {
    xPt: rect.x * MM_TO_PT,
    topPt: rect.y * MM_TO_PT,
    sizePt: sizeMm * MM_TO_PT,
  }
}

/**
 * Millimetres of paper per rendered pixel, for drag-to-move in the print
 * dialog. The rendered width must be the on-screen width of the sheet.
 */
export function mmPerPixel(renderedWidthPx, pageWidthMm) {
  const width = Number(renderedWidthPx)
  const page = Number(pageWidthMm)
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(page) || page <= 0) return 0
  return page / width
}

/** Round a dragged value to the nearest step so boxes land on tidy numbers. */
export function snapMm(value, step = 0.5) {
  const size = Number(step) > 0 ? Number(step) : 0.5
  const amount = Number(value)
  if (!Number.isFinite(amount)) return 0
  return Math.round((Math.round(amount / size) * size) * 1000) / 1000
}

/**
 * Fit an image inside the page, centred, keeping its aspect ratio. Used by the
 * calibration sheet so the printed form scan sits exactly where the preview
 * shows it.
 */
export function containRectMm(imageWidth, imageHeight, pageWidthMm, pageHeightMm) {
  const iw = Number(imageWidth)
  const ih = Number(imageHeight)
  const pw = Number(pageWidthMm)
  const ph = Number(pageHeightMm)
  if (!Number.isFinite(pw) || pw <= 0 || !Number.isFinite(ph) || ph <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 }
  }
  if (!Number.isFinite(iw) || iw <= 0 || !Number.isFinite(ih) || ih <= 0) {
    return { x: 0, y: 0, width: pw, height: ph }
  }
  const scale = Math.min(pw / iw, ph / ih)
  const width = iw * scale
  const height = ih * scale
  return { x: (pw - width) / 2, y: (ph - height) / 2, width, height }
}

export function pageSizePt(layout = {}) {
  return {
    widthPt: Number(layout.pageWidthMm || 210) * MM_TO_PT,
    heightPt: Number(layout.pageHeightMm || 297) * MM_TO_PT,
  }
}
