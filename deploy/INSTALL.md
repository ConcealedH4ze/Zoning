# Putting the Zoning system online — a step-by-step guide

This guide is written for someone who is not a server expert. Follow it in order.
Every grey box is a command: copy the whole line, paste it into the server's black
window (the "terminal"), and press **Enter**.

The result: staff open **https://zoning.laoag.gov.ph** in any browser, on the office
network or on mobile data, and every QR code printed by the system points at that
same address.

> Replace `zoning.laoag.gov.ph` with the real address the LGU owns, everywhere it
> appears in this guide. It must already be a domain the LGU controls.

---

## Part 1 — What we are building (in one picture)

```
 Staff laptop / phone
        |
        |  https://zoning.laoag.gov.ph   (secure, padlock)
        v
 [ Domain name ]  --- points to --->  [ LGU server, public IP ]
                                            |
                                            |  nginx (the "front door")
                                            |  answers port 443, adds HTTPS
                                            v
                                       Zoning app on 127.0.0.1:8080
                                            |
                                            +--> data/zoning.db   (all records)
                                            +--> /var/lib/zoning/backups (copies)
```

Three pieces, and that is all:

1. **A server** — one LGU computer that stays on, with a fixed (public) internet address.
2. **A domain name** — `zoning.laoag.gov.ph`, pointed at that server.
3. **A "front door" (nginx)** — it accepts the secure connection from the internet and
   passes it to the app. The app itself never faces the internet directly.

Nothing here uses a paid cloud service. All data stays on the LGU server.

---

## Part 2 — What you need before starting

Tick these off first. Missing one of them is the usual reason a deployment stalls.

- [ ] **A server.** Ubuntu Server 24.04 LTS (recommended) or a Windows Server PC.
      Minimum: 4 GB RAM, 2 CPU cores, 100 GB disk. This guide uses Ubuntu.
- [ ] **A fixed public IP address** for that server, given by the LGU's internet
      provider. A home-style connection that changes its address will break the
      domain; ask the ISP for a static IP.
- [ ] **The domain name** and access to its DNS settings. Usually the LGU IT office
      or the web hosting provider holds this login.
- [ ] **Permission to open ports 80 and 443** on the LGU's internet router/firewall,
      forwarded to the server. Ask IT; this is a normal request.
- [ ] **A second disk or network folder** for backups (a USB drive attached to the
      server is acceptable).
- [ ] **A phone with mobile data** for the final QR test.
- [ ] **30–60 minutes** and a maintenance window, because the system restarts once.

One decision to make now: **who is the first Administrator?** On a brand-new database,
the first account created becomes the Administrator, and only that account can
approve the others. Have that person ready at the end of this guide.

---

## Part 3 — Point the domain at the server

This is done in the LGU's DNS control panel (often cPanel, Cloudflare, or a government
DNS portal). Create one record:

| Type | Name | Value | TTL |
| --- | --- | --- | --- |
| A | `zoning` | the server's public IP address, e.g. `203.177.12.34` | 300 |

If the LGU prefers the whole name in the "Name" box, enter
`zoning.laoag.gov.ph.` instead of `zoning`. Leave everything else alone.

Changes take 5–30 minutes to spread. To check from any computer:

```bash
nslookup zoning.laoag.gov.ph
```

The answer must show the server's public IP. If it does not, wait and try again; do
not continue until it is correct. The rest of this guide depends on it.

---

## Part 4 — Prepare the server

