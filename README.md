# OCPDC Zoning — City of Laoag

Offline web system for encoding **Locational Clearances (LC)**, **Occupancy Permits (OP)** and **Zoning Certificates (ZC)**, with shared drafts and autosave, automatic status and QR assignment, public token verification, ZA-only Decision and Remarks, multiple OR receipts per record, certificate printing on the official forms, reports, a review queue and Excel import/export.

Built for a single office PC or small server on the LGU Laoag local network. No cloud services, no external CDNs; fonts, icons and scripts are all served from this machine.

---

## 1. What is included

| Area | Details |
| --- | --- |
| Records | LC 2026, OP and ZC registries with search, date/classification/barangay filters, sorting and pagination. The Decision filter, Decision column and **Awaiting decision** tab are ZA-only |
| Drafts | New records start as shared drafts and autosave after typing stops. Status is never chosen: a record becomes complete as soon as its required fields are valid, and shows missing fields and last editor while it is still a draft. Completed records never revert to draft |
| Forms | Single-column grouped forms, autofocus, Tab/Enter flow, field-level merge, presence banner, sticky status/autosave bar (no Save, Submit or Mark complete buttons), 44px touch targets |
| Roles | **Administrator**, **IT Administrator**, **Encoder**, **Monitoring**, **Zoning Administrator (ZA)**. New users choose their own role at registration; an Administrator or IT Administrator can change it later. Several users can hold the ZA role |
| ZA fields | LC **Decision**, LC/ZC **Remarks** and OP **ZA Comment** are **enforced on the server**. For Encoders and Monitoring the fields do not exist: they are not shown, not returned by the API, not searchable, not filterable and not exported. Every ZA change is audited with old value, new value, user and timestamp |
| Record approval | The ZA can separately approve each LC, OP and ZC, recording the approver and date. LC approval does not change its Granted/Denied Decision. After approval, Encoders and Monitoring cannot edit the record; the ZA can still make audited corrections |
| Accounts | Registration with Admin approval, approve/disable/reset password, forced password change after a reset, self-service password change, idle session timeout |
| Document numbers | Free-form, unique per module, case-insensitive with trimmed spaces, with a link to the conflicting record and a last-used hint |
| Concurrency | Required version numbers plus field-level merge; two people editing different fields both succeed, while the same field prompts a keep-mine/keep-theirs conflict |
| QR | **Available to every record role.** Every record gets its QR automatically at first save, and the code is stable — it encodes an opaque `/v/<token>` link that survives renumbering and edits. Encoder, Monitoring and ZA can view the code, download the PNG, copy it and print the 90 × 55 mm label. The ZA can withdraw a code or issue a replacement; withdrawn and replaced codes verify with an explicit notice |
| Verification | Public `/v/<token>` page showing document no., owner, date and status, rate-limited and marked `noindex`. The older id-based `/verify/<module>/<id>` page still works on the office network. Neither shows payments or internal remarks |
| Receipts | Any record can hold several OR rows (split payments) with OR number, OR date and amount; the legacy `or_no`/`or_date`/`amount_paid` columns stay in sync as a summary so exports, reports and printed forms keep working. Duplicate OR numbers across records raise a non-blocking warning |
| Printing | **Print certificate** for LC, ZC and OP renders the values and the QR on the blank form at millimetre positions, using an embedded DejaVu font for ₱. The template is **office-wide and ZA-only to set**: one saved layout per document type is used by every encoder, monitoring staff member and ZA. Includes a calibration sheet, per-printer offsets, an optional form scan for preview only, a reprint guard that requires the ZA and a reason, and a print log |
| Reports | Yearly and monthly collection, barangay and classification breakdowns, Granted/Denied counts, inspection coverage, granted LCs with no OP, undated records, other years, and a reconciliation line. Workbook-layout `.xlsx` exports per module |
| Review queue | Rows imported from the prototype workbook that need a ZA decision, grouped by problem. Accepting applies and audits the correction; dismissing requires a reason |
| Search and history | Global search by number, owner, lot, OR no., barangay or legacy number format, QR scan/paste box, and a property-history timeline linking every LC, ZC and OP for one lot |
| Collections | Read-only total collection footer on filtered LC tables, and a summary line in exports |
| Excel | Export `.xlsx`/CSV in the original column order; import `.xlsx` with sheet choice, column mapping preview and duplicate check |
| Dashboard | Counts per module, collection this month, and for ZA only Granted vs Denied plus an **LCs awaiting decision** strip |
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
3. Staff register at the same page and choose their own role (Encoder, Monitoring or Zoning Administrator). The account stays **pending** until an Administrator or IT Administrator approves it in **Users**. Approval keeps the requested role; an Administrator or IT Administrator can change roles afterwards.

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
| Encoder | Create and edit drafts and unapproved records. Import records from Excel into each module; discard their own drafts and undo their own imports. A record becomes **Submitted** to ZA automatically once its required fields are valid. Never sees or edits ZA fields. Cannot export |
| Monitoring | Everything an Encoder can, plus the dashboard, `.xlsx`/CSV export (without the ZA columns) and Excel import. Never sees or edits ZA fields |
| Zoning Administrator | Everything a records user can, plus the LC Decision, separate approval for every LC/OP/ZC, LC/ZC Remarks, OP ZA Comment, the Awaiting decision filter, QR history, Excel import, undo any import batch, delete any record, and the zoning classifications list in Settings |
| Administrator | Approve users, change roles, reset passwords, backups, classifications. **No access to zoning records, drafts, exports, imports, the record dashboard or barangays** |
| IT Administrator | Approve and disable accounts, reset passwords, change roles (including granting Administrator), the system audit log and database backups, but **not** the zoning classifications in Settings. **No access to zoning records, drafts, exports, imports, the record dashboard or barangays** |

