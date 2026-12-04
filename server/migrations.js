import fs from 'node:fs'
import path from 'node:path'
import { config } from './config.js'
import { snapshotTo, timestampForFile } from './snapshot.js'
import { createBaseline, tableExists } from './schema.js'
import { auditHash } from './auditHash.js'

export const LATEST_VERSION = 33

function queryVersion(db) {
  const row = db.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_version').get()
  return Number(row.version || 0)
}

function recordVersion(db, version, at) {
  db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)').run(version, at)
}

function addColumnIfMissing(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all()
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

const migrateUsers = {
  version: 2,
  name: 'monitoring role and password lifecycle',
  up(db) {
    db.prepare(
      "INSERT INTO roles (slug, label, sort_order) VALUES ('monitoring', 'Monitoring', 4) ON CONFLICT(slug) DO UPDATE SET label = excluded.label, sort_order = excluded.sort_order",
    ).run()
    addColumnIfMissing(db, 'users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0')
    addColumnIfMissing(db, 'users', 'password_reset_by', 'INTEGER REFERENCES users(id)')
    addColumnIfMissing(db, 'users', 'password_reset_at', 'TEXT')
    addColumnIfMissing(db, 'users', 'password_changed_at', 'TEXT')
  },
}

const LC_TABLE = `
  CREATE TABLE locational_clearances_v2 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_date TEXT,
    doc_no TEXT,
    doc_no_norm TEXT,
    owner_name TEXT,
    barangay_id INTEGER REFERENCES barangays(id),
    classification_id INTEGER REFERENCES classifications(id),
    land_area REAL,
    lot_no TEXT,
    building_coverage REAL,
    project_type TEXT,
    decision TEXT CHECK (decision IN ('Granted', 'Denied')),
    special_conditions TEXT,
    or_no TEXT,
    or_date TEXT,
    amount_paid REAL,
    remarks TEXT,
    inspection_remarks TEXT,
    status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('draft', 'complete')),
    completed_at TEXT,
    completed_by INTEGER REFERENCES users(id),
    editing_by INTEGER REFERENCES users(id),
    editing_at TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id),
    updated_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by INTEGER REFERENCES users(id)
  );
`

const OP_TABLE = `
  CREATE TABLE occupancy_permits_v2 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT,
    doc_no_norm TEXT,
    date_issued TEXT,
    owner_name TEXT,
    lc_id INTEGER REFERENCES locational_clearances(id),
    manual_override INTEGER NOT NULL DEFAULT 0,
    lc_no TEXT,
    lc_approval_date TEXT,
    lc_project_type TEXT,
    lc_special_conditions TEXT,
    or_no TEXT,
    or_date TEXT,
    amount_paid REAL,
    za_comment TEXT,
    status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('draft', 'complete')),
    completed_at TEXT,
    completed_by INTEGER REFERENCES users(id),
    editing_by INTEGER REFERENCES users(id),
    editing_at TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id),
    updated_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by INTEGER REFERENCES users(id)
  );
`

const ZC_TABLE = `
  CREATE TABLE zoning_certificates_v2 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT,
    doc_no_norm TEXT,
    registered_owner TEXT,
    lot_no TEXT,
    oct_tct_td_no TEXT,
    total_area REAL,
    barangay_id INTEGER REFERENCES barangays(id),
    tax_declaration_classification TEXT,
    existing_classification_id INTEGER REFERENCES classifications(id),
    or_no TEXT,
    date_issued TEXT,
    amount_paid REAL,
    remarks TEXT,
    status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('draft', 'complete')),
    completed_at TEXT,
    completed_by INTEGER REFERENCES users(id),
    editing_by INTEGER REFERENCES users(id),
    editing_at TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id),
    updated_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by INTEGER REFERENCES users(id)
  );
`

const migrateDrafts = {
  version: 3,
  name: 'draft status and nullable document numbers',
  managesTransaction: true,
  up(db) {
    db.exec('PRAGMA foreign_keys = OFF')
    try {
      db.exec('BEGIN IMMEDIATE')
      db.exec('DROP TABLE IF EXISTS locational_clearances_v2')
      db.exec('DROP TABLE IF EXISTS occupancy_permits_v2')
      db.exec('DROP TABLE IF EXISTS zoning_certificates_v2')
      db.exec(LC_TABLE)
      db.exec(OP_TABLE)
      db.exec(ZC_TABLE)

      db.exec(`
        INSERT INTO locational_clearances_v2 (
          id, doc_date, doc_no, doc_no_norm, owner_name, barangay_id, classification_id, land_area,
          lot_no, building_coverage, project_type, decision, special_conditions, or_no, or_date,
          amount_paid, remarks, inspection_remarks, status, completed_at, completed_by, version,
          created_by, updated_by, created_at, updated_at, deleted_at, deleted_by
        )
        SELECT id, doc_date, doc_no, doc_no_norm, owner_name, barangay_id, classification_id, land_area,
               lot_no, building_coverage, project_type, decision, special_conditions, or_no, or_date,
               amount_paid, remarks, inspection_remarks, 'complete', updated_at, updated_by, version,
               created_by, updated_by, created_at, updated_at, deleted_at, deleted_by
          FROM locational_clearances;

        INSERT INTO occupancy_permits_v2 (
          id, doc_no, doc_no_norm, date_issued, owner_name, lc_id, manual_override, lc_no,
          lc_approval_date, lc_project_type, lc_special_conditions, or_no, or_date, amount_paid,
          za_comment, status, completed_at, completed_by, version, created_by, updated_by, created_at,
          updated_at, deleted_at, deleted_by
        )
        SELECT id, doc_no, doc_no_norm, date_issued, owner_name, lc_id, manual_override, lc_no,
               lc_approval_date, lc_project_type, lc_special_conditions, or_no, or_date, amount_paid,
               za_comment, 'complete', updated_at, updated_by, version, created_by, updated_by, created_at,
               updated_at, deleted_at, deleted_by
          FROM occupancy_permits;

        INSERT INTO zoning_certificates_v2 (
          id, doc_no, doc_no_norm, registered_owner, lot_no, oct_tct_td_no, total_area, barangay_id,
          tax_declaration_classification, existing_classification_id, or_no, date_issued, amount_paid,
          remarks, status, completed_at, completed_by, version, created_by, updated_by, created_at,
          updated_at, deleted_at, deleted_by
        )
        SELECT id, doc_no, doc_no_norm, registered_owner, lot_no, oct_tct_td_no, total_area, barangay_id,
               tax_declaration_classification, existing_classification_id, or_no, date_issued, amount_paid,
               remarks, 'complete', updated_at, updated_by, version, created_by, updated_by, created_at,
               updated_at, deleted_at, deleted_by
          FROM zoning_certificates;
      `)

      db.exec(`
        DROP TABLE locational_clearances;
        DROP TABLE occupancy_permits;
        DROP TABLE zoning_certificates;
        ALTER TABLE locational_clearances_v2 RENAME TO locational_clearances;
        ALTER TABLE occupancy_permits_v2 RENAME TO occupancy_permits;
        ALTER TABLE zoning_certificates_v2 RENAME TO zoning_certificates;

        CREATE UNIQUE INDEX lc_doc_no_unique
          ON locational_clearances(doc_no_norm)
          WHERE deleted_at IS NULL AND doc_no_norm IS NOT NULL AND doc_no_norm <> '';
        CREATE INDEX lc_date ON locational_clearances(doc_date);
        CREATE INDEX lc_status ON locational_clearances(status);

        CREATE UNIQUE INDEX op_doc_no_unique
          ON occupancy_permits(doc_no_norm)
          WHERE deleted_at IS NULL AND doc_no_norm IS NOT NULL AND doc_no_norm <> '';
        CREATE INDEX op_date ON occupancy_permits(date_issued);
        CREATE INDEX op_status ON occupancy_permits(status);

        CREATE UNIQUE INDEX zc_doc_no_unique
          ON zoning_certificates(doc_no_norm)
          WHERE deleted_at IS NULL AND doc_no_norm IS NOT NULL AND doc_no_norm <> '';
        CREATE INDEX zc_date ON zoning_certificates(date_issued);
        CREATE INDEX zc_status ON zoning_certificates(status);
      `)

      const violations = db.prepare('PRAGMA foreign_key_check').all()
      if (violations.length) {
        throw new Error(`Migration 3 left ${violations.length} foreign-key violation(s).`)
      }
      recordVersion(db, 3, new Date().toISOString())
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* no active transaction */
      }
      throw error
    } finally {
      db.exec('PRAGMA foreign_keys = ON')
    }
  },
}

