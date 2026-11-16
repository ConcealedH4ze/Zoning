# OCPDC Zoning — Current State

**Report date:** 30 October 2026  
**Purpose:** Implementation handover and planning context. This describes what is built and what remains; it is not a change request.  
**Project root:** `/home/tyler/Desktop/Zoning`  
**Primary reference:** `README.md` (operator instructions).  
**Change implemented:** `RBAC Tightening and Draft Workflow – Change Plan.md` (all seven delivery items), inline barangay entry (section 5A), and the Django prototype merge (section 16).

---

## 1. At a glance

| Item | Current state |
| --- | --- |
| Application | Offline web app for **OCPDC Zoning**, City of Laoag zoning records |
| Modules | Locational Clearance (LC) 2026, Occupancy Permit (OP), Zoning Certificate (ZC) |
| Stack | React 18 + Vite 5 + Tailwind 3; Node + Express 4; SQLite WAL via Node's built-in `node:sqlite` |
| Runtime | Node.js **24 or newer**; tested on Node 26.13.0 |
| Build | `npm run build` succeeds; current assets are in `dist/` |
| Tests | **52 passing** `node:test` cases covering API/RBAC, all record route methods, OP manual override, automatic status and sticky complete, merge, inline barangays, ZA-only redaction, automatic QR and token QR access, the Decision/verify rules, import/export rules, wrong-sheet protection, problem and blank-rows downloads, optional per-row/bulk fill-in with tampering protection, password reset, migration, and the prototype features (receipt rows, token revocation/replacement, certificate PDFs, reports, review queue) |
| Migrations | Automatic, versioned (`schema_version`, currently **v8**), with a pre-migration snapshot |
| Roles | Administrator, Encoder, Monitoring, Zoning Administrator |
| Admin record access | **None**, enforced on the server across all LC/OP/ZC routes, QR, export, import and dashboard |
| Drafts | New records start as shared drafts; autosave, missing-field reporting, automatic completion (sticky), activity timeline |
| External services | None. No cloud, CDN, external fonts/icons/scripts |
| Git | **No `.git` repository** in the project root |
| Production database | `data/zoning.db` is on schema **v8**. The Django prototype was merged into it from `Zoning proto/db.sqlite3` (read-only): **361 LC, 269 ZC, 42 OP, 654 receipt rows, 631 QR tokens, 209 review items, 83 barangays**, collection ₱2,066,196.86. Four accounts remain (`IT_admin`, `Encoder`, `zoning`, `monitoring`). A backup of the pre-import database and a JSON import report are under `.test-import/` and `data/proto-import-report.json` |
| Default URL | `http://localhost:8080` (`0.0.0.0:8080`) |
| Running process | The app is served from the current build on port 8080. After a host restart, start it with `npm start`; no pre-change server process remains |
| Config | No `.env` currently; defaults from `server/config.js` are in use |

The system is a working implementation, not a mockup. It has not been through office UAT, Windows service installation, a real restore drill or a 13+ concurrent-user load test.

---

## 2. What changed in this delivery

### 2.1 Admin confinement

- `permissionsFor()` now exposes `canViewRecords`, `canEditRecords`, `canCompleteRecords`, `canEditZaFields`, `canViewZaHistory`, `canViewAdminAudit`, `canManageUsers`, `canAssignRoles`, `canManageClassifications`, `canManageBackups`, `canAccessSettings`, `canExport` and `canImport`. (`canReopen` was removed with the reopen action.)
- `requireRecordAccess` guards every `/api/{lc,op,zc}` route and the barangay write routes. Admin receives `403 admin_no_record_access`.
- `GET /api/lookups` returns an empty barangay list to Admin; classifications remain available.
- Client route guards send Admin and IT Admin to `/admin`; `/lc`, `/op`, `/zc`, `/print/*` are unavailable. Settings is available to Admin, IT Admin and ZA and contains no barangays.
- Admin home shows pending/active accounts, last backup, app version and backup folder — no record counts or collections.
- User administration, role/status changes, password resets, backup creation and backup downloads are written to `audit_log`.
- Operators can read the account audit at `/audit` (Admin and ZA, read-only).
- Admin password resets force a temporary password and `must_change_password`; the user must choose a new password at next sign-in.
- Self-service password change is available to all users.
- Admin cannot change their own role/status. The last active administrator cannot be removed.
- New users choose their own role at registration from Encoder, Monitoring or ZA; the first account is always Administrator. Registration validation rejects `admin` and `it_admin`.
- Approval activates the account with the requested role. The approve endpoint takes no role, so an approver can never grant one; an Administrator or IT Administrator can change roles afterwards (`canAssignRoles`).
- Admin can still download backups; those downloads are audited. The OS-access limitation is documented below.

### 2.2 Draft workflow, automatic status and automatic QR

- All three record tables now have `status` (`draft`/`complete`), `completed_at`, `completed_by`, `editing_by`, `editing_at`.
- `doc_no` is nullable for drafts; the unique partial index still rejects duplicate numbers among live records and ignores null/empty numbers.
- Two schemas per module:
  - **Draft:** optional fields, type-checked; minimum is a document number **or** owner name.
  - **Complete:** the original required-field rules.
