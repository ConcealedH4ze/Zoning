# OCPDC Zoning — Current State

**Report date:** 22 November 2026  
**Purpose:** Implementation handover and planning context. This describes what is built and what remains; it is not a change request.  
**Project root:** `/home/tyler/Desktop/Zoning`  
**Primary reference:** `README.md` (operator instructions).  
**Change implemented:** RBAC tightening and draft workflow, inline barangay entry, the Django prototype merge, and the follow-up phases (encoder reprints, verified/mirrored backups with restore, startup preflight and `/api/health`, login lockout/origin guard/password history/sessions, Playwright coverage and print geometry, ZA inbox and bulk review, consistency checks with OP repair, audit hash chain, template versions/presets/full-page certificates, attachments and Excel exports, verification controls and QR scan counts, and barangay merge/classification usage).

---

## 1. At a glance

| Item | Current state |
| --- | --- |
| Application | Offline web app for **OCPDC Zoning**, City of Laoag zoning records |
| Modules | Locational Clearance (LC) 2026, Occupancy Permit (OP), Zoning Certificate (ZC), business Monitoring (with follow-up/overdue tracking, optional LC/ZC/OP source link, conditions checklist, dashboard work counts, monitoring reports, and global search/property timeline inclusion) |
| Stack | React 18 + Vite 5 + Tailwind 3; Node + Express 4; SQLite WAL via Node's built-in `node:sqlite` |
| Runtime | Node.js **24 or newer**; tested on Node 26.13.0 |
| Build | `npm run build` succeeds; current assets are in `dist/` |
| Tests | **107 passing** `node:test` cases plus **6 Playwright** browser flows, covering API/RBAC, all record route methods, OP manual override, automatic status and sticky complete, merge, inline barangays, ZA-only redaction, automatic QR and token QR access, the Decision/verify rules, import/export rules, wrong-sheet protection, problem and blank-rows downloads, optional per-row/bulk fill-in with tampering protection, password reset, migration, repeatable ZC tax-declaration classifications, the prototype features (receipt rows, token revocation/replacement, certificate PDFs, reports, review queue), bulk-accept transactions, consistency checks, template version restore, attachments, QR scan counts and the verification switch, classification usage, barangay merge, Excel exports, full-page certificate mode, full LC/ZC certificate documents with effective-dated signatories and the ZA override, and audit tamper detection |
| Migrations | Automatic, versioned (`schema_version`, currently **v30**), with a pre-migration snapshot |
| Roles | Administrator, Encoder, Monitoring, Zoning Administrator |
| Admin record access | **None**, enforced on the server across all LC/OP/ZC routes, QR, export, import and dashboard |
| Drafts | New records start as shared drafts; autosave, missing-field reporting, automatic completion (sticky), activity timeline |
| External services | None. No cloud, CDN, external fonts/icons/scripts |
| Git | **No `.git` repository** in the project root |
| Production database | The application schema is **v14**. `data/zoning.db` was last reported on **v8** and was not opened by this pass; it upgrades to v14 on the next start after a pre-migration snapshot. The Django prototype was merged into it from `Zoning proto/db.sqlite3` (read-only): **361 LC, 269 ZC, 42 OP, 654 receipt rows, 631 QR tokens, 209 review items, 83 barangays**, collection ₱2,066,196.86. Four accounts remain (`IT_admin`, `Encoder`, `zoning`, `monitoring`). A backup of the pre-import database and a JSON import report are under `.test-import/` and `data/proto-import-report.json` |
| Default URL | `http://localhost:8080` (`0.0.0.0:8080`) |
| Running process | The app is served from the current build on port 8080. After a host restart, start it with `npm start`; no pre-change server process remains |
| Config | No `.env` currently; defaults from `server/config.js` are in use |

The system is a working implementation, not a mockup. It has not been through office UAT, Windows service installation, a real restore drill or a 13+ concurrent-user load test.

---

## 2. What changed in this delivery

### 2.1 Admin confinement