Log in to the server (IT will give you a username and the server's address):

```bash
ssh your-username@203.177.12.34
```

### 4.1 Update the system and set the correct time

```bash
sudo apt update && sudo apt upgrade -y
sudo timedatectl set-timezone Asia/Manila
timedatectl
```

The last line must say `Asia/Manila`. Dates, document years and backup timestamps all
depend on this.

### 4.2 Install Node.js, nginx (the front door) and the certificate tool

```bash
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs nginx certbot python3-certbot-nginx
node --version
```

`node --version` must print **v24** or higher. If it prints something like
`v18`, run the two install lines again — the app will not start on an older Node.

### 4.3 Create a dedicated user for the system

The app should not run as your personal login or as `root`.

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin zoning
sudo mkdir -p /opt/zoning /var/lib/zoning/backups
sudo chown -R zoning:zoning /opt/zoning /var/lib/zoning
```

---

## Part 5 — Copy the system onto the server

From your own computer (not the server), copy the whole project folder to the server.
Replace `your-username` and the IP. **Do not copy `node_modules`** — it is rebuilt on
the server; copy everything else, including `dist/` if it is already built.

The simplest reliable way is to zip the folder, copy the zip, and unzip it there:

```bash
# on your own computer, from the folder that contains the project
zip -r zoning-app.zip zoning -x "zoning/node_modules/*" -x "zoning/data/*" \
    -x "zoning/.test-data/*" -x "zoning/test-results/*"
scp zoning-app.zip your-username@203.177.12.34:/tmp/
```

```bash
# on the server
sudo apt install -y unzip
cd /tmp && unzip -q zoning-app.zip
sudo cp -r /tmp/zoning/. /opt/zoning/
sudo chown -R zoning:zoning /opt/zoning
cd /opt/zoning && ls
```

You should see `server`, `client`, `dist`, `package.json`, `deploy` and the rest.

> **Upgrading an existing installation instead?** Skip to Part 11, "Installing a new
> version", so the live database and settings are handled correctly.

### 5.1 Install the app's libraries and build the screens

```bash
cd /opt/zoning
sudo -u zoning npm ci
sudo -u zoning npm run build
```

The first command downloads libraries (a few minutes); the second prepares the web
pages. `npm run build` must finish with a line mentioning `built in …`. A yellow note
about "chunks larger than 500 kB" is normal and harmless.

---

## Part 6 — Fill in the settings file

The app reads one hidden file, `.env`, in `/opt/zoning`. It controls the address in QR
codes, where backups go, and how the app listens.

```bash
sudo -u zoning cp /opt/zoning/.env.example /opt/zoning/.env
sudo -u zoning nano /opt/zoning/.env
```

Set these values (delete the `#` comments only if you want to keep the file tidy):

```ini
# The public address. This is what every QR code will contain.
BASE_URL=https://zoning.laoag.gov.ph

# Only the front door may talk to the app, never the internet directly.
HOST=127.0.0.1
PORT=8080

# The app now sits behind nginx, so it may trust the forwarded address.
TRUST_PROXY=1

# All records in one file here.
DB_PATH=/opt/zoning/data/zoning.db

# Backups on the second disk, plus a second copy somewhere else.
BACKUP_DIR=/mnt/backup/zoning
BACKUP_MIRROR_DIR=/var/lib/zoning/backups

# Keep 60 days of backups instead of 30.
BACKUP_RETENTION=60

# Public QR checking is on (phones can scan without signing in).
VERIFY_PUBLIC=1
ENFORCE_ORIGIN=1
```

Create the backup folder and give the app user permission:

```bash
sudo mkdir -p /mnt/backup/zoning
sudo chown -R zoning:zoning /mnt/backup/zoning
```

Save and close the editor: press **Ctrl+O**, **Enter**, then **Ctrl+X**.

> **Why `HOST=127.0.0.1`?** It means "only this computer may connect". Staff reach the
> app through nginx (the front door) at the domain name, so nothing is lost, and the
> app can never be reached directly from the internet on port 8080.

> **Changing the domain later?** Change `BASE_URL`, restart, and **reprint** any QR
> labels you have already printed. Old labels keep pointing at the old address.

---

## Part 7 — Start it once by hand, to be sure

```bash
cd /opt/zoning
sudo -u zoning npm start
```

Leave it running and, in a **second** terminal on the server, check it answers:

```bash
curl http://127.0.0.1:8080/api/health
```

You should get a short line containing `"ok":true`. On the very first start the app
also prints the address used inside QR codes — it must read
`https://zoning.laoag.gov.ph`.

Press **Ctrl+C** in the first terminal to stop it. Now we make it start by itself.

---

## Part 8 — Make it start automatically and stay running

Copy the ready-made service file and edit two lines if your paths differ:

```bash
sudo cp /opt/zoning/deploy/zoning.service /etc/systemd/system/zoning.service
sudo nano /etc/systemd/system/zoning.service
```

It should contain (the defaults in the file are already correct for this guide):

```ini
[Service]
Type=simple
User=zoning
WorkingDirectory=/opt/zoning
ExecStart=/usr/bin/node server/index.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production
```

Then switch it on:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now zoning
sudo systemctl status zoning
```

`status` must say **active (running)**. If it says "failed", read the reason in the
same panel or with `journalctl -u zoning -n 50 --no-pager`, fix it, and run
`sudo systemctl restart zoning`.

Test that it survives a reboot:

```bash
sudo reboot
```

Wait a minute, log back in, and run `systemctl status zoning` again. It should be
running **without** anyone signing in to the server.

---

## Part 9 — Put nginx in front and switch on HTTPS

### 9.1 The front door

```bash
sudo nano /etc/nginx/sites-available/zoning
```

Paste this, replacing the domain if it differs:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name zoning.laoag.gov.ph;

    # Imports are capped at 15 MB in the app; allow a little more.
    client_max_body_size 20m;

    # Real-time updates (Server-Sent Events) must stream immediately without
    # nginx buffering or closing the long-lived connection.
    location = /api/events {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;

        proxy_buffering off;
        proxy_cache off;
        gzip off;
        proxy_read_timeout 24h;
    }

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;

        # These two lines matter: the app checks that a form was submitted
        # from its own address. Without them, saving records is refused.
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;

        proxy_read_timeout 120s;
    }
}
```

Switch it on and check the spelling:

```bash
sudo ln -s /etc/nginx/sites-available/zoning /etc/nginx/sites-enabled/zoning
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

`nginx -t` must say **syntax is ok** and **test is successful**.

At this point **http://zoning.laoag.gov.ph** should open the login page. If it does
not, see the troubleshooting table in Part 12 before continuing.

### 9.2 The padlock (HTTPS)

```bash
sudo certbot --nginx -d zoning.laoag.gov.ph
```

Answer the questions:

- **Email address:** the office's IT email. Certificate expiry warnings go here.
- **Terms of service:** `A` to agree.
- **Share your email with EFF:** `N` is fine.
- **Redirect HTTP to HTTPS:** choose **2 — Redirect**. This is important: it sends
  every visitor to the secure address.

Certbot edits nginx itself, so no further work is needed. Confirm renewal works:

```bash
sudo certbot renew --dry-run
```

The certificate renews automatically every 90 days. A failure here means the LGU
firewall is blocking port 80 — ask IT to keep port 80 open, not just 443.

Open **https://zoning.laoag.gov.ph** and confirm the padlock appears.

---

## Part 10 — Close the doors that should stay closed

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
sudo ufw status
```

Only **OpenSSH**, **80/tcp** and **443/tcp** should be allowed. Never add 8080: the app
listens on `127.0.0.1` and is not reachable from outside anyway, which is exactly the
intent.

If the LGU has a separate hardware firewall or router in front of the server, ask IT
to:

- forward **80** and **443** to the server's fixed local address, and
- forward nothing else to it.

Test from a phone with **mobile data** (not office Wi-Fi): the login page must load at
`https://zoning.laoag.gov.ph`. That proves the whole path works from outside.

---

## Part 11 — First sign-in, accounts and routine care

### 11.1 Create the accounts

1. Open **https://zoning.laoag.gov.ph**.
2. Create the **first account** — this one becomes the Zoning Administrator and is
   signed in immediately. Use the office's official email-free username (usernames
   only; the system sends no email) and a password of at least 12 characters.
