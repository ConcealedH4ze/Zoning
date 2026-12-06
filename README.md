# OCPDC Zoning — City of Laoag

## Introduction

**OCPDC Zoning** is an offline-first web application built for the **Office of the City Planning and Development Coordinator (OCPDC)** of the City of Laoag, Ilocos Norte. It digitizes and centralizes the office's core zoning workflows—managing **Locational Clearances (LC)**, **Occupancy Permits (OP)**, **Zoning Certificates (ZC)**, and **business Monitoring** inspections—replacing scattered spreadsheets and manual tracking with a unified, role-based system.

Staff can collaboratively encode records with automatic draft saving, track multiple official receipts per transaction, generate tamper-resistant QR codes for certificate verification, print official clearances and certificates directly onto blank paper or pre-printed forms, import and export Excel workbooks, and produce collection and compliance reports. The system runs entirely on a single office PC or small server on the LGU Laoag local network with no cloud services or external internet dependencies.

---

## 1. What is included

| Area | Details |
| --- | --- |
| Records | LC 2026, OP, ZC and Monitoring registries with search, date/classification/barangay/inspector/follow-up filters, sorting and pagination. The Decision filter, Decision column and **Awaiting decision** tab are ZA-only on LC; on Monitoring, Decision, Remarks, follow-up status/due date, overdue detection, optional LC/ZC/OP linking and the conditions checklist belong to the inspection workflow. Monitoring sees LC/OP/ZC only as an approved-record registry (no drafts, forms, QR or printing) |
| Drafts | New records start as shared drafts and autosave after typing stops. Status is never chosen: a record becomes complete as soon as its required fields are valid, and shows missing fields and last editor while it is still a draft. Completed records never revert to draft |
| Forms | Single-column grouped forms, autofocus, Tab/Enter flow, field-level merge, presence banner, sticky status/autosave bar (no Save, Submit or Mark complete buttons), 44px touch targets |
| Roles | **Administrator**, **Encoder**, **Monitoring**, **Zoning Administrator (ZA)**. New users choose their own role at registration; an Administrator or Zoning Administrator can change it later. Several users can hold the ZA role |
| ZA fields | LC **Decision**, LC/ZC **Remarks** and OP **ZA Comment** are **enforced on the server**. For Encoders and Monitoring the fields do not exist: they are not shown, not returned by the API, not searchable, not filterable and not exported. Every ZA change is audited with old value, new value, user and timestamp |
| Record approval | The ZA can separately approve each LC, OP and ZC, recording the approver and date. LC approval does not change its Granted/Denied Decision. After approval, Encoders and Monitoring cannot edit the record; the ZA can still make audited corrections |
| Accounts | Registration with Admin approval, approve/disable/reset password, forced password change after a reset, self-service password change, idle session timeout |
| Document numbers | Free-form, unique per module, case-insensitive with trimmed spaces, with a link to the conflicting record and a last-used hint |
| Concurrency | Required version numbers plus field-level merge; two people editing different fields both succeed, while the same field prompts a keep-mine/keep-theirs conflict |
| QR | **Available to the record workspace (Encoder and ZA).** Every record gets its QR automatically at first save, and the code is stable — it encodes an opaque `/v/<token>` link that survives renumbering and edits. Encoder and ZA can view the code, download the PNG, copy it and print the 90 × 55 mm label; Monitoring can use codes but not view or print them from the app. The ZA can withdraw a code or issue a replacement; withdrawn and replaced codes verify with an explicit notice |
| Verification | Public `/v/<token>` page showing the form the code is attached to: document no., date, owner, location, lot, title, land and building areas, classification, project type, conditions and the LC decision, read from the same office-wide print layout. Rate-limited and marked `noindex`. The older id-based `/verify/<module>/<id>` page still works on the office network. Neither shows payments or internal (ZA-only) remarks |
| Receipts | Any record can hold several OR rows (split payments) with OR number, OR date and amount; the legacy `or_no`/`or_date`/`amount_paid` columns stay in sync as a summary so exports, reports and printed forms keep working. Duplicate OR numbers across records raise a non-blocking warning, and Reports adds a Receipt check line and export sheet showing how much sits on a reused OR |
| Printing | **Print certificate** for LC, ZC and OP. LC and ZC print as a **complete document on blank paper**, following the office Word files (`Locational Clearance.docx` and `Zoning Clearance.docx`): letterhead, body, conditions, signature boxes, O.R. block, QR code and footer. The older overlay renderer still prints values and the QR onto a pre-printed form at millimetre positions. Signatories are effective-dated office terms resolved from the certificate's own date, so an officer change never edits a template. The template and terms are **office-wide and ZA-only to set**, with a calibration view, per-printer offsets, reprints from any record role, and a print log |
| Reports | Yearly and monthly collection, barangay and classification breakdowns, a reclassification log (every lot whose zone changed between records, with the earlier and newer record) with a per-barangay chart of the places reclassified, Granted/Denied counts, inspection coverage, monitoring inspections by inspector/barangay/month (separate from collection totals), granted LCs with no OP, undated records, other years, and a reconciliation line. Workbook-layout `.xlsx` exports per module (including Monitoring). Monitoring's own Reports and dashboard are built from the approved registry summary and contain no payment or collection figures; report export is refused to it |
| Review queue | Rows imported from the prototype workbook that need a ZA decision, grouped by problem. Accepting applies and audits the correction; dismissing requires a reason |
| Search and history | Global search by number, business name, owner, lot, OR no., barangay or legacy number format, QR scan/paste box, and a property-history timeline linking every LC, ZC, OP and Monitoring inspection for one lot. Both belong to the record workspace; Monitoring has the Monitoring Registry's own search instead |
| Collections | Read-only total collection footer on every filtered registry — LC, OP and ZC each show their own total — plus a summary line in exports |
| Excel | Export `.xlsx`/CSV in the original column order; import `.xlsx` with sheet choice, column mapping preview and duplicate check |
| Dashboard | Counts per module, collection this month, Monitoring work counts (open follow-ups, due today, overdue, non-compliant open, my open), and for ZA only Granted vs Denied plus an **LCs awaiting decision** strip and the open consistency notes, matching the ZA inbox. Monitoring gets a registry dashboard instead: approved documents by month, registry and barangay, never collections |
| Backups | Automatic daily snapshot (after 02:00) plus manual download for an Administrator or the ZA. Retention is configurable |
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
| `BASE_URL` | Optional. The address staff and phones use to reach the server, e.g. `http://zoning-laoag.local` or `http://192.168.1.50:8080`. **This is what QR codes contain.** Leave it blank to use the request's own address, or this computer's LAN address when the request came from localhost |
| `PORT` / `HOST` | Default `8080` / `0.0.0.0` (reachable on the LAN) |
| `DB_PATH` | SQLite file. Default `./data/zoning.db` |
| `BACKUP_DIR` | Folder for automatic daily backups. **Point this at a second drive**, e.g. `D:\ZoningBackups` |
| `BACKUP_RETENTION` | Number of backup files to keep (default 30) |
| `BACKUP_MIRROR_DIR` | Optional second copy of every verified backup: another drive or a share |
| `BACKUP_MAX_AGE_HOURS` | Warn in Admin home and at startup when the last verified backup is older than this (default 36) |
| `BACKUP_MIN_FREE_MB` | Warn when free space in the backup folder drops below this (default 1024) |
| `ENFORCE_ORIGIN` | `1` (default) refuses cross-site writes; set `0` only for a trusted tool |
| `SESSION_IDLE_MINUTES` | Idle timeout for shared PCs (default 30, minimum 5) |
| `TRUST_PROXY` | Leave `0` unless the app sits behind a reverse proxy you control |