- `permissionsFor()` now exposes `canViewRecords`, `canEditRecords`, `canCompleteRecords`, `canEditZaFields`, `canViewZaHistory`, `canViewAdminAudit`, `canManageUsers`, `canAssignRoles`, `canManageClassifications`, `canManageBackups`, `canAccessSettings`, `canExport` and `canImport`. (`canReopen` was removed with the reopen action.) The former IT Administrator duties — accounts, role changes, backups and the audit log — now belong to the Zoning Administrator; the `it_admin` role was removed in schema v15.
- `requireRecordAccess` guards every `/api/{lc,op,zc}` route and the barangay write routes. Admin receives `403 admin_no_record_access`.
- `GET /api/lookups` returns an empty barangay list to Admin; classifications remain available.
- Client route guards send a system-only Admin to `/admin`; `/lc`, `/op`, `/zc`, `/print/*` are unavailable to it. Settings is available to Admin and ZA and contains no barangays.
- Admin home shows pending/active accounts, last backup, app version and backup folder — no record counts or collections.
- User administration, role/status changes, password resets, backup creation and backup downloads are written to `audit_log`.
- Operators can read the account audit at `/audit` (Admin and ZA, read-only).
- Admin password resets force a temporary password and `must_change_password`; the user must choose a new password at next sign-in.
- Self-service password change is available to all users.
- Admin cannot change their own role/status. The last active account that can manage users (Administrator or ZA) cannot be removed.
- New users choose their own role at registration from Encoder, Monitoring or ZA; the empty-database setup offers ZA (default) or Administrator. Registration validation rejects `admin` and the retired `it_admin`.
- Approval activates the account with the requested role. The approve endpoint takes no role, so an approver can never grant one; an Administrator or Zoning Administrator can change roles afterwards (`canAssignRoles`).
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
- A valid code shows the form it is attached to. `/api/verify/t/:token` returns `form: { title, fields }`, built from the office-wide print layout for that module, with the document number as the page headline and the remaining entries (date, owner, location, lot, area, classification, project type, conditions, LC decision) listed in print order. Empty entries are omitted, and `recordValues(..., null)` keeps ZA-only remarks and the ZA comment off the public response. The page ends with the checked time and the token reference. The legacy id-based link returns the same `form`.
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
| 5 | `it_admin` role (`IT Administrator`) and role sort order (role removed again in v15) |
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
| `zc_tax_declaration_classifications` | Repeatable ZC tax-declaration classification rows: zc FK, name, sort order |
| `official_terms` | Effective-dated signatory terms: office, name, position, effective dates, acting/OIC mode, status, signature asset |
| `import_batches` | Batch ID, module, file name, file hash, sheet name, user ID, status, counts, undo metadata |
| `legacy_qr` | Module, record ID, legacy value, source, batch ID, created timestamp |
| `audit_log` | Record/user/system actions, field, old/new value, user, timestamp |
| `settings` | Backup markers and internal key/value state |

Existing records become `complete` during migration. A pre-migration snapshot is taken first. The production database was last reported on v8, with pre-migration snapshots in `data/backups/`. Earlier steps: v4 adds the now-ignored `qr_generation_mode`; v5 adds `it_admin`; v6 adds import batches, batch links and legacy QR mapping; v7 adds the salvage pipeline, `import_source`, `legacy_issued` and legacy QR keys; v8 adds receipt rows, QR tokens, certificate printing, reports and the review queue; v9 adds immutable asset storage; v10 adds the LC decision date; v11–v12 add LC and permit/certificate approval locks; v13 adds password history and the audit hash chain; v14 adds template layout versions, printer calibration, record attachments, QR scans and session IP/device fields; v15 removes the `it_admin` role and moves any account holding it to `za`; v16 makes barangay numbers optional and shareable; v17 adds the LC `oct_tct_td_no` and `total_building_area` columns and appends their print-layout fields to the saved LC template; v18 adds the `monitoring_records` table and rebuilds `qr_tokens` so monitoring records can carry a QR code, preserving every existing token; v19 adds the `zc_tax_declaration_classifications` table and backfills it from each certificate's existing single classification; v20 adds the ZC `project_type`, `lc_no` and `lc_approval_date` certificate fields, the `official_terms` signatory table, `classifications.citation`, and `print_logs.signatories_json`, and seeds the two reference officers as draft terms. The v1→v20 path is exercised by the test suite; starting v15 against the production file is still a deploy step. Status is never recomputed by a migration: old records re-evaluate on their next save.

---

## 5. Roles and permissions (server-enforced)

