# OCPDC Zoning — Long-Term Adaptability Plan

**Plan date:** 10 November 2026
**Based on:** `CURRENT-STATE_1.md` and the earlier import plans.
**Scope:** four workstreams so the system survives mayoral terms, layout changes and year rollovers without a developer.

| # | Workstream | Phase(s) |
| --- | --- | --- |
| A | Administration profile and signatories as data | 1–2 |
| B | Print templates, pre-printed forms **and** blank paper, and "as originally issued" reprints | 3–5 |
| C | Document numbering and year close | 6–7 |
| D | Reports, attachments and Level 2 templates | 8–10 |

Git history already exists, so version control is not part of this plan.

**Core rule:** anything that changes with politics, law or the calendar is data an authorised person edits in Settings, effective-dated, audited and never overwritten.

**Printing decision recorded:** the office uses **both** blank paper (the system draws the whole document) and **pre-printed forms** (the system prints only the data at exact positions). Both are supported from the start, and alignment tools come before template editing.

---

## 1. Inputs needed from the office (before the agent starts)

| Input | Why |
| --- | --- |
| Scans or photos of the **current** LC, OP and ZC as printed, on blank paper and on pre-printed forms | To build the first layouts and the field list |
| A blank copy of each pre-printed form | Used as a reference guide while positioning fields |
| Paper sizes and the printers in use (make and model, which PC uses which) | Paper presets and printer profiles |
| Mayor, ZA, planning head and any other signatories: name, title lines, signature style, who signs which document | Signatory data |
| Logos, seal, and signature images (PNG or JPEG, high resolution) | Assets |
| Current document number formats and when each series restarts | Numbering patterns |
| What the office reports today (monthly, annual, to whom) | Report list |
| The policy for late entries after year end | Year-close grace period |

---

## 2. Decisions (defaults assumed by the plan, confirm or change)

| # | Decision | Default |
| --- | --- | --- |
| 1 | Who views, edits and **activates** administrations, signatories, templates and printer profiles | **ZA only.** Administrator and IT Administrator have no access to these screens (`403`), but every change appears in the system audit that they can read |
| 2 | Who may print **official** copies (complete record, with decision and signatory) | **ZA only.** Encoder and Monitoring can print the existing QR label and watermarked draft previews |
| 3 | LC official print requires | Complete record **and** Decision = Granted |
| 4 | Date used to choose the signatory/administration | OP and ZC: the date issued. LC: the print (decision) date. A confirmation panel always shows who will sign, with a Change option |
| 5 | Reprints | "As originally issued" is the default; "Print current" is a separate, labelled choice |
| 6 | Record edited after it was issued | Reprint shows a banner listing the changed fields |
| 7 | Document kinds | One official document per module plus the QR label, plus a **Certified true copy** variant. Confirm whether the office also prints denial notices |
| 8 | Level 2 templates | HTML only. A Word merge export is an optional later add-on |
| 9 | Attachments | Max 10 MB each, PDF/JPG/PNG, visible to record roles by default, ZA can mark one ZA-only |
| 10 | Closing a year | ZA only, with a grace period, and a reopen with a recorded reason |

---

## 3. Shared foundation (Phase 1)

Used by every later phase.

- **Asset storage:** images stored under `data/assets/` by SHA-256 (content-addressed) with a table row. **Assets are immutable.** Replacing a logo creates a new asset, so old documents keep their old logo. Allowed: PNG, JPEG, WebP up to 2 MB, file signature checked. SVG is not allowed (script risk). Served only from the same origin, so the CSP stays `default-src 'self'`. Upload is ZA only.
- **Effective-dating helper:** one function, `resolveAsOf(kind, key, date)`, returns the row in force on a date. Used for administrations, signatory terms, templates and numbering schemes. It reports gaps and overlaps.
- **Snapshots:** printing records everything that influenced the output (section 5) so history never depends on current settings.
- **Fonts:** bundle a small set (a serif, a sans, a monospace) locally so layouts print the same on every PC with no internet.
- **Permissions:** add `canManageTerms`, `canManageTemplates`, `canManagePrinters`, `canPrintOfficial`, `canCloseYear`, `canViewReports`, `canManageAttachments` to `permissionsFor()`, server-enforced like the others. Managing administrations, signatories, templates, printer profiles and assets, and closing a year, are **ZA only**.
- **Migrations:** each phase adds its own numbered migration after the current latest. Do not hardcode a number; confirm it in Phase 1 (the state report is inconsistent about v5 versus v6, and the salvage plan may already use v7). Automatic pre-migration snapshot applies.
- **Audit:** every create, change, activation and retirement of any of the above is written to the audit log with before and after values. These entries are system-level (not record data), so the existing system audit that Admin, IT Admin and ZA can read shows them. IT can see who changed a signatory or template without being able to change it.