Start the system:

```bash
npm start
```

Open `http://<server-address>:8080` from a workstation. The server prints its LAN address on startup.

### First run

On an empty database, the login page shows **“First-time setup”**.

1. Open **Create the Zoning Administrator account**.
2. Register with a real name, username and password. This first account becomes the **Zoning Administrator** and is signed in immediately. (Choose **Administrator** in the role list instead only for a system-only account with no access to zoning records.)
3. Staff register at the same page and choose their own role (Encoder, Monitoring or Zoning Administrator). The account stays **pending** until an Administrator or Zoning Administrator approves it in **Users**. Approval keeps the requested role; an Administrator or Zoning Administrator can change roles afterwards.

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
| Encoder | Create and edit drafts and unapproved records. Import records from Excel into each module; discard their own drafts and undo their own imports. A record becomes **Submitted** to ZA automatically once its required fields are valid. Never sees or edits ZA fields. Can export LC, OP and ZC to Excel/CSV (without the ZA columns), but not Monitoring records. Enters **Monitoring inspections** and chooses the Monitoring inspector |
| Monitoring | **Strictly read-only.** Sees the ZA-approved LC, OP, ZC records in the **Monitoring Registry** — search, filters, sorting, an allowlisted detail view and an approved-only `.xlsx`/CSV export — and reads, filters and exports the **Monitoring** inspections that the Encoder and ZA enter. Cannot create, edit, delete, import or print anything, view draft or unapproved records, use the LC/OP/ZC forms, QR or printing, global search, the property timeline, barangays, or report export. Never sees ZA fields, payments or collections |
| Zoning Administrator | Everything a records user can, plus the LC Decision, separate approval for every LC/OP/ZC, LC/ZC Remarks, OP ZA Comment, the Awaiting decision filter, QR history, Excel import, undo any import batch, delete any record, and the office system itself: approving and disabling accounts, resetting passwords, changing roles, database backups, the audit log, the QR verification setting and the zoning classifications list in Settings |
| Administrator | Approve users, change roles, reset passwords, backups, classifications. **No access to zoning records, drafts, exports, imports, the record dashboard or barangays** |