| Capability | Encoder | Monitoring | ZA | Admin | IT Admin |
| --- | :-: | :-: | :-: | :-: | :-: |
| View records and drafts | Yes | **Approved only** (Monitoring Registry) | Yes | **No** | **No** |
| Create/edit records (status is derived automatically) | Yes | **No** (read-only) | Yes | **No** | **No** |
| Delete own draft | Yes | No | Yes | No | No |
| Delete any record (soft) | No | No | Yes | No | No |
| View/edit LC Decision, LC/ZC Remarks, OP ZA Comment | No (hidden) | No (hidden) | Yes | No | No |
| QR view, QR image, print label (assignment is automatic) | Yes | No (`403 read_only`) | Yes | No (`403`) | No (`403`) |
| Decision filter, Decision column, Awaiting decision tab | No | No | Yes | No | No |
| Granted/Denied and awaiting-decision dashboard figures | No | No | Yes | No | No |
| View ZA field history | No | No | Yes | No | No |
| Export `.xlsx`/CSV | Yes (LC/OP/ZC) | **Approved registry only** (no LC/OP/ZC workbooks, no report export) | Yes | No | No |
| Import `.xlsx` | Yes | No (`403 read_only`) | Yes | No (`403`) | No (`403`) |
| Undo import batch | Own batch only | No (`403 read_only`) | Any batch | No (`403`) | No (`403`) |
| Record dashboard | Yes | **Registry dashboard only** | Yes | **No** (Admin home instead) | **No** (Admin home instead) |
| Add/edit barangays (inline on LC/ZC) | Yes | No (`403 read_only`) | Yes | **No** | **No** |
| Read approved LC/OP/ZC records, search, filter and export them (`/api/registry`) | Yes (also drafts, from the registries) | Yes (approved only) | Yes | No | No |
| Enter/edit Monitoring inspections | Yes | No (`403 read_only`) | Yes | No | No |
| Classifications (Settings) | No | No | Yes | Yes | **No** |
| Approve/disable accounts, resets | No | No | No | Yes | Yes |
| Change roles | No | No | No | Yes | **No** |
| Backups create/list/download | No | No | No | Yes | Yes |
| Account/system audit | No | No | Read-only | Read-only | Read-only |

Monitoring is strictly read-only. A global guard inside `requireAuth` refuses every non-GET/HEAD/OPTIONS request from a Monitoring account with `403 read_only` (only sign-out and password change are allowed) and audits the refusal. Monitoring sees approved LC/OP/ZC records (`approved_at` set, and never a `Denied` LC) through the dedicated **Monitoring Registry** at `/api/registry`, which exposes an allowlisted field set per module. The full registries, drafts, forms, QR, printing, per-record workbooks, global search, property timeline and barangay editing answer `403 read_only`. Inspections are entered by the Encoder or ZA, who picks the Monitoring inspector; Monitoring reads and exports them and its dashboard/reports are built from the approved registry summary (no payment or collection figures).

`assertZaFields()` independently rejects non-ZA writes to LC Decision, LC/ZC Remarks and OP ZA Comment on create, update and merge; the same fields are removed from every non-ZA response. Every change is audited. Admin is deliberately excluded even though Admin can reset passwords and manage accounts; the audit trail and forced password change make impersonation visible and awkward, but OS-level access remains a separate risk.

---

## 6. Functional inventory

### 6.1 Records

- LC 2026, OP and ZC registries with search, date range and classification/barangay filters, sorting and 10/25/50/100 pagination. The LC Decision filter/column and the **Awaiting decision** tab exist only for ZA.
- OP list no longer shows dead barangay/classification filters.
- Draft rows show “Untitled draft” when no number, a Missing-N chip and last editor.
- Collection totals are shown per registry (LC, OP and ZC) and on the dashboard, counting complete records only.
- Duplicate numbers: case-insensitive, trimmed/collapsed whitespace, per module; a draft with a duplicate number is rejected; two drafts with blank numbers are allowed.
- Soft delete: own draft by creator, any record by ZA; audit entry; no restore UI.

### 6.2 Forms

