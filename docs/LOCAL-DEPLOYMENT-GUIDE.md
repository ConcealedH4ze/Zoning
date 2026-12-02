# Local Deployment and Remote Access Guide

This guide explains how to set up and run the OCPDC Zoning system on a single office computer at minimal or zero software cost, and how staff can reach it safely from home or in the field. It is written in plain language for an office IT administrator. Nothing in this guide has been tested on the office hardware itself, so every verification step should be performed during installation on the actual office machine.

---

## 1. What the Office Is Building

The office is setting up one dedicated, always-on office computer to act as the central host for the zoning system. That single computer runs the web application, stores the SQLite database containing all Locational Clearances, Occupancy Permits, Zoning Certificates, and Monitoring records, and writes daily verified backups. Staff members do not install the database on their own laptops or phones. Instead, everyone opens a standard web browser on their office desktop, laptop, or phone while connected to the office network—or over a private remote connection when working away from City Hall—and works against the same live records.

---

## 2. What to Prepare

Before beginning installation, prepare the host computer and office environment so the system stays reliable during power interruptions and reboots.

- **Operating system:** Windows 10 Pro or Windows 11 Pro (recommended for easy local administration and Remote Desktop), or a Linux equivalent such as Ubuntu Server 24.04 LTS.
- **Hardware:** At least 8 GB of memory (RAM) and a solid-state drive (SSD) so database reads, Excel imports, and PDF certificate generation remain fast.
- **Network connection:** Connect the host computer to the office router or switch with a wired Ethernet cable rather than Wi-Fi so the connection never drops silently.
- **Fixed local address:** Ask LGU IT to assign a static local network address or a permanent DHCP reservation for this computer so bookmarks and printed QR codes always point to the same machine.
- **Power protection:** Plug the host computer and the office network switch or router into an uninterruptible power supply (UPS) so sudden brownouts do not corrupt in-progress work or cut off staff mid-save.
- **Power settings:** Disable automatic sleep and hibernation on the host computer in Windows Power & Sleep settings (set both plugged-in screen-off behavior as needed, but set computer sleep to Never) so the server stays reachable all day and overnight for the automatic backup.
- **Runtime software:** Download and install the official Node.js 24 Long Term Support (LTS) installer for Windows (or Linux). Node.js 24 includes built-in SQLite support, so no separate database server or compiler is needed.
- **Backup storage:** Attach a second physical drive (such as an internal secondary hard drive or dedicated external USB drive) or prepare a dedicated network shared folder on another office machine for backups.

---

## 3. First Installation

Follow these steps in order on the host computer.

1. **Install Node.js 24:** Run the official Node.js 24 LTS installer and accept the default options, including adding Node.js to the system path. Success looks like the installer finishing without errors and a newly opened terminal window recognizing the Node.js runtime as version 24 or newer.
2. **Copy the project folder:** Copy the complete OCPDC Zoning project folder to a permanent location on the host computer, such as a dedicated folder on the main drive, excluding any temporary test folders or old personal databases. Success looks like seeing the server, client, shared, deploy, and scripts folders together with the project manifest file inside that permanent folder.
3. **Install dependencies:** From inside the project folder, run the project's package installation step so all required server and client libraries are downloaded and placed locally. Success looks like the installation finishing with a summary of installed packages and no error messages.
4. **Build the client:** Run the client production build step so the React screens, fonts, icons, and styles are compiled into the distribution folder for offline serving. Success looks like the build completing with a message confirming the bundled assets were written to the distribution folder.
5. **Start the server once by hand:** Launch the server manually from the project folder to confirm it starts cleanly, applies any database migrations, and prints the local network address and QR link address. Success looks like the server staying running without crashing and displaying the listening port and local network address in the startup log.
6. **Open the health page:** Open a web browser on the host computer (and then on a second office computer) and visit the server's health status address. Success looks like the browser displaying a confirmation that the service is healthy and reporting the current database and backup status.
7. **Create the first administrator:** Open the main application address in the browser. On an empty database, the sign-in screen presents the first-time setup option. Choose to create the Zoning Administrator account (or choose Administrator if you only want a system-management account with no access to zoning records), fill in a real name, username, and a strong password, and submit. Success looks like being signed in immediately to the workspace with full user-management access so you can approve future staff registrations.

---

## 4. Configuration

Application settings are stored in the environment settings file inside the project folder, copied from the provided example template. After changing any setting, restart the server so the new value takes effect.

