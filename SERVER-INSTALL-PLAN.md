# OCPDC Zoning: "Install and It's the Server" Plan

**Goal:** One office PC becomes the zoning server by running a single setup step. Office staff use a browser on the LAN. Field staff reach the same server through Tailscale. No staff PC needs anything installed.

**Based on:** `CURRENT-STATE.md` (22 Nov 2026). The app is feature-complete. What is missing is packaging, deployment, remote access and operations. Nothing here requires new zoning features.

**Assumptions to verify against the repo:** `npm run build` outputs `dist/`; `npm start` runs `server/index.js`; the environment variables in the Runbook (`BASE_URL`, `PORT`, `HOST`, `DB_PATH`, `BACKUP_DIR`, `BACKUP_RETENTION`, `SESSION_IDLE_MINUTES`, `TRUST_PROXY`, `BACKUP_MIRROR_DIR`) are accurate.

---

## 0. Decisions needed first

| # | Decision | Options | Recommendation |
|---|----------|---------|----------------|
| D1 | Server PC operating system | Windows / Ubuntu Server | Ubuntu Server + Docker Engine if the PC can be dedicated; otherwise Windows (see D2) |
| D2 | Runtime on Windows | Docker Desktop / Node as a service (WinSW or NSSM) | Node as a service is simpler and has fewer moving parts; Docker Desktop needs WSL2 and licensing review for a government office |
| D3 | Remote access | Tailscale on host / Tailscale sidecar container / Headscale (self-hosted) | Tailscale on the host with `tailscale serve` for HTTPS |
| D4 | Public QR verification | Office/tailnet only / expose only `/v/` publicly / separate public host | Decide **before** printing QR labels with a final `BASE_URL` |
| D5 | Off-machine backup target | Second internal drive / external drive / NAS | A physically separate device, not a second folder on the same disk |
| D6 | Tailscale plan | Free tier / paid / Headscale | Check current user limits; 13+ workers on personal devices may exceed the free tier |
| D7 | Who owns backups and restore drills | Named person | Must be a person, not "IT" |

---

## 1. Target architecture

```
Office PCs (browser) ──LAN──┐
                            ├──> Server PC :8080  (Docker or service)
Field staff (browser) ──Tailscale──┘      │
                                          ├─ data/zoning.db   (live DB, local disk only)
                                          ├─ data/backups/    (verified snapshots)
                                          └─ BACKUP_MIRROR_DIR → second device
```

Principles:

- The live SQLite database stays on the server's local disk. Never on a network share, never bind-mounted from Windows into a Linux container.
- Backups use the app's own verified snapshot feature, never file copies of a running database.
- The server is not exposed to the public internet. Remote access goes through Tailscale only.

---

## 2. Phases

### Phase 1: Safety net (before any deployment work)