Encoder and the Zoning Administrator can import records from Excel. Monitoring is strictly read-only: the server refuses every write from that role with `403 read_only` and audits it, and it only ever sees ZA-approved LC, OP and ZC records through the Monitoring Registry. Inspections are entered by the Encoder or ZA, who picks the Monitoring inspector; Monitoring reads and exports them. After ZA approval, any LC, OP or ZC is read-only to Encoders; only the ZA can make further edits. Only the ZA can delete completed records and undo someone else's import batch (users can undo their own batches). Encoder and ZA can view QR codes and print labels; Monitoring cannot. QR codes are assigned automatically; there is no button to generate one. Encoder and the ZA can export LC, OP and ZC, and every non-ZA export omits the ZA columns; Monitoring records can be exported by the Encoder, Monitoring and the ZA. The Administrator role manages the system but is deliberately excluded from record endpoints, so a system-only account cannot browse zoning data through the app. The Zoning Administrator runs both the records and the office system. The server enforces this, not just the sidebar.

### Sign-in and sessions

- Passwords are at least 12 characters and cannot contain your username or name. The last three passwords cannot be reused.
- Five failed sign-ins for one account (or fifty from one address) in ten minutes lock sign-in for ten minutes; failed attempts and lockouts are audited.
- **Sign out of every device** is beside the normal sign-out. Administrators and Zoning Administrators can also see every signed-in account on the **Audit log** page and revoke one with **Revoke**.
- The account audit is hash-chained: each entry includes the previous entry's hash, and the Audit log shows **Chain verified** or the first broken row. This detects edits made outside the app; it does not prevent someone with file access from deleting the whole database, so keep the backup copies described in section 5.

### Drafts and completion