3. Sign in, go to **Users**, and approve the staff accounts: Encoder, Monitoring,
   Zoning Administrator. Passwords must be at least 12 characters; every new user is
   asked to choose their own on first sign-in.

A safe starting set: one Zoning Administrator, two or three Encoders, one Monitoring
account. Add an Administrator only if you want a system-only account that cannot see
zoning records. Do not share logins — every change is recorded against the account
that made it.

### 11.2 Prove the backup works before entering real data

1. Go to **Settings → Backups** and click **Back up now**.
2. Confirm a new file appears in **both** `/mnt/backup/zoning` and
   `/var/lib/zoning/backups`.
3. Download one backup once, to see how it works.

The system also takes its own backup every day shortly after 02:00 and checks each
file for damage before accepting it.

### 11.3 Prove a restore works

Do this now, on a quiet evening, not during an emergency:

```bash
sudo systemctl stop zoning
sudo -u zoning cp /opt/zoning/data/zoning.db /tmp/zoning-before-restore.db
sudo -u zoning npm --prefix /opt/zoning run restore -- /mnt/backup/zoning/<newest-file>.db --yes
sudo systemctl start zoning
```

Sign in and confirm the records are there. Keep the `/tmp` copy until you are happy,
then delete it.

### 11.4 Check a QR code with a phone

