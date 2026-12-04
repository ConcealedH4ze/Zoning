/**
 * Full certificate documents, built to match the office's Word files
 * `Locational Clearance.docx` and `Zoning Clearance.docx` — same paper, same
 * fonts, same sizes, same margins, same table rules and the same wording.
 *
 * The pre-printed overlay in `printing.js` is separate and unchanged. Every
 * position here is millimetres from the top-left of the paper, like the rest of
 * the app's print geometry.
 *
 * Fonts: the Word files ask for Calibri (LC) and Tahoma (ZC). Those are read
 * from the operating system when present so the PDF looks like the Word
 * document; on a machine without them the document still prints with the PDF
 * base fonts at the same sizes and positions.
 */
import PDFDocument from 'pdfkit'
import fs from 'node:fs'
import path from 'node:path'
import { MM_TO_PT as MM } from '../shared/printGeometry.js'
import { DOCUMENT_FOOTERS, DOCUMENT_PAGES, LETTERHEAD } from '../shared/certificateOfficers.js'
import { LC_ADDITIONAL_CONDITIONS, LC_CONDITIONS, normalizeLcConditions } from '../shared/lcConditions.js'
import { assetFilePath } from './assets.js'

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** Border rules and column widths measured from the Word table (twips → mm). */
const LC_TABLE = {
  columnsMm: [86.13, 40.48, 43.66],
  cellPadXMm: 2.03,
  cellPadTopMm: 0.4,
  cellPadBottomMm: 0.3,
  borderPt: 0.5,
}

/**
 * Two signature columns. Both Word files put the second name about 78 mm in
 * from the left margin, with the position printed underneath.
 */
const SIGNATURE_COLUMNS = {
  leftXmm: 1,
  leftWidthMm: 72,
  rightOffsetMm: 78,
}

/**
 * The Evaluation of Facts item for one LC. A barangay may amend the zoning
 * ordinance item that applies to it, so its override wins over the
 * classification-wide citation. Resolving here keeps the printed text and the
 * print dialog's warning reading the same value.
 */
export function lcEvaluationCitation(record) {
  const barangayCitation = String(record?.barangay_citation ?? '').trim()
  if (barangayCitation) return barangayCitation
  const classificationCitation = String(record?.classification_citation ?? '').trim()
  return classificationCitation || null
}

/* ------------------------------------------------------------------ fonts -- */

const SYSTEM_FONTS = {
  calibri: {
    regular: [
      'C:/Windows/Fonts/calibri.ttf',
      '/usr/share/fonts/truetype/msttcorefonts/Calibri.ttf',
      '/usr/share/fonts/calibri/calibri.ttf',
    ],
    bold: [
      'C:/Windows/Fonts/calibrib.ttf',
      '/usr/share/fonts/truetype/msttcorefonts/Calibri_Bold.ttf',
      '/usr/share/fonts/calibri/calibrib.ttf',
    ],
    italic: ['C:/Windows/Fonts/calibrii.ttf', '/usr/share/fonts/truetype/msttcorefonts/Calibri_Italic.ttf'],
    boldItalic: ['C:/Windows/Fonts/calibriz.ttf', '/usr/share/fonts/truetype/msttcorefonts/Calibri_Bold_Italic.ttf'],
  },
  tahoma: {
    regular: ['C:/Windows/Fonts/tahoma.ttf', '/usr/share/fonts/truetype/msttcorefonts/Tahoma.ttf'],
    bold: ['C:/Windows/Fonts/tahomabd.ttf', '/usr/share/fonts/truetype/msttcorefonts/Tahoma_Bold.ttf'],
    italic: [],
    boldItalic: [],
  },
  arial: {
    regular: ['C:/Windows/Fonts/arial.ttf', '/usr/share/fonts/truetype/msttcorefonts/Arial.ttf'],
    bold: ['C:/Windows/Fonts/arialbd.ttf', '/usr/share/fonts/truetype/msttcorefonts/Arial_Bold.ttf'],
    italic: ['C:/Windows/Fonts/ariali.ttf', '/usr/share/fonts/truetype/msttcorefonts/Arial_Italic.ttf'],
    boldItalic: ['C:/Windows/Fonts/arialbi.ttf', '/usr/share/fonts/truetype/msttcorefonts/Arial_Bold_Italic.ttf'],
  },
}

const BASE_FONTS = {
  regular: 'Helvetica',
  bold: 'Helvetica-Bold',
  italic: 'Helvetica-Oblique',
  boldItalic: 'Helvetica-BoldOblique',
}

const DEJAVU_PATH = path.join(process.cwd(), 'server', 'fonts', 'DejaVuSans.ttf')
const CERT_ASSETS_DIR = path.join(process.cwd(), 'server', 'certificate-assets')
const certAsset = (name) => path.join(CERT_ASSETS_DIR, name)

function fontBook(doc) {
  if (doc.__certificateFonts) return doc.__certificateFonts
  const cache = new Map()
  const nearLatin1 = (text) => {
    for (const character of String(text)) {
      if (character.codePointAt(0) > 255) return false
    }
    return true
  }
  const register = (name, file) => {
    try {
      doc.registerFont(name, file)
      return true
    } catch {
      return false
    }
  }
  const book = {
    /** A font name for one role (calibri/tahoma/arial) with the given style. */
    pick(text, role = 'calibri', { bold = false, italic = false } = {}) {
      const style = bold && italic ? 'boldItalic' : bold ? 'bold' : italic ? 'italic' : 'regular'
      const key = `${role}:${style}`
      if (!cache.has(key)) {
        const candidates = SYSTEM_FONTS[role]?.[style] || []
        let chosen = BASE_FONTS[style]
        for (const file of candidates) {
          if (!fs.existsSync(file)) continue
          if (register(`Certificate:${key}`, file)) {
            chosen = `Certificate:${key}`
            break
          }
        }
        cache.set(key, chosen)
      }
      const chosen = cache.get(key)
      // Embedded TrueType fonts carry every glyph; only the PDF base fonts are
      // limited to WinAnsi, where the √ marker and curly quotes would be lost.
      if (chosen !== BASE_FONTS[style] || nearLatin1(text)) return chosen
      if (!cache.has('unicode')) {
        const ok = register('CertificateDejaVu', DEJAVU_PATH)
        cache.set('unicode', ok ? 'CertificateDejaVu' : BASE_FONTS[style])
      }
      return cache.get('unicode')
    },
  }
  doc.__certificateFonts = book
  return book
}