const migrateQrPreference = {
  version: 4,
  name: 'QR generation preference',
  up(db) {
    for (const table of ['locational_clearances', 'occupancy_permits', 'zoning_certificates']) {
      addColumnIfMissing(
        db,
        table,
        'qr_generation_mode',
        "TEXT NOT NULL DEFAULT 'on_complete' CHECK (qr_generation_mode IN ('on_complete', 'during_draft'))",
      )
    }
  },
}

const migrateItAdmin = {
  version: 5,
  name: 'IT administrator role',
  up(db) {
    db.prepare(
      "INSERT INTO roles (slug, label, sort_order) VALUES ('it_admin', 'IT Administrator', 2) ON CONFLICT(slug) DO UPDATE SET label = excluded.label, sort_order = excluded.sort_order",
    ).run()
    db.prepare("UPDATE roles SET sort_order = 3 WHERE slug = 'za'").run()
    db.prepare("UPDATE roles SET sort_order = 4 WHERE slug = 'encoder'").run()
    db.prepare("UPDATE roles SET sort_order = 5 WHERE slug = 'monitoring'").run()
  },
}

const migrateImportBatches = {
  version: 6,
  name: 'import batches, undo tracking, and legacy QR',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS import_batches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_hash TEXT NOT NULL,
        sheet_name TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id),
        created_at TEXT NOT NULL,
        imported_count INTEGER NOT NULL DEFAULT 0,
        draft_count INTEGER NOT NULL DEFAULT 0,
        duplicate_count INTEGER NOT NULL DEFAULT 0,
        error_count INTEGER NOT NULL DEFAULT 0,
        barangays_created INTEGER NOT NULL DEFAULT 0,
        undone_at TEXT,
        undone_by INTEGER REFERENCES users(id)
      );
      CREATE INDEX IF NOT EXISTS import_batches_module ON import_batches(module);
      CREATE INDEX IF NOT EXISTS import_batches_hash ON import_batches(file_hash);

      CREATE TABLE IF NOT EXISTS legacy_qr (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL,
        record_id INTEGER NOT NULL,
        legacy_value TEXT NOT NULL UNIQUE,
        source TEXT,
        batch_id INTEGER REFERENCES import_batches(id),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS legacy_qr_lookup ON legacy_qr(legacy_value);
    `)
    for (const table of ['locational_clearances', 'occupancy_permits', 'zoning_certificates']) {
      addColumnIfMissing(db, table, 'import_batch_id', 'INTEGER REFERENCES import_batches(id)')
      db.exec(`CREATE INDEX IF NOT EXISTS ${table}_import_batch ON ${table}(import_batch_id)`)
    }
  },
}

const migrateSalvageAndLegacyIssued = {
  version: 7,
  name: 'salvage pipeline, import_source, legacy_issued, and legacy QR keys',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS import_source (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL,
        record_id INTEGER NOT NULL,
        batch_id INTEGER REFERENCES import_batches(id),
        sheet_name TEXT NOT NULL,
        sheet_row INTEGER NOT NULL,
        original_json TEXT NOT NULL,
        issues_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS import_source_record ON import_source(module, record_id);
      CREATE INDEX IF NOT EXISTS import_source_batch ON import_source(batch_id);
    `)
    addColumnIfMissing(
      db,
      'import_batches',
      'kind',
      "TEXT NOT NULL DEFAULT 'records' CHECK (kind IN ('records', 'decisions'))",
    )
    for (const table of ['locational_clearances', 'occupancy_permits', 'zoning_certificates']) {
      addColumnIfMissing(db, table, 'legacy_issued', 'INTEGER NOT NULL DEFAULT 0')
      addColumnIfMissing(db, table, 'legacy_issued_by', 'INTEGER REFERENCES users(id)')
      addColumnIfMissing(db, table, 'legacy_issued_at', 'TEXT')
    }
    addColumnIfMissing(db, 'legacy_qr', 'canonical_key', 'TEXT')
    addColumnIfMissing(db, 'legacy_qr', 'source_kind', 'TEXT')
    db.exec('CREATE INDEX IF NOT EXISTS legacy_qr_canonical ON legacy_qr(canonical_key)')
  },
}

