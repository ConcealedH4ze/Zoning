# LGU Laoag — Zoning Encoding System

Offline web system for encoding **Locational Clearances (LC)**, **Occupancy Permits (OP)** and **Zoning Certificates (ZC)**, with shared drafts and autosave, QR verification, role-based locking of Zoning Administrator fields, and Excel import/export.

Built for a single office PC or small server on the LGU Laoag local network. No cloud services, no external CDNs; fonts, icons and scripts are all served from this machine.

---

## 1. What is included

| Area | Details |
| --- | --- |
| Records | LC 2026, OP and ZC registries with search, date/classification/decision/barangay filters, sorting and pagination |
| Drafts | New records start as shared drafts, autosave after typing stops, show missing fields and last editor, and can be finished by any records user |
| Forms | Single-column grouped forms, autofocus, Tab/Enter flow, field-level merge, presence banner, sticky save bar, 44px touch targets |
| Roles | **Administrator**, **Encoder**, **Monitoring**, **Zoning Administrator (ZA)**. ZA role is assigned by the Admin; several users can hold it |
| ZA fields | LC Remarks, ZC Remarks and OP ZA Comment are **enforced on the server**. Encoders, Monitoring and Admins receive read-only text and cannot write these fields even through the API. Every change is audited with old value, new value, user and timestamp |
| Accounts | Registration with Admin approval, approve/disable/reset password, forced password change after a reset, self-service password change, idle session timeout |
| Document numbers | Free-form, unique per module, case-insensitive with trimmed spaces, with a link to the conflicting record and a last-used hint |
| Concurrency | Required version numbers plus field-level merge; two people editing different fields both succeed, while the same field prompts a keep-mine/keep-theirs conflict |
| QR | Generated when a record is complete, or during drafting if that preference is chosen; verification URL plus plain-text fallback; PNG download, copy, printable 90 × 55 mm label |
| Verification | LAN-only page showing document no., owner, date and status. No payment or internal remarks |
| Collections | Read-only total collection footer on filtered LC tables, and a summary line in exports |
| Excel | Export `.xlsx`/CSV in the original column order; import `.xlsx` with sheet choice, column mapping preview and duplicate check |
| Dashboard | Counts per module, collection this month, Granted vs Denied |
| Backups | Automatic daily snapshot (after 02:00) plus manual download for Admin. Retention is configurable |
| Audit | Record activity timeline and per-field audit entries, plus user-administration and backup audit; soft delete only |

---

## 2. Requirements

- **Node.js 24 LTS or newer** on the office PC/server. The database uses Node’s built-in SQLite (`node:sqlite`), so there is no native module to compile.
- Windows 10/11, or a small Linux server.
- A fixed IP address or local hostname for the server (set by LGU IT).
- A second drive or network folder for backups.
- A modern browser (Chrome, Edge or Firefox) on each workstation.

---

## 3. Install

```bash
npm install
npm run build
```

Copy the environment template and adjust it:

```bash
cp .env.example .env
```

| Setting | Meaning |
| --- | --- |
| `BASE_URL` | Address staff use to reach the server, e.g. `http://zoning-laoag.local` or `http://192.168.1.50:8080`. **This is what QR codes contain.** Leave blank only while testing; otherwise QR codes will point at `localhost` |
| `PORT` / `HOST` | Default `8080` / `0.0.0.0` (reachable on the LAN) |
| `DB_PATH` | SQLite file. Default `./data/zoning.db` |
| `BACKUP_DIR` | Folder for automatic daily backups. **Point this at a second drive**, e.g. `D:\ZoningBackups` |
| `BACKUP_RETENTION` | Number of backup files to keep (default 30) |
| `SESSION_IDLE_MINUTES` | Idle timeout for shared PCs (default 30, minimum 5) |
| `TRUST_PROXY` | Leave `0` unless the app sits behind a reverse proxy you control |

Start the system:

```bash
npm start
```

Open `http://<server-address>:8080` from a workstation. The server prints its LAN address on startup.

### First run

On an empty database, the login page shows **“First-time setup”**.

1. Open **Create the administrator account**.
2. Register with a real name, username and password. This first account becomes the **Administrator** and is signed in immediately.
3. Staff register at the same page; their accounts stay **pending** until the Admin approves them in **Users** and sets the role.

No account names or ZA assignments are hardcoded.

No barangays are pre-loaded. The first LC or ZC that needs a barangay adds it inline; Settings does not hold the barangay list.

### Windows notes

- Allow inbound TCP port `8080` in Windows Defender Firewall (Private network), or change `PORT`.
- To start automatically, create a Task Scheduler task at logon running `npm start` in this folder, or use a small service wrapper such as NSSM.
- Keep the machine’s IP fixed (DHCP reservation) so bookmarks and QR codes keep working.