/* ------------------------------------------------------------------ dates -- */

const dateParts = (value) => {
  const text = String(value || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null
  const parsed = new Date(`${text}T00:00:00`)
  if (Number.isNaN(parsed.getTime())) return null
  return { day: parsed.getDate(), month: parsed.getMonth(), year: parsed.getFullYear() }
}

export function longDate(value) {
  const parts = dateParts(value)
  if (!parts) return String(value || '')
  return `${MONTHS[parts.month]} ${parts.day}, ${parts.year}`
}

/** The LC prints its receipt and issue dates in full capitals: JULY 17, 2026. */
export function upperDate(value) {
  return longDate(value).toUpperCase()
}

/** The receipt and issue dates printed on the LC. Receipt falls back to issue. */
export function lcCertificateDates(record) {
  const issue = record?.doc_date || ''
  return { receipt: record?.date_received || issue, issue }
}

const todayIsoLocal = () => {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

const blank = (value) => value === null || value === undefined || String(value).trim() === ''

/** Null when the ZC area arithmetic is usable, otherwise the reason. */
export function zcAreaProblem(record) {
  const total = Number(record?.total_area)
  if (!(total > 0)) return 'The total area must be more than 0 before the certificate can print.'
  const hasTarget = record.area_to_classify !== null && record.area_to_classify !== undefined
  const target = hasTarget ? Number(record.area_to_classify) : total
  if (hasTarget && !(target > 0)) return 'The area to be classified must be more than 0.'
  if (hasTarget && target > total + 0.009) {
    return 'The area to be classified is bigger than the total area. Correct the areas before printing.'
  }
  const areas = Array.isArray(record.areas) ? record.areas : []
  if (areas.some((row) => !(Number(row.area) > 0))) return 'One of the areas per classification is 0 or blank.'
  if (areas.length) {
    const sum = areas.reduce((totalArea, row) => totalArea + Number(row.area || 0), 0)
    if (Math.abs(sum - target) > 0.009) {
      return `The area per classification adds up to ${sum.toFixed(2)} sq. m., not ${target.toFixed(2)} sq. m.`
    }
  }
  return null
}

export function ordinalDate(value) {
  const parts = dateParts(value)
  if (!parts) return String(value || '')
  const suffix =
    parts.day % 100 >= 11 && parts.day % 100 <= 13
      ? 'th'
      : parts.day % 10 === 1
        ? 'st'
        : parts.day % 10 === 2
          ? 'nd'
          : parts.day % 10 === 3
            ? 'rd'
            : 'th'
  return `${parts.day}${suffix} day of ${MONTHS[parts.month]}, ${parts.year}`
}

const number = (value, options = {}) => {
  if (value === null || value === undefined || value === '') return ''
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return ''
  return parsed.toLocaleString('en-US', options)
}

export function peso(value) {
  const text = number(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return text ? `P ${text}` : ''
}

/** The Word forms print whole areas without decimals: "795 sq.m.". */
export function area(value) {
  const text = number(value, { maximumFractionDigits: 2 })
  return text ? `${text} sq.m.` : ''
}

export function decisionNumber(value) {
  const text = String(value || '').trim()
  if (!text) return ''
  return /^LC\b/i.test(text) ? text : `LC ${text}`
}

/* -------------------------------------------------------------- rendering -- */

function collect(build) {
  return new Promise((resolve, reject) => {
    const page = build.page
    const doc = new PDFDocument({
      size: [page.widthMm * MM, page.heightMm * MM],
      margin: 0,
      autoFirstPage: false,
      bufferPages: true,
    })
    const chunks = []
    doc.on('data', (chunk) => chunks.push(chunk))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
    try {
      build.run(doc)
      doc.end()
    } catch (error) {
      reject(error)
    }
  })
}

/**
 * One sheet of paper. Word sets single line spacing at roughly 1.22 × the font
 * size; PDF base fonts are tighter, so the gap is topped up to the same rhythm.
 */
function sheet(doc, page) {
  const fonts = fontBook(doc)
  const pageW = page.widthMm * MM
  const pageH = page.heightMm * MM
  const left = page.margin.left * MM
  const right = pageW - page.margin.right * MM
  const width = right - left
  const bottom = pageH - page.margin.bottom * MM
  let y = page.margin.top * MM

  const use = (role, size, style, text) => {
    const name = fonts.pick(text, role, style)
    doc.font(name).fontSize(size).fillColor('#000000')
    return name
  }

  const target = {}

  target.doc = doc
  target.pageW = pageW
  target.pageH = pageH
  target.left = left
  target.right = right
  target.width = width
  target.bottom = bottom
  target.fonts = fonts
  Object.defineProperty(target, 'y', {
    get: () => y,
    set: (value) => {
      y = value
    },
  })

  /** Word's single-space line height for this font at this size. */
  target.lineHeight = (role, size, style = {}) => {
    use(role, size, style, 'Ag')
    return Math.max(size * 1.22, doc.currentLineHeight(true))
  }

  target.lineGap = (role, size, style = {}) => {
    use(role, size, style, 'Ag')
    // currentLineHeight(true) already includes the font's own line gap, so the
    // top-up only applies to the tighter PDF base fonts.
    return Math.max(0, size * 1.22 - doc.currentLineHeight(true))
  }

  /** Text width in points for one styled run. */
  target.runWidth = (run, size, role, base = {}) => {
    const style = {
      bold: run.bold ?? base.bold ?? false,
      italic: run.italic ?? base.italic ?? false,
    }
    use(role, size, style, run.text)
    return doc.widthOfString(run.text)
  }

  target.ensure = (height) => {
    if (y + height <= bottom) return false
    doc.addPage({ size: [pageW, pageH], margin: 0 })
    y = page.margin.top * MM
    return true
  }

  /**
   * A paragraph of styled runs. Align `left`, `center`, `right` or `justify`.
   * Returns the height used.
   */
  target.rich = (runs, options = {}) => {
    const list = (Array.isArray(runs) ? runs : [{ text: runs }]).filter(
      (run) => run && String(run.text ?? '').length > 0,
    )
    if (!list.length) return 0
    const {
      size = 10,
      role = 'calibri',
      align = 'left',
      x = left,
      width: boxWidth = width - (x - left),
      gap = 0,
      leading = null,
      bold = false,
      italic = false,
      underline = false,
      moveTo = true,
    } = options
    const flag = { bold, italic }
    const lineGap = leading === null ? target.lineGap(role, size, flag) : leading

    // Measure the paragraph once so the caller can reserve vertical space.
    const plain = list.map((run) => run.text).join('')
    use(role, size, flag, plain)
    const height = doc.heightOfString(plain, { width: boxWidth, align, lineGap })

    if (options.ensure !== false) target.ensure(height + gap)

    const drawY = moveTo ? y : (options.y ?? y)
    list.forEach((run, index) => {
      const style = {
        bold: run.bold ?? bold,
        italic: run.italic ?? italic,
      }
      use(role, size, style, run.text)
      doc.text(run.text, index === 0 ? x : undefined, index === 0 ? drawY : undefined, {
        width: boxWidth,
        align,
        lineGap,
        underline: run.underline ?? underline,
        continued: index < list.length - 1,
      })
    })
    const used = doc.y - drawY
    if (moveTo) y = drawY + used + gap
    return used
  }

  /** A single-line label/value row pinned to the left and right margins. */
  target.row = (leftRuns, rightRuns, options = {}) => {
    const { size = 10, role = 'calibri', y: atY = null, gap = 0 } = options
    const leftList = (Array.isArray(leftRuns) ? leftRuns : [leftRuns]).filter((run) => run && run.text)
    const rightList = (Array.isArray(rightRuns) ? rightRuns : [rightRuns]).filter((run) => run && run.text)
    const widthOf = (run) => target.runWidth(run, size, role)
    const rightWidth = rightList.reduce((sum, run) => sum + widthOf(run), 0)
    leftList.forEach((run) => widthOf(run))
    const lineHeight = target.lineHeight(role, size)
    target.ensure(lineHeight)
    const drawY = atY === null ? y : atY

    const draw = (list, startX) => {
      let cursor = startX
      list.forEach((run) => {
        if (run.text !== ' ' && run.text !== '') {
          use(role, size, { bold: run.bold, italic: run.italic }, run.text)
          doc.text(run.text, cursor, drawY, { lineBreak: false })
          if (run.underline) {
            // PDFKit's own underline needs line-wrapper data that single-line
            // text does not produce, so the rule is drawn here instead.
            const baseline = drawY + (doc._font.ascender / 1000) * size
            doc
              .moveTo(cursor, baseline + 1.1)
              .lineTo(cursor + widthOf(run), baseline + 1.1)
              .lineWidth(0.55)
              .stroke('#000000')
            doc.fillColor('#000000')
          }
        }
        cursor += widthOf(run)
      })
    }
    draw(leftList, left)
    draw(rightList, right - rightWidth)
    if (atY === null) y = drawY + lineHeight + gap
  }

  /**
   * A checked condition. The Word file writes the marker as `[ √ ]` at the
   * margin and hangs the sentence off it, so the same marker is printed here.
   */
  target.condition = (text, options = {}) => {
    const { size = 9, role = 'calibri', indent = 8, gap = 0.5, checked = true } = options
    const mark = checked ? '[ √ ]' : '[   ]'
    const startY = y
    const height = target.lineHeight(role, size)
    target.ensure(height)
    use(role, size, {}, mark)
    doc.text(mark, left, startY, { width: indent * MM, lineBreak: false })
    const used = target.rich([{ text }], {
      size,
      role,
      align: 'justify',
      x: left + indent * MM,
      width: width - indent * MM,
      gap: 0,
      moveTo: false,
      y: startY,
    })
    y = startY + Math.max(used, height) + gap * MM
  }

  target.heading = (text, options = {}) => {
    const { size = 12, role = 'calibri', gap = 1.2, bold = true, align = 'left' } = options
    target.ensure(target.lineHeight(role, size))
    use(role, size, { bold }, text)
    doc.text(text, left, y, { width, align })
    y = doc.y + gap
  }

  target.space = (mm) => {
    y += mm * MM
  }

  target.qr = (image, options = {}) => {
    if (!image) return
    const {
      sizeMm = 26,
      x = right - 26 * MM,
      y: atY = y,
      caption = 'Scan QR Code for Authenticity',
      role = 'calibri',
      captionSize = 7.5,
    } = options
    const box = sizeMm * MM
    doc.image(image, x, atY, { width: box, height: box })
    use(role, captionSize, { italic: true }, caption)
    doc.text(caption, x - 8 * MM, atY + box + 0.6 * MM, {
      width: box + 16 * MM,
      align: 'center',
    })
  }

  return target
}

/* ------------------------------------------------------------- letterhead -- */

/**
 * Draws the office letterhead and returns the y (mm) where the body may start.
 * The Word files put this in the page header, so the body begins below it.
 */
function drawLetterhead(doc, module, page, sheetRef, filePath) {
  const config = LETTERHEAD[module]
  if (filePath && fs.existsSync(filePath)) {
    try {
      const image = doc.openImage(filePath)
      const maxW = sheetRef.width
      const maxH = config.imageMaxHeightMm * MM
      const scale = Math.min(maxW / image.width, maxH / image.height)
      const drawW = image.width * scale
      const drawH = image.height * scale
      doc.image(filePath, sheetRef.left + (sheetRef.width - drawW) / 2, config.imageTopMm * MM, {
        width: drawW,
        height: drawH,
      })
      return config.imageTopMm + drawH / MM
    } catch {
      /* fall through to the built-in office letterhead */
    }
  }

  // Built-in office header matching Locational Clearance.docx and Zoning Clearance.docx:
  // OCPDC seal on the left, City of Laoag + Bagong Pilipinas seals on the right.
  const drawLogo = (file, xMm, yMm, wPt, hPt) => {
    const full = certAsset(file)
    if (!fs.existsSync(full)) return
    try {
      doc.image(full, xMm * MM, yMm * MM, { width: wPt, height: hPt })
    } catch {
      /* ignore unreadable asset */
    }
  }
  const ocpdcX = module === 'lc' ? 14 : 11
  const rightShift = module === 'lc' ? 0 : 2
  drawLogo('ocpdc-seal.png', ocpdcX, 6.5, 75.4, 72.0)
  drawLogo('laoag-seal.png', 152 + rightShift, 8.0, 57.8, 57.8)
  drawLogo('bagong-pilipinas.png', 174 + rightShift, 6.8, 67.3, 63.0)

  const fonts = sheetRef.fonts
  let cursor = config.topMm * MM
  const textWidth = 102 * MM
  const textX = (sheetRef.pageW - textWidth) / 2
  config.lines.forEach((line) => {
    const size = line.size
    const name = fonts.pick(line.text, 'calibri', { bold: true })
    doc.font(name).fontSize(size).fillColor('#000000')
    const opts = { width: textWidth, align: 'center' }
    const height = Math.max(size * 1.22, doc.heightOfString(line.text, opts))
    doc.text(line.text, textX, cursor, opts)
    cursor += height
  })
  return Math.max(cursor / MM, 33)
}

/* ---------------------------------------------------------------- helpers -- */

function paymentLines(module, record) {
  const rows =
    Array.isArray(record.payments) && record.payments.length
      ? record.payments
      : [{ or_no: record.or_no, or_date: record.or_date, amount: record.amount_paid }]
  const numbers = rows.map((row) => row.or_no).filter(Boolean)
  const amounts = rows
    .map((row) => row.amount)
    .filter((value) => value !== null && value !== undefined && value !== '')
  const dates = rows.map((row) => row.or_date).filter(Boolean).sort()
  return {
    orNo: numbers.length ? numbers.join(' / ') : '',
    date: dates[0] || record.doc_date || record.date_issued || '',
    amount: amounts.length ? amounts.map((value) => peso(value)).join('/ ') : '',
  }
}

function drawPayments(sheetRef, rows, options = {}) {
  const { colonMm = 42, valueMm = 45, size = 10, role = 'calibri', lineMm = 4.6 } = options
  const doc = sheetRef.doc
  rows.forEach((row, index) => {
    const atY = sheetRef.y + index * lineMm * MM
    const fonts = sheetRef.fonts
    const name = fonts.pick(row.label, role, {})
    doc.font(name).fontSize(size).fillColor('#000000')
    doc.text(row.label, sheetRef.left, atY, { lineBreak: false })
    doc.text(':', sheetRef.left + colonMm * MM, atY, { lineBreak: false })
    const valueFont = fonts.pick(String(row.value || ''), role, { bold: row.bold })
    doc
      .font(valueFont)
      .fontSize(size)
      .text(String(row.value || ''), sheetRef.left + valueMm * MM, atY, {
        width: sheetRef.right - sheetRef.left - valueMm * MM - 30 * MM,
        lineBreak: false,
      })
  })
  sheetRef.y += rows.length * lineMm * MM
}

/**
 * The two signature boxes. Each slot prints its label, the signer's name and
 * the position underneath, with room for a signature image above the name.
 */
function drawSignatures(sheetRef, slots) {
  const doc = sheetRef.doc
  const fonts = sheetRef.fonts
  const rightX = sheetRef.left + SIGNATURE_COLUMNS.rightOffsetMm * MM
  const columns = [
    { x: sheetRef.left + SIGNATURE_COLUMNS.leftXmm * MM, width: SIGNATURE_COLUMNS.leftWidthMm * MM },
    { x: rightX, width: sheetRef.right - rightX },
  ]
  const top = sheetRef.y
  const labelSize = 10
  const nameSize = 10
  const positionSize = 9.5
  const signatureSpaceMm = 9
  const labelHeight = sheetRef.lineHeight('calibri', labelSize)
  let bottom = top + labelHeight

  const measure = (text, size, style, width) => {
    fonts.pick(text, 'calibri', style)
    doc.font(fonts.pick(text, 'calibri', style)).fontSize(size)
    return doc.heightOfString(text, {
      width,
      lineGap: Math.max(0, size * 1.22 - doc.currentLineHeight(true)),
    })
  }

  slots.slice(0, 2).forEach((slot, index) => {
    const column = columns[index]
    const labelFont = fonts.pick(`${slot.label}:`, 'calibri', {})
    doc.font(labelFont).fontSize(labelSize).fillColor('#000000')
    doc.text(`${slot.label}:`, column.x, top, { width: column.width })

    const term = slot.term
    if (!term) {
      bottom = Math.max(bottom, top + labelHeight)
      return
    }

    if (term.signaturePath && fs.existsSync(term.signaturePath)) {
      try {
        const image = doc.openImage(term.signaturePath)
        const maxW = Math.min(38 * MM, column.width - 5 * MM)
        const maxH = 12 * MM
        const scale = Math.min(maxW / image.width, maxH / image.height)
        const drawW = image.width * scale
        const drawH = image.height * scale
        doc.image(term.signaturePath, column.x + (column.width - drawW) / 2, top + labelHeight + 1 * MM, {
          width: drawW,
          height: drawH,
        })
      } catch {
        /* a missing or unreadable signature must not stop the certificate */
      }
    }

    const nameY = top + labelHeight + signatureSpaceMm * MM
    const nameFont = fonts.pick(term.fullName, 'calibri', { bold: true })
    doc
      .font(nameFont)
      .fontSize(nameSize)
      .fillColor('#000000')
      .text(String(term.fullName).toUpperCase(), column.x, nameY, { width: column.width })
    const nameBottom = doc.y

    const positionFont = fonts.pick(term.position, 'calibri', {})
    doc
      .font(positionFont)
      .fontSize(positionSize)
      .text(term.position, column.x, nameBottom + 0.3 * MM, { width: column.width })
    let columnBottom = doc.y

    if (term.actingMode && term.actingMode !== 'none') {
      const acting = term.actingMode === 'oic' ? 'Officer-in-Charge' : 'Acting'
      doc
        .font(fonts.pick(acting, 'calibri', { italic: true }))
        .fontSize(8)
        .text(acting, column.x, columnBottom + 0.2 * MM, { width: column.width })
      columnBottom = doc.y
    }

    // Reserve the full signature area even when the name is short, so the two
    // columns line up and the payment block always clears the signatures.
    const reserved = top + labelHeight + signatureSpaceMm * MM + nameSize * 1.22 + measure(term.position, positionSize, {}, column.width)
    bottom = Math.max(bottom, columnBottom, reserved)
  })

  sheetRef.y = bottom + 2 * MM
}

/* ------------------------------------------------------------ LC document -- */

function renderLc(doc, record, options) {
  const page = options.page
  const view = sheet(doc, page)
  const evaluationCitation = lcEvaluationCitation(record)
  const letterBottom = drawLetterhead(doc, 'lc', page, view, options.letterheadPath)
  view.y = Math.max(page.margin.top, letterBottom + 2) * MM

  // Title and numbers, as in the Word file.
  view.heading('LOCATIONAL CLEARANCE', { size: 18, gap: 1.2, align: 'center' })
  const application = record.doc_no || ''
  view.row(
    [
      { text: 'Application No. ' },
      { text: application, bold: true, underline: true },
    ],
    [
      { text: 'LC Decision No.' },
      { text: ` ${decisionNumber(record.doc_no)}`, bold: true, underline: true },
    ],
    { size: 10, gap: 0.6 },
  )
  const certificateDates = lcCertificateDates(record)
  const receipt = upperDate(certificateDates.receipt)
  const issued = upperDate(certificateDates.issue)
  view.row(
    [
      { text: 'Date of Receipt: ' },
      { text: receipt, bold: true, underline: true },
    ],
    [
      { text: 'Date of Issue: ' },
      { text: issued, bold: true, underline: true },
    ],
    { size: 10, gap: 1.6 },
  )

  const siteLine = record.location ? `${record.location}, Laoag City`.toUpperCase() : ''
  const applicantAddress = record.applicant_address ? String(record.applicant_address).trim() : siteLine
  const corporationName = record.corporation_name ? String(record.corporation_name).trim() : 'N/A'
  const corporationAddress = record.corporation_address ? String(record.corporation_address).trim() : 'N/A'
  const rightOverLand = record.right_over_land ? String(record.right_over_land).trim().toUpperCase() : 'OWNED'
  const tableRows = [
    {
      heightMm: 8.01,
      cells: [
        { span: 1, paragraphs: [{ text: 'NAME OF APPLICANT:' }, { text: record.owner_name || '', bold: true }] },
        { span: 2, paragraphs: [{ text: 'NAME OF CORPORATION' }, { text: corporationName, bold: true }] },
      ],
    },
    {
      heightMm: 10.85,
      cells: [
        {
          span: 1,
          paragraphs: [
            { text: 'ADDRESS/TELEPHONE OF APPLICANT' },
            { text: applicantAddress, bold: true },
          ],
        },
        {
          span: 2,
          paragraphs: [
            { text: 'ADDRESS/TELEPHONE OF CORPORATION' },
            { text: corporationAddress, bold: true },
          ],
        },
      ],
    },
    {
      heightMm: 8.47,
      cells: [
        {
          span: 1,
          paragraphs: [
            { text: 'NAME/TYPE OF PROJECT:' },
            { text: record.project_type || '', bold: true },
          ],
        },
        {
          span: 2,
          paragraphs: [{ text: 'LOCATION: ', bold: true }, { text: siteLine, bold: true }],
        },
      ],
    },
    {
      heightMm: 7.76,
      cells: [
        {
          span: 1,
          paragraphs: [{ text: 'RIGHT OVER LAND' }, { text: rightOverLand, bold: true }],
        },
        {
          span: 1,
          paragraphs: [
            { text: 'Land Area to be Utilized' },
            { text: `LOT: ${area(record.land_area)}`, parts: [['LOT: ', false], [area(record.land_area), true]] },
            { text: `LOT NO. ${record.lot_no || ''}`, parts: [['LOT NO. ', false], [record.lot_no || '', true]] },
          ],
        },
        {
          span: 1,
          paragraphs: [
            { text: 'Building Area' },
            {
              text: `BLDG COVERAGE: ${area(record.building_coverage)}`,
              parts: [['BLDG COVERAGE', false], [`: ${area(record.building_coverage)}`, true]],
            },
            {
              text: `TOTAL AREA: ${area(record.total_building_area)}`,
              parts: [['TOTAL AREA', false], [`: ${area(record.total_building_area)}`, true]],
            },
            ...(record.gross_area !== null && record.gross_area !== undefined
              ? [
                {
                  text: `GROSS AREA: ${area(record.gross_area)}`,
                  parts: [['GROSS AREA', false], [`: ${area(record.gross_area)}`, true]],
                },
              ]
              : []),
          ],
        },
      ],
    },
    {
      heightMm: 16.67,
      cells: [
        {
          span: 3,
          paragraphs: [
            { text: 'Evaluation of Facts ', bold: true, size: 10 },
            {
              text: 'Conforming to the City Comprehensive Land Use Plan and City Ordinance No. 2022-006 series of 2022 (Zoning Ordinance).',
              bold: true,
              size: 9,
            },
            ...(evaluationCitation ? [{ text: evaluationCitation, bold: true, size: 9 }] : []),
          ],
        },
      ],
    },
    {
      heightMm: 7.13,
      cells: [
        {
          span: 3,
          paragraphs: [
            { text: 'DECISION', bold: true },
            {
              text:
                record.decision === 'Denied'
                  ? 'LOCATIONAL CLEARANCE DENIED'
                  : 'LOCATIONAL CLEARANCE GRANTED',
              bold: true,
            },
          ],
        },
      ],
    },
  ]

  drawLcTable(view, tableRows)
  view.space(2)

  const conditions = normalizeLcConditions(record.conditions_json)
  const visibleStandard = LC_CONDITIONS.map((text, index) => ({ text, index })).filter(
    ({ index }) => !conditions.standardRemoved[index],
  )
  const visibleAdditional = LC_ADDITIONAL_CONDITIONS.map((text, index) => ({ text, index })).filter(
    ({ index }) => !conditions.additionalRemoved[index],
  )
  if (visibleStandard.length) {
    view.heading('CONDITIONS (with √)', { size: 12, gap: 1.0 })
    visibleStandard.forEach(({ text, index }) =>
      view.condition(text, { size: 9, checked: conditions.standard[index] }),
    )
    view.space(0.6)
  }
  if (visibleAdditional.length || conditions.custom.length) {
    view.heading('ADDITIONAL CONDITIONS:', { size: 10, gap: 1.0 })
    visibleAdditional.forEach(({ text, index }) =>
      view.condition(text, { size: 10, checked: conditions.additional[index] }),
    )
    conditions.custom.forEach((item) =>
      view.condition(item.text, { size: 10, checked: item.checked }),
    )
  }
  view.space(2.5)

  drawSignatures(view, options.signatories)
  view.space(2)

  const paymentTop = view.y
  const issuer = options.signatories.find((slot) => slot.slot === 'issuer')?.term
  drawPayments(
    view,
    [
      { label: 'O.R. No.', value: paymentLines('lc', record).orNo },
      { label: 'Date Issued', value: upperDate(paymentLines('lc', record).date) },
      { label: 'Amount Paid', value: paymentLines('lc', record).amount },
      { label: 'Issued by', value: issuer ? issuer.fullName : '___________' },
    ],
    { colonMm: 18.5, valueMm: 21, size: 10, lineMm: 4.3 },
  )
  view.qr(options.qrImage, { sizeMm: 26, x: view.right - 26 * MM, y: paymentTop - 3 * MM })
  view.y = Math.max(view.y, paymentTop + 18 * MM)

  // The Word file prints this line, then the office's contact lines, at the foot,
  // with the Alisto Asenso Progreso logo on the right.
  view.space(0.8)
  const footerTop = view.y
  view.rich([{ text: 'NOT VALID WITHOUT DRY SEAL AND QR CODE', bold: true, italic: true }], {
    size: 8,
    gap: 1.2,
  })
  DOCUMENT_FOOTERS.lc.lines.forEach((line) => {
    view.rich([{ text: line }], { size: DOCUMENT_FOOTERS.lc.size, gap: 0, leading: 0 })
  })
  const alistoPath = certAsset('alisto-asenso.png')
  if (fs.existsSync(alistoPath)) {
    try {
      doc.image(alistoPath, view.right - 116.3, footerTop - 1.5 * MM, { width: 116.3, height: 54.0 })
    } catch {
      /* ignore unreadable asset */
    }
  }

  return page
}

/** The bordered form table; heights follow the Word file, growing if text wraps. */
function drawLcTable(view, rows) {
  const doc = view.doc
  const fonts = view.fonts
  const columns = LC_TABLE.columnsMm.map((value) => value * MM)
  const tableWidth = columns.reduce((sum, value) => sum + value, 0)
  const padX = LC_TABLE.cellPadXMm * MM
  const padTop = LC_TABLE.cellPadTopMm * MM
  const padBottom = LC_TABLE.cellPadBottomMm * MM

  const columnX = (index) => view.left + columns.slice(0, index).reduce((sum, value) => sum + value, 0)
  const spanWidth = (span, start) => columns.slice(start, start + span).reduce((sum, value) => sum + value, 0)

  // Measure every cell first so the row height is known before drawing.
  const measured = rows.map((row) => {
    let start = 0
    const cells = row.cells.map((cell) => {
      const boxWidth = spanWidth(cell.span, start) - padX * 2
      let height = 0
      for (const paragraph of cell.paragraphs) {
        const size = paragraph.size || 10
        const bold = paragraph.bold || false
        doc.font(fonts.pick(paragraph.text, 'calibri', { bold })).fontSize(size)
        height += doc.heightOfString(paragraph.text || ' ', {
          width: boxWidth,
          lineGap: Math.max(0, size * 1.22 - doc.currentLineHeight(true)),
        })
      }
      const result = { ...cell, start, boxWidth, contentHeight: height }
      start += cell.span
      return result
    })
    const content = Math.max(...cells.map((cell) => cell.contentHeight), 0)
    const height = Math.max(row.heightMm * MM, content + padTop + padBottom)
    return { cells, height }
  })

  const total = measured.reduce((sum, row) => sum + row.height, 0)
  view.ensure(total + 2 * MM)

  const top = view.y
  let cursorY = top
  measured.forEach((row) => {
    row.cells.forEach((cell) => {
      const x = columnX(cell.start)
      let textY = cursorY + padTop
      cell.paragraphs.forEach((paragraph) => {
        const size = paragraph.size || 10
        const parts = paragraph.parts || [[paragraph.text || '', paragraph.bold || false]]
        const segments = parts.filter(([text]) => String(text).length)
        if (!segments.length) return
        segments.forEach(([text, bold], index) => {
          doc.font(fonts.pick(text, 'calibri', { bold })).fontSize(size).fillColor('#000000')
          const lineGap = Math.max(0, size * 1.22 - doc.currentLineHeight(true))
          doc.text(text, index === 0 ? x + padX : undefined, index === 0 ? textY : undefined, {
            width: cell.boxWidth,
            lineGap,
            continued: index < segments.length - 1,
          })
        })
        textY = doc.y
      })
    })
    cursorY += row.height
  })

  const tableBottom = top + total
  doc.lineWidth(LC_TABLE.borderPt).strokeColor('#000000')
  doc.rect(view.left, top, tableWidth, total).stroke()
  let ruleY = top
  measured.forEach((row) => {
    ruleY += row.height
    doc.moveTo(view.left, ruleY).lineTo(view.left + tableWidth, ruleY).stroke()
  })
  // Vertical rules where the Word table has cell boundaries.
  let yTop = top
  measured.forEach((row) => {
    let start = 0
    row.cells.slice(0, -1).forEach((cell) => {
      start += cell.span
      const x = columnX(start)
      if (x < view.left + tableWidth - 0.01) {
        doc.moveTo(x, yTop).lineTo(x, yTop + row.height).stroke()
      }
    })
    yTop += row.height
  })

  view.y = tableBottom
  return total
}

/* ------------------------------------------------------------ ZC document -- */

function renderZc(doc, record, options) {
  const page = options.page
  const view = sheet(doc, page)
  const letterBottom = drawLetterhead(doc, 'zc', page, view, options.letterheadPath)
  view.y = Math.max(page.margin.top, letterBottom + 4) * MM

  view.rich([{ text: 'CERTIFICATION', bold: true }], {
    size: 27,
    align: 'center',
    gap: 4.5,
  })

  const location = record.location ? `${record.location}, Laoag City` : ''
  const project = record.project_type || ''
  const lcNo = record.lc_no || ''
  const lcDate = record.lc_approval_date ? longDate(record.lc_approval_date) : ''
  const owner = record.registered_owner || ''

  const data = (text) => ({ text, bold: true, underline: true })
  view.rich(
    [
      { text: 'This is to certify that the project ' },
      data(project || '____________________'),
      { text: ' located at ' },
      data(location || '____________________'),
      { text: ' owned by ' },
      data(owner || '____________________'),
      { text: ' covered by Locational Clearance No. ' },
      data(lcNo || '____________________'),
      { text: ' issued on ' },
      data(lcDate || '____________________'),
      {
        text: ' has been evaluated and found compliant with the conditions stipulated in the said Locational Clearance particularly as to its location and land use conformity.',
      },
    ],
    { size: 12, role: 'tahoma', align: 'justify', gap: 4.2 },
  )
  view.rich(
    [
      {
        text: 'This Certification is being issued as a preliminary requirement for the issuance of an Occupancy Permit by the Office of the City Engineer - Building Official Division as stated in the City Ordinance No. 2022-006 series of 2022 known as the Zoning Ordinance.',
      },
    ],
    { size: 12, role: 'tahoma', align: 'justify', gap: 4.2 },
  )
  view.rich(
    [
      {
        text: 'It is expressly understood that the issuance of the Occupancy Permit shall still be subject to the mandatory inspection and evaluation of the concerned agencies to ensure safety and compliance with the provisions of the National Building Code of the Philippines (PD 1096), its Implementing Rules and Regulations, and other applicable laws, ordinances.',
      },
    ],
    { size: 12, role: 'tahoma', align: 'justify', gap: 4.5 },
  )

  const issuedText = record.date_issued ? ordinalDate(record.date_issued) : '____________________'
  view.rich(
    [
      { text: 'Issued this ' },
      data(issuedText),
      { text: ' at Laoag City, Philippines.' },
    ],
    { size: 12, role: 'tahoma', align: 'justify', gap: 5 },
  )

  drawSignatures(view, options.signatories)
  view.space(2.5)

  const paymentTop = view.y
  const payments = paymentLines('zc', record)
  drawPayments(
    view,
    [
      { label: 'O.R. No.', value: payments.orNo },
      { label: 'Date Issued', value: longDate(payments.date) },
      { label: 'Amount Paid', value: payments.amount },
      { label: 'Certificate No', value: record.doc_no || '', bold: true },
    ],
    { colonMm: 24, valueMm: 26.5, size: 10, role: 'arial', lineMm: 4.6 },
  )
  view.qr(options.qrImage, {
    sizeMm: 26,
    x: view.right - 30 * MM,
    y: paymentTop - 4 * MM,
    caption: 'Scan QR for Authenticity',
    captionSize: 8,
  })
  view.y = Math.max(view.y, paymentTop + 22 * MM)

  return page
}

/** The ZC's footer lives in the Word page footer, at 8pt Calibri. */
function drawZcFooter(doc, page) {
  const config = DOCUMENT_FOOTERS.zc
  const fonts = fontBook(doc)
  const left = page.margin.left * MM
  const right = (page.widthMm - page.margin.right) * MM
  const width = right - left
  const lineHeight = config.size * 1.25
  const start = (page.heightMm - 11) * MM - config.lines.length * lineHeight
  config.lines.forEach((line, index) => {
    doc
      .font(fonts.pick(line, 'calibri', {}))
      .fontSize(config.size)
      .fillColor('#000000')
      .text(line, left, start + index * lineHeight, { width, align: 'left' })
  })
  const alistoPath = certAsset('alisto-asenso.png')
  if (fs.existsSync(alistoPath)) {
    try {
      doc.image(alistoPath, right - 116.3, start - 4 * MM, { width: 116.3, height: 54.0 })
    } catch {
      /* ignore unreadable asset */
    }
  }
}

/* ------------------------------------------------------------------ entry -- */

/**
 * Render one certificate. `signatories` is the resolved slot list from
 * `resolveForDocument`; a slot term may carry `signatureAssetHash`.
 */
export async function renderCertificateDocument(module, record, options = {}) {
  const base = DOCUMENT_PAGES[module]
  if (!base) throw new Error(`No certificate document is defined for ${module}.`)
  // Printer calibration offsets shift the whole document, exactly like the
  // value-only overlay, so the same printer profile aligns both modes.
  const offsetX = Number(options.printer?.offset_x_mm || 0)
  const offsetY = Number(options.printer?.offset_y_mm || 0)
  const page = {
    ...base,
    margin: {
      ...base.margin,
      left: base.margin.left + (Number.isFinite(offsetX) ? offsetX : 0),
      top: base.margin.top + (Number.isFinite(offsetY) ? offsetY : 0),
    },
  }
  const slots = (options.signatories || []).map((slot) => ({
    ...slot,
    term: slot.term
      ? {
        ...slot.term,
        signaturePath: slot.term.signatureAssetHash
          ? assetFilePath(slot.term.signatureAssetHash)
          : null,
      }
      : null,
  }))

  const build = {
    page,
    run(doc) {
      doc.addPage({ size: [page.widthMm * MM, page.heightMm * MM], margin: 0 })
      doc.info.Title = String(record.doc_no || `Record ${record.id}`)
      doc.info.Author = 'Zoning Office'
      doc.info.Subject = module === 'lc' ? 'Locational Clearance' : 'Zoning Clearance'
      if (module === 'lc') renderLc(doc, record, { ...options, page, signatories: slots })
      else renderZc(doc, record, { ...options, page, signatories: slots })
      if (module === 'zc') {
        const range = doc.bufferedPageRange()
        for (let index = range.start; index < range.start + range.count; index += 1) {
          doc.switchToPage(index)
          drawZcFooter(doc, page)
        }
      }
      doc.flushPages()
    },
  }
  return collect(build)
}

/** Preview blockers and warnings for the print dialog. */
export function certificateDocumentIssues(module, record) {
  const blockers = []
  const warnings = []
  if (module === 'lc' && !record.decision) {
    blockers.push('Set the LC Decision (Granted or Denied) before printing the full certificate.')
  }
  if (module === 'lc' && !lcEvaluationCitation(record)) {
    warnings.push(
      `The ${record.classification_name || 'selected'} classification has no Evaluation of Facts citation yet. Add it in Settings → Classifications, or set one for this barangay.`,
    )
  }
  if (module === 'lc') {
    if (blank(record.project_type)) blockers.push('The project type is blank. Fill it in before printing the certificate.')
    if (blank(record.lot_no)) blockers.push('The lot number is blank. Fill it in before printing the certificate.')
    if (!(Number(record.land_area) > 0)) blockers.push('The land area must be more than 0 before printing the certificate.')
    if (record.doc_date && record.doc_date > todayIsoLocal()) {
      blockers.push('The date of issue is in the future. Correct the date before printing the certificate.')
    }
  }
  if (module === 'zc') {
    const missing = []
    if (blank(record.project_type)) missing.push('project description')
    if (blank(record.lc_no)) missing.push('Locational Clearance No.')
    if (blank(record.lc_approval_date)) missing.push('LC date of issue')
    if (missing.length) {
      blockers.push(`The certification paragraph needs the ${missing.join(', ')}. Fill them in before printing the certificate.`)
    }
    const areaProblem = zcAreaProblem(record)
    if (areaProblem) blockers.push(areaProblem)
    if (record.date_issued && record.date_issued > todayIsoLocal()) {
      blockers.push('The date issued is in the future. Correct the date before printing the certificate.')
    }
  }
  return { blockers, warnings }
}