Encoder, Monitoring and the Zoning Administrator can import records from Excel. After ZA approval, any LC, OP or ZC is read-only to Encoders and Monitoring; only the ZA can make further edits. Only the ZA can delete completed records and undo someone else's import batch (users can undo their own batches). Every record role can view QR codes and print labels. QR codes are assigned automatically; there is no button to generate one. Only Monitoring and the ZA can export, and Monitoring's export omits every ZA column. Admin manages the system but is deliberately excluded from record endpoints, so IT cannot browse zoning data through the app. The server enforces this, not just the sidebar.

### Drafts and completion

- A new LC/OP/ZC starts as a **draft**. Entering a document number or the owner name is enough to start it.
- Drafts autosave about two seconds after typing stops. Anyone with record access can open the same draft; the header shows who started it, who last edited it, and which required fields are still missing.
- **Status is automatic.** A record becomes `complete` as soon as every required field is valid. The user never chooses it, and there are **no Save draft, Submit or Mark complete buttons** in the form footer. The footer shows the status chip, the save indicator and Back/Close only.
- When the last required field is saved the status changes in the same response, with one quiet toast: “All required fields filled. Submitted to ZA.” (ZA sees “Record complete.”). The registry tab and status chip say **Submitted** for Encoder and Monitoring and **Complete** for ZA.
- **Complete records are sticky.** Once complete, a record never silently reverts to draft. If an edit would blank a required field, the server refuses it with `required_field_empty`, the typed value stays in the form with an inline “Required” message, and the record keeps its saved value and status. There is no Reopen action.
- LC completion does **not** require a decision or clearance approval. The ZA records the Granted/Denied Decision separately from the LC **Approve clearance** action. The ZA can also approve OPs and ZCs. Each approval records its own date and approver and locks the record for Encoders and Monitoring; LC approval does not change its Decision.
- ZA forms have a light protected-editing guard: a non-ZA field that already had a saved value is view-only until ZA confirms **Edit** in a small popover. The confirmation can be set to **Don’t remind me this session** (kept in the browser tab, cleared at logout or after 30 idle minutes). Empty fields and anything typed in the current visit stay editable; ZA-only fields are never locked.
- Completed records can still be edited, with audit entries, and those edits autosave through the same field-level merge and conflict flow as drafts. Once an LC, OP or ZC is approved, only the ZA can edit it.
- Collections, dashboard counts and default exports use complete records only. Export has an **Include drafts** option, which adds a Status column.
- A stale save returns a field-level conflict. **Keep theirs** reloads the server version; **Keep mine** keeps your values in the form so you can save deliberately.