---

## 4. Daily use

### Roles

| Role | Can do |
| --- | --- |
| Encoder | Create and edit drafts and records, complete them, and discard their own drafts. Cannot edit ZA fields or export/import |
| Monitoring | Everything an Encoder can, plus the dashboard and `.xlsx`/CSV export. Cannot edit ZA fields or import |
| Zoning Administrator | Everything a records user can, plus edit LC/ZC Remarks and OP ZA Comment, view ZA-only history, reopen completed records, import, and delete any record |
| Administrator | Approve users, assign roles, reset passwords, backups, classifications. **No access to zoning records, drafts, exports, imports, the record dashboard or barangays** |

Only the ZA can import and delete completed records. Only Monitoring and the ZA can export. Admin manages the system but is deliberately excluded from record endpoints, so IT cannot browse zoning data through the app. The server enforces this, not just the sidebar.

### Drafts and completion

- A new LC/OP/ZC starts as a **draft**. Entering a document number or the owner name is enough to start it.
- Drafts autosave about two seconds after typing stops. Anyone with record access can open the same draft; the header shows who started it, who last edited it, and which required fields are still missing.
- Each form has a **QR code generation** preference at the bottom: **When completed** (default) or **During drafting**. The preference is saved with the record, so it survives a refresh, another workstation, or another records user continuing the draft. Choosing **During drafting** makes an early QR available as soon as autosave has created the record; it does not mark the record complete.
- **Mark complete** runs the full validation. A completed record gets a valid QR code and becomes a valid document; a draft without early QR has no QR and shows “Not valid yet” on `/verify`.
- Completed records can still be edited, with audit entries. The ZA can **Reopen** a completed record, which returns it to draft and invalidates the QR until it is completed again.
- Collections, dashboard counts and default exports use complete records only. Export has an **Include drafts** option, which adds a Status column.
- A stale save returns a field-level conflict. **Keep theirs** reloads the server version; **Keep mine** keeps your values in the form so you can save deliberately.

### Barangays and Settings

**Property location (LC and ZC forms)** — type the barangay number (for example `77`) or start typing the name. Suggestions come from barangays already on file. If the number and name are not yet on file, the pair is added when you leave the two fields, and the record uses it immediately. **Manage barangays** in the form renames a barangay. Selecting a number fills the name; typing a name finds the number. Property location is stored as `Brgy. 12 – San Jose`.

Barangays are maintained by record users (Encoder, Monitoring, ZA) from the LC/ZC form; the Administrator cannot view or change them. When a number and name are entered, the server returns the canonical barangay so both forms display the same official spelling. Every create and rename is recorded in the audit log with the user, time, and old/new values.

**Settings → Zoning classifications** — the standard list ships seeded (Agri-PDASZ, Agri-PTASZ, Res-GRZ, R1–R3, Comm-GCZ, C1–C3, Institutional, Industrial) and can be extended. Settings also holds backups. It is visible to the Administrator only.

### OP linked to an LC

Choosing an LC in the Occupancy Permit form fills the owner, LC approval date, project type and special condition. Turn on **Manual override** for legacy LCs that are not in the system; the OP still stores the LC number, with no foreign key. An OP cannot be completed with manual override enabled unless the LC number is filled in.

### QR and verification

A completed record’s detail page shows the QR code. **PNG** downloads the image, **Copy** copies the payload, **Print label** opens a 90 × 55 mm card with the QR, document number and “LGU Laoag”.

Drafts follow their **QR code generation** preference. With **When completed**, the detail page shows “QR available once completed” and no label can be printed. With **During drafting**, the saved draft shows a DRAFT-badged QR preview, a **Download PNG** action and a **Print draft label** action; the draft label carries a prominent `DRAFT — NOT VALID` watermark and status so it cannot be mistaken for an official label. A QR code only locates the record; it never makes a draft valid.

Scanning opens `/verify/<module>/<id>`. The page is read-only, shows the document number, owner, date and status with a **Valid** badge, and hides payments and internal remarks. A draft always shows **Not valid yet** without record details, whether or not it has an early QR. The page is restricted to private/LAN addresses by the server.

### Excel

**Export** writes the original Excel column order, including the ZA columns as read-only values, plus a `TOTAL COLLECTION` line for LC. Only complete records are exported by default; tick **Include drafts** to add them with a Status column. CSVs include a UTF-8 BOM so Excel opens ₱ and accents correctly.