const migrateAllInOne = {
  version: 8,
  name: 'receipt rows, QR tokens, certificate printing, reports and review queue',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL CHECK (module IN ('lc', 'op', 'zc')),
        record_id INTEGER NOT NULL,
        or_no TEXT,
        or_date TEXT,
        amount REAL,
        raw_text TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS payments_record ON payments(module, record_id);
      CREATE INDEX IF NOT EXISTS payments_or_no ON payments(or_no);

      CREATE TABLE IF NOT EXISTS qr_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token TEXT NOT NULL UNIQUE,
        module TEXT NOT NULL CHECK (module IN ('lc', 'op', 'zc')),
        record_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'superseded')),
        kind TEXT NOT NULL DEFAULT 'generated' CHECK (kind IN ('generated', 'legacy')),
        legacy_value TEXT,
        legacy_url TEXT,
        created_at TEXT NOT NULL,
        revoked_at TEXT,
        revoked_by INTEGER REFERENCES users(id),
        reason TEXT
      );
      CREATE INDEX IF NOT EXISTS qr_tokens_record ON qr_tokens(module, record_id);
      CREATE INDEX IF NOT EXISTS qr_tokens_status ON qr_tokens(status);

      CREATE TABLE IF NOT EXISTS certificate_layouts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL UNIQUE CHECK (kind IN ('lc', 'op', 'zc')),
        page_width_mm REAL NOT NULL DEFAULT 210,
        page_height_mm REAL NOT NULL DEFAULT 297,
        background_path TEXT,
        fields_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS printer_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        offset_x_mm REAL NOT NULL DEFAULT 0,
        offset_y_mm REAL NOT NULL DEFAULT 0,
        is_default INTEGER NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS print_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL CHECK (module IN ('lc', 'op', 'zc')),
        record_id INTEGER NOT NULL,
        printed_by INTEGER REFERENCES users(id),
        printed_at TEXT NOT NULL,
        is_reprint INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        printer_name TEXT,
        offset_x_mm REAL NOT NULL DEFAULT 0,
        offset_y_mm REAL NOT NULL DEFAULT 0,
        layout_snapshot_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS print_logs_record ON print_logs(module, record_id);

      CREATE TABLE IF NOT EXISTS record_issues (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL CHECK (module IN ('lc', 'op', 'zc')),
        record_id INTEGER,
        category TEXT NOT NULL DEFAULT 'other',
        field TEXT,
        raw_value TEXT,
        issue TEXT NOT NULL,
        suggested_fix TEXT,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
        notes TEXT,
        source TEXT,
        created_at TEXT NOT NULL,
        resolved_by INTEGER REFERENCES users(id),
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS record_issues_status ON record_issues(status);
      CREATE INDEX IF NOT EXISTS record_issues_record ON record_issues(module, record_id);
    `)

    // One receipt row per existing record, from the legacy OR columns.
    const stamp = new Date().toISOString()
    const insert = db.prepare(
      `INSERT INTO payments (module, record_id, or_no, or_date, amount, raw_text, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?)`,
    )
    for (const [module, table] of Object.entries({
      lc: 'locational_clearances',
      op: 'occupancy_permits',
      zc: 'zoning_certificates',
    })) {
      // Zoning certificates have no OR date column of their own.
      const rows = db
        .prepare(
          `SELECT id, or_no, ${table === 'zoning_certificates' ? 'NULL' : 'or_date'} AS or_date, amount_paid
             FROM ${table} WHERE deleted_at IS NULL`,
        )
        .all()
      for (const row of rows) {
        if (!row.or_no && !row.or_date && row.amount_paid === null) continue
        insert.run(module, row.id, row.or_no || null, row.or_date || null, row.amount_paid, stamp, stamp)
      }
    }
  },
}

const migrateAdaptabilityFoundation = {
  version: 9,
  name: 'immutable asset storage and adaptability foundation',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS assets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        hash TEXT NOT NULL UNIQUE,
        mime_type TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        created_by INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL,
        notes TEXT
      );
      CREATE INDEX IF NOT EXISTS assets_hash ON assets(hash);
    `)
  },
}

