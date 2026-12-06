# OCPDC Zoning — Windows Office-LAN Server Runbook

This guide turns one designated **Windows PC** into the office zoning server.
It starts automatically when the PC turns on (before anyone signs in), stays
inside the office LAN, and needs **nothing installed on staff PCs** — staff
just open the server address in a browser.

---

## 1. Before you start

1. **Place the folder on a local disk**, e.g. `C:\zoning`.
   - Do **not** put it inside OneDrive, Dropbox, or a network share.
2. **Install Node.js 24 LTS (or newer)** using the Windows `.msi` installer
   from https://nodejs.org (installed for all users under `C:\Program Files\nodejs\`).
3. **Prepare a separate backup device** (second internal drive or dedicated USB
   drive, e.g. `E:\ZoningBackups`) so backups survive a disk failure.
4. **Reserve the PC's LAN IP in the office router** (DHCP reservation) and
   confirm there is **no port forwarding** or UPnP pointing at this PC.

---

## 2. One-step setup (GUI or command line)

### Option A: Server Manager GUI (easiest)

Double-click **`OCPDC Server Manager.cmd`** in the `C:\zoning` folder and
accept the Administrator prompt. Your browser will open the local Server Manager
dashboard (`127.0.0.1`, accessible only on this PC) where you can:

- Click **Make This PC the Server** (with a folder picker for your backup mirror drive)
- **Start / Stop / Restart** the server and open the Zoning app
- **Back Up Now**, **Verify Integrity**, or **Restore** a backup
- **Update** from Git or an offline USB folder (with automatic rollback)
- Edit `.env` settings and inspect live logs
- Click **Remove This PC as Server** whenever you want to move the server to another PC (your database and backups are kept safely on disk)

### Option B: PowerShell command line

Open PowerShell in the `C:\zoning` folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\windows\setup.ps1 -MirrorDir E:\ZoningBackups
```

*(If you don't have the mirror drive ready yet, omit `-MirrorDir` and re-run the
command later — `setup.ps1` is safe to run more than once.)*

What `setup.ps1` does:
- Checks administrator rights, Node.js 24+, disk space, and port `8080`.
- Detects the office LAN IP, warns if it is DHCP, and ensures Windows treats the
  office network as **Private** (required for the LAN-only firewall rule).
- Creates `.env` from `.env.example` without overwriting an existing `.env`.
- Installs dependencies (`npm ci`) and builds the client (`npm run build`).
- Restricts `data\` (and backup folders) to Administrators and the server account.
- Opens TCP `8080` in Windows Firewall for **LocalSubnet on Private/Domain profiles only**.
- Disables AC sleep/hibernate and Fast Startup so the startup task always runs
  when the PC is powered on.
- Registers two Task Scheduler tasks under `\OCPDC\`:
  - **`OCPDC Zoning Server`** — runs `scripts\serve.js` at system startup (restarts
    automatically on crash, logs to `data\logs\server.log` with 5 MB rotation).
  - **`OCPDC Zoning Backup Check`** — runs every morning at 8:30 AM to verify
    backup freshness and SQLite integrity, logging to `data\logs\backup-check.log`
    and Windows Event Viewer (`Application`, source `OCPDC Zoning`).
- Starts the server and waits for `/api/health`.

After setup completes:
1. Open the printed `http://<server-ip>:8080` address and create the first
   administrator account (if the database is empty).
2. Go to **Settings → Database & backups → Back up now**.
3. Reboot the server PC once and confirm the app comes back without anyone signing in.

---

## 3. Everyday operations

All commands are run from `C:\zoning`:

| Task | Command |
|---|---|
| Check server & backup health | `powershell -ExecutionPolicy Bypass -File deploy\windows\status.ps1` |
| Check health + verify newest backup integrity | `powershell -ExecutionPolicy Bypass -File deploy\windows\status.ps1 -Verify` |
| Take a verified backup now | `powershell -ExecutionPolicy Bypass -File deploy\windows\backup-now.ps1` |
| Restore a backup | `powershell -ExecutionPolicy Bypass -File deploy\windows\restore.ps1` |
| Update from git (with auto-rollback) | `powershell -ExecutionPolicy Bypass -File deploy\windows\update.ps1` |
| Update from a USB folder (with auto-rollback) | `powershell -ExecutionPolicy Bypass -File deploy\windows\update.ps1 -From E:\zoning-release` |
| Remove this PC as server (keeps data & backups) | `powershell -ExecutionPolicy Bypass -File deploy\windows\uninstall.ps1` |

### Logs
- Server log: `data\logs\server.log` (up to 5 rotated files, 5 MB each)
- Daily backup check log: `data\logs\backup-check.log`
- Setup summary: `data\logs\setup-summary.txt`
- Windows Event Viewer: **Windows Logs → Application**, source **OCPDC Zoning**

---

## 4. Replacing a failed server PC

1. Copy the zoning folder to `C:\zoning` on the replacement Windows PC (or clone
   from git) and install Node.js 24 LTS.
2. Run `deploy\windows\setup.ps1 -MirrorDir E:\ZoningBackups`.
3. Plug in the backup mirror drive and run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy\windows\restore.ps1 -File E:\ZoningBackups\<newest-file>.db
   ```
4. Update the router's DHCP reservation so the replacement PC gets the same LAN
   IP (so staff bookmarks and any printed QR codes keep working).
5. Run `deploy\windows\status.ps1 -Verify` and confirm records open normally.

---

## 5. One-page staff guide

- **Address:** Open your browser and go to the bookmarked address
  (`http://<server-ip>:8080`, shown in `data\logs\setup-summary.txt`).
- **No install needed:** Everything runs in Chrome or Edge on the office network.
- **Signing in:** Use your own account — never share passwords. Sessions sign out
  automatically after 30 minutes of inactivity.
- **QR scanning:** Use the office USB QR/barcode scanner (it types straight into
  the scan/paste box over plain HTTP).
- **If the page won't load:** Confirm the server PC is powered on and connected
  to the office LAN, then contact the designated server owner.