### Barangays and Settings

**Property location (LC and ZC forms)** — type the barangay number (for example `77`) or start typing the name. Suggestions come from barangays already on file. If the number and name are not yet on file, the pair is added when you leave the two fields, and the record uses it immediately. **Manage barangays** in the form renames a barangay. Selecting a number fills the name; typing a name finds the number. Property location is stored as `Brgy. 12 – San Jose`.

Barangays are maintained by record users (Encoder, Monitoring, ZA) from the LC/ZC form; the Administrator cannot view or change them. When a number and name are entered, the server returns the canonical barangay so both forms display the same official spelling. Every create and rename is recorded in the audit log with the user, time, and old/new values.

**Settings → Zoning classifications** — the standard list ships seeded (Agri-PDASZ, Agri-PTASZ, Res-GRZ, R1–R3, Comm-GCZ, C1–C3, Institutional, Industrial) and can be extended. Settings also holds backups. An Administrator sees both sections, a Zoning Administrator sees only classifications, and an IT Administrator sees only Database & backups.

### OP linked to an LC

Choosing an LC in the Occupancy Permit form fills the owner, LC approval date, project type and special condition. Turn on **Manual override** for legacy LCs that are not in the system; the OP still stores the LC number, with no foreign key. An OP cannot be completed with manual override enabled unless the LC number is filled in.

### QR and verification

**Every record gets its QR automatically at first save**, drafts included. There is no generation button and no preference to choose. The code is stable: it encodes the verification link for the record’s internal ID, so editing fields or renumbering the document never changes the printed code. What changes is what sits behind the link — the `/verify` result and the label’s text and status badge.

The detail page shows the live QR panel to Encoder, Monitoring and ZA, with a status badge (**Scans as Not valid yet** for a draft, **Live** for a complete record), **PNG** download, **Copy** and **Print label**. A draft label keeps the 90 × 55 mm size and carries a prominent `DRAFT — NOT VALID` watermark and badge. For non-ZA users the QR summary and label omit the LC Decision; the code still points at the same verification page.

Scanning opens `/v/<token>`. The page is read-only, shows the document number, owner, date and status with a **Valid** badge, and hides payments and internal remarks. A draft, and an LC that is complete but has no decision yet, always show **Not valid yet** without record details. A withdrawn or replaced code shows that it is no longer valid, without exposing the reason.

Token links are public (rate-limited, `X-Robots-Tag: noindex`, no record id) so a certificate can be checked from any phone. The older id-based `/verify/<module>/<id>` link remains LAN-only. Set `VERIFY_PUBLIC=0` to keep token links on the office network as well.

On the record page, **Certificate** opens a print window over the record: the form scan with the values positioned on it, a **Calibration sheet** button, and **Print PDF**. The PDF contains only the values and the QR. The first print is free; a reprint needs the ZA role and a reason, and every print is recorded. Correct paper alignment with the printer offsets in **Printing** rather than moving each field.

**One office-wide template.** Only the Zoning Administrator sees **Printing** in the menu and can move fields, upload a form image or change printer offsets. Those settings are stored once per document type, so an encoder or monitoring staff member who prints a clearance, permit or certificate gets exactly the template the ZA saved — there is no per-user copy to drift.

### Excel

**Export** writes the original Excel column order plus a `TOTAL COLLECTION` line for LC. ZA exports include the Decision, Remarks and ZA Comment columns; Monitoring's export omits those columns, with or without drafts. Only complete records are exported by default; tick **Include drafts** to add them with a Status column. CSVs include a UTF-8 BOM so Excel opens ₱ and accents correctly.