- **Status is derived on the server** by `deriveStatus(module, record)`, the single source of truth. A record is `complete` only when every required field is present and the complete schema accepts it; otherwise it is `draft`. The user never chooses the status.
- A save that fills the last required field flips draft to complete in the same response. The UI shows one quiet toast and logs one automatic `complete` activity event. The old manual `complete` and `reopen` routes return `410 Gone`.
- **Complete records are sticky.** A change that would blank or invalidate a required field is rejected with `422 required_field_empty`; the stored value and status are unchanged. The client keeps the typed value and shows an inline “Required” message.
- The server returns `missing_fields` on drafts; the UI shows a “Missing N” chip and the missing field names.
- New records start as drafts. Autosave creates the record about 1.8 seconds after enough identity is typed (document number or owner), then merges only changed fields. Complete records autosave through the same field-level merge and conflict flow.
- `version` is **required** on full updates. Independent field edits merge; same-field edits return `409 field_conflicts` with the conflicting field names. Full `PUT` remains available with optimistic locking (`409 version_conflict`).
- The conflict dialog offers **Keep theirs** (reload) and **Keep mine** (keep local values, load the server version, save deliberately).
- Presence heartbeat every 20 seconds, stale after about 60 seconds. Forms poll every 12 seconds and merge only fields the user has not touched.
- Registry tabs: All, Drafts, Complete/Submitted, Awaiting decision (ZA), My drafts; lists poll every 15 seconds.
- Activity timeline shows created, edited, automatic completion and deleted events with user and timestamp. Historical manual completed/reopened events still render.
- **QR is assigned automatically at first save**, in every state. The QR encodes the stable `/verify/:module/:id` link built from the internal record ID, never the editable document number. Editing a record never changes the image; the verification result and label text update behind it.
- The QR panel on every record detail page shows the live code with a status badge (draft scans as Not valid yet, complete is Live), PNG download, copy and the 90 × 55 mm label. A draft label is watermarked `DRAFT — NOT VALID`. Encoder, Monitoring and ZA all have the panel and print action.
- A draft returns “Not valid yet” from `/verify` with no details. A complete LC without a decision also reports Not valid yet; OP and ZC complete records verify as valid.
- Collections, dashboard counts, recent records and default exports use complete records only. Export has an **Include drafts** option that adds a Status column.
- Import rows use `deriveStatus()`: a fully valid row becomes complete, and a row missing required fields becomes a draft.

### 2.3 ZA-only fields and protected editing

- **Decision and Remarks are ZA-only on all three modules; the QR is visible to every record role.** `permissionsFor()` adds `canViewZaFields` (ZA only), and QR access follows `canViewRecords`; `assertZaFields()` covers the LC Decision and the ZA field of each module on create, update and merge. QR assignment is automatic, so there is no generation preference.
- For Encoder and Monitoring the fields are **absent**, not merely read-only: a single redaction helper strips them from list, get, create, update, merge, complete and reopen responses, the activity timeline, `field_conflicts` payloads, `missing_fields`, the duplicate-to-prefill source and the LC lookup used by the OP form.
- A non-ZA full `PUT` never receives the keys, and the server keeps the stored values instead of nulling them. This has a dedicated test.
- The LC Decision filter, Decision column, `sort=decision` and the **Awaiting decision** tab are ZA-only. Sorting by a ZA field returns `403`; the filter is ignored rather than applied.
- `GET /:id/qr` and `/print/:module/:id` are open to every record role. Admin still gets `403` because Admin has no record access at all. A non-ZA QR and label omit the LC Decision; the encoded URL is identical for everyone. Public `/verify` is unchanged, so existing printed labels still work.
- **Option A completion:** Decision is no longer a completion requirement for anyone. LC completion requires date, number, owner, barangay, classification and land area. ZA records the decision after submission.
- `/verify/lc/:id` reports **Not valid yet** for a complete LC with no decision, and **Valid document** once ZA sets one.
- Monitoring's export drops Decision, Remarks and ZA Comment (with and without drafts). Dashboard Granted/Denied and the new `awaitingDecision` count are ZA-only.
- Non-ZA labels say **Submitted** and ZA labels say **Complete**; the stored status is `complete` for both. There are no manual save, submit or complete buttons, and Reopen is removed.
- ZA forms add a light protected-editing guard: a non-ZA field with a saved value at load is view-only until ZA confirms **Edit** in an anchored popover, with an optional **Don't remind me this session** choice held in `sessionStorage` and cleared at logout or after 30 idle minutes. The barangay picker locks as one unit, ZC saved area rows lock as rows, and the OP LC selector/manual mode locks as a field.
- No migration: the schema stays at v5 and existing decision/remarks/QR-preference values remain stored. The retired `qr_generation_mode` column is ignored.

---

## 3. Architecture

```text
Workstation browser
  React 18 SPA (dist/)
        │ fetch('/api/...'), HttpOnly session cookie
        ▼
Node process (server/index.js)
  Express 4
  ├─ /api/auth, /api/users, /api/lookups, /api/barangays, /api/classifications
  ├─ /api/lc, /api/op, /api/zc (shared record router)
  ├─ /api/dashboard, /api/verify, /api/admin, /api/admin/backups, /api/audit
  ├─ static dist/ + SPA fallback
  └─ node:sqlite ──► data/zoning.db (WAL)
                      data/backups/
                      data/imports/
```

- One Node process serves the API and built client.
- SQLite: WAL, `busy_timeout=8000`, `synchronous=NORMAL`, foreign keys on. All queries are synchronous on the main process.
- `npm run dev` runs the API on 8080 and Vite on 5173 with `/api` proxied to `127.0.0.1:8080`.
- No reverse proxy, TLS, queue, worker or external database is configured.
- CSP is `default-src 'self'`; all fonts/icons are bundled and no remote asset is referenced.

---

## 4. Data model and migrations

Migrations in `server/migrations.js` run at startup. `schema_version` tracks applied versions. An existing pre-framework database is adopted as version 1; before any upgrade the server writes `pre-migration-vN-<timestamp>.db` into `BACKUP_DIR` using `VACUUM INTO`.

**Current version: 6**

| Version | Change |
| --- | --- |
| 1 | Baseline schema |
| 2 | `monitoring` role and password lifecycle columns (`must_change_password`, `password_reset_by`, `password_reset_at`, `password_changed_at`) |
| 3 | Draft status, completion/presence columns, nullable document numbers and rebuilt record tables/indexes |
| 4 | `qr_generation_mode` (`on_complete` default, `during_draft`) on all three record tables. **Retired:** the column is retained but ignored; QR is automatic |
| 5 | `it_admin` role (`IT Administrator`) and role sort order |
| 6 | Import batches, legacy QR mapping and batch links (`import_batches`, `legacy_qr`, and `import_batch_id` on `locational_clearances`, `occupancy_permits`, `zoning_certificates`) |