const migrateLocationalDecisionDate = {
  version: 10,
  name: 'locational clearance decision date',
  up(db) {
    addColumnIfMissing(db, 'locational_clearances', 'decision_at', 'TEXT')
    db.exec(`
      UPDATE locational_clearances
         SET decision_at = (
           SELECT a.created_at
             FROM audit_log a
            WHERE a.entity_type = 'lc'
              AND a.entity_id = locational_clearances.id
              AND a.field = 'decision'
              AND a.new_value = locational_clearances.decision
            ORDER BY a.id DESC
            LIMIT 1
         )
       WHERE decision IS NOT NULL;

      CREATE TRIGGER IF NOT EXISTS lc_decision_date_after_insert
      AFTER INSERT ON locational_clearances
      WHEN NEW.decision IS NOT NULL AND NEW.decision_at IS NULL
      BEGIN
        UPDATE locational_clearances
           SET decision_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = NEW.id;
      END;

      CREATE TRIGGER IF NOT EXISTS lc_decision_date_after_update
      AFTER UPDATE OF decision ON locational_clearances
      WHEN NEW.decision IS NOT OLD.decision
      BEGIN
        UPDATE locational_clearances
           SET decision_at = CASE
             WHEN NEW.decision IS NULL THEN NULL
             ELSE strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           END
         WHERE id = NEW.id;
      END;
    `)
  },
}

const migrateLocationalClearanceApproval = {
  version: 11,
  name: 'locational clearance approval lock',
  up(db) {
    addColumnIfMissing(db, 'locational_clearances', 'clearance_approved_at', 'TEXT')
    addColumnIfMissing(db, 'locational_clearances', 'clearance_approved_by', 'INTEGER REFERENCES users(id)')
  },
}

const migratePermitAndCertificateApproval = {
  version: 12,
  name: 'permit and certificate approval lock',
  up(db) {
    for (const table of ['occupancy_permits', 'zoning_certificates']) {
      addColumnIfMissing(db, table, 'approved_at', 'TEXT')
      addColumnIfMissing(db, table, 'approved_by', 'INTEGER REFERENCES users(id)')
    }
  },
}

const migrateWorkflowHistory = {
  version: 13,
  name: 'password history and audit hash chain',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS password_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS password_history_user ON password_history(user_id, id DESC);
    `)
    addColumnIfMissing(db, 'audit_log', 'prev_hash', 'TEXT')
    addColumnIfMissing(db, 'audit_log', 'entry_hash', 'TEXT')

    // Hash existing rows in order so the chain starts valid. Values are read
    // exactly as stored (already serialized by recordAudit).
    const rows = db
      .prepare(
        `SELECT id, entity_type, entity_id, action, field, old_value, new_value, user_id, created_at
           FROM audit_log ORDER BY id`,
      )
      .all()
    const update = db.prepare('UPDATE audit_log SET prev_hash = ?, entry_hash = ? WHERE id = ?')
    let previous = ''
    for (const row of rows) {
      const hash = auditHash(
        {
          entityType: row.entity_type,
          entityId: row.entity_id,
          action: row.action,
          field: row.field,
          oldValue: row.old_value,
          newValue: row.new_value,
          userId: row.user_id,
          createdAt: row.created_at,
        },
        previous,
      )
      update.run(previous, hash, row.id)
      previous = hash
    }
  },
}

const migrateDocumentsAndPrinting = {
  version: 14,
  name: 'template versions, printer calibration, attachments, scans and session devices',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS certificate_layout_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK (kind IN ('lc', 'op', 'zc')),
        page_width_mm REAL NOT NULL,
        page_height_mm REAL NOT NULL,
        background_path TEXT,
        fields_json TEXT NOT NULL DEFAULT '[]',
        created_by INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS layout_versions_kind ON certificate_layout_versions(kind, id DESC);

      CREATE TABLE IF NOT EXISTS record_attachments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL CHECK (module IN ('lc', 'op', 'zc')),
        record_id INTEGER NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        stored_name TEXT NOT NULL,
        uploaded_by INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS attachments_record ON record_attachments(module, record_id);

      CREATE TABLE IF NOT EXISTS qr_scans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token TEXT NOT NULL,
        module TEXT NOT NULL,
        record_id INTEGER NOT NULL,
        state TEXT,
        scanned_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS qr_scans_token ON qr_scans(token);
      CREATE INDEX IF NOT EXISTS qr_scans_record ON qr_scans(module, record_id);
    `)
    addColumnIfMissing(db, 'printer_profiles', 'calibrated_at', 'TEXT')
    addColumnIfMissing(db, 'printer_profiles', 'calibration_note', 'TEXT')
    addColumnIfMissing(db, 'print_logs', 'mode', "TEXT NOT NULL DEFAULT 'form'")
    addColumnIfMissing(db, 'sessions', 'ip', 'TEXT')
    addColumnIfMissing(db, 'sessions', 'user_agent', 'TEXT')
  },
}

const migrateZaTakesItRole = {
  version: 15,
  name: 'remove the IT Administrator role and move its duties to the Zoning Administrator',
  up(db) {
    // Users table has a foreign key to roles(slug), so reassign people first.
    db.exec(`
      UPDATE users SET role = 'za' WHERE role = 'it_admin';
      DELETE FROM roles WHERE slug = 'it_admin';
    `)
  },
}