- LC: applicant/date, property (inline barangay name, optional number, lot no., OCT/TCT/TD no., land area, building coverage, total building area), decision, payment, ZA remarks, inspection remarks. The title and total building area belong to the clearance itself; the OP keeps quoting the LC instead of storing its own copy.
- OP: permit, linked LC or manual legacy LC, payment, ZA comment. No property location, so no barangay picker.
- ZC: certificate, property (same inline barangay picker, repeatable tax-declaration classifications with **Add classification**), certificate details (project description, LC no. and LC date used by the Zoning Clearance certification), area-per-classification rows, payment, ZA remarks.
- Monitoring: business name and owner, inspection date, inspector (an active Monitoring account, chosen by the Encoder or ZA), property location and lot number, OCT/TCT/TD number, **Compliant / Non-compliant** decision, remarks. Decision and Remarks are ordinary fields here, not ZA-only; ZA approval still locks the record for editing. Inspections are entered by the Encoder or ZA; the Monitoring role reads, filters, exports and reports on them and never edits them, and linking an LC/ZC/OP prefills the owner, location, lot no., title number and LC conditions.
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
- Import (Encoder/Monitoring/ZA): `.xlsx`/`.xlsm`, max 15 MB, up to 5,000 rows. The Administrator role is strictly excluded (`403`).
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

- Record dashboard: complete counts per module, monthly LC collection, recent complete records, separate draft counts and links to draft tabs. All-time Granted/Denied, an “LCs awaiting decision” strip and the open consistency-note count (same number as the ZA inbox badge) are ZA-only.
- Admin home: pending/active/total users, last backup, app version, backup folder, admin scope explanation, audit link. No zoning data.

### 6.6 Settings, backups and audit

- Barangays: added and renamed inline by Encoder, Monitoring or ZA from the LC/ZC form; unique number and case-insensitive name; Admin has no access; create/rename audited; no delete.
- Settings: Administrator and Zoning Administrator. Both see classifications and backups; the Barangays section has been removed.
- Classifications: Admin/ZA add/rename/activate/deactivate and set the Evaluation citation (prints under Evaluation of Facts on the LC and blocks the full certificate while empty); no delete. Monitoring and Encoder can read the list through `/api/lookups` but cannot change it.
- Backups: Admin/IT Admin list/create/download; automatic daily snapshot after 02:00; retention; snapshots use `VACUUM INTO`, are reopened read-only and verified with `PRAGMA integrity_check`, optionally copied to `BACKUP_MIRROR_DIR`, and flagged when stale or failed; restore is scripted in `npm run restore`; backup create/download audited.
- Audit: account actions are hash-chained (`prev_hash`/`entry_hash`, migration 13); the audit page shows chain verification and, for Admin/IT Admin, active sessions with a revoke action.
- Account audit: `/api/audit`, Admin/IT Admin/ZA read-only; user/system entries only.
- Role seed: `seedLookups` re-asserts every role label and sort order on each start. The roles are Admin, ZA, Encoder and Monitoring; schema v15 removed `it_admin`.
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
| GET | `/export` | Encoder and ZA per module; Monitoring `403 read_only` |
| POST | `/import/preview` | Encoder, Monitoring, ZA; wrong sheet check, mapping, row preview, redacted for non-ZA |
| POST | `/import/problem-rows` | Encoder, Monitoring, ZA; downloadable `.xlsx` containing only problem rows |
| POST | `/import/commit` | Encoder, Monitoring, ZA; transactional commit of records, barangays, batch & QR |
| GET | `/import/batches` | Record roles; batch history for the module |
| POST | `/import/batches/:id/undo` | Batch owner or ZA; soft-delete unedited records |
| GET | `/lc/project-types`, `/lc/lookup` | Record roles |

For a Monitoring account every LC/OP/ZC path above answers `403 read_only`; approved records are read from `/api/registry`. The same applies to drafts, forms, QR, printing, per-record workbooks, `/api/search`, `/api/timeline` and barangay writes.

### Monitoring Registry — base `/api/registry`

| Method | Path | Access / purpose |
| --- | --- | --- |
| GET | `/summary` | Monitoring/ZA; approved-record counts for the dashboard and Reports |
| GET | `/:module` | Monitoring/ZA; approved LC/OP/ZC list with search, filters, sorting and paging |
| GET | `/:module/:id` | Monitoring/ZA; allowlisted detail for one approved record (`404` when not approved) |
| GET | `/:module/export?format=xlsx\|csv` | Monitoring/ZA; approved records only, audited |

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
| `/` | Dashboard for record roles; approved-registry dashboard for Monitoring; Admin home for Admin and IT Admin |
| `/admin` | Admin and IT Admin |
| `/lc`, `/lc/new`, `/lc/:id`, `/lc/:id/edit` | LC registry/form/detail |
| `/op`, `/op/new`, `/op/:id`, `/op/:id/edit` | OP registry/form/detail |
| `/zc`, `/zc/new`, `/zc/:id`, `/zc/:id/edit` | ZC registry/form/detail |
| `/registry`, `/registry/:module/:id` | Monitoring and ZA; approved LC/OP/ZC records, read-only |
| `/print/:module/:id` | Record workspace only (not Monitoring); drafts print a watermarked DRAFT label |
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