- **PORT:** The network port number the web server listens on, which defaults to 8080. Change this only if another program on the same computer already uses port 8080.
- **HOST:** The network interface the server listens on, which defaults to all network interfaces so other computers on the office network can connect. If you later place a reverse proxy on the same machine for public internet access, change this to the local loopback address so the application is not reachable directly from outside.
- **BASE_URL:** The exact web address staff and phones use to reach the server. **This setting is critical because every printed QR code embeds this address.** If you leave it blank, the server tries to use the address from the browser request or its detected local network address. If the server's network address or domain name ever changes, update this setting and restart the server; newly generated or reprinted labels will use the new address, while already-printed paper certificates will continue pointing to the old address until reprinted.
- **BACKUP_DIR:** The folder where the server saves automatic daily backups and pre-restore safety copies. Point this to a second physical drive rather than the same drive that holds the live database.
- **BACKUP_MIRROR_DIR:** An optional second folder—such as another drive or a mounted network share—where the server automatically copies each backup after it passes verification.
- **SESSION_IDLE_MINUTES:** How many minutes of inactivity are allowed before a signed-in user is automatically signed out, which defaults to 30 minutes (minimum 5). Keep this enabled on shared office computers so unattended desks do not stay logged in.
- **VERIFY_PUBLIC:** Controls whether scanned QR token links can be viewed without signing in (the default) or restricted strictly to computers on the office network. The Zoning Administrator can also switch this live in Settings, and that in-app setting overrides the environment file default.

---

## 5. Running the System as a Service

You should never rely on leaving a black terminal window open on the desktop, because closing the window or rebooting after a Windows update would take the system offline. Run the application as a background service instead.

- **Windows Task Scheduler (free, built into Windows):** The project includes a ready-made Task Scheduler template in the deployment folder. Open Task Scheduler, choose to import a task, select the template, update the folder paths to match where you placed the project, and set it to run at system startup under a service or administrator account whether or not anyone is signed in. Configure the task's settings tab so it restarts automatically if it fails.
- **NSSM — Non-Sucking Service Manager (free, open-source):** NSSM wraps the Node.js server as a native Windows Service visible in the standard Windows Services console. It is slightly simpler to monitor and restart than Task Scheduler, automatically starts at boot, automatically restarts the server after a crash, and writes standard output and error logs to a dedicated log file in the data logs folder.
- **Linux systemd (free, built into Ubuntu and most Linux distributions):** If you host on Linux, copy the provided systemd service template into the system services folder, adjust the working folder path, reload the service manager, and enable the service to start at boot. It restarts automatically on crash and sends all logs to the system journal.

**How to confirm it survives a reboot:** After setting up Task Scheduler, NSSM, or systemd, close any manual server windows, restart the host computer completely, wait two minutes without signing in on the host desktop, and then open the health page and the sign-in screen from a different computer on the office network. Check the service log file (or Windows Event Viewer / Task Scheduler history) to confirm a clean startup with no port conflicts.

---

## 6. Network and Firewall

Keep the system confined to the private office network unless remote access is explicitly approved and secured.

- **Private LAN profile:** Ensure the host computer's wired Ethernet connection is marked as a **Private** network in Windows Settings, not Public.
- **Allow only the application port:** In Windows Defender Firewall, create an inbound rule allowing TCP traffic on the configured application port (default 8080) for the Private network profile only. Do not disable the firewall.
- **Never expose port 8080 directly to the internet:** The application serves plain unencrypted HTTP and relies on network boundaries for transport security. Never forward port 8080 on the City Hall internet router directly to the internet.
- **Use HTTPS via a reverse proxy if published:** If LGU IT ever requires public browser access, keep the application bound to the local loopback address and place a reverse proxy (such as Caddy or nginx) in front of it to handle HTTPS certificates on port 443, and enable the proxy-trust setting in the environment configuration.

---

## 7. Backups and Restore

The application protects data using built-in SQLite snapshots rather than raw file copies.

- **Why copying the live database file is unsafe:** The database runs in Write-Ahead Logging (WAL) mode, which means recent changes live in companion WAL and shared-memory files alongside the main database file. Copying only the main database file while the server is running can produce a mismatched or corrupted backup.
- **Automatic daily verified backups:** Once per day after 02:00, the server automatically creates a consistent snapshot in the configured backup folder, reopens it read-only to run SQLite's integrity check, and only counts it as valid if the check passes. If a mirror folder is configured, the verified file is copied there as well. Old snapshots are pruned according to the retention setting (default 30 files).
- **Off-site copy:** A second local drive protects against a single hard drive failure, but not against fire, flood, or theft. Schedule an automated daily copy of the backup folder to another office PC or an approved off-site folder, and restrict folder permissions so only authorized IT and Zoning Administrators can read those files.
- **Quarterly restore drill:** Once every three months, test restoring a recent backup onto a spare computer or a temporary scratch database path using the built-in restore procedure. Confirm that the restore verifies cleanly, removes any stale WAL files, and opens in the browser with recent records intact.