| Task | Done when |
|------|-----------|
| `git init`, first commit, `.gitignore` for `data/`, `.env`, `.test-data/`, `.test-import/` | Repo exists; no database or secrets committed |
| Tag the current state as `v-handover-2026-11-22` | Tag exists |
| Remove or lock down old snapshots that contain password hashes (see gap #20) | Verified |
| Copy `data/zoning.db` (with the server stopped) to a safe location as the "known good" baseline | Baseline copy exists and opens |

### Phase 2: Packaging

**2A. Docker route (Linux, or Windows with Docker Desktop)**

`Dockerfile` (starting point, adjust to the real repo):

```dockerfile
FROM node:24-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 \
    DB_PATH=/data/zoning.db BACKUP_DIR=/data/backups
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY server ./server
# also copy anything else needed at runtime (bundled fonts, templates)
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
```

`docker-compose.yml`:

```yaml
services:
  zoning:
    build: .
    restart: unless-stopped
    ports:
      - "8080:8080"
    environment:
      BASE_URL: "${BASE_URL}"
      BACKUP_MIRROR_DIR: /mirror
      BACKUP_RETENTION: "30"
      SESSION_IDLE_MINUTES: "30"
      TRUST_PROXY: "${TRUST_PROXY:-0}"
    volumes:
      - zoning-data:/data            # live DB: named volume, NOT a Windows bind mount
      - ${MIRROR_PATH}:/mirror       # backup copies only (plain files are safe here)
volumes:
  zoning-data:
```

Rules:

- The live database lives in a **named volume**. SQLite WAL mode relies on shared-memory files that are unreliable across the Windows/Linux VM file boundary.
- The mirror folder may be a normal bind mount, because it only holds finished snapshot files.
- `.env` is created by the setup script and is never committed.

**2B. Windows service route (if D2 = no Docker)**

- Install Node 24+ on the server PC.
- Wrap `node server/index.js` as a service using WinSW or NSSM: automatic start, restart on failure, runs as a dedicated low-privilege account.
- Working directory and `data/` on a local disk (not a network drive, not OneDrive-synced).
- Same `.env` variables, loaded by the service config.

**Acceptance for Phase 2:** from a clean machine, one command builds and starts the app; `/api/health` returns OK; killing the process or rebooting the PC brings it back without anyone logging in.

### Phase 3: The "make this machine the server" setup script

One script (`setup.ps1` for Windows, `setup.sh` for Ubuntu). It must be safe to run twice.

| Step | What it does |
|------|--------------|
| 1. Preflight | Check OS, admin rights, free disk space, Docker (or Node 24+) present and running, port 8080 free |
| 2. Detect identity | Read hostname and LAN IP; warn if the IP is not reserved or static |
| 3. Create `.env` | Set `BASE_URL`, `MIRROR_PATH`, `TRUST_PROXY`; refuse to overwrite an existing `.env` without confirmation |
| 4. Firewall | Allow port 8080 from the office subnet only |
| 5. Start | `docker compose up -d --build` (or install and start the service) |
| 6. Wait for health | Poll `/api/health` up to 60 seconds; show the log tail on failure |
| 7. Schedule checks | Register a weekly task that confirms the newest backup exists, is recent, and passes integrity check |
| 8. Print summary | Server URL, Tailscale URL (if set up), where backups go, next steps (create first account) |

Companion scripts:

| Script | Purpose |
|--------|---------|
| `update` | Take a verified backup, pull/rebuild, restart, check health, **roll back automatically if health fails** |
| `backup-now` | Trigger a verified snapshot and copy it to the mirror |
| `restore` | Wraps the existing `npm run restore`: stop server, restore chosen snapshot, remove stale `-wal`/`-shm`, start, check health |
| `status` | Show health, schema version, last backup time, disk space, uptime |

The first-run page (first account created on an empty database) stays as the in-app wizard. The script only prepares the machine.

### Phase 4: Tailscale remote access

1. Install Tailscale on the server PC and sign in with an organization account (not a personal email).
2. Give the machine a clear name (for example `zoning-server`).
3. Run `tailscale serve --bg 8080` to expose HTTPS at the `*.ts.net` name inside the tailnet.
4. Set `BASE_URL` to the address people will actually use, and set `TRUST_PROXY` correctly for the serve proxy.
5. Verify, with a test account, that these still work behind the proxy:
   - login lockout counts per account or client, and one user's failures do not lock out everyone (requests now arrive from localhost);
   - the same-origin check accepts the `.ts.net` hostname and the LAN address;
   - session cookies behave over HTTPS (consider `secure: true` when served over HTTPS only; gap #14).
6. Tailscale access rules (ACLs): workers can reach only the zoning server, port 8080, nothing else on the tailnet.
7. Turn on device approval and key expiry. Remove a worker's device from the tailnet when they leave.
8. Write a one-page worker guide: install Tailscale, sign in, open the URL.

**Acceptance:** a phone on mobile data, with Tailscale on, can log in and save a draft; the same phone with Tailscale off cannot reach the server.

### Phase 5: QR verification decision (D4)

The `/v/<token>` pages are public by design, but a citizen scanning a QR code is not on your tailnet.

| Option | Result | Risk |
|--------|--------|------|
| A. Office/tailnet only | QR works only for staff | Citizens cannot verify |
| B. Expose only `/v/` publicly (Tailscale Funnel or a small reverse proxy that forwards that path and nothing else) | Citizens can verify | Public attack surface; must be rate-limited and strictly path-limited |
| C. Separate minimal public host that serves only verification results | Server stays private | Needs a one-way publishing mechanism for token status |

**Do not print production QR labels until this is decided and `BASE_URL` is final.** Changing it later makes printed codes point to the wrong place.

### Phase 6: Hardening and operations

| Area | Task |
|------|------|
| Power | BIOS setting "power on after AC loss"; disable sleep and hibernate; UPS sized for a clean shutdown |
| Updates | OS update window outside office hours; automatic restart policy verified after an update reboot |
| Disk | Full-disk encryption (BitLocker or LUKS) to reduce the OS-level access risk (gap #11) |
| Folder access | Restrict `data/` and backup folders to the service account and named admins |
| Network | Reserve a fixed IP on the router; set a local hostname |
| Backups | Mirror to a separate device; restore drill on a copy; test "server PC dies, restore on another PC" once |
| Monitoring | Weekly status check; alert someone if the last backup is older than 48 hours |
| Accounts | Remove default or test accounts; confirm nobody shares logins; review the audit log monthly |
| Privacy | Confirm Data Privacy Act (RA 10173) obligations for remote access, retention, and breach response with the office's data protection officer |

### Phase 7: Validation before going live

| Test | Pass criteria |
|------|---------------|
| Production copy migration | Copy of `zoning.db` upgrades to the current schema; record counts match; collection total matches (₱2,066,196.86 for the merged prototype data) |
| Restore drill | Restore a snapshot on a clean machine; app starts; records and QR tokens intact |
| Power-loss test | Pull the plug during autosave activity; after reboot the app returns on its own and `PRAGMA integrity_check` passes |
| Two-browser conflict test | Merge and `409 field_conflicts` behave as documented |
| Load test | 13+ simulated users autosaving, searching and printing for 30 minutes with acceptable response time and no `database is locked` errors |
| Remote test | Tailscale user from outside the office completes a full record workflow |
| Print calibration | Each printer calibrated once against the real paper stock |
| UAT | Real LC/ZC sheets imported; the 209 review items triaged by the Zoning Administrator |
| Role check | Each role (Administrator, Encoder, Monitoring, Zoning Administrator) tried on the live server |

### Phase 8: Rollout

1. Pilot with 2 or 3 staff for one week, with the old process still running in parallel.
2. Fix issues; re-run the restore drill.
3. Move all office staff; keep the previous records for a defined period.
4. Add remote workers one at a time through Tailscale.
5. Hand over the runbook and name the backup owner (D7).

---

## 3. Deliverables checklist

- [ ] Git repository with tagged baseline
- [ ] `Dockerfile` and `docker-compose.yml` (or Windows service wrapper)
- [ ] `setup` script (Windows and/or Ubuntu)
- [ ] `update`, `backup-now`, `restore`, `status` scripts
- [ ] `.env.example` documenting every variable
- [ ] Tailscale ACL policy file
- [ ] Worker guide: office use and remote use (one page each)
- [ ] IT runbook: install, update, restore, replace the server PC
- [ ] Test report covering Phase 7

---

## 4. Risks

| Risk | Impact | Mitigation |
|------|--------|-----------|
| Live DB on a Windows bind mount or network share | Corruption or locking errors | Named volume or local service folder only |
| Single office PC fails | Everyone is down | Tested restore on a second PC; documented replacement steps |
| Backups only on the same disk | Total loss if the disk fails | Mirror to a separate device (D5) |
| Power loss mid-write | Damaged database | UPS, WAL mode, integrity check after reboot |
| `TRUST_PROXY` / origin guard misconfigured behind Tailscale | Lockouts or rejected logins | Test in Phase 4 before real users |
| QR labels printed with the wrong `BASE_URL` | Dead codes on issued certificates | Settle D4 first |
| Admin or IT can read `data/` at OS level | Confidentiality of records | Disk encryption, folder permissions, audited access |
| Tailscale user limits or pricing | Remote access blocked for some staff | Check D6 early; Headscale as fallback |
| Single-process SQLite write load | Slow saves at peak | Load test (Phase 7) before rollout |

---

## 5. Suggested order and effort

| Order | Phase | Rough effort |
|-------|-------|--------------|
| 1 | Decisions D1 to D7 | 1 meeting |
| 2 | Phase 1: safety net | Half a day |
| 3 | Phase 2: packaging | 1 to 2 days |
| 4 | Phase 3: setup script | 2 to 3 days |
| 5 | Phase 4: Tailscale | 1 day |
| 6 | Phase 5: QR decision and build | 1 to 3 days depending on the option |
| 7 | Phase 6: hardening | 1 to 2 days |
| 8 | Phase 7: validation | 3 to 5 days |
| 9 | Phase 8: rollout | 2 to 3 weeks of pilot |

These are estimates for one developer who knows the codebase. They do not include waiting on office decisions or hardware.
