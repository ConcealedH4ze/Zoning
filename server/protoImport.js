/**
 * One-time, idempotent merge of the Django prototype database into this build.
 *
 *   npm run import:proto -- --dry-run
 *   npm run import:proto
 *
 * The prototype file is opened READ-ONLY and is never modified. Records match
 * on their printed number, so a second run only fills what is missing and
 * reports conflicts instead of merging or deleting anything.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { config } from './config.js'
import { normalizeDocNo, nowIso } from './util.js'

const TABLES = { lc: 'locational_clearances', zc: 'zoning_certificates', op: 'occupancy_permits' }

const FIELD_KEYS = {
  lc: {
    number: 'doc_no',
    date: 'doc_date',
    owner: 'owner_name',
    barangay: 'location',
    lot: 'lot_no',
    area: 'land_area',
    zone: 'classification_name',
    project_type: 'project_type',
    building_coverage: 'building_coverage',
    decision: 'decision',
    special_conditions: 'special_conditions',
    inspection_remarks: 'inspection_remarks',
  },
  zc: {
    number: 'doc_no',
    date_issued: 'date_issued',
    owner: 'registered_owner',
    lot: 'lot_no',
    title: 'oct_tct_td_no',
    area: 'total_area',
    tax_classification: 'tax_declaration_classification',
    existing_classification: 'classification_name',
    area_per_classification: 'area_per_classification',
    remarks: 'remarks',
  },
  op: {
    certificate_no: 'doc_no',
    date_issued: 'date_issued',
    owner: 'owner_name',
    lc_number: 'lc_no',
    lc_date: 'lc_approval_date',
    project_type: 'lc_project_type',
    special_conditions: 'lc_special_conditions',
    za_comment: 'za_comment',
  },
}

const iso = (value) => {
  if (!value) return null
  const text = String(value).trim()
  if (!text) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  const parsed = new Date(text.replace(' ', 'T'))
  return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString()
}

const dateOnly = (value) => {
  if (!value) return null
  const text = String(value).trim()
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null
}

const amountOf = (value) => {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : null
}

function sumPayments(rows) {
  return Math.round(rows.reduce((total, row) => total + Number(row.amount || 0), 0) * 100) / 100
}

function openTarget(targetPath, readOnly) {
  if (!fs.existsSync(targetPath)) {
    throw new Error(`Target database not found at ${targetPath}. Start the app once so migrations run.`)
  }
  return new DatabaseSync(targetPath, { readOnly })
}

function protoCounts(proto) {
  return {
    lc: Number(proto.prepare('SELECT COUNT(*) AS n FROM records_locationalclearance').get().n),
    zc: Number(proto.prepare('SELECT COUNT(*) AS n FROM records_zoningcertificate').get().n),
    op: Number(proto.prepare('SELECT COUNT(*) AS n FROM records_occupancypermit').get().n),
    payments: Number(proto.prepare('SELECT COUNT(*) AS n FROM records_payment').get().n),
    qrTokens: Number(proto.prepare('SELECT COUNT(*) AS n FROM records_qrtoken').get().n),
    exceptions: Number(proto.prepare('SELECT COUNT(*) AS n FROM records_importexception').get().n),
    inspections: Number(proto.prepare('SELECT COUNT(*) AS n FROM records_inspection').get().n),
  }
}

function dryRunReport(proto, targetPath, protoPath) {
  const counts = protoCounts(proto)
  const total = Number(proto.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM records_payment').get().total)
  const target = openTarget(targetPath, true)
  const existing = {
    lc: Number(target.prepare('SELECT COUNT(*) AS n FROM locational_clearances WHERE deleted_at IS NULL').get().n),
    zc: Number(target.prepare('SELECT COUNT(*) AS n FROM zoning_certificates WHERE deleted_at IS NULL').get().n),
    op: Number(target.prepare('SELECT COUNT(*) AS n FROM occupancy_permits WHERE deleted_at IS NULL').get().n),
  }
  const conflicts = []
  const protoNumbers = {
    lc: proto.prepare('SELECT number FROM records_locationalclearance').all().map((row) => row.number),
    zc: proto.prepare('SELECT number FROM records_zoningcertificate').all().map((row) => row.number),
    op: proto.prepare('SELECT certificate_no AS number FROM records_occupancypermit').all().map((row) => row.number),
  }
  for (const [module, rows] of Object.entries(protoNumbers)) {
    const statement = target.prepare(`SELECT id FROM ${TABLES[module]} WHERE doc_no_norm = ? AND deleted_at IS NULL`)
    for (const row of rows) {
      const normalized = normalizeDocNo(row.number)
      if (!normalized) continue
      if (statement.get(normalized)) conflicts.push({ module, doc_no: row.number })
    }
  }
  target.close()
  return {
    mode: 'dry-run',
    protoFile: protoPath,
    targetDatabase: targetPath,
    protoCounts: counts,
    protoCollection: Math.round(total * 100) / 100,
    targetCountsBefore: existing,
    conflicts,
    note: 'No files were written. Run without --dry-run to merge.',
    generatedAt: nowIso(),
  }
}

export async function importProto({ dryRun = true, protoPath, targetPath } = {}) {
  const protoFile = protoPath || path.join(config.root, 'Zoning proto', 'db.sqlite3')
  if (!fs.existsSync(protoFile)) throw new Error(`Prototype database not found at ${protoFile}`)
  const proto = new DatabaseSync(protoFile, { readOnly: true })
  const targetDbPath = targetPath || config.dbPath

  if (dryRun) {
    const report = dryRunReport(proto, targetDbPath, protoFile)
    proto.close()
    return report
  }

  const { db, tx } = await import('./db.js')
  const { insertIssue } = await import('./review.js')
  const { layoutFor } = await import('./printing.js')

  const systemUser =
    db.prepare("SELECT id FROM users WHERE role = 'za' AND status = 'active' ORDER BY id LIMIT 1").get() ||
    db.prepare("SELECT id FROM users WHERE status = 'active' ORDER BY id LIMIT 1").get()
  const userId = systemUser ? Number(systemUser.id) : null
  const now = nowIso()

  const protoBarangays = proto.prepare('SELECT * FROM records_barangay').all()
  const protoZones = proto.prepare('SELECT * FROM records_zoneclass').all()
  const protoOwners = new Map(proto.prepare('SELECT * FROM records_owner').all().map((row) => [row.id, row.name]))
  const protoProperties = new Map(proto.prepare('SELECT * FROM records_property').all().map((row) => [row.id, row]))
  const zoneById = new Map(protoZones.map((row) => [row.id, row]))
  const protoPaymentRows = proto.prepare('SELECT * FROM records_payment').all()

  const report = {
    mode: 'commit',
    protoFile,
    targetDatabase: targetDbPath,
    counts: { lc: 0, zc: 0, op: 0, payments: 0, qrTokens: 0, issues: 0, barangays: 0, classifications: 0 },
    skipped: { lc: 0, zc: 0, op: 0 },
    conflicts: [],
    notes: [],
    generatedAt: now,
  }

  const barangayIdMap = new Map()
  const classificationIdByName = new Map(
    db.prepare('SELECT id, name FROM classifications').all().map((row) => [String(row.name).toLowerCase(), Number(row.id)]),
  )

  const ensureClassification = (nameLike) => {
    const name = String(nameLike || '').trim()
    if (!name) return null
    const key = name.toLowerCase()
    if (classificationIdByName.has(key)) return classificationIdByName.get(key)
    const info = db
      .prepare('INSERT INTO classifications (name, sort_order, active, created_at, updated_at) VALUES (?, ?, 1, ?, ?)')
      .run(name, 99, now, now)
    const id = Number(info.lastInsertRowid)
    classificationIdByName.set(key, id)
    report.counts.classifications += 1
    return id
  }

  const zpToNb = { lc: new Map(), zc: new Map(), op: new Map() }

  tx(() => {
    // Lookups ---------------------------------------------------------------
    for (const row of protoBarangays) {
      const number = String(row.number || '').trim()
      const name = String(row.name || '').trim()
      if (!number && !name) continue
      // Match on the name: the same number can belong to several places.
      const existing = name
        ? db.prepare('SELECT id FROM barangays WHERE name = ? COLLATE NOCASE LIMIT 1').get(name)
        : db.prepare('SELECT id FROM barangays WHERE number = ? LIMIT 1').get(number)
      if (existing) {
        barangayIdMap.set(row.id, Number(existing.id))
        continue
      }
      const info = db
        .prepare('INSERT INTO barangays (number, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
        .run(number || null, name, now, now)
      barangayIdMap.set(row.id, Number(info.lastInsertRowid))
      report.counts.barangays += 1
    }

    // Records ---------------------------------------------------------------
    const insertOrFind = (module, docNo, insert) => {
      const normalized = normalizeDocNo(docNo)
      if (!normalized) return { id: null, skipped: 'blank number' }
      const existing = db
        .prepare(`SELECT id FROM ${TABLES[module]} WHERE doc_no_norm = ? AND deleted_at IS NULL`)
        .get(normalized)
      if (existing) return { id: Number(existing.id), existing: true }
      try {
        const info = insert(normalized)
        if (!info) return { id: null, skipped: 'not inserted' }
        return { id: Number(info.lastInsertRowid) }
      } catch (error) {
        report.conflicts.push({ module, doc_no: docNo, error: error.message })
        return { id: null, skipped: error.message }
      }
    }

    for (const row of proto.prepare('SELECT * FROM records_locationalclearance').all()) {
      const property = protoProperties.get(row.property_id) || {}
      const zone = zoneById.get(row.zone_id)
      const barangayId = barangayIdMap.get(property.barangay_id) || null
      const projectType = row.project_type_id
        ? proto.prepare('SELECT name FROM records_projecttype WHERE id = ?').get(row.project_type_id)?.name
        : null
      const status = row.status === 'issued' ? 'complete' : 'draft'
      const stamp = iso(row.updated_at) || now
      const result = insertOrFind('lc', row.number, (normalized) =>
        db
          .prepare(
            `INSERT INTO locational_clearances (
               doc_date, doc_no, doc_no_norm, owner_name, barangay_id, classification_id, land_area, lot_no,
               building_coverage, project_type, decision, special_conditions, remarks, inspection_remarks,
               status, completed_at, completed_by, version, created_by, updated_by, created_at, updated_at,
               legacy_issued, legacy_issued_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            dateOnly(row.date),
            row.number,
            normalized,
            protoOwners.get(row.owner_id) || null,
            barangayId,
            zone ? ensureClassification(zone.code || zone.label) : null,
            property.area_sqm ?? null,
            property.lot_no || null,
            row.building_coverage_sqm ?? null,
            projectType || null,
            row.decision === 'GRANTED' ? 'Granted' : row.decision === 'DENIED' ? 'Denied' : null,
            row.special_conditions || null,
            row.remarks_za || null,
            row.inspection_remarks || null,
            status,
            status === 'complete' ? stamp : null,
            status === 'complete' ? userId : null,
            userId,
            userId,
            iso(row.created_at) || stamp,
            stamp,
            row.status === 'issued' ? 1 : 0,
            row.status === 'issued' ? stamp : null,
          ),
      )
      if (result.id) {
        zpToNb.lc.set(row.id, result.id)
        if (result.existing) report.skipped.lc += 1
        else report.counts.lc += 1
      }
    }

    for (const row of proto.prepare('SELECT * FROM records_zoningcertificate').all()) {
      const property = protoProperties.get(row.property_id) || {}
      const existingClass = zoneById.get(row.existing_classification_id)
      const taxClass = zoneById.get(row.tax_classification_id)
      const barangayId = barangayIdMap.get(property.barangay_id) || null
      const status = row.status === 'issued' ? 'complete' : 'draft'
      const stamp = iso(row.updated_at) || now
      const result = insertOrFind('zc', row.number, (normalized) =>
        db
          .prepare(
            `INSERT INTO zoning_certificates (
               doc_no, doc_no_norm, registered_owner, lot_no, oct_tct_td_no, total_area, barangay_id,
               tax_declaration_classification, existing_classification_id, date_issued, remarks,
               status, completed_at, completed_by, version, created_by, updated_by, created_at, updated_at,
               legacy_issued, legacy_issued_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            row.number,
            normalized,
            protoOwners.get(row.owner_id) || null,
            property.lot_no || null,
            property.title_no || null,
            property.area_sqm ?? null,
            barangayId,
            taxClass ? taxClass.code : null,
            existingClass ? ensureClassification(existingClass.code || existingClass.label) : null,
            dateOnly(row.date_issued),
            row.remarks_za || null,
            status,
            status === 'complete' ? stamp : null,
            status === 'complete' ? userId : null,
            userId,
            userId,
            iso(row.created_at) || stamp,
            stamp,
            row.status === 'issued' ? 1 : 0,
            row.status === 'issued' ? stamp : null,
          ),
      )
      if (result.id) {
        zpToNb.zc.set(row.id, result.id)
        if (result.existing) report.skipped.zc += 1
        else report.counts.zc += 1
      }
    }

    for (const row of proto.prepare('SELECT * FROM records_occupancypermit').all()) {
      const lc = row.locational_clearance_id
        ? proto.prepare('SELECT * FROM records_locationalclearance WHERE id = ?').get(row.locational_clearance_id)
        : null
      const nbLcId = lc ? zpToNb.lc.get(lc.id) || null : null
      const property = lc ? protoProperties.get(lc.property_id) || {} : {}
      const projectType = lc?.project_type_id
        ? proto.prepare('SELECT name FROM records_projecttype WHERE id = ?').get(lc.project_type_id)?.name
        : null
      const ownerName = lc ? protoOwners.get(lc.owner_id) || null : null
      const status = row.status === 'issued' ? 'complete' : 'draft'
      const stamp = iso(row.updated_at) || now
      const result = insertOrFind('op', row.certificate_no, (normalized) =>
        db
          .prepare(
            `INSERT INTO occupancy_permits (
               doc_no, doc_no_norm, date_issued, owner_name, lc_id, manual_override, lc_no, lc_approval_date,
               lc_project_type, lc_special_conditions, za_comment, status, completed_at, completed_by, version,
               created_by, updated_by, created_at, updated_at, legacy_issued, legacy_issued_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            row.certificate_no,
            normalized,
            dateOnly(row.date_issued),
            ownerName,
            nbLcId,
            nbLcId ? 0 : 1,
            lc?.number || null,
            dateOnly(lc?.date),
            projectType || null,
            lc?.special_conditions || null,
            row.za_comment || null,
            status,
            status === 'complete' ? stamp : null,
            status === 'complete' ? userId : null,
            userId,
            userId,
            iso(row.created_at) || stamp,
            stamp,
            row.status === 'issued' ? 1 : 0,
            row.status === 'issued' ? stamp : null,
          ),
      )
      if (result.id) {
        zpToNb.op.set(row.id, result.id)
        if (result.existing) report.skipped.op += 1
        else report.counts.op += 1
      }
    }

    // Receipt rows ----------------------------------------------------------
    const paymentsByRecord = new Map()
    for (const row of protoPaymentRows) {
      const module = row.locational_clearance_id ? 'lc' : row.zoning_certificate_id ? 'zc' : 'op'
      const zpId = row.locational_clearance_id || row.zoning_certificate_id || row.occupancy_permit_id
      const nbId = zpToNb[module].get(zpId)
      if (!nbId) continue
      const key = `${module}:${nbId}`
      if (!paymentsByRecord.has(key)) {
        const already = db.prepare('SELECT COUNT(*) AS n FROM payments WHERE module = ? AND record_id = ?').get(module, nbId)
        paymentsByRecord.set(key, { module, recordId: nbId, already: Number(already.n), rows: [] })
      }
      paymentsByRecord.get(key).rows.push(row)
    }
    const insertPayment = db.prepare(
      `INSERT INTO payments (module, record_id, or_no, or_date, amount, raw_text, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    for (const group of paymentsByRecord.values()) {
      if (group.already) continue
      group.rows.forEach((row, index) => {
        insertPayment.run(
          group.module,
          group.recordId,
          row.or_no || null,
          dateOnly(row.or_date),
          amountOf(row.amount),
          row.raw_text || null,
          index,
          iso(row.created_at) || now,
          iso(row.updated_at) || now,
        )
        report.counts.payments += 1
      })
      const numbers = group.rows.map((row) => row.or_no).filter(Boolean)
      const dates = group.rows.map((row) => dateOnly(row.or_date)).filter(Boolean).sort()
      const total = Math.round(group.rows.reduce((sum, row) => sum + Number(row.amount || 0), 0) * 100) / 100
      // Zoning certificates have no OR date column; their receipts sum into or_no + amount_paid.
      if (group.module === 'zc') {
        db.prepare('UPDATE zoning_certificates SET or_no = ?, amount_paid = ? WHERE id = ?').run(
          numbers.length ? numbers.join(' / ') : null,
          total || null,
          group.recordId,
        )
      } else {
        db.prepare(`UPDATE ${TABLES[group.module]} SET or_no = ?, or_date = ?, amount_paid = ? WHERE id = ?`).run(
          numbers.length ? numbers.join(' / ') : null,
          dates[0] || null,
          total || null,
          group.recordId,
        )
      }
    }

    // QR tokens -------------------------------------------------------------
    for (const row of proto.prepare('SELECT * FROM records_qrtoken').all()) {
      const module = row.locational_clearance_id ? 'lc' : row.zoning_certificate_id ? 'zc' : 'op'
      const zpId = row.locational_clearance_id || row.zoning_certificate_id || row.occupancy_permit_id
      const recordId = zpToNb[module].get(zpId)
      if (!recordId) continue
      const exists = db.prepare('SELECT id FROM qr_tokens WHERE token = ?').get(row.token)
      if (exists) continue
      db.prepare(
        `INSERT INTO qr_tokens (token, module, record_id, status, kind, legacy_url, created_at, revoked_at, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        row.token,
        module,
        recordId,
        ['active', 'revoked', 'superseded'].includes(row.status) ? row.status : 'active',
        row.kind === 'legacy' ? 'legacy' : 'generated',
        row.legacy_url || null,
        iso(row.created_at) || now,
        iso(row.revoked_at),
        row.reason || null,
      )
      report.counts.qrTokens += 1
    }

    // Printing layouts and printers ----------------------------------------
    for (const row of proto.prepare('SELECT * FROM records_certificatelayout').all()) {
      const exists = db.prepare('SELECT id FROM certificate_layouts WHERE kind = ?').get(row.kind)
      if (exists) continue
      let fields = []
      try {
        fields = JSON.parse(row.fields || '[]')
      } catch {
        fields = []
      }
      const mapped = fields.map((field) => ({
        ...field,
        key: FIELD_KEYS[row.kind]?.[field.key] || field.key,
        minSize: field.min_size ?? field.minSize ?? 7,
        maxLines: field.max_lines ?? field.maxLines ?? 1,
      }))
      db.prepare(
        `INSERT INTO certificate_layouts (kind, page_width_mm, page_height_mm, fields_json, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        row.kind,
        Number(row.page_width_mm) || 210,
        Number(row.page_height_mm) || 297,
        JSON.stringify(mapped.length ? mapped : layoutFor(row.kind).fields),
        row.notes || '',
        now,
        now,
      )
    }
    for (const row of proto.prepare('SELECT * FROM records_printerprofile').all()) {
      const exists = db.prepare('SELECT id FROM printer_profiles WHERE name = ?').get(row.name)
      if (exists) continue
      db.prepare(
        `INSERT INTO printer_profiles (name, offset_x_mm, offset_y_mm, is_default, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(row.name, Number(row.offset_x_mm || 0), Number(row.offset_y_mm || 0), row.is_default ? 1 : 0, row.notes || '', now, now)
    }

    // Inspections: this build keeps inspection remarks on the LC, so append
    // any inspection rows that are not yet represented there.
    for (const row of proto.prepare('SELECT * FROM records_inspection').all()) {
      const nbId = zpToNb.lc.get(row.locational_clearance_id)
      if (!nbId || !row.remark) continue
      const record = db.prepare('SELECT inspection_remarks FROM locational_clearances WHERE id = ?').get(nbId)
      if (!record || String(record.inspection_remarks || '').includes(row.remark)) continue
      const line = `${dateOnly(row.date) || ''} ${row.remark}`.trim()
      const next = record.inspection_remarks ? `${record.inspection_remarks}\n${line}` : line
      db.prepare('UPDATE locational_clearances SET inspection_remarks = ? WHERE id = ?').run(next, nbId)
    }

    // Review queue ----------------------------------------------------------
    const issueCount = Number(db.prepare('SELECT COUNT(*) AS n FROM record_issues').get().n)
    if (!issueCount) {
      for (const row of proto.prepare('SELECT * FROM records_importexception').all()) {
        const module = ['lc', 'zc', 'op'].includes(row.record_kind) ? row.record_kind : 'lc'
        let recordId = null
        if (row.record_number) {
          const record = db
            .prepare(`SELECT id FROM ${TABLES[module]} WHERE doc_no_norm = ? AND deleted_at IS NULL`)
            .get(normalizeDocNo(row.record_number))
          recordId = record ? Number(record.id) : null
        }
        insertIssue({
          module,
          recordId,
          category: row.category || 'other',
          field: row.field || null,
          rawValue: row.raw_value || null,
          issue: row.issue || 'Imported anomaly.',
          suggestedFix: row.suggested_fix || null,
          source: 'Zoning proto import',
        })
        report.counts.issues += 1
      }
    } else {
      report.notes.push('Review queue already had items; prototype exceptions were not duplicated.')
    }

    // Import batch and audit trail -----------------------------------------
    const fileBuffer = fs.readFileSync(protoFile)
    const fileHash = crypto.createHash('sha256').update(fileBuffer).digest('hex')
    const batch = db
      .prepare(
        `INSERT INTO import_batches (module, file_name, file_hash, sheet_name, user_id, created_at,
           imported_count, draft_count, duplicate_count, error_count, barangays_created)
         VALUES ('lc', ?, ?, 'Zoning proto', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        path.basename(protoFile),
        fileHash,
        userId,
        now,
        report.counts.lc + report.counts.zc + report.counts.op,
        0,
        report.skipped.lc + report.skipped.zc + report.skipped.op,
        report.conflicts.length,
        report.counts.barangays,
      )
    const batchId = Number(batch.lastInsertRowid)
    for (const module of ['lc', 'zc', 'op']) {
      for (const nbId of zpToNb[module].values()) {
        db.prepare(`UPDATE ${TABLES[module]} SET import_batch_id = COALESCE(import_batch_id, ?) WHERE id = ?`).run(batchId, nbId)
      }
    }
    for (const [module, map] of Object.entries(zpToNb)) {
      for (const nbId of map.values()) {
        db.prepare(
          `INSERT INTO audit_log (entity_type, entity_id, action, field, old_value, new_value, user_id, created_at)
           VALUES (?, ?, 'import', 'proto_import', NULL, ?, ?, ?)`,
        ).run(module, nbId, fileHash.slice(0, 12), userId, now)
      }
    }
  })

  // Verification numbers ---------------------------------------------------
  const after = {
    lc: Number(db.prepare("SELECT COUNT(*) AS n FROM locational_clearances WHERE deleted_at IS NULL").get().n),
    zc: Number(db.prepare("SELECT COUNT(*) AS n FROM zoning_certificates WHERE deleted_at IS NULL").get().n),
    op: Number(db.prepare("SELECT COUNT(*) AS n FROM occupancy_permits WHERE deleted_at IS NULL").get().n),
    payments: Number(db.prepare('SELECT COUNT(*) AS n FROM payments').get().n),
    collection: Math.round(
      Number(db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM payments').get().total) * 100,
    ) / 100,
  }
  const expected = protoCounts(proto)
  report.after = after
  report.expected = {
    lc: expected.lc,
    zc: expected.zc,
    op: expected.op,
    payments: expected.payments,
    collection: Math.round(Number(proto.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM records_payment').get().total) * 100) / 100,
  }
  if (after.lc !== expected.lc || after.zc !== expected.zc || after.op !== expected.op) {
    report.notes.push('Record counts differ from the prototype; see skipped/conflicts above. Nothing was merged or deleted.')
  }

  fs.mkdirSync(config.dataDir, { recursive: true })
  fs.writeFileSync(path.join(config.dataDir, 'proto-import-report.json'), JSON.stringify(report, null, 2))
  proto.close()
  return report
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isCli) {
  const args = process.argv.slice(2)
  const dryRun = args.includes('--dry-run')
  const fileArg = args.find((arg) => !arg.startsWith('--'))
  importProto({ dryRun, protoPath: fileArg ? path.resolve(fileArg) : undefined })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2))
      if (report.after && report.expected) {
        const ok =
          report.after.lc === report.expected.lc &&
          report.after.zc === report.expected.zc &&
          report.after.op === report.expected.op
        if (!ok) process.exitCode = 1
      }
    })
    .catch((error) => {
      console.error(error)
      process.exitCode = 1
    })
}