Encode one LC (or open an existing record), download or print its QR label, and scan
it with a phone **on mobile data**. The page must open at
`https://zoning.laoag.gov.ph/v/…` and show the document status.

> Labels printed **before** this deployment point at the old address and will not work
> from outside. Reprint them.

### 11.5 Everyday care — who does what

| How often | What | Who |
| --- | --- | --- |
| Daily | Nothing — backups run themselves after 02:00 | — |
| Weekly | Look at **Settings → Backups**: the newest file must be less than a day old, and the folder should show free space | IT |
| Weekly | Copy the newest backup to a USB drive kept in another room, or to the office file server | IT |
| Monthly | Install Ubuntu updates: `sudo apt update && sudo apt upgrade -y`, then reboot when convenient | IT |
| Monthly | Sign in as Administrator and check **Users** for accounts that should be disabled | Admin |
| Quarterly | Repeat the restore test in 11.3 on a spare PC | IT |

A backup kept only on the same server is not a backup: fire, theft or a failed disk
takes both. Keep one copy physically elsewhere.

### 11.6 Installing a new version later

```bash
sudo systemctl stop zoning
# optional: sign in first and use Settings → Backups → Back up now
sudo cp -r /tmp/zoning-new/. /opt/zoning/               # after copying the new files
sudo chown -R zoning:zoning /opt/zoning
cd /opt/zoning && sudo -u zoning npm ci && sudo -u zoning npm run build
sudo systemctl start zoning
curl http://127.0.0.1:8080/api/health
```

The first start after an update runs any database changes automatically and saves a
safety copy **before** touching the data. Still, take a backup first — it costs
nothing.

---

## Part 12 — When something is wrong (plain answers)

| What you see | What it means | What to do |
| --- | --- | --- |
| The domain does not load at all | The name does not point at the server yet, or ports are blocked | `nslookup zoning.laoag.gov.ph` must show the server IP. Then ask IT to forward 80 and 443 |
| **502 Bad Gateway** | nginx is fine but the app is not running | `sudo systemctl status zoning`, then `journalctl -u zoning -n 50 --no-pager` |
| **"Requests from another site are not allowed"** when saving | nginx is not passing the domain name to the app | In the nginx file, keep `proxy_set_header Host $host;` then `sudo systemctl reload nginx` |
| Login page loads but signing in does nothing | The clock is wrong, or HTTPS redirect is misconfigured | `timedatectl` must say `Asia/Manila`; re-run `sudo certbot --nginx -d zoning.laoag.gov.ph` |
| QR opens `localhost` on a phone | `BASE_URL` is empty or wrong | Set `BASE_URL=https://zoning.laoag.gov.ph`, `sudo systemctl restart zoning`, **reprint** the label |
| QR page says **"Not valid yet"** | That is correct for a draft, or an LC without a ZA decision | Finish the record; the ZA sets the Decision |
| Excel import fails at the last step | The file is larger than the 20 MB nginx limit, or the sheet is wrong | Check `client_max_body_size 20m`; choose the matching sheet |
| Live updates stay stuck on "Reconnecting" or need a manual refresh | nginx is buffering or closing `/api/events` | Confirm the `location = /api/events` block has `proxy_buffering off;`, `gzip off;` and `proxy_read_timeout 24h;`, then `sudo systemctl reload nginx` |
| Certificate warning in the browser | Renewal failed, usually because port 80 was closed | `sudo certbot renew --dry-run`; open port 80 and try again |
| "Port already in use" after starting by hand | The service is already running | Use `sudo systemctl restart zoning` instead of `npm start` |
| Everything is slow for many users | One Node process serves everything | Check `uptime`; plan a RAM/CPU increase or ask for a capacity review |