- A new LC/OP/ZC starts as a **draft**. Entering a document number or the owner name is enough to start it.
- Drafts autosave about two seconds after typing stops. Anyone with record access can open the same draft; the header shows who started it, who last edited it, and which required fields are still missing.
- **Status is automatic.** A record becomes `complete` as soon as every required field is valid. The user never chooses it, and there are **no Save draft, Submit or Mark complete buttons** in the form footer. The footer shows the status chip, the save indicator and Back/Close only.
- When the last required field is saved the status changes in the same response, with one quiet toast: “All required fields filled. Submitted to ZA.” (ZA sees “Record complete.”). The registry tab and status chip say **Submitted** for Encoder and Monitoring and **Complete** for ZA.
- **Complete records are sticky.** Once complete, a record never silently reverts to draft. If an edit would blank a required field, the server refuses it with `required_field_empty`, the typed value stays in the form with an inline “Required” message, and the record keeps its saved value and status. There is no Reopen action.
- LC completion does **not** require a decision or clearance approval. The ZA records the Granted/Denied Decision separately from the LC **Approve clearance** action. The ZA can also approve OPs and ZCs. Each approval records its own date and approver and locks the record for Encoders and Monitoring; LC approval does not change its Decision.
- **ZC tax declaration classifications** — the classification written in the tax declaration is a repeatable list. **Add classification** adds another free-text row, and each row can be removed; the certificate stores them in order and the joined values keep printing, searching and exporting as before.
- **ZC certificate details** — the certification paragraph quotes a project description and the Locational Clearance number and date. Those three optional fields sit in **Certificate details**; the full certificate prints them, and the dialog warns while they are blank.
- ZA forms have a light protected-editing guard: a non-ZA field that already had a saved value is view-only until ZA confirms **Edit** in a small popover. The confirmation can be set to **Don’t remind me this session** (kept in the browser tab, cleared at logout or after 30 idle minutes). Empty fields and anything typed in the current visit stay editable; ZA-only fields are never locked.
- Completed records can still be edited, with audit entries, and those edits autosave through the same field-level merge and conflict flow as drafts. Once an LC, OP or ZC is approved, only the ZA can edit it.
- Collections, dashboard counts and default exports use complete records only. Export has an **Include drafts** option, which adds a Status column.
- A stale save returns a field-level conflict. **Keep theirs** reloads the server version; **Keep mine** keeps your values in the form so you can save deliberately.

### Barangays and Settings

**Property location (LC, ZC and Monitoring forms)** — type the barangay name, and the number if you know it (for example `77`). The number is optional and a number can belong to several barangays (`51-A – Nalbo` and `51-A – Nangalisan` can both be on file), so the name is what identifies a place. Suggestions come from barangays already on file. When the name is not yet on file, the new barangay is added once you confirm it, and the record uses it immediately. **Manage barangays** in the form renames a barangay. A number with exactly one match fills the name in for you. Property location is stored as `Brgy. 12 – San Jose`, or `Brgy. San Jose` when no number is recorded.

Barangays are maintained by record users (Encoder, Monitoring, ZA) from the LC/ZC form; the Administrator cannot view or change them. The name has to be unique, but numbers may repeat. When a name is entered, the server returns the canonical barangay so both forms display the same official spelling. Every create and rename is recorded in the audit log with the user, time, and old/new values.

**Settings → Zoning classifications** — the standard list ships seeded (Agri-PDASZ, Agri-PTASZ, Res-GRZ, R1–R3, Comm-GCZ, C1–C3, Institutional, Industrial) and can be extended. Each classification carries an **Evaluation citation** — the ordinance text printed under Evaluation of Facts on the LC certificate — edited in the same table or entered when the classification is added; the LC cannot print a complete certificate until the record's classification has one. Settings also holds backups. An Administrator and the Zoning Administrator see both sections.

### Monitoring records