**Import** is available to **Encoder, Monitoring, and the Zoning Administrator** (Administrator and IT Administrator are strictly excluded to safeguard record confidentiality). The import flow follows a guided 4-step review process:

1. **Choose file and sheet** — Accepts `.xlsx` or `.xlsm` files (up to 15 MB and 5,000 rows). An always-visible banner highlights the target module (e.g. *Importing into Locational Clearance*). The system scans worksheet headers using module-specific fingerprint scoring and automatically selects the matching sheet. If an incorrect worksheet is selected (such as trying to import an Occupancy Permit sheet into Locational Clearance), the server hard-blocks the preview and commit with `422 wrong_sheet`. Re-importing a previously uploaded file triggers an advisory SHA-256 reuse warning.
2. **Check columns** — Automatically matches spreadsheet columns to database fields. Required columns must be mapped before proceeding. For Encoder and Monitoring users, ZA-only fields (Decision, Remarks, ZA Comment) are withheld from column mapping, preview, and storage.
3. **Review rows** — Full row-level visibility categorized into distinct tabs:
   - **Ready to import**: Fully valid records that will be created as completed records.
   - **Drafts**: Rows missing optional or required fields, imported as drafts so staff can complete them later. The tab lists exactly which fields are missing in plain language.
   - **Duplicates**: Existing document numbers that will be safely skipped.
   - **Problems**: Invalid rows (malformed dates, unparseable numbers). Staff can download a styled `.xlsx` containing only the problem rows with embedded error comments for offline correction and re-upload.
   - **New barangays**: Any unknown barangay number/name pairs found in the sheet are presented for review. Staff can approve them, edit the name/number, or accept a "Did you mean ...?" near-match suggestion to link to an existing canonical barangay.
4. **Confirm summary** — Summarizes total rows, drafts, and approved barangays. On confirmation, the entire import commits inside a single database transaction. If any system failure occurs mid-commit, the entire batch rolls back cleanly.

**Import batches and Undo** — Every import is recorded in `import_batches` with the file name, SHA-256 hash, sheet name, user, timestamp, and row counts. Each imported record is linked via `import_batch_id`. Users can view past imports in the **Batch history** tab. An import can be undone by the user who imported it or any Zoning Administrator. Undoing a batch soft-deletes unedited records from that batch while preserving any records that staff have modified since the import.

---

### Reading comfort and plain language

The interface is written for staff who are more at home with paper and Excel than with web forms.

- **Text size** — A / A+ / A++ at the bottom of the left menu enlarges the whole interface, and the choice is remembered for that account on that computer. A high-contrast switch sits beside it.
- **Done button** — the primary button in the form footer saves anything still waiting and closes the form with “Everything is saved.” Autosave is unchanged; Done only gives the end-of-form confirmation people expect.
- **Saved indicator** — the footer says “All changes saved at 10:42 AM” in plain words, and changes to a red “Not saved” message when the server cannot be reached.
- **Status words** — “Not finished yet” is a draft, “Sent to ZA” means the encoder's work is done and the ZA reviews it next, and “Complete” means all required fields are filled. Each form has a separate ZA approval; LC Decision and clearance approval are independent. The yellow banner lists “3 things still to fill in” and each item jumps to its field.
- **Required after completion** — blanking a needed field on a complete record explains that the field cannot be emptied because the record is already finished, instead of only saying “Required”.
- **Barangay safety** — a new number/name pair is added only after “Yes, add it”, with a “Did you mean …?” suggestion when the name is close to an existing barangay.
- **Session warning** — the last two idle minutes show “You'll be signed out in 1 minute 43 seconds” with a **Stay signed in** button.
- **Login help** — the password has a show/hide eye, the username can be remembered on that computer, and the page explains that a forgotten password is reset by the Administrator.
- **Help** — a `?` beside field labels gives an example, and **Help & cheat sheet** in the left menu opens a printable one-page desk guide.
- **Printing** — each record has **Certificate** to print on the official form, and complete records have **Copy as new** to prefill a fresh record from an old one.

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
- API routes: `/api/auth`, `/api/users`, `/api/lookups`, `/api/barangays`, `/api/classifications`, `/api/dashboard`, `/api/verify`, `/api/printing`, `/api/reports`, `/api/review`, `/api/qr`, `/api/admin`, `/api/admin/backups`, `/api/audit`, and `/api/{lc,op,zc}`.
- Numbers use `YYYY-NNN` / `YYYY-ZC-NNN`; older formats (`26-001`, `2026--ZC-43`) are still accepted and matched by search and import.

