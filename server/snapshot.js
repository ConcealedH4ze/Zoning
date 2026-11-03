import fs from 'node:fs'

/** Consistent SQLite snapshot using VACUUM INTO. */
export function snapshotTo(db, destination) {
  if (fs.existsSync(destination)) fs.unlinkSync(destination)
  const escaped = destination.replace(/'/g, "''")
  db.exec(`VACUUM INTO '${escaped}'`)
}

export function timestampForFile(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(
    date.getMinutes(),
  )}${pad(date.getSeconds())}`
}