| Table | Purpose / important columns |
| --- | --- |
| `schema_version` | Applied migration versions and timestamps |
| `users` | Name, username, bcrypt hash, role, status, approval fields, last login, password reset/change fields |
| `roles` | `admin`, `za`, `encoder`, `monitoring` with labels and sort order |
| `sessions` | SHA-256 token hash, user, timestamps, sliding expiry |
| `barangays` | Unique number, name; empty on a fresh install |
| `classifications` | Unique name, sort order, active flag; 12 standard values seeded |
| `locational_clearances` | LC fields, nullable `doc_no` + `doc_no_norm`, status/completion/presence, version, audit/soft-delete columns and `import_batch_id` |
| `occupancy_permits` | OP fields, optional `lc_id`, manual override and LC snapshots, status/completion/presence, version, audit columns and `import_batch_id` |
| `zoning_certificates` | ZC fields, status/completion/presence, version, audit columns and `import_batch_id` |
| `zc_area_classifications` | Repeatable ZC rows: zc FK, classification, area, sort order |
| `import_batches` | Batch ID, module, file name, file hash, sheet name, user ID, status, counts, undo metadata |
| `legacy_qr` | Module, record ID, legacy value, source, batch ID, created timestamp |
| `audit_log` | Record/user/system actions, field, old/new value, user, timestamp |
| `settings` | Backup markers and internal key/value state |

Existing records become `complete` during migration. A pre-migration snapshot is taken first. The current production database is on v3; it was reset and migrated during the account reset, with pre-reset and pre-migration snapshots in `data/backups/`. A copy including WAL was upgraded successfully during earlier verification. The v4 step adds `qr_generation_mode` but the application now ignores it; the v5 step adds the `it_admin` role; the v6 step adds import batch tracking, batch links on record tables, and legacy QR adaptation tables. The full v1→v6 path is exercised by the test suite but has not been started against the production file yet. Status is never recomputed by a migration: old records re-evaluate on their next save.

---

## 5. Roles and permissions (server-enforced)

| Capability | Encoder | Monitoring | ZA | Admin | IT Admin |
| --- | :-: | :-: | :-: | :-: | :-: |
| View records and drafts | Yes | Yes | Yes | **No** | **No** |
| Create/edit records (status is derived automatically) | Yes | Yes | Yes | **No** | **No** |
| Delete own draft | Yes | Yes | Yes | No | No |
| Delete any record (soft) | No | No | Yes | No | No |
| View/edit LC Decision, LC/ZC Remarks, OP ZA Comment | No (hidden) | No (hidden) | Yes | No | No |
| QR view, QR image, print label (assignment is automatic) | Yes | Yes | Yes | No (`403`) | No (`403`) |
| Decision filter, Decision column, Awaiting decision tab | No | No | Yes | No | No |
| Granted/Denied and awaiting-decision dashboard figures | No | No | Yes | No | No |
| View ZA field history | No | No | Yes | No | No |
| Export `.xlsx`/CSV | No | Yes | Yes | No | No |
| Import `.xlsx` | Yes | Yes | Yes | No (`403`) | No (`403`) |
| Undo import batch | Own batch only | Own batch only | Any batch | No (`403`) | No (`403`) |
| Record dashboard | Yes | Yes | Yes | **No** (Admin home instead) | **No** (Admin home instead) |
| Add/edit barangays (inline on LC/ZC) | Yes | Yes | Yes | **No** | **No** |
| Classifications (Settings) | No | No | Yes | Yes | **No** |
| Approve/disable accounts, resets | No | No | No | Yes | Yes |
| Change roles | No | No | No | Yes | **No** |
| Backups create/list/download | No | No | No | Yes | Yes |
| Account/system audit | No | No | Read-only | Read-only | Read-only |

`assertZaFields()` independently rejects non-ZA writes to LC Decision, LC/ZC Remarks and OP ZA Comment on create, update and merge; the same fields are removed from every non-ZA response. Every change is audited. Admin is deliberately excluded even though Admin can reset passwords and manage accounts; the audit trail and forced password change make impersonation visible and awkward, but OS-level access remains a separate risk.

---

## 6. Functional inventory

### 6.1 Records

- LC 2026, OP and ZC registries with search, date range and classification/barangay filters, sorting and 10/25/50/100 pagination. The LC Decision filter/column and the **Awaiting decision** tab exist only for ZA.
- OP list no longer shows dead barangay/classification filters.
- Draft rows show “Untitled draft” when no number, a Missing-N chip and last editor.
- LC collection total and dashboard collection count complete records only.
- Duplicate numbers: case-insensitive, trimmed/collapsed whitespace, per module; a draft with a duplicate number is rejected; two drafts with blank numbers are allowed.
- Soft delete: own draft by creator, any record by ZA; audit entry; no restore UI.

### 6.2 Forms

- LC: applicant/date, property (inline barangay number + name), decision, payment, ZA remarks, inspection remarks.
- OP: permit, linked LC or manual legacy LC, payment, ZA comment. No property location, so no barangay picker.
- ZC: certificate, property (same inline barangay picker), area-per-classification rows, payment, ZA remarks.
- Inline barangays: type-ahead by number or name, new pairs added when focus leaves the pair, conflict prompt for a number/name already on file, and a **Manage barangays** modal for renames.
- Autosave with field-level merge, saved/pending/error indicator, presence banner and remote-change pause. Drafts and complete records both autosave.
- No **Save draft**, **Submit**, **Mark complete** or **Save changes** buttons. The sticky footer holds the status chip (Draft / Submitted / Complete), the save indicator and Back/Close.
- Server validation errors, including `required_field_empty`, appear inline and focus the first field; the typed value is kept.
- Grouped sections, 44px controls, keyboard flow, inline errors, toast feedback, and one quiet toast on the draft-to-complete transition.

### 6.3 QR, verification and printing

- **Every record has a QR identity from its first save**, in draft, submitted or complete state. No one generates it and there is no preference. The QR image is generated on demand (error correction M, 512 px data URL) from the stable `/verify/:module/:id` URL built from the internal record ID and `BASE_URL`, never from the editable document number.
- The QR image and URL do not change when fields are edited or the document is renumbered; only the verification result and the label text/status change behind the link.
- Complete payload: verification URL, document number, owner, date/status and “OCPDC Zoning”. Draft payload: verification URL, “DRAFT”, a not-a-valid-document warning and “OCPDC Zoning”; it contains no draft document number, owner, payment or remarks.
- Every record detail page shows the live QR panel with a status badge (“Scans as Not valid yet” for a draft, “Live” for complete), PNG download, copy and a printable 90 × 55 mm label. A draft label keeps the size and adds a `DRAFT — NOT VALID` watermark, badge and footer.
- QR access covers every record role: `GET /:id/qr` and `/print/:module/:id` work for Encoder, Monitoring and ZA, and every non-ZA detail payload carries the QR. Admin receives `403` because Admin has no record access. For non-ZA users the QR summary and label omit the LC Decision.
- `/verify/:module/:id` is public but LAN-IP restricted. A complete LC with a decision shows “Valid document” with limited fields; drafts and complete LCs without a decision show “Not valid yet”, a “still being prepared” message and no details; missing records show “Document not found.” Complete OP and ZC records show “Valid document”.
- The verify API is unauthenticated and enumerable by ID; it exposes only number, owner, date and status. A random public token is a recommended future hardening step, not part of this delivery.