The **Monitoring** registry holds business inspections. Each record has a business name, business owner, property location and lot number, inspection date, a **Compliant / Non-compliant** decision, remarks, and the Monitoring staff member who inspected it. Decision and Remarks belong to the inspector here, so every records role can set them; they are not ZA-only. Every record gets a QR code, and scanning it opens a read-only verification card with the business, owner, location, lot, inspection date and decision (remarks stay internal). Monitoring records can be exported to Excel but not imported, and they have no certificate print layout.

### OP linked to an LC

Choosing an LC in the Occupancy Permit form fills the owner, LC approval date, project type and special condition. Turn on **Manual override** for legacy LCs that are not in the system; the OP still stores the LC number, with no foreign key. An OP cannot be completed with manual override enabled unless the LC number is filled in.

### ZA inbox, review queue and consistency checks

- **ZA inbox** (`/za`, with a count badge in the menu) collects everything waiting on the Zoning Administrator: complete clearances without a decision, approvals pending for LC/OP/ZC, open review items, reprints in the last 30 days, drafts untouched for 7 days, and consistency notes. Every row links to the record where the action is audited.
- **Review queue** rows can be selected and handled in one transaction — **Accept selected** applies each row's suggested value, **Dismiss selected** needs one reason for all of them. A batch is all-or-nothing: if one row has no usable value, nothing changes and the message names that row.
- **Consistency checks** flag an OP whose copied clearance details no longer match the linked LC, an OP linked to a denied, undecided or more-than-one-year-old LC, a ZC whose area rows contradict its total or target, a clearance received after it was issued, an OP with no ZC despite one existing for the same lot, zero or missing areas, the same OR number on more than one record, impossible, future or inverted dates, and document numbers outside the `YYYY-NNN` / `YYYY-ZC-NNN` formats. Only the OP snapshot has a repair button (**Refresh from LC**, ZA only); every other item opens the record. A record page shows its own notes to the ZA.
- **New saves are gated, legacy rows stay readable.** A new OP can only link a complete, Granted LC dated within one year of the permit, and completion re-checks that link; manual override still accepts a typed legacy clearance. A new LC or ZC completes only with a positive land/total area and area rows that add up to the area to be classified, and all four modules refuse a future issue/inspection date. The certificate print gates repeat these checks, so a legacy record with a blank legal field or a contradictory area cannot print until it is corrected. Existing complete records remain editable; the consistency checks list what needs repair.
- **Receipt date and ZC link.** The LC form has a separate **Date of Receipt** (blank means the same as the issue date); the certificate prints both. An OP can link a completed Zoning Certificate, which copies its number and issue date, or keep a typed legacy ZC number under manual override. Titles remain optional; the legal fields the certificate needs are enforced at completion and print.

### QR and verification

**Every record gets its QR automatically at first save**, drafts included. There is no generation button and no preference to choose. The code is stable: it encodes the verification link for the record’s internal ID, so editing fields or renumbering the document never changes the printed code. What changes is what sits behind the link — the `/verify` result and the label’s text and status badge.

The detail page shows the live QR panel to Encoder, Monitoring and ZA, with a status badge (**Scans as Not valid yet** for a draft, **Live** for a complete record), **PNG** download, **Copy** and **Print label**. A draft label keeps the 90 × 55 mm size and carries a prominent `DRAFT — NOT VALID` watermark and badge. For non-ZA users the QR summary and label omit the LC Decision; the code still points at the same verification page.

Scanning opens `/v/<token>`. The page is read-only, shows the document number, owner, date and status with a **Valid** badge, and hides payments and internal remarks. A draft, and an LC that is complete but has no decision yet, always show **Not valid yet** without record details. A withdrawn or replaced code shows that it is no longer valid, without exposing the reason.

QR codes contain `http://<LAN address>:8080/v/<token>`, the address a phone on the office network can actually open — never `localhost`. With `BASE_URL` blank the server substitutes its own LAN address, so a scan works without extra setup; the startup log prints the exact `QR links:` address in use.