const migrateSharedBarangayNumbers = {
  version: 16,
  name: 'barangay numbers are optional and can be shared',
  managesTransaction: true,
  up(db) {
    // The old table declared number UNIQUE, which forced 51-A to stay Nalbo and
    // rejected 51-A Nangalisan. Rebuild it: the name identifies the place, and
    // the number is an optional code several barangays may share.
    db.exec('PRAGMA foreign_keys = OFF')
    try {
      db.exec('BEGIN IMMEDIATE')
      db.exec(`
        CREATE TABLE barangays_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          number TEXT,
          name TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        INSERT INTO barangays_v2 (id, number, name, created_at, updated_at)
        SELECT id, NULLIF(TRIM(number), ''), name, created_at, updated_at FROM barangays;

        DROP TABLE barangays;
        ALTER TABLE barangays_v2 RENAME TO barangays;

        CREATE INDEX barangays_number ON barangays(number);
        CREATE INDEX barangays_name ON barangays(name COLLATE NOCASE);
      `)

      const violations = db.prepare('PRAGMA foreign_key_check').all()
      if (violations.length) {
        throw new Error(`Migration 16 left ${violations.length} foreign-key violation(s).`)
      }
      recordVersion(db, 16, new Date().toISOString())
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* no active transaction */
      }
      throw error
    } finally {
      db.exec('PRAGMA foreign_keys = ON')
    }
  },
}

const migrateLcTitleAndBuildingArea = {
  version: 17,
  name: 'locational clearance title number and total building area',
  up(db) {
    addColumnIfMissing(db, 'locational_clearances', 'oct_tct_td_no', 'TEXT')
    addColumnIfMissing(db, 'locational_clearances', 'total_building_area', 'REAL')
    if (!tableExists(db, 'certificate_layouts')) return

    // The office template is saved JSON, so an existing database would keep the
    // old field list and the two new values would never print. Append them next
    // to the field they belong with; every position already tuned stays put.
    const layout = db.prepare("SELECT fields_json FROM certificate_layouts WHERE kind = 'lc'").get()
    if (!layout) return
    let fields
    try {
      fields = JSON.parse(layout.fields_json || '[]')
    } catch {
      return
    }
    if (!Array.isArray(fields) || !fields.length) return

    const base = {
      minSize: 7,
      font: 'Helvetica',
      align: 'left',
      wrap: false,
      maxLines: 1,
      format: 'text',
      type: 'text',
    }
    const insertAfter = (afterKey, definition) => {
      if (fields.some((item) => item?.key === definition.key)) return
      const index = fields.findIndex((item) => item?.key === afterKey)
      if (index === -1) fields.push(definition)
      else fields.splice(index + 1, 0, definition)
    }

    insertAfter('lot_no', {
      ...base,
      key: 'oct_tct_td_no',
      label: 'OCT/TCT/TD No.',
      x: 95,
      y: 112,
      width: 70,
      size: 11,
    })
    insertAfter('building_coverage', {
      ...base,
      key: 'total_building_area',
      label: 'Total Building Area (sq. m.)',
      x: 80,
      y: 100,
      width: 60,
      size: 11,
      format: 'number',
    })

    db.prepare('UPDATE certificate_layouts SET fields_json = ?, updated_at = ? WHERE kind = ?').run(
      JSON.stringify(fields),
      new Date().toISOString(),
      'lc',
    )
  },
}

const migrateMonitoringModule = {
  version: 18,
  name: 'business monitoring module',
  managesTransaction: true,
  up(db) {
    db.exec('PRAGMA foreign_keys = OFF')
    try {
      db.exec('BEGIN IMMEDIATE')
      db.exec(`
        CREATE TABLE IF NOT EXISTS monitoring_records (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          inspection_date TEXT NOT NULL,
          business_name TEXT,
          business_owner TEXT,
          barangay_id INTEGER REFERENCES barangays(id),
          lot_no TEXT,
          decision TEXT CHECK (decision IN ('Compliant', 'Non-compliant')),
          remarks TEXT,
          inspector_id INTEGER REFERENCES users(id),
          approved_at TEXT,
          approved_by INTEGER REFERENCES users(id),
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'complete')),
          completed_at TEXT,
          completed_by INTEGER REFERENCES users(id),
          editing_by INTEGER REFERENCES users(id),
          editing_at TEXT,
          version INTEGER NOT NULL DEFAULT 1,
          created_by INTEGER REFERENCES users(id),
          updated_by INTEGER REFERENCES users(id),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT,
          deleted_by INTEGER REFERENCES users(id)
        );
        CREATE INDEX IF NOT EXISTS monitoring_date ON monitoring_records(inspection_date);
        CREATE INDEX IF NOT EXISTS monitoring_inspector ON monitoring_records(inspector_id);
        CREATE INDEX IF NOT EXISTS monitoring_barangay ON monitoring_records(barangay_id);
      `)

      // qr_tokens.module only allowed lc/op/zc, so a monitoring code could not be
      // stored. Rebuild the table with the extra value and copy every existing
      // token unchanged: labels already printed keep verifying.
      db.exec(`
        CREATE TABLE qr_tokens_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          token TEXT NOT NULL UNIQUE,
          module TEXT NOT NULL CHECK (module IN ('lc', 'op', 'zc', 'monitoring')),
          record_id INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'superseded')),
          kind TEXT NOT NULL DEFAULT 'generated' CHECK (kind IN ('generated', 'legacy')),
          legacy_value TEXT,
          legacy_url TEXT,
          created_at TEXT NOT NULL,
          revoked_at TEXT,
          revoked_by INTEGER REFERENCES users(id),
          reason TEXT
        );
        INSERT INTO qr_tokens_v2
          (id, token, module, record_id, status, kind, legacy_value, legacy_url, created_at, revoked_at, revoked_by, reason)
        SELECT id, token, module, record_id, status, kind, legacy_value, legacy_url, created_at, revoked_at, revoked_by, reason
          FROM qr_tokens;
        DROP TABLE qr_tokens;
        ALTER TABLE qr_tokens_v2 RENAME TO qr_tokens;
        CREATE INDEX IF NOT EXISTS qr_tokens_record ON qr_tokens(module, record_id);
        CREATE INDEX IF NOT EXISTS qr_tokens_status ON qr_tokens(status);
      `)

      const violations = db.prepare('PRAGMA foreign_key_check').all()
      if (violations.length) {
        throw new Error(`Migration 18 left ${violations.length} foreign-key violation(s).`)
      }
      recordVersion(db, 18, new Date().toISOString())
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* no active transaction */
      }
      throw error
    } finally {
      db.exec('PRAGMA foreign_keys = ON')
    }
  },
}