1. Zoning Administrator runs accounts, backups and zoning classifications alongside records.
2. The `it_admin` role is gone from `/api/lookups`, and ZA can reach accounts, backups, the audit log and the QR verification setting.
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
23. Schema migration upgrades a populated v1 database through v14, keeps rows complete and backs up first.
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
- Restore is scripted (`npm run restore`) and has a written drill checklist, but it has not yet been drilled on the office's own hardware.
- No cross-browser matrix beyond local Chromium.

---

## 10. Known gaps, risks and deviations

### Operational

1. **Zero barangays** in the production database. This is intentional: the first LC/ZC entry adds the pair inline (or an import creates it). There is no Settings pre-load step.
2. Token verification is public by default (rate-limited, `noindex`, no payments or internal remarks). **Settings → QR verification** can restrict it to the office network; legacy ID links remain LAN-only. Public links are not login-protected.
3. ~~Import is row-by-row and partial; there is no import history or undo.~~ **Settled / Resolved:** Import is fully transactional in migration v6, with a 4-step wizard, row-level review (Ready, Drafts, Duplicates, Problems with downloadable `.xlsx`), barangay approval with Levenshtein near-match suggestions, batch tracking in `import_batches`, and batch undo that soft-deletes unedited records while preserving edited ones.
4. OP snapshots are copied on link/save; later LC changes do not auto-propagate to existing OPs.
5. A ZC with zero or contradictory areas stays savable as a draft, but it cannot complete or print until the total, target and area rows agree (the same rule is in the consistency checks for rows saved before the guard). An LC with a zero land area follows the same path.
6. Certificates print onto the pre-printed form or, with the blank-paper option, as a full page with heading, labels and signature lines. OP printing still uses its record form; there is no separate OP certificate layout.
7. Attachments (PDF/JPEG/PNG up to 15 MB) are supported and audited. No `.xls` import; classifications and barangays are archived/merged rather than deleted. Barangay merge is preview-then-confirm and rewrites LC/ZC references.
8. No backup restore UI. Backups are verified, can be mirrored off-machine with `BACKUP_MIRROR_DIR`, and restore is the `npm run restore` command.
9. No installer/service; startup, firewall, fixed IP and `BASE_URL` are manual IT steps.
10. Imported drafts may contain malformed optional values that passed the draft schema; staff must finish them.

### Security and access

11. **App-level RBAC cannot stop OS-level access.** IT can read `data/zoning.db` and downloaded backups. Restrict folder permissions, keep backups controlled, and treat Admin access as confidentiality-sensitive. This is documented in the README.
12. Admin can reset a ZA password and impersonate them; the reset is audited, forces a password change and locks the real user out, but it is not technically prevented.
13. Login lockout (five failures, ten minutes), a same-origin check on mutations and a 12-character password policy with history are enforced. There is no separate CSRF token; `SameSite=Lax` cookies plus the origin check cover the LAN deployment.
14. HTTP-only LAN cookie (`secure: false`) is intentional; do not expose directly to the internet without TLS.
15. Password policy is minimum 12 characters, rejects the username and name parts, a short list of obvious passwords and the last three passwords, and locks an account for 10 minutes after five failed sign-ins. Sessions can be listed and revoked from the audit page.
16. SQLite is synchronous on one Node process. Autosave increases small writes; load test before 13+ users and reconsider PostgreSQL if writes queue.

### Migration and testing

17. Migrations v9–v14 were exercised from a populated v1 database and fresh databases; v14 adds template versions, calibration, attachments, scans and session devices. They must still be started against a copy of the production database with the server stopped before the real upgrade.
18. Coverage includes API/migration tests, print-geometry unit tests and a 6-flow Playwright suite. `scripts/loadtest.js` is a smoke probe (300 requests, 15 concurrent measured p50 ≈ 20 ms / p95 ≈ 36 ms on the dev PC against `/api/lookups`); it is not a capacity certification.
19. No Git history; changes are on disk only.
20. The production database was last reported on v8 and will migrate to v14 on the next start. The pre-reset snapshot in `data/backups/` still contains the original administrator's password hash; restrict access to it or remove it once rollback is no longer needed.

