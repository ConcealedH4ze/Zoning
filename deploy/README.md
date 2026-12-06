# Running OCPDC Zoning as a service

> **Windows office-LAN server (recommended for office-only use)?** Follow
> [`windows/README.md`](windows/README.md) and run `deploy\windows\setup.ps1`.
>
> **Publishing on the LGU's own domain over HTTPS?** Follow
> [`INSTALL.md`](INSTALL.md) — it walks through the domain, HTTPS, nginx,
> firewall and backups in plain language. This file only covers the manual
> service templates.

Pick one of the two templates below, adjust the paths and user, then test a
restart while nobody is encoding.

## Linux (systemd)

```bash
sudo cp deploy/zoning.service /etc/systemd/system/zoning.service
sudo systemctl daemon-reload
sudo systemctl enable --now zoning
sudo systemctl status zoning
journalctl -u zoning -f          # live log
```

The unit restarts the server automatically after a crash. `WorkingDirectory`
must be the folder that holds `server/`, `dist/` and `.env`.

## Windows (Task Scheduler or NSSM)

Task Scheduler: import `deploy/windows-task.xml` in Task Scheduler → **Create
Task** → **Import**, then edit the paths and the account. The task runs at
startup whether or not anyone signs in.

NSSM alternative:

```bat
nssm install OCPDC-Zoning "C:\Program Files\nodejs\node.exe" "C:\zoning\server\index.js"
nssm set OCPDC-Zoning AppDirectory "C:\zoning"
nssm set OCPDC-Zoning Start SERVICE_AUTO_START
nssm set OCPDC-Zoning AppStdout "C:\zoning\data\logs\server.log"
nssm set OCPDC-Zoning AppStderr "C:\zoning\data\logs\server.log"
nssm start OCPDC-Zoning
```

## Checklist after installing

1. Open `http://<office-address>:8080/api/health` — `ok` is true and
   `backupOk` is true once a verified backup exists.
2. Set `BASE_URL` in `.env` to the address printed at startup and restart. QR
   codes embed this address, so changing the server's IP means new QR codes;
   old labels keep the old address until reprinted.
3. Set `BACKUP_DIR` to a second drive and `BACKUP_MIRROR_DIR` to another
   location (or a share). Confirm both receive a file after **Back up now**.
4. Kill the server process once and confirm the service brings it back.
5. Restore a snapshot on a scratch copy with `npm run restore -- <file> --yes`
   before relying on the procedure.

## Off-site copies

`BACKUP_MIRROR_DIR` covers a second drive or a mounted share. For a copy that
survives fire, theft or disk loss, copy `BACKUP_DIR` to another PC or a synced
folder on a schedule (robocopy `/MIR`, rsync, or the office's file sync), and
check the newest file there weekly. The copy is only useful if it restores:
run `npm run restore -- <copied-file> --yes` against a scratch `DB_PATH`
occasionally. Keep the copied backups access-restricted — they contain every
record and password hash.

## TLS and remote access

The app speaks plain HTTP and is designed for the office LAN. Do not publish
port 8080 directly. If staff must reach it from outside, put a reverse proxy
with a certificate in front and keep the app bound to loopback:

```caddy
zoning.example.gov.ph {
    reverse_proxy 127.0.0.1:8080
}
```

Caddy obtains and renews the certificate automatically; nginx needs an
equivalent `ssl_certificate` server block with `proxy_pass http://127.0.0.1:8080`.
Set `BASE_URL=https://zoning.example.gov.ph` in `.env` so printed QR codes use
the public address. Session cookies are `SameSite=Lax` and not `Secure` because
the app itself speaks HTTP; the proxy terminates TLS, so keep the app bound to
loopback and never expose 8080. Set `TRUST_PROXY=1` only when the proxy sets the
forwarding header. Test sign-in, one record save and a QR scan through the proxy
before relying on it. Restrict who can reach the proxy; app roles are not a
substitute for network access control.