---

## 8. Remote Access Options Compared

If staff need to encode or review records from home or during field inspections, choose a remote access method that matches LGU IT policy.

| Option | Cost | Difficulty | Security & Public Exposure | LGU Approval Needed |
| --- | --- | --- | --- | --- |
| **Tailscale (Recommended)** | Free personal/starter plan | Easy | Very high; encrypted private VPN mesh; app is **never** exposed to the public internet; no router port forwarding | LGU IT approval to install the lightweight VPN client on the host PC and authorized staff devices |
| **Cloudflare Tunnel + Access** | Free tier | Moderate | High; traffic goes through Cloudflare with email-based login gates; exposes a public hostname (not raw port 8080) | LGU IT domain ownership, DNS management in Cloudflare, and approval for cloud-proxied traffic |
| **WireGuard VPN** | Free | Moderate to Hard | Very high; encrypted private VPN; app is not exposed publicly | LGU IT must provide a fixed public IP or configure router port forwarding for the VPN port |
| **ngrok (Free)** | Free tier (limits apply) | Easy | Low for production; exposes a temporary public URL that changes on restart; unsuitable for daily LGU work | Temporary testing approval only; **not recommended** for live zoning records |

**Recommended safest free default:** **Tailscale** is the safest free default for a small LGU office. It requires no public IP address, no router port forwarding, and no domain name, while keeping the zoning server completely invisible to the public internet. Only devices signed into your approved Tailscale network can reach the server, and staff can bookmark the server's private Tailscale address (or set it as the base URL if QR verification only needs to work for connected staff, keeping office-only QR verification in mind).

---

## 9. Security Hardening

Because zoning records, official receipts, and account audit logs are official LGU records, apply both in-app and operating-system protections.

- **Strong, unique passwords:** The application enforces a minimum 12-character password policy, blocks passwords containing your name or username, and prevents reusing the last three passwords.
- **No shared accounts:** Every staff member—including Encoders, Monitoring staff, and Zoning Administrators—must have their own individual account so the audit trail accurately identifies who created, edited, or approved each record.
- **ZA-owned account administration:** Keep user approvals, role changes, and password resets in the hands of the Zoning Administrator and designated Administrator, and disable accounts immediately when staff transfer or leave.
- **Regular audit log review:** Periodically open the Audit log page to confirm the hash chain reports as verified and check for unexpected password resets, backup downloads, or active sessions (and revoke stale sessions when needed).
- **Host operating system hygiene:** Enable automatic Windows security updates (scheduled outside office hours), keep Windows Defender Antivirus active and up to date, and restrict Remote Desktop access to named IT administrator accounts only.
- **Physical security and power:** Place the host computer in a locked office or cabinet with restricted physical access, keep it connected to a working UPS, and maintain a written incident contact sheet (naming the primary Zoning Administrator and LGU IT contact) posted near the machine.

---

## 10. Daily and Monthly Checks

A short, consistent routine keeps the system reliable without requiring deep technical expertise.

| Frequency | What to Check | Where to Look | Healthy Result |
| --- | --- | --- | --- |
| **Daily** | Server health and backup age | Open the server's health page and Admin home | Health reports OK, latest backup is less than 36 hours old, and no low-disk warning appears |
| **Weekly** | Backup mirror & off-site copy | Open the second drive and off-site backup folder | Today's verified backup file is present in both locations |
| **Weekly** | Service logs & free disk space | Check the server log folder and Windows drive properties | No repeating crash loops; comfortable free space on both the main SSD and backup drive |
| **Monthly** | Windows updates, UPS, & user list | Windows Update, UPS battery indicator, and the Users page | Security patches applied, UPS battery healthy, and no unknown or inactive active accounts |
| **Quarterly** | Restore drill | Spare PC or temporary test database | A recent backup restores cleanly and opens in the browser with current records |

---

## 11. Troubleshooting in Plain Language