### Deviations from the brief

- SQLite WAL rather than PostgreSQL (brief allowed SQLite for simplest setup).
- Hand-built Tailwind primitives rather than shadcn/ui.
- LAN-IP verification rather than staff login.

---

## 11. Open decisions for the office

1. ~~Should Monitoring keep export rights and record editing, or be read-only?~~ **Settled (D1):** Monitoring is strictly read-only. It sees only ZA-approved LC/OP/ZC records through the Monitoring Registry, may search/filter and export that approved set, and runs registry-only dashboard and reports without payment or collection figures. Inspections are entered by the Encoder or ZA, who picks the Monitoring inspector; Monitoring reads and exports them. No backfill and no schema change were required.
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
| `server/migrations.js` | Versioned migrations (v1–v14), pre-migration backup, table rebuilds |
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
- **Certificate printing** (`server/printing.js`, `pdfkit`): per-module field layouts in millimetres, fit/wrap, ₱ via the bundled DejaVu Sans, optional form scan for preview only, calibration sheet, per-printer offsets, layout snapshots and a print log. The template is office-wide: only the ZA can open **Printing**, move fields, upload a form image or change offsets (`canTunePrintLayout` is ZA-only; the layout API rejects other roles), and every role prints the same saved layout. Every record role can print and reprint; every print is logged.
- **Token QR** (`server/qr.js`, v8 `qr_tokens`): opaque tokens behind `/v/<token>`, stable per record, public but rate-limited and `noindex`. The ZA can revoke with a reason or reissue; old codes report `revoked` or `superseded`. Legacy id links still work LAN-only.
- **Reports** (`server/reports.js`): monthly/yearly collection, barangay and classification breakdowns, the reclassification log, decisions, project types, inspection coverage, pending OP, undated and other-year records, reconciliation, and workbook-order XLSX exports.
- **Reclassification log** (`reclassificationLog` in `server/reports.js`): no new table. A place is the lot number inside its barangay, and each LC (`classification_id`) and ZC (`existing_classification_id`) is a dated statement about that place, so sorting them by date and comparing each with the previous one yields every change with its earlier and newer record. Scoped to the selected year by the newer record; `allCount` keeps changes from other years visible. `byBarangay` groups that year's changes (built from the full set, not the capped `rows`) so the Reports page can chart reclassified places per barangay.
- **Review queue** (`server/review.js`, v8 `record_issues`): imported exceptions grouped by category with suggested fixes; ZA accept applies a coerced value and writes audit; dismiss requires a reason.
- **Search, numbering and timeline**: global search with legacy-format aliases, next-number hints, QR scan/paste, and property history by barangay + lot.
- **Prototype import** (`server/protoImport.js`, `npm run import:proto`): idempotent by `(module, doc_no_norm)`, direct SQL, conflicts reported rather than merged, writes `data/proto-import-report.json`, and records an import batch.

### 16.2 Merge result

- Migrated `data/zoning.db` from v5 to v8 automatically, with a pre-migration backup.
- Imported 361 LC, 269 ZC, 42 OP, 654 receipt rows, 631 QR tokens, 209 review items and 83 barangays; collection ₱2,066,196.86 matches the prototype exactly.
- Two LC and one OP record already in the target database were kept; no conflicts were reported. A pre-import copy is at `.test-import/zoning-before-import.db`.
- A second import run skipped all 672 records and did not duplicate payments, tokens or review items.

### 16.3 Verification

- `npm test`: 80 passing across 8 files; `npx playwright test`: 6 passing.
- `npm run build`: succeeds; the client bundle is 527 kB (warning only).
- HTTP smoke test against a copy of the merged database: health, login, public token verification (`valid`, `not_found`), reports, printing preview, PDF (`%PDF-`), QR PNG, review list, search, timeline, next number, bulk QR ZIP and workbook export all returned 200 with the expected content types.

### 16.4 Known limits

- Paper alignment needs one calibration pass per printer before the first official print.
- Prototype dates such as `3036-03-30` were imported verbatim; they appear under "other years" in reports and should be corrected through the review queue or the record.
- 209 prototype exceptions are open review items and need ZA decisions.
- Certificate layouts ship with sensible defaults; each form still needs a visual check against the real paper stock.

