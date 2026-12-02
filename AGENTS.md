# Project instructions

OCPDC Zoning — an offline-first zoning records system for the City of Laoag:
Node 24 + Express + `node:sqlite` on the server, React + Vite in `client/`.
The office runs it on a LAN PC; there is no cloud dependency.

## Commands

```bash
npm install
npm run dev        # API :8080 + Vite :5173 with hot reload
npm test           # node:test API/unit suite (~20 s), uses .test-data/
npm run test:e2e   # Playwright browser flows, isolated API :8099 + Vite :5199
npm run build      # production client into dist/
npm start          # serve the built client and the API on :8080
npm run restore -- <backup-file> [--yes]
node scripts/loadtest.js http://127.0.0.1:8090 300 15   # optional smoke probe
```

- `npm test` runs every file under `tests/` in its own process. It never touches
  `data/zoning.db`.
- `npm run test:e2e` starts its own scratch database under `.test-data/e2e/` and
  deletes it first. Run `npx playwright install chromium` once on a new machine.
- Server changes need a restart; client changes hot-reload.

## Rules that keep the system correct

- **Never point tests at the real database.** Use `.test-data/` paths and remove
  them afterwards.
- **Schema changes are new migrations.** Append a numbered step in
  `server/migrations.js`; never edit an applied one. A pre-migration snapshot is
  written automatically.
- **Printing geometry is millimetres from the top-left.** Template positions and
  PDFKit both measure from the top-left, so there is no `pageHeight - y`. Keep
  the conversion in `shared/printGeometry.js` and cover changes in
  `tests/printing-geometry.test.js`.
- **Password policy lives in `server/passwords.js`.** The client hints in
  `Register.jsx`, `ChangePassword.jsx` and `Users.jsx` must match it.
- **Backups must verify.** `server/snapshot.js` reopens every snapshot and runs
  `PRAGMA integrity_check`; do not report a backup as successful without it.
- **Audit rows are hash-chained.** Write them through `recordAudit` so
  `prev_hash`/`entry_hash` stay valid; `verifyAuditChain` reveals tampering.
- **Password history is enforced.** Any password change or admin reset must use
  `passwordProblem` and `passwordReused` before updating the hash.
- **Workflow helpers:** ZA inbox in `server/routes/za.js`, consistency checks and
  the OP repair in `server/checks.js`, bulk review in `server/review.js`.
- **Never mount record-access middleware at `/api`** — it would block admin
  routes mounted after it. Record routers mount under their own prefixes.
- **Printing templates** snapshot the previous layout through `snapshotLayoutVersion`
  before each save (30 kept per module). Restores and full-page PDFs (`mode: 'full'`)
  are audited through `recordPrint`.
- **QR scans** are counted in `qr_scans` on token verification; the public/office
  switch is the `verify_public` setting and overrides `VERIFY_PUBLIC`.
- **Roles stay server-enforced.** Client-side permission checks are only
  affordances; every route repeats them.
- Keep dependencies and the lockfile in place; prefer editing existing files.