Token links are public (rate-limited, `X-Robots-Tag: noindex`, no record id) so a certificate can be checked from any phone on that network. The older id-based `/verify/<module>/<id>` link remains LAN-only. Set `VERIFY_PUBLIC=0` to keep token links on the office network as well.

On the record page, **Certificate** opens a print window over the record: the form scan with the values positioned on it and **Print PDF**. The PDF contains only the values and the QR. Any record role can print and reprint — the ZA is not a bottleneck — and every print is recorded. Correct paper alignment with the printer offsets in **Printing** rather than moving each field.

The Zoning Administrator sees the same page as a **calibration edit**: every template box is draggable over the uploaded form (drag the right edge to change width, Shift for 0.1 mm, arrow keys to nudge), while the x/y/width/size inputs still work as an optional way to type exact values. **Save layout** writes one template version per editing session, and **Calibration PDF** prints a sheet drawn from that same saved template with the form scan faintly underneath and the printer offset applied. Encoders, monitoring staff and IT do not see the calibration controls.

**One office-wide template.** Only the Zoning Administrator sees **Printing** in the menu and can move fields, upload a form image or change printer offsets. Those settings are stored once per document type, so an encoder or monitoring staff member who prints a clearance, permit or certificate gets exactly the template the ZA saved — there is no per-user copy to drift.

**Blank paper or pre-printed form.** For LC and ZC the dialog offers **Full certificate (blank paper)** — the complete document from the office Word file — and **Pre-printed form (values only)**, the millimetre overlay. The full-document preview is the actual PDF, so it cannot drift from the printed copy; print at 100%, no fit-to-page. OP keeps the **Print the full certificate on blank paper** tick.