### 6.4 Export/import

- Export (Monitoring/ZA): `.xlsx` or CSV, original column order, ZA columns read-only, LC `TOTAL COLLECTION`; optional `includeDrafts=1` adds a Status column.
- Import (Encoder/Monitoring/ZA): `.xlsx`/`.xlsm`, max 15 MB, up to 5,000 rows. Administrator and IT Administrator strictly excluded (`403`).
- Four-step import review flow:
  1. **File and sheet selection**: Always-visible "Importing into [Module]" banner. Module signature header scoring automatically recommends and selects the matching worksheet. Server hard-blocks wrong-sheet combinations across all modules with `422 wrong_sheet` on preview and commit (avoiding name traps such as `Occupancy Permit_LC2026`). Advisory SHA-256 file reuse warning is returned if the same file was imported previously.
  2. **Column mapping check**: Auto-pairs headers to fields and blocks commit if required columns are unmapped (`422 import_columns_missing`). For non-ZA importers, ZA-only fields (Decision, Remarks, ZA Comment) are withheld from mapping, preview, parsing, and storage.
  3. **Row review tabs**:
     - *Ready to import*: fully valid records that will commit as completed records.
     - *Drafts*: rows missing required or optional fields, imported as drafts with clear plain-language descriptions of what is missing.
     - *Duplicates*: existing document numbers skipped safely.
     - *Problems*: validation/format errors, with one-click download of a styled `.xlsx` file containing only problem rows and error comments.
     - *New barangays approval*: unapproved barangays block dependent rows until explicitly approved, edited, or matched to existing canonical barangays via Levenshtein near-match suggestions.
  4. **Confirm summary**: Clear breakdown of records and barangays before committing.
- **Transactional commit & batch tracking**: The entire import (approved barangays, records with `import_batch_id`, batch record in `import_batches`, and adapted `legacy_qr` records) commits atomically in a single database transaction. Mid-commit failures roll back completely.
- **Batch history and undo**: Batch history lists previous imports with importer, date, sheet, and counts. Batch creator or any ZA can undo a batch (`POST /import/batches/:id/undo`), soft-deleting unedited records while preserving records edited since import.
- **Legacy QR resolver**: `/q/:code` LAN-restricted public route resolves legacy QR codes from sheets and unified system codes, redirecting to `/verify/:module/:id`.

### 6.5 Dashboard and Admin home

- Record dashboard: complete counts per module, monthly LC collection, recent complete records, separate draft counts and links to draft tabs. All-time Granted/Denied and an “LCs awaiting decision” strip are ZA-only.
- Admin home: pending/active/total users, last backup, app version, backup folder, admin scope explanation, audit link. No zoning data.

### 6.6 Settings, backups and audit

- Barangays: added and renamed inline by Encoder, Monitoring or ZA from the LC/ZC form; unique number and case-insensitive name; Admin has no access; create/rename audited; no delete.
- Settings: Administrator, IT Administrator and Zoning Administrator. Contains classifications (Administrator and ZA) and backups (Administrator and IT Administrator); the Barangays section has been removed.
- Classifications: Admin/ZA add/rename/activate/deactivate; no delete. Monitoring, Encoder and IT Administrator can read the list through `/api/lookups` but cannot change it.
- Backups: Admin/IT Admin list/create/download; automatic daily snapshot after 02:00; retention; snapshots use `VACUUM INTO`; backup create/download audited.
- Account audit: `/api/audit`, Admin/IT Admin/ZA read-only; user/system entries only.
- Role seed: schema v5 adds `it_admin` (`IT Administrator`); `seedLookups` re-asserts every role label and sort order on each start, so existing databases pick the role up automatically.
- Record activity: `/:id/activity`, available to record roles; delete/complete/reopen/field changes.

---

## 7. API and UI routes

### Auth and account

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/health` | Public |
| GET | `/api/auth/setup` | Public |
| POST | `/api/auth/register` | Public; first user Admin, later pending with the role chosen at registration |
| POST | `/api/auth/login` | Public |
| POST | `/api/auth/logout` | Public session clear |
| GET | `/api/auth/me` | Authenticated; allowed while password change is required |
| POST | `/api/auth/change-password` | Authenticated; allowed while password change is required |
| GET/POST/PATCH | `/api/users`, `/api/users/:id/approve`, `/api/users/:id`, `/api/users/:id/password` | Admin/IT Admin; role changes by Admin or IT Admin (nobody can change their own role; the last active Administrator is protected) |

### Records — base `/api/{lc|op|zc}`

| Method | Path | Access / purpose |
| --- | --- | --- |
| GET | `/` | Record roles; list with counts, drafts, sorting, paging |
| GET | `/:id` | Record roles; record + warnings + activity + QR (ZA only) |
| POST | `/` | Record roles; creates with derived status |
| PUT | `/:id` | Record roles; full update with required version and ZA guard |
| PATCH | `/:id/merge` | Record roles; field-level merge `{version, changes}` |
| POST | `/:id/complete` | **410 Gone**; completion is automatic |
| POST | `/:id/reopen` | **410 Gone**; complete records are sticky |
| POST | `/:id/heartbeat` | Record roles; presence |
| GET | `/:id/activity` | Record roles; activity timeline |
| GET | `/:id/za-history` | ZA; restricted-field history |
| DELETE | `/:id` | Own draft or ZA; soft delete |
| GET | `/:id/qr` | Record roles; any status, drafts included |
| GET | `/export` | Monitoring/ZA |
| POST | `/import/preview` | Encoder, Monitoring, ZA; wrong sheet check, mapping, row preview, redacted for non-ZA |
| POST | `/import/problem-rows` | Encoder, Monitoring, ZA; downloadable `.xlsx` containing only problem rows |
| POST | `/import/commit` | Encoder, Monitoring, ZA; transactional commit of records, barangays, batch & QR |
| GET | `/import/batches` | Record roles; batch history for the module |
| POST | `/import/batches/:id/undo` | Batch owner or ZA; soft-delete unedited records |
| GET | `/lc/project-types`, `/lc/lookup` | Record roles |

### Other

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/lookups` | Authenticated; barangay list empty for Admin |
| POST/PUT | `/api/barangays`, `/api/barangays/:id` | Record roles; Admin 403 |
| POST/PATCH | `/api/classifications`, `/api/classifications/:id` | Admin/ZA |
| GET | `/api/dashboard` | Record roles; Admin and IT Admin 403 |
| GET | `/api/verify/:module/:id` | Public, LAN-IP restricted |
| GET | `/q/:code` | Public, LAN-IP restricted; unified & legacy QR redirect to `/verify/:module/:id` |
| GET | `/api/admin/overview` | Admin/IT Admin |
| GET/POST | `/api/admin/backups`, `/api/admin/backups/download` | Admin/IT Admin |
| GET | `/api/audit` | Admin/IT Admin/ZA |