Useful one-liners:

```bash
sudo systemctl status zoning          # is it running?
sudo journalctl -u zoning -f          # live log, Ctrl+C to stop watching
curl http://127.0.0.1:8080/api/health # app answers? shows backup status too
df -h                                 # disk space left
sudo nginx -t                         # is the front door configuration valid?
```

---

## Part 13 — Privacy and security, in one page

This database holds applicants' names, lots, payments and decisions. Under the Data
Privacy Act it is personal data, so:

- **Limit the accounts.** One person, one account. Disable staff accounts the day
  they leave. Never share the Administrator login.
- **Never expose port 8080.** Only nginx (443) faces the internet. Do not "helpfully"
  open 8080 in the router.
- **Treat backups like the original.** They contain every record and password hash.
  Keep the backup folder readable only by the app user, and store the off-site copy
  in a locked cabinet or an access-controlled folder.
- **Keep the server patched.** Monthly `apt upgrade` plus a reboot is enough. Do not
  install other services on this machine.
- **Restrict who can reach the app**, if the office prefers: ask IT to allow only
  government network ranges to port 443 in the router. The application's own roles
  are for staff, not a substitute for network control.
- **Do not reuse the server login.** Give IT their own account; the app runs as the
  separate `zoning` user.
- **Certificates and domains are LGU property.** Keep the Certbot email and DNS
  login in the office's records, not in one person's inbox.

Optional extra protection, for later: an nginx allow-list in the same server block:

```nginx
allow 203.177.12.0/24;   # office public range
deny all;
```

Only do this if staff never need to reach the system from home or the field.

---

## Part 14 — Final checklist

Deployment is finished when every line is true:

- [ ] `nslookup zoning.laoag.gov.ph` shows the server's public IP
- [ ] `https://zoning.laoag.gov.ph` opens with a padlock, from mobile data
- [ ] `systemctl status zoning` says active (running) after a reboot
- [ ] `ufw status` allows only OpenSSH, 80 and 443
- [ ] `curl http://127.0.0.1:8080/api/health` returns `"ok":true`
- [ ] The health line also reports a recent, verified backup
- [ ] The Administrator account exists and staff accounts are approved
- [ ] **Settings → Backups** shows a file in both backup folders
- [ ] One restore has been tested successfully
- [ ] A freshly printed QR label opens the right page on a phone using mobile data
- [ ] The office knows who checks backups weekly and who holds the domain/DNS login

---

## Appendix — If the LGU's internet cannot accept incoming connections

Some government connections cannot open ports 80/443 at all. In that case the server
can still be published through an outbound tunnel — no router changes needed. The
simplest is Cloudflare Tunnel:

```bash
# on the server, as the zoning user, once
curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 \
  -o /usr/local/bin/cloudflared
sudo chmod +x /usr/local/bin/cloudflared
cloudflared tunnel login                       # opens a browser link; sign in with the LGU Cloudflare account
cloudflared tunnel create zoning
cloudflared tunnel route dns zoning zoning.laoag.gov.ph
cloudflared tunnel run --url http://127.0.0.1:8080 zoning
```

Then set `BASE_URL=https://zoning.laoag.gov.ph`, restart the service, and install the
tunnel as a service (`sudo cloudflared service install`) so it starts with the server.
The app still listens only on `127.0.0.1`; the tunnel is the front door instead of
nginx. This option depends on the LGU's ICT policy for third-party services — clear it
with them before using it.

---

*Related: `deploy/README.md` for the service templates, `README.md` for day-to-day
operator instructions, `data/backups/` for restore files.*