**Import** accepts `.xlsx` (use *Save As → Excel Workbook* for old `.xls` files), lets you choose the worksheet and map each field to a column, shows a preview and duplicate report by document number, then imports only the rows you confirm. Rows with missing required fields are imported as **drafts** so the team can finish them later. ZA-only columns are never offered to non-ZA importers. A barangay number and name that are not yet on file are created during import; the preview reports how many will be added.

---

## 5. Backups and restore

- The server writes one automatic snapshot per day after 02:00 to `BACKUP_DIR`, keeps `BACKUP_RETENTION` files, and records the daily marker separately from manual backups. A manual backup does **not** satisfy the daily marker.
- **Admin → Backups** lists snapshots, can create one now, and offers **Download backup**. Every backup creation and download is written to the user/system audit log.
- To restore: stop the server, copy the chosen `zoning-laoag-*.db` over `data/zoning.db`, remove any `zoning.db-wal` and `zoning.db-shm`, then start the server again.
- Test a restore on a spare PC before relying on it, and keep at least one copy off the server machine.

Data lives in `data/` (database, uploads cache and local backups). Back up that folder or move it with `DB_PATH`/`BACKUP_DIR`.

> **Access caveat:** app-level roles cannot stop someone with operating-system access. IT staff who can read `data/zoning.db` or downloaded backups can see every record. Restrict NTFS/folder permissions on `data/` and `BACKUP_DIR`, keep backups on a controlled drive, and treat administrator access as equivalent to records access for confidentiality purposes. The audit log makes user administration and backup downloads visible, but it does not prevent them.

---

## 6. Development

```bash
npm run dev     # API on :8080 plus Vite dev server with hot reload
npm run build   # production client into dist/
npm start       # serve API + built client from one port
```

- Server: Node + Express + built-in SQLite (WAL). Entry point `server/index.js`.
- Client: React 18 + Vite + Tailwind. Entry point `client/src/main.jsx`.
- Validation is shared in `shared/schemas.js`, used by both client and server.
- API routes: `/api/auth`, `/api/users`, `/api/lookups`, `/api/barangays`, `/api/classifications`, `/api/dashboard`, `/api/verify`, `/api/admin`, `/api/admin/backups`, `/api/audit`, and `/api/{lc,op,zc}`.

### Tests and checks

```bash
npm test        # node:test API, RBAC, draft, merge and migration coverage
npm run build   # production client
```

The test runner starts its own server on a random port with a temporary database under `.test-data/` (gitignored) and removes it afterwards. It covers:

- Admin `403` on every record, QR, export, import and dashboard route;
- ZA-field rejection for Encoder and Monitoring, and acceptance for the ZA;
- inline barangay create/reuse/rename, Admin exclusion, audit rows, and import auto-creation with preview counts;
- draft save, missing-field reporting, completion, duplicate numbers and blank-number drafts;
- the QR generation preference: defaults, persistence, invalid values, early QR for drafts, Admin denial, draft verification, completion/reopen and stable QR identity;
- field-level merge for independent edits, same-field conflicts and ZC area rows;
- required version, draft exclusion from collections/dashboard/export/verify, export/import roles;
- forced password change after an Admin reset and its audit entry;
- migration of a populated v1 database with a pre-migration backup.

For a manual smoke test, use a scratch database:

```bash
DB_PATH=./data/scratch.db PORT=8090 node server/index.js
```

---

## 7. Troubleshooting

| Problem | Fix |
| --- | --- |
| QR opens `localhost` on a phone | Set `BASE_URL` in `.env` to the LAN address, restart, then reprint the label |
| Other PCs cannot reach the app | Check `HOST=0.0.0.0`, the firewall rule, and that the server IP has not changed |
| “Port already in use” | Change `PORT` in `.env`, or stop the other process |
| Everyone was signed out | Idle timeout is working; increase `SESSION_IDLE_MINUTES` if 30 minutes is too short |
| Import says choose an `.xlsx` file | Re-save the workbook with Excel’s *Save As → Excel Workbook (.xlsx)* |
| Restore did not take effect | Make sure the server was stopped and `-wal`/`-shm` files were removed before copying |

---

## 8. Handover notes

1. Zoning Administrators: several users may hold the role; the Admin assigns it. No names are hardcoded.
2. Only the fields labeled ZA-only in the source spreadsheet are locked (LC Remarks, ZC Remarks, OP ZA Comment). Inspection Remarks is open to all staff.
3. The barangay list ships empty by design. There is no pre-load step: add each barangay the first time it is used on an LC or ZC form, or let an import create it.
4. The server address is chosen by LGU IT through `BASE_URL`; nothing is hardcoded.
5. Use individual accounts only — no shared logins — so the audit trail stays meaningful.

---

*LGU Laoag, Laoag City, Ilocos Norte — Zoning Encoding System.*
