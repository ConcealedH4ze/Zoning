import fs from 'node:fs'
import path from 'node:path'
import { config } from './config.js'
import { snapshotTo, timestampForFile } from './snapshot.js'
import { createBaseline, tableExists } from './schema.js'

export const LATEST_VERSION = 5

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
