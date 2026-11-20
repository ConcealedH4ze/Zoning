import fs from 'node:fs'
import path from 'node:path'
import { config } from './config.js'
import { snapshotTo, timestampForFile } from './snapshot.js'
import { createBaseline, tableExists } from './schema.js'

export const LATEST_VERSION = 12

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