**Full certificate from the office Word files.** The LC is 8.5 × 13 in and the ZC is Letter, with the letterhead area at the top and the city footer at the bottom. The LC prints the applicant/project/location block, lot and area block, Evaluation of Facts (the general ordinance sentence plus the classification's **Evaluation citation**), decision, both conditions lists, signature boxes, O.R. block and QR. The ZC prints the certification paragraphs, issued date, signature boxes, O.R./amount/Certificate No. block and QR. A ZA-uploaded letterhead image replaces the text header; the four logo images from the Word files are not bundled. The LC full certificate cannot print until the ZA records the Granted/Denied decision.

**Changing officers.** Signatories are terms, not template text: **Printing → Signatories** stores each office (Zoning Officer, CPDC, optional Issuing Officer) with a name, position, effective dates and an optional signature image. A certificate resolves each signature box from the date on the certificate itself, so reprints of old certificates keep the officer who was in force then while new certificates pick up the successor. Acting/OIC terms win inside an overlap. A date with no officer in force blocks printing with a message naming the office and date; the ZA may choose a specific term as a recorded override. The two officers named in the Word files are seeded as **draft** terms until the ZA confirms their dates and activates them.

**Page presets and template history.** Printing offers **A4**, **Letter** and **Legal** page sizes, and records a timestamped snapshot of the previous layout before every save (30 kept per module, the latest 20 listed). **Restore** brings an older layout back and is audited. Dragging several boxes then saving records one snapshot, not one per field. A printer can carry a calibration date and note, shown in the print dialog; **Export print log** downloads the print history as Excel.

### Excel

**Export** writes the original Excel column order plus a `TOTAL COLLECTION` line for LC. ZA exports include the Decision, Remarks and ZA Comment columns; Monitoring's export omits those columns, with or without drafts. Only complete records are exported by default; tick **Include drafts** to add them with a Status column. CSVs include a UTF-8 BOM so Excel opens ₱ and accents correctly.

**Import** is available to **Encoder, Monitoring, and the Zoning Administrator** (LC, OP and ZC only; monitoring records have no workbook layout) (the Administrator role is strictly excluded to safeguard record confidentiality). The import flow follows a guided 4-step review process:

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

### Exports
- **Audit export** — **Export Excel** on the account audit page downloads the full account, password, session and backup audit trail. Only an Administrator or the ZA can export it.
- **Print log export** — **Export print log** in Printing downloads every print with its record, printer, user, reason and mode.

### Settings: verification, usage and barangay merge

- **QR verification** — choose **Anyone with the link** (default; still rate-limited and noindex) or **Office network only**. This setting overrides the `VERIFY_PUBLIC` environment default and applies to token links immediately.
- **Scan counts** — the QR history list shows how many times each code has been verified and when it was last scanned.
- **Classification usage** — the classification table shows how many records use each classification, so inactive entries can be judged before archiving.
- **Merge barangays** — pick the duplicate and the one to keep, **Preview merge**, then confirm. Every LC and ZC reference moves to the kept barangay, the duplicate is removed, and the merge is audited. A missing preview or confirmation is refused.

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
- **Printing** — each record has **Certificate** to print on the official form.

## 5. Backups and restore

- The server writes one automatic snapshot per day after 02:00 to `BACKUP_DIR`, keeps `BACKUP_RETENTION` files, and records the daily marker separately from manual backups. A manual backup does **not** satisfy the daily marker.
- Every snapshot is reopened read-only and checked with SQLite's `PRAGMA integrity_check` before it counts as a backup. The result, and any failure, appears in **Admin home** and **Settings → Database & backups**; a backup older than `BACKUP_MAX_AGE_HOURS` raises a warning there and at startup.
- `BACKUP_MIRROR_DIR` receives a copy only after the snapshot passes verification, so one copy can live on another drive or a share. A failed mirror copy is shown, never swallowed.
- **Admin → Backups** lists snapshots, can create one now, and offers **Download backup**. Every backup creation and download is written to the user/system audit log.
- To restore, stop the server and run `npm run restore -- <backup-file>` (add `--yes` for an unattended run). It refuses while the database is open, verifies the file first, keeps a `pre-restore` copy, swaps the file, removes stale WAL files and verifies the result. The manual steps remain: copy the file over `data/zoning.db`, remove `zoning.db-wal`/`zoning.db-shm`, restart.
- Test a restore on a spare PC before relying on it (see `deploy/README.md`), and keep at least one copy off the server machine.
- Publishing on the LGU's own domain (HTTPS, reverse proxy, firewall, first sign-in) is covered step by step in `deploy/INSTALL.md`. A scheduled copy of `BACKUP_DIR` to another PC or a synced folder is enough; run `npm run restore -- <copied-file> --yes` on the spare PC occasionally to prove the copy restores.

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
- API routes: `/api/auth`, `/api/users`, `/api/lookups`, `/api/barangays` (including merge preview/commit), `/api/classifications` (including usage and the Evaluation citation), `/api/dashboard`, `/api/verify`, `/api/verification`, `/api/printing` (layouts, full-certificate documents, letterhead, signatories, preview PDF, calibration, logs), `/api/exports`, `/api/reports`, `/api/review`, `/api/checks`, `/api/za`, `/api/qr`, `/api/admin`, `/api/admin/backups`, `/api/audit`, and `/api/{lc,op,zc,monitoring}`.
- Numbers use `YYYY-NNN` / `YYYY-ZC-NNN`; older formats (`26-001`, `2026--ZC-43`) are still accepted and matched by search and import.

### Tests and checks

```bash
npm test         # node:test API, RBAC, print geometry, draft, merge and migration coverage
npm run test:e2e # Playwright browser flows (run npx playwright install chromium once)
npm run build    # production client
node scripts/loadtest.js http://127.0.0.1:8090 300 15   # smoke load probe (optional LOAD_USERNAME/LOAD_PASSWORD)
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
- certificate PDF rendering, reprints by every record role, print logging and calibration, plus unit tests for the millimetre-to-point geometry;
- full LC/ZC certificate documents (one page for the reference content), signatory resolution by certificate date including acting/OIC terms, gap blocking and the ZA-only override, signatory snapshots in the print log, the new ZC certificate fields, and the Evaluation citation;
- a Playwright suite for encoder reprints, the ZA page-size change, the ZA inbox, the audit chain/session list and verified backups;
- the ZA inbox aggregation and permission, OP snapshot drift and its ZA-only repair, bulk review validation, password reuse, session revocation, and a corrupt snapshot failing verification;
- reports totals/export and the review queue's ZA-only decisions;
- bulk review applying suggestions transactionally, duplicate OR/zero-area/number-format checks, template version restore, QR scan counts and the verification switch, classification usage, barangay merge preview/confirm, Excel exports, full-page certificate mode, and audit-chain tamper detection.

A smoke load probe is available: `node scripts/loadtest.js <url> <requests> <concurrency>` with optional `LOAD_USERNAME`/`LOAD_PASSWORD` to hit `/api/lookups` instead of `/api/health`. It reports throughput, p50/p95 and errors; it is not a capacity certification.

For a manual smoke test, use a scratch database:

```bash
DB_PATH=./data/scratch.db PORT=8090 node server/index.js
```

---

## 7. Troubleshooting

| Problem | Fix |
| --- | --- |
| QR opens `localhost` on a phone | The code was printed before the server could detect a LAN address. Check the `QR links:` line at startup, confirm the phone is on the office Wi-Fi, then reprint the label. Set `BASE_URL` in `.env` and restart to pin a specific address |
| QR opens nothing at all on a phone | The phone must be on the same network as the server: a LAN address such as `http://172.16.34.109:8080` only works inside the office Wi-Fi or VPN. Mobile data cannot reach it. If the phone is on the office Wi-Fi, open `http://<LAN address>:8080/api/health` in the phone browser — no answer means the request never arrived: allow the port on this PC (`sudo ufw allow 8080/tcp`; `ufw` deny-incoming is the default on Ubuntu) and check that the Wi-Fi does not isolate clients |
| Other PCs cannot reach the app | Check `HOST=0.0.0.0`, the firewall rule, and that the server IP has not changed |
| “Port already in use” | Change `PORT` in `.env`, or stop the other process |
| Everyone was signed out | Idle timeout is working; increase `SESSION_IDLE_MINUTES` if 30 minutes is too short |
| Import says choose an `.xlsx` file | Re-save the workbook with Excel’s *Save As → Excel Workbook (.xlsx)* |
| Import blocked with “Wrong sheet selected” | The worksheet headers do not match this module (e.g. OP sheet chosen in LC registry). Select the matching sheet or open the correct registry |
| Import warns “File already imported” | The exact same file was imported earlier. Check the Batch history tab before proceeding to avoid unintentional duplicates |
| Restore did not take effect | Make sure the server was stopped and `-wal`/`-shm` files were removed before copying |

---

## 8. Handover notes

1. Zoning Administrators: several users may hold the role; each person selects it when they register and an Administrator or Zoning Administrator can change it later. No names are hardcoded.
2. The ZA-only fields are the LC Decision, LC/ZC Remarks, OP ZA Comment and every QR control. Inspection Remarks is open to all staff. For other roles the ZA-only fields are hidden at the server, not just in the form.
3. The barangay list ships empty by design. There is no pre-load step: add each barangay the first time it is used on an LC or ZC form, or let an import create it.
4. The server address in QR codes is chosen by LGU IT through `BASE_URL`; when it is blank the server uses its own LAN address, and the `QR links:` startup line shows the result.
5. Use individual accounts only — no shared logins — so the audit trail stays meaningful.
6. For a plain-language, step-by-step walkthrough of installing on one office PC, configuring backups, and enabling free remote access, see [Local Deployment and Remote Access Guide](docs/LOCAL-DEPLOYMENT-GUIDE.md).

---

## Credits

Developed by:

- **Tyler Tacata**
- **James Dyniel Molina**
- **Ari Castro**

---

*OCPDC Zoning — City of Laoag, Ilocos Norte.*
