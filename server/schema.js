/**
 * Baseline schema (version 1) and shared seed data.
 *
 * New databases are created with this baseline and then upgraded through the
 * numbered migrations in `migrations.js`. Existing databases that pre-date the
 * migration framework are adopted as version 1 before the pending migrations run.
 */

export const BASELINE_SQL = `
  CREATE TABLE IF NOT EXISTS roles (
    slug TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    username TEXT NOT NULL,
    username_norm TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'encoder' REFERENCES roles(slug),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    approved_at TEXT,
    approved_by INTEGER REFERENCES users(id),
    last_login_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS barangays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    number TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS classifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS locational_clearances (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_date TEXT NOT NULL,
    date_received TEXT,
    doc_no TEXT NOT NULL,
    doc_no_norm TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    barangay_id INTEGER REFERENCES barangays(id),
    classification_id INTEGER REFERENCES classifications(id),
    land_area REAL,
    lot_no TEXT,
    building_coverage REAL,
    project_type TEXT,
    decision TEXT NOT NULL CHECK (decision IN ('Granted', 'Denied')),
    special_conditions TEXT,
    conditions_json TEXT,
    or_no TEXT,
    or_date TEXT,
    amount_paid REAL,
    remarks TEXT,
    inspection_remarks TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id),
    updated_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by INTEGER REFERENCES users(id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS lc_doc_no_unique
    ON locational_clearances(doc_no_norm) WHERE deleted_at IS NULL;

  CREATE TABLE IF NOT EXISTS lc_building_floors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lc_id INTEGER NOT NULL REFERENCES locational_clearances(id) ON DELETE CASCADE,
    floor_level TEXT NOT NULL,
    area REAL NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS lc_building_floors_lc ON lc_building_floors(lc_id, sort_order, id);
  CREATE INDEX IF NOT EXISTS lc_date ON locational_clearances(doc_date);

  CREATE TABLE IF NOT EXISTS occupancy_permits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT NOT NULL,
    doc_no_norm TEXT NOT NULL,
    date_issued TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    lc_id INTEGER REFERENCES locational_clearances(id),
    manual_override INTEGER NOT NULL DEFAULT 0,
    lc_no TEXT,
    lc_approval_date TEXT,
    lc_project_type TEXT,
    lc_special_conditions TEXT,
    zc_id INTEGER,
    zc_no TEXT,
    zc_date_issued TEXT,
    or_no TEXT,
    or_date TEXT,
    amount_paid REAL,
    za_comment TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id),
    updated_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by INTEGER REFERENCES users(id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS op_doc_no_unique
    ON occupancy_permits(doc_no_norm) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS op_date ON occupancy_permits(date_issued);

  CREATE TABLE IF NOT EXISTS zoning_certificates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT NOT NULL,
    doc_no_norm TEXT NOT NULL,
    registered_owner TEXT NOT NULL,
    lot_no TEXT,
    oct_tct_td_no TEXT,
    total_area REAL,
    barangay_id INTEGER REFERENCES barangays(id),
    tax_declaration_classification TEXT,
    existing_classification_id INTEGER REFERENCES classifications(id),
    or_no TEXT,
    date_issued TEXT NOT NULL,
    amount_paid REAL,
    remarks TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id),
    updated_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by INTEGER REFERENCES users(id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS zc_doc_no_unique
    ON zoning_certificates(doc_no_norm) WHERE deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS zc_date ON zoning_certificates(date_issued);

  CREATE TABLE IF NOT EXISTS zc_area_classifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    zc_id INTEGER NOT NULL REFERENCES zoning_certificates(id) ON DELETE CASCADE,
    classification_id INTEGER REFERENCES classifications(id),
    area REAL,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS zc_areas_zc ON zc_area_classifications(zc_id);

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    field TEXT,
    old_value TEXT,
    new_value TEXT,
    user_id INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS audit_entity ON audit_log(entity_type, entity_id);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at TEXT NOT NULL
  );
`

export const ROLES = [
  ['admin', 'Administrator', 1],
  ['za', 'Zoning Administrator', 2],
  ['encoder', 'Encoder', 3],
  ['monitoring', 'Monitoring', 4],
]

export const CLASSIFICATIONS = [
  'Agri-PDASZ',
  'Agri-PTASZ',
  'Res-GRZ',
  'R1',
  'R2',
  'R3',
  'Comm-GCZ',
  'C1',
  'C2',
  'C3',
  'Institutional',
  'Industrial',
]

export function tableExists(db, name) {
  return Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
  )
}

export function seedLookups(db, now) {
  const stamp = now || new Date().toISOString()
  const insertRole = db.prepare(
    'INSERT INTO roles (slug, label, sort_order) VALUES (?, ?, ?) ON CONFLICT(slug) DO UPDATE SET label = excluded.label, sort_order = excluded.sort_order',
  )
  for (const role of ROLES) insertRole.run(...role)

  const insertClassification = db.prepare(
    'INSERT INTO classifications (name, sort_order, active, created_at, updated_at) VALUES (?, ?, 1, ?, ?) ON CONFLICT(name) DO NOTHING',
  )
  CLASSIFICATIONS.forEach((name, index) => insertClassification.run(name, index + 1, stamp, stamp))
}

export function createBaseline(db) {
  db.exec(BASELINE_SQL)
}