const migrateZcTaxClassifications = {
  version: 19,
  name: 'zc tax declaration classification rows',
  managesTransaction: true,
  up(db) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`
        CREATE TABLE zc_tax_declaration_classifications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          zc_id INTEGER NOT NULL REFERENCES zoning_certificates(id) ON DELETE CASCADE,
          name TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX zc_tax_classifications_zc ON zc_tax_declaration_classifications(zc_id);

        INSERT INTO zc_tax_declaration_classifications (zc_id, name, sort_order)
        SELECT id, TRIM(tax_declaration_classification), 0
          FROM zoning_certificates
         WHERE tax_declaration_classification IS NOT NULL
           AND TRIM(tax_declaration_classification) <> '';
      `)
      const violations = db.prepare('PRAGMA foreign_key_check').all()
      if (violations.length) {
        throw new Error(`Migration 19 left ${violations.length} foreign-key violation(s).`)
      }
      recordVersion(db, 19, new Date().toISOString())
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* no active transaction */
      }
      throw error
    }
  },
}

const migrateCertificateDocuments = {
  version: 20,
  name: 'certificate documents, signatory terms and ZC certificate details',
  up(db) {
    addColumnIfMissing(db, 'zoning_certificates', 'project_type', 'TEXT')
    addColumnIfMissing(db, 'zoning_certificates', 'lc_no', 'TEXT')
    addColumnIfMissing(db, 'zoning_certificates', 'lc_approval_date', 'TEXT')
    addColumnIfMissing(db, 'classifications', 'citation', 'TEXT')
    addColumnIfMissing(db, 'print_logs', 'signatories_json', 'TEXT')

    db.exec(`
      CREATE TABLE IF NOT EXISTS official_terms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        office_key TEXT NOT NULL CHECK (office_key IN ('zoning_officer', 'cpdc', 'issuing_officer')),
        full_name TEXT NOT NULL,
        position TEXT NOT NULL,
        effective_from TEXT NOT NULL,
        effective_to TEXT,
        acting_mode TEXT NOT NULL DEFAULT 'none' CHECK (acting_mode IN ('none', 'oic', 'acting')),
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
        signature_asset_hash TEXT,
        notes TEXT,
        created_by INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL,
        updated_by INTEGER REFERENCES users(id),
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS official_terms_office ON official_terms(office_key, effective_from);
    `)

    // Names from the reference certificates. They are drafts: the resolver
    // ignores them until the ZA confirms the dates and activates each term.
    const seeded = Number(db.prepare('SELECT COUNT(*) AS n FROM official_terms').get().n)
    if (seeded === 0) {
      const now = new Date().toISOString()
      const insert = db.prepare(
        `INSERT INTO official_terms
           (office_key, full_name, position, effective_from, effective_to, acting_mode, status,
            signature_asset_hash, notes, created_by, created_at, updated_by, updated_at)
         VALUES (?, ?, ?, ?, NULL, 'none', 'draft', NULL, ?, NULL, ?, NULL, ?)`,
      )
      insert.run(
        'zoning_officer',
        'ENGR. GREGORY C. BARENG',
        'Zoning Officer II',
        '2026-01-01',
        'From the reference certificate. Confirm the dates and activate it.',
        now,
        now,
      )
      insert.run(
        'cpdc',
        'RUBY ANN R. BUNALADE, EnP',
        'City Planning and Development Coordinator and Zoning Administrator',
        '2026-01-01',
        'From the reference certificate. Confirm the dates and activate it.',
        now,
        now,
      )
    }
  },
}

const migrateLcCertificateFields = {
  version: 21,
  name: 'locational clearance corporation, applicant address and right over land',
  up(db) {
    addColumnIfMissing(db, 'locational_clearances', 'applicant_address', 'TEXT')
    addColumnIfMissing(db, 'locational_clearances', 'corporation_name', 'TEXT')
    addColumnIfMissing(db, 'locational_clearances', 'corporation_address', 'TEXT')
    addColumnIfMissing(db, 'locational_clearances', 'right_over_land', 'TEXT')
  },
}