---

## 4. Workstream A — Administration profile and signatories (Phase 2)

### Model

| Table | Purpose |
| --- | --- |
| `office_profile` | Header lines ("Republic of the Philippines", province, city, office name), address, contact, standard footer, default paper |
| `administrations` | Name (e.g. "2025–2028 Administration"), **effective from / to**, logo and seal asset IDs, status (draft / scheduled / active / historical) |
| `signatory_terms` | Role key (`mayor`, `zoning_administrator`, `planning_head`, …), person's name, prefix and post-nominals, title lines, **acting mode** (none, OIC, "by authority of") with the "for" text, signature asset, **effective from / to** |

Signatories have their **own** time ranges, independent of the administration, because department heads change mid-term and an OIC or vice-mayor can sign temporarily. A template refers to a role (`{{signatory.mayor.name}}`), never a person.

### Behaviour

- **Prepare the next term in advance:** create the new administration and signatory terms as drafts, set the effective date, preview, then **activate** (ZA). It switches over automatically on that date with no restart and no cron job.
- **Preview as of a date:** a picker to see how the profile resolves on any day, including a date after the term change.
- **Checks:** warn on overlapping ranges, on a gap (no administration or no signatory for a role today), and 60 days before a term end.
- **Historical entries:** allow back-dated, marked "historical" entries so records from before the system can still be reprinted under the right mayor.
- **Nothing is deleted.** Entries are retired, never removed. Used assets can't be deleted.
- The **verification page and QR label header** use the same profile.
- **Continuity if the ZA is away or the post changes:** Admin or IT Admin can already change a user's role, so an acting or new ZA can be given the role and take over setup. Nothing in this workstream needs a developer or direct database access.
- **Checks and balances:** because ZA now holds both decisions and the signing identity, activation shows a plain summary of what will change ("Mayor changes from X to Y on 1 July; header logo changes") and the change is written to the system audit. No second approver is required by default.

### Acceptance

- Switching an effective date changes the resolved signatory and logo on a test print with no code change.
- An OIC term overrides the mayor for its range and reverts afterwards.
- Only ZA can view, edit or activate. Admin, IT Admin, Encoder and Monitoring get `403` on these routes, including direct API calls, and ZA changes show in the system audit.

---

## 5. Workstream B — Printing (Phases 3–5)

### 5.1 Two print modes

| Mode | What the system prints | Typical use |
| --- | --- | --- |
| **Full** (blank paper) | Everything: header, logo, title, data, signatory block, QR, footer | Plain paper or office letterhead |
| **Overlay** (pre-printed form) | **Only** the data, signatory names and QR, at exact positions | Official pre-printed forms |

Each document kind can have one active template per mode. At print time the user picks "Blank paper" or "Pre-printed form", and the PC remembers the last choice.

### 5.2 Phase 3 — Print setup and alignment (first, because of pre-printed forms)

- **Paper presets:** A4, Letter, Legal (8.5 × 13 in), custom (mm). Print CSS uses millimetres and `@page { size; margin: 0 }`.
- **Printer profiles** (managed by ZA): name (for example "Front desk Epson"), horizontal and vertical offset in mm, scale in percent, notes. Each PC remembers which profile it uses. Offsets are applied as a transform on the page, so templates never need to be edited to compensate for a printer.
- **Calibration page:** rulers, corner crosshairs, a 10 mm grid and labelled test boxes. The user prints it, measures, and enters the offsets. A second option prints a sample record on plain paper so it can be held against a pre-printed form in front of a light.
- **Print setup checklist** shown beside the print button in large type: paper size, Scale 100% (not "fit to page"), margins none, headers and footers off.
- **Form guide:** an uploaded scan of the blank pre-printed form can be shown as a faint background in the editor and in a "check print" mode. It is never printed on the real form.