### Frontend routes

| Route | Screen |
| --- | --- |
| `/login`, `/register` | Public auth |
| `/change-password` | Authenticated; forced when required |
| `/verify/:module/:id` | Public verification |
| `/` | Dashboard for record roles; Admin home for Admin and IT Admin |
| `/admin` | Admin and IT Admin |
| `/lc`, `/lc/new`, `/lc/:id`, `/lc/:id/edit` | LC registry/form/detail |
| `/op`, `/op/new`, `/op/:id`, `/op/:id/edit` | OP registry/form/detail |
| `/zc`, `/zc/new`, `/zc/:id`, `/zc/:id/edit` | ZC registry/form/detail |
| `/print/:module/:id` | ZA only; drafts print a watermarked DRAFT label |
| `/settings` | Admin, IT Admin and ZA; classifications (Admin/ZA) and backups (Admin/IT), no barangays |
| `/users` | Admin and IT Admin |
| `/audit` | Admin/IT Admin/ZA read-only |

---

## 8. Validation and concurrency rules

| Rule | Draft | Complete |
| --- | --- | --- |
| Minimum identity | Document number **or** owner name | Document number, owner and all module-required fields |
| LC requirements | Relaxed | Date, number, owner, barangay, classification, land area (decision is recorded by ZA afterwards) |
| OP requirements | Relaxed | Number, date issued, owner, linked LC or manual override with LC number |
| ZC requirements | Relaxed | Number, registered owner, total area, barangay, date issued |
| Dates | `YYYY-MM-DD` when present | Same; OR date cannot precede application/issue date |
| Amounts/areas | Number ≥ 0 when present | Same, required where applicable |
| ZC areas | Rows may be partial | Each row needs classification and area; max 40 |
| Duplicate number | Enforced among all live records | Same |
| Status | Derived from required fields | Sticky: complete never reverts; blanking a required field returns `422 required_field_empty` |
| `version` | Required on update/merge | Same |
| Warnings | Bldg. coverage > land area; ZC area sum mismatch | Same; warnings never block save |

- Draft field-level merge compares each `from` with the current server value. A field is applied only if `from` still matches (or already equals `to`). Same-field edits return all conflicts.
- Full `PUT` uses optimistic locking and returns `409 version_conflict`; the client offers reload/keep mine. Autosave, for drafts and complete records alike, uses the field-level `/merge` path.
- Presence is advisory; there are no hard locks.

---

## 9. Verification performed

### Automated

`npm test` — **31/31 passing**:

1. IT Administrator runs accounts and backups but not zoning classifications.
2. Zoning Administrator manages zoning classifications but not backups or accounts.
3. Admin is rejected by every zoning-record and dashboard endpoint (`403` on all methods and paths).
4. Barangays are created, reused, renamed and audited inline.
5. Barangay approval: nothing created until approved, Levenshtein near-match suggestions provided, and unapproved pair rejects rows.
6. Encoder and Monitoring cannot write ZA-only fields (rejected on create, update, merge).
7. Status is derived from required fields and completed records are sticky (`required_field_empty` guard; manual `/complete` and `/reopen` return `410`).
8. Every module derives its own complete status.
9. A completed OP requires a linked LC or a manual LC number.
10. A draft rejects a duplicate number while blank numbers remain allowed.
11. Field-level merge applies independent edits and conflicts on the same field.
12. Field-level merge handles the ZC area breakdown.
13. Updates require a version.
14. Drafts are excluded from collections, dashboard counts, default export and verification.
15. Every saved record gets a QR at creation and the image never changes.
16. A draft has an automatic QR but verifies as **Not valid yet**.
17. An LC completes without a decision and verification waits for ZA.
18. ZA fields are absent for other roles and a full PUT never wipes them.
19. Decision filters, sorting, export columns and dashboard figures are ZA-only.
20. Monitoring export omits the OP and ZC ZA columns.
21. Encoder and Monitoring can import; Encoder cannot export; Monitoring can export; Admin and IT Admin cannot import (`403`).
22. Admin password reset forces a change and is audit-logged.
23. Schema migration upgrades a populated v1 database through v6, keeps rows complete and backs up first.
24. Three-sheet fixture workbook: wrong sheet combinations blocked on every module with `422 wrong_sheet` (including the `Occupancy Permit_LC2026` name trap).
25. Required columns unmapped blocks commit with `422 import_columns_missing`.
26. Non-ZA import strips ZA-only fields from preview, errors, problem rows, and storage; resulting LC verifies as **Not valid yet**.
27. Problem-rows download (`.xlsx`) returns spreadsheet with Problem Reason column and error comments.
28. Same file imported twice triggers SHA-256 reuse warning in preview.
29. Batch undo soft-deletes unedited records, preserves edited records, and audits the undo.
30. QR resolver `/q/:code` redirects legacy code to `/verify/:module/:id`.
31. System failure mid-commit rolls back the whole batch in one transaction.