const migratePaymentSummarySync = {
  version: 22,
  name: 'resync record payment summary columns from receipt rows',
  up(db) {
    const tables = {
      lc: 'locational_clearances',
      op: 'occupancy_permits',
      zc: 'zoning_certificates',
    }
    const groups = db
      .prepare('SELECT DISTINCT module, record_id FROM payments')
      .all()
    const selectRows = db.prepare(
      'SELECT or_no, or_date, amount FROM payments WHERE module = ? AND record_id = ? ORDER BY sort_order, id',
    )
    for (const { module, record_id: recordId } of groups) {
      const table = tables[module]
      if (!table) continue
      const rows = selectRows.all(module, recordId)
      if (!rows.length) continue
      const numbers = rows.map((r) => String(r.or_no ?? '').trim()).filter(Boolean)
      const dates = rows
        .map((r) => String(r.or_date ?? '').trim())
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .sort()
      const amounts = rows
        .map((r) => (r.amount === null || r.amount === undefined ? null : Number(r.amount)))
        .filter((v) => v !== null && Number.isFinite(v) && v >= 0)
      const orNo = numbers.length ? numbers.join(' / ') : null
      const orDate = dates.length ? dates[0] : null
      const amountPaid = amounts.length
        ? Math.round(amounts.reduce((sum, v) => sum + v, 0) * 100) / 100
        : null
      if (module === 'zc') {
        db.prepare(`UPDATE ${table} SET or_no = ?, amount_paid = ? WHERE id = ?`).run(orNo, amountPaid, recordId)
      } else {
        db.prepare(`UPDATE ${table} SET or_no = ?, or_date = ?, amount_paid = ? WHERE id = ?`).run(
          orNo,
          orDate,
          amountPaid,
          recordId,
        )
      }
    }
  },
}

const migrateLcConditions = {
  version: 23,
  name: 'locational clearance conditions checklist',
  up(db) {
    addColumnIfMissing(db, 'locational_clearances', 'conditions_json', 'TEXT')
  },
}

const migrateLcBuildingFloors = {
  version: 24,
  name: 'locational clearance per-floor building area breakdown',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS lc_building_floors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lc_id INTEGER NOT NULL REFERENCES locational_clearances(id) ON DELETE CASCADE,
        floor_level TEXT NOT NULL,
        area REAL NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS lc_building_floors_lc ON lc_building_floors(lc_id, sort_order, id);
    `)
  },
}

const migrateMonitoringTitleNumber = {
  version: 25,
  name: 'monitoring record oct tct td number',
  up(db) {
    addColumnIfMissing(db, 'monitoring_records', 'oct_tct_td_no', 'TEXT')
  },
}

const migrateZcAreaToClassify = {
  version: 26,
  name: 'zoning certificate area to be classified',
  up(db) {
    addColumnIfMissing(db, 'zoning_certificates', 'area_to_classify', 'REAL')
  },
}

const migrateZcTaxDeclarations = {
  version: 27,
  name: 'zoning certificate repeatable tax declarations',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS zc_tax_declarations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        zc_id INTEGER NOT NULL REFERENCES zoning_certificates(id) ON DELETE CASCADE,
        td_no TEXT NOT NULL,
        classification TEXT,
        area REAL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS zc_tax_declarations_zc ON zc_tax_declarations(zc_id, sort_order, id);
    `)
    const now = new Date().toISOString()
    const rows = db
      .prepare(
        `SELECT id, oct_tct_td_no, tax_declaration_classification, created_at, updated_at
           FROM zoning_certificates
          WHERE oct_tct_td_no IS NOT NULL AND TRIM(oct_tct_td_no) <> ''`,
      )
      .all()
    const insert = db.prepare(
      `INSERT INTO zc_tax_declarations (zc_id, td_no, classification, area, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, NULL, 0, ?, ?)`,
    )
    for (const row of rows) {
      const tdNo = String(row.oct_tct_td_no || '').trim()
      if (!tdNo) continue
      const classification = String(row.tax_declaration_classification || '').trim() || null
      const stamp = row.updated_at || row.created_at || now
      insert.run(row.id, tdNo, classification, stamp, stamp)
    }
  },
}

const migrateClearanceReceiptAndOpZc = {
  version: 28,
  name: 'LC date of receipt and OP zoning certificate link',
  up(db) {
    addColumnIfMissing(db, 'locational_clearances', 'date_received', 'TEXT')
    addColumnIfMissing(db, 'occupancy_permits', 'zc_id', 'INTEGER')
    addColumnIfMissing(db, 'occupancy_permits', 'zc_no', 'TEXT')
    addColumnIfMissing(db, 'occupancy_permits', 'zc_date_issued', 'TEXT')
  },
}

const migrateLcGrossArea = {
  version: 29,
  name: 'locational clearance gross area',
  up(db) {
    addColumnIfMissing(db, 'locational_clearances', 'gross_area', 'REAL')
  },
}

const migrateMonitoringFollowUp = {
  version: 30,
  name: 'monitoring follow-up tracking and source record link',
  up(db) {
    addColumnIfMissing(db, 'monitoring_records', 'source_module', 'TEXT')
    addColumnIfMissing(db, 'monitoring_records', 'source_record_id', 'INTEGER')
    addColumnIfMissing(db, 'monitoring_records', 'source_doc_no', 'TEXT')
    addColumnIfMissing(db, 'monitoring_records', 'follow_up_status', 'TEXT')
    addColumnIfMissing(db, 'monitoring_records', 'follow_up_date', 'TEXT')
    addColumnIfMissing(db, 'monitoring_records', 'conditions_json', 'TEXT')
    db.exec(`
      CREATE INDEX IF NOT EXISTS monitoring_source
        ON monitoring_records(source_module, source_record_id);
      CREATE INDEX IF NOT EXISTS monitoring_follow_up
        ON monitoring_records(follow_up_status, follow_up_date);
    `)
  },
}