### 5.3 Phase 4 — Level 1 template engine and editor

**Level 1 means a fixed set of building blocks configured in a form, with no code.**

Building blocks:
- Text (static), field (from a list of record fields), signatory block (by role), logo/seal (from the administration), QR (system or original), lines and boxes (full mode), page header/footer.
- Per field: position (x, y, width in mm, overlay mode), font choice and size, bold/italic, alignment, upper/lower/title case, date format, number format and units, max lines, and **shrink to fit** down to a minimum size.
- Fields available per module come from a registry (for example LC: number, owner, barangay, classification, land area, decision, date; OP: number, owner, linked LC number, date issued). ZA-only fields (Decision, Remarks) are available only to ZA-printed documents.

Editor (form-based, live preview, large text friendly):
- A fields table with number boxes (x, y, size) and arrow-key nudging by 0.5 mm, plus click-to-select on the preview. Drag-and-drop is a later refinement.
- **Overflow warnings** in the preview: "Owner name is too long for its box and will print smaller."
- Preview with a **real record** or **sample data**. Only ZA can open the editor.
- **Versions:** each save makes a new immutable version (draft). Activating sets an **effective date**. One-click rollback to the previous version. "Duplicate as new version" starts a new term's layout from the current one.

Data: `print_templates` (module, document kind, mode, name, paper), `print_template_versions` (version number, layout JSON validated by a shared schema with bounds on every number, effective from, state, note, created and activated by, timestamps). Activated versions are immutable.

### 5.4 Phase 5 — Official printing, history and reprints

**Print events:** table `print_events` records, for every print: module, record, kind (`original`, `reprint_as_issued`, `reprint_current`, `certified_true_copy`), template version, administration, **signatory snapshot** (names and titles as printed), **office header snapshot**, printer profile, copy number, printer, time, reason (required for reprints), the record's version at print time, and for an original, a **data snapshot** (the exact values printed).

Rules:
- An **official print** requires a complete record, and for LC a Granted decision (decision 3). ZA only (decision 2). Others print a watermarked **DRAFT — NOT VALID** preview or the QR label.
- The **first official print** creates the `original` event. Its confirmation panel states who will sign ("Mayor Juan Dela Cruz, 2025–2028; ZA Maria Santos") and the date basis (decision 4), with **Change**.
- **Reprint as originally issued** re-renders from the stored data snapshot, template version and signatory snapshot, so a 2026 permit never shows a later mayor. If the record was edited since, a banner lists the changed fields and offers **Print current**, which is recorded as a separate event.
- **Records with no print history** (imported or older): the first official print offers "Which administration signed this?" with the one in force on the document date preselected.
- **Certified true copy:** a ZA-only variant with a certification line, date and certifier signatory.
- A small, optional "Reprinted on [date]" note for full-mode prints. Never added to pre-printed forms unless the template places it.
- **Print history panel** on the record detail page: every event with who, when, kind and template version. Corrected re-issues create a new `original` with a reason; older originals stay visible.
- The QR on the print uses the system QR by default (the original Excel QR is selectable, per the import plan).

### Acceptance (workstream B)

- Changing the mayor's term date changes the signatory on a **new** print and leaves a **reprint as issued** unchanged.
- A calibration offset moves every overlay field by the same amount without editing the template.
- A non-ZA user cannot produce an official print by any route, including a direct API call.
- An edited record's as-issued reprint matches the original data and flags the difference.

---

## 6. Workstream C — Numbering and year close (Phases 6–7)

### 6.1 Phase 6 — Configurable numbering

Today `doc_no` is free text with a unique index on its normalised form. That stays, and numbering is layered on top.