Tests run against a unique temporary database under `.test-data/system-<pid>-<timestamp>/`, start the real server on a random port, and remove only their own directory. The migration test also covers a populated v1 database.

### Build and live smoke

- `npm run build` succeeds; `dist/` contains the current client.
- The production database was reset to zero accounts, upgraded to v3, and then three accounts were created. Pre-reset and pre-migration snapshots are in `data/backups/`.
- Browser smoke on a scratch instance:
  - Admin home, Users page, role list and account-management dialog render correctly.
  - Encoder dashboard shows complete counts and a separate draft strip.
  - LC registry shows draft chip, missing count, last editor and complete-only collection; draft tab counts remain global.
  - LC draft autosave created a new record, saved an owner edit and then completed successfully; QR and activity timeline appeared.
  - Verify page showed a complete LC as valid and a ZC draft as “Not valid yet.”
  - ZC draft loaded existing area rows; changing total area and area autosaved through the merge endpoint.
  - OP draft loaded legacy-LC/manual mode; OP registry no longer shows dead barangay/classification filters.
  - Inline barangay smoke: a new LC draft autosaved. Typing `77` and tabbing to the name field did **not** create a barangay; after the name was entered and focus left the pair, `Brgy. 77 – Blur Barangay` was created, the Missing count dropped, and the form switched to “Saved as…”. A conflicting name showed “Brgy. 77 is already Blur Barangay. Use that?” and **Use that** restored the canonical name without creating a duplicate. **Manage barangays** renamed it and the form updated immediately; the create and rename audit rows contain old/new values. The Encoder sidebar has no Settings link.

### QR preference and UI polish smoke (2 November 2026)

Run on a scratch database and port, separate from `data/zoning.db`:

- The LC form showed the **QR code generation** control with `When completed` selected; choosing `During drafting` on an unsaved form showed “QR will be available after this draft is saved.” Typing a document number autosaved, changed the URL to the edit route, kept `During drafting`, showed the `Form completion 3/7` bar and the collapsible **Draft QR preview**.
- The preview fetched `/api/lc/:id/qr` on demand, rendered the QR with a `DRAFT` badge and “This QR does not indicate an approved or valid document.”, and offered **Download PNG** and **Print draft label**.
- The draft verification page showed **Not valid yet**, the “still being prepared” message, and no document number, owner, payment or remarks.
- The draft print page rendered the 90 × 55 mm card at the unchanged size with a `DRAFT` badge, `DRAFT — NOT VALID` status and footer, and a diagonal watermark; no “Valid document” wording appeared.
- After completion, the same `/verify/lc/:id` URL showed **Valid document** with the encoded owner, and the print page returned to the normal completed label with the decision and no draft markings.
- Draft detail pages rendered the draft QR panel for `during_draft` and “QR available once completed” for `on_complete`; the preference survived a full page load.
- The OP and ZC forms both rendered the two-option control.
- Keyboard `Enter` on a focused registry row opened the record; rows are focusable and show a visible focus ring.
- No new console errors appeared during these flows.

### Not tested

- No real office Excel workbooks or real barangay/classification data.
- No two-browser conflict-dialog or presence test beyond the API merge cases.
- No password-reset UI flow (API flow is covered).
- No print/label hardware or actual printed output (the draft and completed labels were inspected on screen only).
- No automated reduced-motion or keyboard-only sweep beyond the registry row check; the global `prefers-reduced-motion` rule and focus styles were not visually compared in another browser.
- No 13+ concurrent-user or autosave write-load test.
- No Windows service/Task Scheduler deployment.
- No restore-from-backup drill.
- No cross-browser matrix beyond local Chromium.

---

## 10. Known gaps, risks and deviations

### Operational

1. **Zero barangays** in the production database. This is intentional: the first LC/ZC entry adds the pair inline (or an import creates it). There is no Settings pre-load step.
2. Verification is LAN-IP restricted, not login-protected; IDs can be enumerated by anyone on the office network.
3. ~~Import is row-by-row and partial; there is no import history or undo.~~ **Settled / Resolved:** Import is fully transactional in migration v6, with a 4-step wizard, row-level review (Ready, Drafts, Duplicates, Problems with downloadable `.xlsx`), barangay approval with Levenshtein near-match suggestions, batch tracking in `import_batches`, and batch undo that soft-deletes unedited records while preserving edited ones.
4. OP snapshots are copied on link/save; later LC changes do not auto-propagate to existing OPs.
5. A ZC with zero area rows still produces no sum warning; saving is allowed.
6. Only the QR label is printable; there is no full permit/certificate layout.
7. No attachments/scans; no `.xls` import; no barangay/classification deletion.
8. No backup restore UI or off-machine replication. Restore is manual.
9. No installer/service; startup, firewall, fixed IP and `BASE_URL` are manual IT steps.
10. Imported drafts may contain malformed optional values that passed the draft schema; staff must finish them.

### Security and access

11. **App-level RBAC cannot stop OS-level access.** IT can read `data/zoning.db` and downloaded backups. Restrict folder permissions, keep backups controlled, and treat Admin access as confidentiality-sensitive. This is documented in the README.
12. Admin can reset a ZA password and impersonate them; the reset is audited, forces a password change and locks the real user out, but it is not technically prevented.
13. No login rate limiting/lockout and no explicit CSRF/origin check. SameSite=Lax cookies reduce risk; the app is for a trusted LAN.
14. HTTP-only LAN cookie (`secure: false`) is intentional; do not expose directly to the internet without TLS.
15. Password policy is minimum 8 characters; there is no complexity or reuse policy.
16. SQLite is synchronous on one Node process. Autosave increases small writes; load test before 13+ users and reconsider PostgreSQL if writes queue.

### Migration and testing

17. Migration v6 adds import batch tracking (`import_batches`), batch links (`import_batch_id`), and legacy QR mapping (`legacy_qr`), and leaves the earlier QR-preference column in place. It is tested from a populated v1 database and from fresh databases, but must still be started against a copy of the production database with the server stopped.
18. Automated coverage is API/migration only; no browser automation, no concurrency/load test; an anonymized three-sheet fixture workbook is now included in system test coverage.
19. No Git history; changes are on disk only.
20. The production database is still on v3 with three active accounts and will migrate to v6 on the next start. The pre-reset snapshot in `data/backups/` still contains the original administrator's password hash; restrict access to it or remove it once rollback is no longer needed.