### Tests and checks

```bash
npm test        # node:test API, RBAC, draft, merge and migration coverage
npm run build   # production client
```

The test runner starts its own server on a random port with a temporary database under `.test-data/` (gitignored) and removes it afterwards. It covers:

- Admin `403` on every record, QR, export, import and dashboard route;
- ZA-field redaction on every route for Encoder and Monitoring, rejection of their writes, and acceptance for the ZA;
- a non-ZA full PUT that omits the ZA fields, leaving the stored Decision and Remarks intact;
- QR access for every record role (Admin `403`), Decision filter/sort, export columns, and dashboard Granted/Denied plus `awaitingDecision`;
- LC completion without a decision, and `/verify` reporting **Not valid yet** until ZA sets one;
- separate ZA approval for LC, OP and ZC with approval date and approver, server-enforced editor locks, and ZA edits after approval;
- inline barangay create/reuse/rename, Admin exclusion, audit rows, and import auto-creation with preview counts;
- draft save, missing-field reporting, completion, duplicate numbers and blank-number drafts;
- automatic QR assignment at first save, a stable image after renumbering, QR access for every record role, draft verification, and derived-complete plus sticky-complete for every module;
- field-level merge for independent edits, same-field conflicts and ZC area rows;
- required version, draft exclusion from collections/dashboard/export/verify, export/import roles;
- Excel import for Encoder, Monitoring and ZA (Admin `403`), wrong-sheet server blocking, unmapped column guards, and non-ZA field redaction;
- row-level review, downloadable problem-rows Excel sheet, and barangay approval with Levenshtein near-match suggestions;
- blank-cell non-blocking heads-up, column summaries, filter chip, and downloadable blank-rows Excel sheet with ZA redaction;
- optional per-row and bulk fill-in for blank details and missing required fields with status re-derivation and anti-tampering guards;
- import batch tracking, batch undo (soft-deleting unedited records while keeping edited ones), and transactional failure rollback;
- legacy QR adaptation and `/q/:code` LAN-restricted redirect resolver;
- forced password change after an Admin reset and its audit entry;
- migration of a populated v1 database through v6 with a pre-migration backup;
- multiple OR receipts on LC, ZC and OP, legacy OR summary columns, and report totals;
- token QR verification, revocation, replacement and the legacy id-based link;
- certificate PDF rendering, the first-print/reprint rules, print logging and calibration;
- reports totals/export and the review queue's ZA-only decisions.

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
| Import blocked with “Wrong sheet selected” | The worksheet headers do not match this module (e.g. OP sheet chosen in LC registry). Select the matching sheet or open the correct registry |
| Import warns “File already imported” | The exact same file was imported earlier. Check the Batch history tab before proceeding to avoid unintentional duplicates |
| Restore did not take effect | Make sure the server was stopped and `-wal`/`-shm` files were removed before copying |

---

## 8. Handover notes

1. Zoning Administrators: several users may hold the role; each person selects it when they register and an Administrator or IT Administrator can change it later. No names are hardcoded.
2. The ZA-only fields are the LC Decision, LC/ZC Remarks, OP ZA Comment and every QR control. Inspection Remarks is open to all staff. For other roles the ZA-only fields are hidden at the server, not just in the form.
3. The barangay list ships empty by design. There is no pre-load step: add each barangay the first time it is used on an LC or ZC form, or let an import create it.
4. The server address is chosen by LGU IT through `BASE_URL`; nothing is hardcoded.
5. Use individual accounts only — no shared logins — so the audit trail stays meaningful.

---

*OCPDC Zoning — City of Laoag, Ilocos Norte.*