- **Scheme per module:** pattern with tokens such as `LC-{YYYY}-{NNNN}`, padding, and reset policy (yearly, monthly, never). Table `numbering_schemes` (effective-dated) and `numbering_counters` (scheme, period, last value).
- **Explicit, not automatic:** a **Use next number** button on the form, never an auto-assigned number on draft creation, because numbers belong to the paper series. The reservation runs in one database transaction, so two encoders cannot get the same number.
- **Manual numbers still work.** A typed number that matches the pattern and is higher than the counter advances the counter (with a quiet notice). A number that doesn't match the pattern gets a non-blocking warning.
- **Imports** advance each counter to the highest imported number per period.
- **Number ledger (ZA):** every reserved number with state (used, voided), who, when and why. Gaps are listed with explanations ("0411: reserved by Encoder, record deleted"). Deleting a record that holds a reserved number asks for a reason.
- A visible "**Next number: LC-2026-0413**" hint on the form and registry.
- Changing a scheme creates a new effective-dated version, audited, with a warning.

### 6.2 Phase 7 — Year handling and Close year

- **Year switcher** on the registries and dashboard (default: current year). Module titles are generated from the chosen year instead of the hard-coded "2026". A record's year comes from its date field (LC application date, OP and ZC date issued); an undated draft belongs to the current year.
- **Close year (ZA only):** `closed_years` (year, closed by and at, reason, reopened by and at).
  - Checklist before closing: unfinished drafts dated in that year, LCs awaiting decision, records missing required fields, numbering gaps without explanations, and the last backup time.
  - Unfinished drafts: either resolve them, or choose **Lock as archived drafts** (read-only, excluded from totals), with the count confirmed.
  - **Effects once closed:** records dated in that year are read-only, new records or imports dated in that year are rejected with a clear message (`year_closed`), and deletes are blocked. Verification and QR scans continue to work.
  - **Corrections:** ZA can edit a closed-year record only with a typed reason. It is audited as a closed-year correction. ZA can reopen a year with a reason.
  - **Grace period:** an optional "close on" date (for example 31 January) with an in-app reminder, since late entries of December permits are common.
- **Year-end archive:** on close, the system writes an archive folder under `BACKUP_DIR/archives/<year>/`: XLSX and CSV exports per module (drafts flagged), the print-event ledger, the number ledger, the year's reports, and a `manifest.json` with SHA-256 checksums, plus a fresh database snapshot. A **Verify archive** action re-checks the checksums.
- **Optional extension:** effective dates on classifications, so a record keeps the label that applied when it was issued.

### Acceptance (workstream C)

- Two encoders requesting the next number at the same moment receive different numbers.
- A closed year rejects edits, deletes and new dated records, and a recorded correction by ZA succeeds and is audited.
- The archive verifies, and tampering with a file makes verification fail.

---

## 7. Workstream D — Reports, attachments and Level 2 templates (Phases 8–10)

### 7.1 Phase 8 — Reports

Built-in set (no custom report builder):

| Report | Notes |
| --- | --- |
| Monthly and annual summary per module | Counts, LC collection total, drafts versus complete |
| By barangay and by classification | Counts and areas |
| LC outcomes | Granted, denied, awaiting decision. **ZA only**, matching the existing dashboard rule |
| Turnaround time | Application to decision or issue. Add a `decided_at` column set when a Decision is first recorded, backfilled from the audit log where available. Imported records without a timestamp are excluded and counted separately |
| **Term-closing report** | All of the above across an administration's date range, per year, as the outgoing-administration summary |
| Year-end report | Included in the year archive |

- Output: on-screen table and simple bar charts (hand-built SVG, no new library), **printable with the office letterhead from the administration profile** (reuses the print engine), and XLSX export.
- Access: Monitoring and ZA. Encoders keep the existing dashboard. Admin and IT Admin have none. Decision-based figures stay ZA-only, and the export redaction rules apply.
- Reports use complete records only by default, with an "include drafts" option, like exports.

### 7.2 Phase 9 — Attachments