### Deviations from the brief

- SQLite WAL rather than PostgreSQL (brief allowed SQLite for simplest setup).
- Hand-built Tailwind primitives rather than shadcn/ui.
- LAN-IP verification rather than staff login.

---

## 11. Open decisions for the office

1. ~~Should Monitoring keep export rights and record editing, or be read-only?~~ **Settled in part (D1):** Monitoring can create/edit records and import Excel workbooks (ZA-only fields remain withheld/restricted). Export rights remain with Monitoring and ZA.
2. ~~Should completion require ZA approval?~~ **Settled:** completion is automatic when the required fields are valid, with no human gate. This is risk R1 in the v2 plan. LC is partly protected because it still needs a ZA decision before it verifies.
3. Should Encoders edit completed records? Current: yes, with audit.
4. Should the Admin keep backup download, given the OS-access risk? Current: yes, audited.
5. Should `/verify` require a staff login in addition to the LAN restriction?
6. Is full permit/certificate printing, or scanned attachments, needed?
7. Should a “Needs ZA review” draft filter/notification exist? No email exists on the offline system.
8. What is the real peak concurrency and should the deployment move to PostgreSQL before UAT?
9. Who owns the second-drive/off-machine backup and the restore drill?
10. Should the pre-reset snapshot containing the old administrator be kept for rollback, or removed now that the new accounts exist?

---

## 12. Runbook

### First install / upgrade

```bash
npm install
npm run build
npm test
npm start
```

- On startup, pending migrations run automatically and a pre-migration snapshot is written to `BACKUP_DIR`.
- Open `http://<server-address>:8080`.
- On an empty database, create the first administrator.
- Barangays start empty; add them inline on the first LC/ZC that uses each one, or let an import create them.
- Set `BASE_URL` to the fixed LAN address before printing QR labels.

### Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `BASE_URL` | empty | LAN address used in QR codes |
| `PORT` / `HOST` | `8080` / `0.0.0.0` | |
| `DB_PATH` | `./data/zoning.db` | |
| `BACKUP_DIR` | `./data/backups` | Point at a second drive/network folder |
| `BACKUP_RETENTION` | `30` | |
| `SESSION_IDLE_MINUTES` | `30` | Minimum 5 |
| `TRUST_PROXY` | `0` | Only behind a controlled proxy |

### Backup and restore

- Automatic snapshot once per day after 02:00; manual snapshot and download in Settings/Backups for Admin.
- Manual backups do **not** satisfy the automatic daily marker.
- To restore: stop the server, replace `data/zoning.db` with the chosen snapshot, remove `zoning.db-wal` and `zoning.db-shm`, then start again.
- Never copy only `zoning.db` from a running server; include WAL/SHM or use the snapshot/download feature. The migration rehearsal verified that copying the WAL is necessary.

### Tests

```bash
npm test
```

The suite uses its own temporary database and server; it does not touch `data/zoning.db`.

---

## 13. Key file map

| Path | Responsibility |
| --- | --- |
| `server/index.js` | Express setup, security headers, routes, static serving, cleanup, backup scheduler |
| `server/config.js` | Env, paths, port/host, `BASE_URL`, LAN address check |
| `server/db.js` | SQLite connection, pragmas, migrations, seeds, transactions/settings |
| `server/schema.js` | Baseline schema and lookup seeds |
| `server/barangays.js` | Barangay validation, create/reuse/rename, audit, Excel location parsing, preview and approval with near-match suggestions |
| `server/migrations.js` | Versioned migrations (v1-v6), pre-migration backup, table rebuilds |
| `server/snapshot.js` | `VACUUM INTO` snapshot helper |
| `server/auth.js` | Sessions, permissions matrix, guards, password hashing, forced change |
| `server/modules.js` | Module definitions, derived status (sticky complete), list/get, merge, ZA guard and redaction, audit, areas, presence |
| `server/excel.js` | Export/import, wrong-sheet protection, problem-rows workbook, transactional commit, batch history and undo |
| `server/audit.js` | Audit insert and field history |
| `server/backup.js` | Snapshot creation/list/download, scheduler |
| `server/routes/records.js` | Record, QR, activity, heartbeat, export and 4-step import/batch routes |
| `server/routes/accounts.js` | Setup/register/login/logout/me/change-password |
| `server/routes/users.js` | Admin user approval/roles/status/resets |
| `server/routes/admin.js`, `dashboard.js`, `audit.js`, `backups.js` | Admin overview, dashboard, account audit, backups |
| `server/routes/settings.js` | Lookups, record-role barangay writes, Admin classifications |
| `server/routes/verify.js` | LAN-only verification with draft handling and `/q/:code` legacy resolver |
| `shared/schemas.js` | Draft/complete Zod schemas shared by client and server |
| `client/src/lib/live.js` | Autosave (drafts and complete records), field merge, required-field blocking, presence and polling hooks |
| `client/src/components/BarangayPicker.jsx` | Inline Brgy. No./Name type-ahead, conflicts, and Manage barangays modal |
| `client/src/components/ImportDialog.jsx` | 4-step import wizard (sheet choice, column mapping, row review tabs, problem download, barangay approval, confirm, batches and undo) |
| `client/src/components/DraftStatus.jsx` | Autosave indicator, draft banner, missing fields, presence/notice |
| `client/src/components/ConflictDialog.jsx` | Keep theirs / keep mine conflict handling |
| `client/src/App.jsx` | Router, auth/admin/audit guards, forced password redirect |
| `client/src/components/Shell.jsx` | Role-aware sidebar and account menu |
| `client/src/pages/AdminHome.jsx`, `Users.jsx`, `AuditLog.jsx`, `ChangePassword.jsx` | Admin/system screens |
| `client/src/pages/RecordList.jsx`, `RecordDetail.jsx` | Draft-aware registries and detail/activity |
| `client/src/pages/LCForm.jsx`, `OPForm.jsx`, `ZCForm.jsx` | Autosave everywhere, automatic status, inline barangay picker on LC/ZC |
| `client/src/pages/Verify.jsx`, `PrintLabel.jsx` | Verification and complete/draft-safe label |
| `client/src/components/QrPanel.jsx` | Live ZA QR panel with status badge, PNG/copy and draft or complete label link |
| `client/src/lib/qr.js` | Shared QR PNG download helper (draft files are named separately) |
| `tests/system.test.js` | API, RBAC, derived status, QR, merge, migration tests |
| `README.md` | Operator setup, roles, drafts, backups, caveats, tests |