const migrateMonitoringViews = {
  version: 31,
  name: 'monitoring registry view receipts',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS registry_views (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        module TEXT NOT NULL CHECK (module IN ('lc', 'op', 'zc')),
        record_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id),
        viewed_at TEXT NOT NULL,
        UNIQUE(module, record_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS registry_views_record
        ON registry_views(module, record_id, viewed_at DESC, id DESC);
    `)
  },
}

export const migrateServiceClock = {
  version: 32,
  name: 'ARTA service clock: service type, receipt/due/release dates and holiday calendar',
  up(db) {
    for (const table of ['locational_clearances', 'occupancy_permits', 'zoning_certificates']) {
      // LC already has date_received from migration 28; the helper is idempotent.
      addColumnIfMissing(db, table, 'date_received', 'TEXT')
      addColumnIfMissing(
        db,
        table,
        'service_type',
        "TEXT CHECK (service_type IN ('simple', 'complex', 'highly_technical'))",
      )
      addColumnIfMissing(db, table, 'due_date', 'TEXT')
      addColumnIfMissing(db, table, 'released_date', 'TEXT')
      addColumnIfMissing(db, table, 'released_by', 'INTEGER REFERENCES users(id)')
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS service_holidays (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        holiday_date TEXT NOT NULL,
        recurs_annually INTEGER NOT NULL DEFAULT 0,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'regular' CHECK (kind IN ('regular', 'special', 'local')),
        created_by INTEGER REFERENCES users(id),
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS service_holidays_unique
        ON service_holidays (CASE WHEN recurs_annually = 1 THEN substr(holiday_date, 6) ELSE holiday_date END);
      CREATE INDEX IF NOT EXISTS lc_service_due ON locational_clearances(due_date)
        WHERE deleted_at IS NULL AND released_date IS NULL;
      CREATE INDEX IF NOT EXISTS op_service_due ON occupancy_permits(due_date)
        WHERE deleted_at IS NULL AND released_date IS NULL;
      CREATE INDEX IF NOT EXISTS zc_service_due ON zoning_certificates(due_date)
        WHERE deleted_at IS NULL AND released_date IS NULL;
    `)
  },
}

export const migrateBarangayCitations = {
  version: 33,
  name: 'Per-barangay Evaluation of Facts citations',
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS classification_barangay_citations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        classification_id INTEGER NOT NULL REFERENCES classifications(id) ON DELETE CASCADE,
        barangay_id INTEGER NOT NULL REFERENCES barangays(id) ON DELETE CASCADE,
        citation TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS classification_barangay_citations_unique
        ON classification_barangay_citations (classification_id, barangay_id);
    `)
  },
}

const migrations = [
  {
    version: 1,
    name: 'baseline schema',
    up(db) {
      createBaseline(db)
    },
  },
  migrateUsers,
  migrateDrafts,
  migrateQrPreference,
  migrateItAdmin,
  migrateImportBatches,
  migrateSalvageAndLegacyIssued,
  migrateAllInOne,
  migrateAdaptabilityFoundation,
  migrateLocationalDecisionDate,
  migrateLocationalClearanceApproval,
  migratePermitAndCertificateApproval,
  migrateWorkflowHistory,
  migrateDocumentsAndPrinting,
  migrateZaTakesItRole,
  migrateSharedBarangayNumbers,
  migrateLcTitleAndBuildingArea,
  migrateMonitoringModule,
  migrateZcTaxClassifications,
  migrateCertificateDocuments,
  migrateLcCertificateFields,
  migratePaymentSummarySync,
  migrateLcConditions,
  migrateLcBuildingFloors,
  migrateMonitoringTitleNumber,
  migrateZcAreaToClassify,
  migrateZcTaxDeclarations,
  migrateClearanceReceiptAndOpZc,
  migrateLcGrossArea,
  migrateMonitoringFollowUp,
  migrateMonitoringViews,
  migrateServiceClock,
  migrateBarangayCitations,
]

function backupBeforeMigration(db, fromVersion) {
  const filename = `pre-migration-v${fromVersion}-${timestampForFile()}.db`
  const destination = path.join(config.backupDir, filename)
  fs.mkdirSync(config.backupDir, { recursive: true })
  snapshotTo(db, destination)
  return destination
}

export function runMigrations(db, logger = console) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER NOT NULL,
      applied_at TEXT NOT NULL
    );
  `)

  let current = queryVersion(db)
  if (current === 0 && tableExists(db, 'users') && tableExists(db, 'locational_clearances')) {
    // Adopt the pre-migration schema as version 1, then upgrade it below.
    recordVersion(db, 1, new Date().toISOString())
    current = 1
    logger.info?.('[migration] Adopted an existing database at schema version 1.')
  }

  if (current > LATEST_VERSION) {
    throw new Error(`Database schema version ${current} is newer than this application (${LATEST_VERSION}).`)
  }
  if (current === LATEST_VERSION) return { from: current, to: current, backup: null }

  const backup = current > 0 ? backupBeforeMigration(db, current) : null
  if (backup) logger.info?.(`[migration] Backup written to ${backup}`)

  for (const migration of migrations) {
    if (migration.version <= current) continue
    logger.info?.(`[migration] Applying ${migration.version}: ${migration.name}`)
    if (migration.managesTransaction) {
      migration.up(db)
    } else {
      db.exec('BEGIN IMMEDIATE')
      try {
        migration.up(db)
        recordVersion(db, migration.version, new Date().toISOString())
        db.exec('COMMIT')
      } catch (error) {
        try {
          db.exec('ROLLBACK')
        } catch {
          /* no active transaction */
        }
        throw error
      }
    }
    current = migration.version
  }

  return { from: current, to: current, backup }
}