- **Storage:** `data/attachments/` using content-addressed filenames (SHA-256), with an `attachments` table (module, record, kind such as `signed_copy`, `supporting`, `other`, original name, type, size, hash, visibility, uploader, time, soft delete, note).
- **Rules:** PDF, JPG, PNG only. Check the file signature, not just the extension. Max 10 MB each and 20 per record. Downloads are sent with `nosniff` and a sandbox CSP header. No SVG or HTML.
- **Access:** record roles see attachments by default. ZA can mark one ZA-only (hidden entirely from others, like ZA fields). Uploader can delete within a short window, ZA any. Deletion is soft and audited. Never exposed on the public verify page. Admin has none.
- **Backups must include attachments.** Today a backup is a database snapshot only. Extend the backup and the year archive to copy attachment files (content addressing makes this incremental), and add an **integrity check** that lists records whose attachment file is missing. Add disk-usage and free-space figures to the Admin home (sizes only, no record data).
- **Antivirus:** the app does not scan files. Recommend the PC's antivirus covers `data/attachments/` and document this.
- **Link to the import plan:** a "signed copy attached" indicator can support the ZA's "issued before this system" decision.
- UI: drag-and-drop and multi-file upload, thumbnails and a PDF viewer inside the same origin, large buttons and plain wording.

### 7.3 Phase 10 — Level 2 templates (full redesign without a developer)

For a redesign that Level 1 can't express.

- **HTML template upload** with logic-less placeholders (`{{record.owner}}`, `{{signatory.mayor.name}}`, `{{qr}}`). HTML and CSS only. Scripts, event attributes, external URLs, iframes and forms are stripped or rejected.
- **Lint on upload:** unknown placeholders, missing required ones, and overflow risks are reported in plain language.
- Same versioning, effective dates, preview and rollback as Level 1. A Level 2 template can be a **full-mode** document. Overlay mode stays Level 1 because it depends on exact positions.
- **Optional later:** a **Download as Word** merge export from an uploaded `.docx` with merge fields, for offices that prefer Word. Printing from Word then happens outside the system, so the print history can only record the export. It needs an extra offline library and is deferred.

---

## 8. Data summary (new tables)

`assets`, `office_profile`, `administrations`, `signatory_terms`, `printer_profiles`, `print_templates`, `print_template_versions`, `print_events`, `numbering_schemes`, `numbering_counters`, `number_ledger`, `closed_years`, `attachments`, plus a `decided_at` column on LC. Each is created in the phase that needs it.

---

## 9. Cross-cutting test plan

- Effective-dating: administration, signatory, template and numbering resolution on both sides of a switch date, overlaps, gaps and back-dated historical entries.
- Immutability: activated template versions, used assets and print events cannot be altered or deleted.
- Permissions on every new route: ZA, Monitoring, Encoder, Admin, IT Admin, including direct API calls.
- ZA-only content (Decision on prints, ZA-only attachments, outcome reports) never reaches non-ZA responses, previews or downloads.
- Template schema bounds, malicious Level 2 input, oversized and wrong-type uploads.
- Numbering concurrency, import counter catch-up, and the number ledger.
- Year close: blocks, corrections, reopen, archive verification, and import into a closed year.
- Backup and restore **with attachments**, then the integrity check.
- Migrations from a populated database, with a pre-migration snapshot.
- Manual rehearsal: print the calibration page and each template on the real printers, on blank paper and on the real pre-printed forms.

---

## 10. Phasing at a glance

| Phase | Deliverable | Depends on |
| --- | --- | --- |
| 1 | Foundation: assets, effective-dating, permissions, fonts | — |
| 2 | Administration profile and signatories | 1 |
| 3 | Print setup and alignment (paper presets, printer profiles, calibration, checklist) | 1 |
| 4 | Level 1 templates, both modes, editor, versions | 2, 3 |
| 5 | Official printing, print events, as-issued reprints, certified copy | 4 |
| 6 | Configurable numbering and ledger | 1 |
| 7 | Year switcher, Close year, archive | 6 (and 8 for the report bundle) |
| 8 | Reports with letterhead | 2, 5 |
| 9 | Attachments and backup extension | 1 |
| 10 | Level 2 HTML templates | 4, 5 |

Phases 3, 6 and 9 do not depend on each other and can run in parallel if more than one agent is working. The recommended order is 1, 2, 3, 4, 5, then 6, 7, 8, 9, 10.

---

## 11. Agent prompts

### Prompt 0 — Ground rules (paste first)