---

## 14. Summary for planning

The change plan and the remaining build-brief item are implemented end to end: Admin confinement, the Monitoring role, user-admin auditing, forced password changes, versioned migrations, shared drafts with autosave, field-level merge, presence/polling, automatic derived status with sticky complete, automatic QR assignment with ZA-only viewing/printing, activity timeline, draft-aware verify/totals/export and import-as-draft, plus inline barangay entry with audited create/rename and import auto-creation.

Highest-value next work is operational confidence, not new features:

1. run a real-data UAT/import rehearsal with the office's actual LC/ZC sheets and barangay names;
2. rehearse the v4 migration and restore on a production copy with the server stopped;
3. exercise two-browser merge/conflict and presence behavior;
4. load-test autosave with the expected 13+ users;
5. decide the open product/security questions (verify auth, Admin backup download, Monitoring scope, completion approval).

The most important code risks now are the single-process SQLite write load, the lack of browser automation/load tests, and the fact that OS-level access still bypasses every application role.

---

## 15. Import Heads-Up & Real Workbook Tuning (Prompts 1–4)

- **Prompt 1**: Real workbook inspection across all 3 sheets of `LC & ZC Monitoring 2026.xlsx`.
- **Prompt 2**: Non-blocking heads-up table for blank optional details, per-row blank pills, and blank-rows download.
- **Prompt 3**: Optional per-row and bulk fill-ins for allow-listed fields with server-side validation and audit timeline integration.
- **Prompt 4**: Real workbook tuning:
  - Header normalization and alias recognition for all real sheet headers (including OP certificate number and special conditions).
  - Generic header fallbacks for untitled / blank header columns (`Column 1` -> date/doc_no, `Column 5` -> zoning classification).
  - Fingerprint tuned with score table proving clear margins for all sheets (+25 LC, +31 OP, +34 ZC) and confirming OP is never pulled to LC.
  - Document number pattern checks per module (non-blocking warnings).
  - Date parsing with year range warnings (<2000 or >2030) and multi-format support.
  - Area and numeric parsing for units (`sqm`, `sq. m.`, `₱`) with strict problem-row flagging for ambiguous text.
  - Classification aliases (`GRZ` -> `Res-GRZ`, `Agri` -> `Agri-PDASZ`, `GCZ` -> `Comm-GCZ`) and single-number area breakdown handling.
  - Cross-module protection verified on all 6 combinations via UI fingerprint block and HTTP 422 direct commit rejection.
  - Anonymised fixture workbook and test suite at 41 passing tests. All changes unstaged for user review.

---

## 16. Django Prototype Merge (November 2026)

`Zoning proto/` remains untouched and is opened read-only. Its Django runtime was not portable, so its behaviour was reimplemented in this stack and its records were merged directly into SQLite.

### 16.1 Features ported

- **Receipt rows** (`payments` table): several ORs per record, reconciled on every save. The legacy `or_no`/`or_date`/`amount_paid` columns are derived as joined ORs, earliest OR date and summed amount, so `server/excel.js`, reports and printed forms keep reading them. Zoning certificates have no OR-date column, matching the source schema.
- **Certificate printing** (`server/printing.js`, `pdfkit`): per-module field layouts in millimetres, fit/wrap, ₱ via the bundled DejaVu Sans, optional form scan for preview only, calibration sheet, per-printer offsets, layout snapshots and a print log. The template is office-wide: only the ZA can open **Printing**, move fields, upload a form image or change offsets (`canTunePrintLayout` is ZA-only; the layout API rejects other roles), and every role prints the same saved layout. First print is open to record roles; reprints require the ZA and a reason.
- **Token QR** (`server/qr.js`, v8 `qr_tokens`): opaque tokens behind `/v/<token>`, stable per record, public but rate-limited and `noindex`. The ZA can revoke with a reason or reissue; old codes report `revoked` or `superseded`. Legacy id links still work LAN-only.
- **Reports** (`server/reports.js`): monthly/yearly collection, barangay and classification breakdowns, decisions, project types, inspection coverage, pending OP, undated and other-year records, reconciliation, and workbook-order XLSX exports.
- **Review queue** (`server/review.js`, v8 `record_issues`): imported exceptions grouped by category with suggested fixes; ZA accept applies a coerced value and writes audit; dismiss requires a reason.
- **Search, numbering and timeline**: global search with legacy-format aliases, next-number hints, QR scan/paste, and property history by barangay + lot.
- **Prototype import** (`server/protoImport.js`, `npm run import:proto`): idempotent by `(module, doc_no_norm)`, direct SQL, conflicts reported rather than merged, writes `data/proto-import-report.json`, and records an import batch.

### 16.2 Merge result

- Migrated `data/zoning.db` from v5 to v8 automatically, with a pre-migration backup.
- Imported 361 LC, 269 ZC, 42 OP, 654 receipt rows, 631 QR tokens, 209 review items and 83 barangays; collection ₱2,066,196.86 matches the prototype exactly.
- Two LC and one OP record already in the target database were kept; no conflicts were reported. A pre-import copy is at `.test-import/zoning-before-import.db`.
- A second import run skipped all 672 records and did not duplicate payments, tokens or review items.

### 16.3 Verification

- `npm test`: 52 passing (36 existing + 16 feature assertions in 4 new cases).
- `npm run build`: succeeds; the client bundle is 527 kB (warning only).
- HTTP smoke test against a copy of the merged database: health, login, public token verification (`valid`, `not_found`), reports, printing preview, PDF (`%PDF-`), QR PNG, review list, search, timeline, next number, bulk QR ZIP and workbook export all returned 200 with the expected content types.

### 16.4 Known limits

- Paper alignment needs one calibration pass per printer before the first official print.
- Prototype dates such as `3036-03-30` were imported verbatim; they appear under "other years" in reports and should be corrected through the review queue or the record.
- 209 prototype exceptions are open review items and need ZA decisions.
- Certificate layouts ship with sensible defaults; each form still needs a visual check against the real paper stock.