- **The page does not load on a staff computer:** Check that the host computer is powered on and awake, confirm the service is running in Task Scheduler or Windows Services, and verify the staff computer is on the same office network (or connected to Tailscale if remote).
- **The port is already in use:** Another program—or a second manually started copy of the zoning server—is already using port 8080. Stop the duplicate window or service, or change the configured port number in the environment settings and restart.
- **The firewall blocks other PCs:** The page loads on the host computer itself, but other office PCs time out. Confirm the host network profile is set to Private and that Windows Defender Firewall allows inbound TCP connections on port 8080 for Private networks.
- **QR codes open localhost on a phone:** The QR code was generated while the base URL setting was blank and the server could not see a reachable network address. Set `BASE_URL` to the server's real fixed LAN or VPN address, restart the server, and reprint the affected QR label.
- **Backups fail or show an old-backup warning:** Check that the backup drive or network share is connected, has at least 1 GB of free space, and that the service account has write permission to `BACKUP_DIR` and `BACKUP_MIRROR_DIR`.
- **Remote access does not connect:** Confirm the host computer's VPN client (such as Tailscale) is signed in and running as a service, and that the remote laptop or phone is connected to the same VPN account before opening the browser.
- **The server does not come back after a power cut:** Confirm the BIOS/UEFI is set to power back on after AC power loss if desired, check that the service is configured to start at boot without requiring a desktop sign-in, and inspect the server log for any startup error.

---

## 12. Cost Table

| Item | Cost | Cheapest Acceptable Option | Notes |
| --- | --- | --- | --- |
| **OCPDC Zoning app, Node.js 24, SQLite, Vite/React** | Free | Built-in / open-source | Zero licensing or cloud database fees |
| **Task Scheduler, NSSM, or Linux systemd** | Free | Windows Task Scheduler or NSSM | Built into Windows or free open-source |
| **Tailscale remote access** | Free | Tailscale Free plan | Covers small office private remote access with no port forwarding |
| **Cloudflare Tunnel + Access (optional)** | Free tier | Cloudflare Free plan | Requires an LGU-owned domain name |
| **Host PC & second backup drive** | Existing or one-time hardware | Existing Windows 10/11 Pro PC (8 GB RAM, SSD) + USB backup drive | Keep the backup drive dedicated to backups |
| **UPS battery backup** | One-time hardware cost | Basic 650 VA–1000 VA line-interactive UPS | Essential to protect SQLite and the router during brownouts |
| **Domain name & static public IP (only if public HTTPS is required)** | Ongoing LGU IT cost | Use existing LGU `.gov.ph` subdomain or stay private with Tailscale | Not needed if using Tailscale on the private office network |
| **Electricity** | Ongoing utility cost | Standard single-PC power draw | Keeping one low-power desktop on 24/7 |

---

## Final Installation Checklist

- [ ] Office host PC prepared with Windows 10/11 Pro (or Linux), 8 GB+ RAM, SSD, wired Ethernet, and sleep disabled.
- [ ] Host PC and network switch/router connected to a working UPS.
- [ ] Static local IP or DHCP reservation assigned by LGU IT.
- [ ] Second drive or network share prepared for `BACKUP_DIR` and `BACKUP_MIRROR_DIR`.
- [ ] Node.js 24 LTS installed, project copied, dependencies installed, and client built.
- [ ] Environment settings configured (`PORT`, `HOST`, `BASE_URL`, `BACKUP_DIR`, `BACKUP_MIRROR_DIR`, `SESSION_IDLE_MINUTES`, `VERIFY_PUBLIC`).
- [ ] Service configured (Task Scheduler, NSSM, or systemd) and tested across a full computer reboot.
- [ ] Windows Firewall configured on the Private profile for the application port only.
- [ ] Health page verified from both the host PC and a second office workstation.
- [ ] First Zoning Administrator (and optional system Administrator) account created and staff accounts approved.
- [ ] Manual backup triggered, verified, and confirmed in both primary and mirror backup folders.
- [ ] Remote access (Tailscale recommended) tested from outside the office network.
- [ ] Quarterly restore drill scheduled on the office calendar.

---

## Who Does What

- **LGU IT Administrator:** Assigns the fixed local IP address, configures the Windows Firewall rule, sets up the background service and off-site backup copy, installs and approves the remote access tool (such as Tailscale), maintains Windows updates, and runs the quarterly restore drill.
- **Zoning Administrator (ZA):** Creates or holds the primary ZA account, approves new staff registrations, manages user roles and password resets, reviews the Audit log periodically, configures office-wide printing templates and signatory terms, and decides whether QR token verification is public or office-network-only.
- **Encoders and Monitoring Staff:** Use their own individual accounts with strong 12-character passwords, sign out when leaving a shared desk, and report any browser error or backup warning to the Zoning Administrator or IT immediately.