```
You are working on the OCPDC Zoning app (Node/Express + SQLite via node:sqlite, React client, offline, LAN only). Read CURRENT-STATE_1.md, README.md and LONG-TERM-ADAPTABILITY-PLAN.md first.
1. Never touch the production database. Use a scratch database and scratch data folders (including data/assets and data/attachments).
2. Do not weaken: ZA-only redaction for non-ZA roles (apply it to every new table, preview, print, report and download), Admin and IT Admin having no record access, sticky-complete, autosave, deriveStatus() as the only source of record status, server-side validation, audit logging.
3. No external services, fonts, scripts or images: CSP stays default-src 'self'. Bundle everything.
4. Anything that changes with politics, law or the calendar is effective-dated DATA. Activated template versions, assets and print events are immutable.
5. Server enforcement first, UI second. Shared Zod schemas for every JSON layout or config.
6. Plain, large-print-friendly wording in all new UI. Many users are older and not tech-comfortable.
7. Each phase adds its own migration with the next free number (confirm the actual current version first); pre-migration snapshot stays automatic.
8. Small commits; run the full test suite after each prompt; report what you could not verify.
9. If reality contradicts the plan, STOP and report.
```

### Prompt 1 — Recon and foundation

```
Phase 1. First, read-only: report (a) how /print/:module/:id and the QR label currently work (the state report says ZA only in one place and every record role in another; tell me what the code does), (b) how Settings, permissionsFor(), the audit log, export and the CSP are structured, (c) the actual schema version and migration conventions, (d) what an existing label print route would need to be reused by the print engine. List risks and a file-level plan. Stop and wait for my approval.
Then implement the shared foundation from plan section 3: immutable content-addressed asset storage and upload route (ZA only; PNG/JPEG/WebP, 2 MB, signature check), resolveAsOf() with gap/overlap reporting, bundled fonts, the new permission flags, audit helpers for create/change/activate/retire, and the migration. Tests for asset limits, immutability, resolveAsOf edge cases and the permission matrix.
```

### Prompt 2 — Administration profile and signatories

```
Phase 2. Implement plan section 4: office_profile, administrations and signatory_terms (independent time ranges, acting modes), Settings screens for ZA, scheduled activation by effective date, preview-as-of-date, gap/overlap/expiry warnings, historical entries, retire-not-delete, and use of the profile on the verification page and the QR label header. ZA only: Admin and IT Admin get 403 on these routes and screens, and changes are visible in the system audit. Tests per the acceptance list, including an OIC override and an automatic switch on the effective date.
```

### Prompt 3 — Print setup and alignment

```
Phase 3. Implement plan section 5.2: paper presets (A4, Letter, Legal 8.5x13, custom), print CSS in mm with @page margin 0, printer_profiles (offset x/y mm, scale %, notes) managed by ZA and remembered per browser, the calibration page (rulers, crosshairs, 10 mm grid, test boxes), the sample-record-on-plain-paper check print, the large-type print setup checklist, and the optional form-guide background (uploaded reference scan, never printed on the real form). Offsets apply as a transform so templates never change. Provide a short large-print "How to calibrate" help page. Tests where possible; otherwise a manual checklist run on the scratch instance.
```

### Prompt 4 — Level 1 template engine and editor

```
Phase 4. Implement plan section 5.3: print_templates and immutable print_template_versions, a shared schema for layout JSON with bounds on every number, the field registry per module, full and overlay renderers sharing one engine, shrink-to-fit and overflow warnings, the form-based editor with live preview (arrow-key nudging, optional form guide), preview with sample data and with a real record (ZA only), draft/activate with an effective date, rollback, and "duplicate as new version". Build first layouts from the scans the office supplied (I will provide them). ZA-only fields must never render for non-ZA. Tests: schema bounds, versioning immutability, resolution by effective date, ZA-only field exclusion, both modes rendering the same data.
```

### Prompt 5 — Official printing, history and reprints

```
Phase 5. Implement plan section 5.4: print_events, official print rules (complete record; LC needs Granted; ZA only), the first-print confirmation panel showing who will sign and the date basis with Change, original snapshot of data/signatories/header/template, reprint as originally issued vs print current (separate events), changed-since banner, history panel on the record page, certified true copy, optional "Reprinted" note for full mode only, watermarked drafts for non-official preview, and "Which administration signed this?" for records with no print history. Enforce every rule on the server including direct API calls. Tests per the acceptance list.
```

### Prompt 6 — Configurable numbering

```
Phase 6. Implement plan section 6.1: effective-dated numbering_schemes and counters, explicit "Use next number" inside a transaction (concurrency test with two simultaneous requests), manual numbers that advance the counter, pattern-mismatch warnings (non-blocking), import counter catch-up, the number ledger with reasons for deleted/voided numbers, and the next-number hint on the form and registry. Existing free-text numbering and the unique normalised index must keep working unchanged.
```

### Prompt 7 — Year switcher and Close year

```
Phase 7. Implement plan section 6.2: year switcher and dynamic module titles; closed_years; the pre-close checklist; archived-draft locking; read-only enforcement with 422 year_closed for edits, deletes, new dated records and imports; ZA corrections with reason; reopen with reason; optional close-on date reminder; the year-end archive under BACKUP_DIR/archives/<year>/ with manifest.json checksums, per-module XLSX/CSV, ledgers and a fresh DB snapshot; and a Verify archive action. Verification and QR must keep working for closed years. Tests per the acceptance list.
```

### Prompt 8 — Reports

```
Phase 8. Implement plan section 7.1: the built-in reports, the decided_at column (set when a Decision is first recorded, backfilled from the audit log where possible, with unknowns counted separately), on-screen tables with hand-built SVG bar charts, printing through the print engine with the administration letterhead, XLSX export, and the term-closing report over an administration's date range. Monitoring and ZA only; decision-based figures ZA-only; reuse export redaction. Tests for access, redaction, counts and date ranges.
```

### Prompt 9 — Attachments and backup extension

```
Phase 9. Implement plan section 7.2: attachments table and content-addressed storage, signature-checked PDF/JPG/PNG uploads with size and count limits, nosniff and sandbox CSP on downloads, visibility (record roles or ZA-only, with ZA-only hidden entirely from others), soft delete with audit, drag-and-drop UI with thumbnails and an in-app PDF view. Extend the daily backup, manual backups and the year archive to include attachment files incrementally, add the missing-file integrity check, and add size and free-space figures to the Admin home without exposing record data. Never expose attachments on /verify or to Admin. Tests including backup then restore then integrity check.
```

### Prompt 10 — Level 2 HTML templates

```
Phase 10. Implement plan section 7.3: HTML template upload with logic-less placeholders, a strict sanitiser (no scripts, event attributes, external URLs, iframes or forms), plain-language lint on upload, the same versioning/effective dates/preview/rollback as Level 1, full mode only. Include adversarial tests (script tags, remote images, CSS url() to external hosts, oversized files). Do NOT implement the Word merge export unless I ask.
```

### Prompt 11 — Rehearsal and docs

```
Final phase. On a scratch database with the office's real logos, signatories and scans: set up a past and a future administration, switch the effective date and show the signatory change on a new print while a reprint as issued is unchanged; calibrate a printer profile; print one record in both modes; reserve numbers concurrently; close and reopen a test year and verify the archive; generate each report; attach a scan, back up, restore and run the integrity check. Report timings and anything unverified. Update README.md and CURRENT-STATE.md (and fix the existing inconsistencies in schema version, test counts, print-route access and the retired QR-preference smoke section). Write a large-print one-page guide each for: "Changing the mayor or signatory", "Printing on pre-printed forms", "Calibrating a printer", "Closing the year".
```

---

## 12. Checkpoints

| After | You check |
| --- | --- |
| Prompt 1 | The recon report matches how the system really behaves; approve the plan |
| Prompt 2 | A future-dated administration switches over by itself on its date |
| Prompt 3 | One printer can be calibrated by a non-technical person in under ten minutes |
| Prompt 4 | Both modes reproduce the current paper layouts closely enough, from the scans |
| Prompt 5 | A reprint as issued never shows a later mayor; only ZA can print official copies |
| Prompt 6 and 7 | Numbers never collide; a closed year really is locked; the archive verifies |
| Prompt 8 | Reports match the office's own manual totals |
| Prompt 9 | A restored backup brings back every attachment |
| Prompt 10 | A deliberately malicious template is rejected |
| Prompt 11 | The four large-print guides can be followed by someone new |
