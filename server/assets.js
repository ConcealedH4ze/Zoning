import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { db } from './db.js'
import { config } from './config.js'
import { HttpError, nowIso } from './util.js'

export const MAX_ASSET_SIZE = 2 * 1024 * 1024 // 2 MB

const MIME_EXTENSIONS = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
}

/**
 * Validates binary signature (magic bytes) to guarantee the file is genuinely
 * a PNG, JPEG, or WebP. SVG and arbitrary uploads are rejected.
 */
export function detectMimeType(buffer) {
  if (!buffer || buffer.length < 12) {
    throw new HttpError(422, 'The uploaded file is empty or corrupted.')
  }

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png'
  }

  // JPEG signature: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }

  // WebP signature: RIFF ... WEBP
  const isRiff = buffer.toString('ascii', 0, 4) === 'RIFF'
  const isWebp = buffer.toString('ascii', 8, 12) === 'WEBP'
  if (isRiff && isWebp) {
    return 'image/webp'
  }

  // Explicit check for SVG/XML text
  const head = buffer.subarray(0, 100).toString('utf8').toLowerCase()
  if (head.includes('<svg') || head.includes('<?xml')) {
    throw new HttpError(422, 'SVG files are not allowed for security reasons. Please upload a PNG, JPEG, or WebP image.')
  }

  throw new HttpError(422, 'Only PNG, JPEG, and WebP images are supported. File signature did not match.')
}

export function assetFilePath(hash, mimeType = null) {
  const ext = mimeType && MIME_EXTENSIONS[mimeType] ? MIME_EXTENSIONS[mimeType] : ''
  // Support both bare hash and hash.ext files
  const barePath = path.join(config.assetDir, hash)
  if (fs.existsSync(barePath)) return barePath
  if (ext) {
    const extPath = path.join(config.assetDir, `${hash}${ext}`)
    if (fs.existsSync(extPath)) return extPath
  }
  // Default path for writing
  return barePath
}

export function getAssetByHash(hash) {
  if (!hash || typeof hash !== 'string' || !/^[a-f0-9]{64}$/i.test(hash)) {
    return null
  }
  return db.prepare('SELECT * FROM assets WHERE hash = ?').get(hash.toLowerCase())
}

export function getAssetById(id) {
  if (!id) return null
  return db.prepare('SELECT * FROM assets WHERE id = ?').get(Number(id))
}

export function storeAsset({ buffer, fileName = 'unnamed', userId = null, notes = null }) {
  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new HttpError(422, 'No image data provided.')
  }

  if (buffer.length > MAX_ASSET_SIZE) {
    throw new HttpError(422, 'File exceeds the 2 MB limit for logos and seals.')
  }

  const mimeType = detectMimeType(buffer)
  const hash = crypto.createHash('sha256').update(buffer).digest('hex').toLowerCase()
  const fileSize = buffer.length
  const sanitizedName = path.basename(fileName || 'image').slice(0, 150)
  const now = nowIso()

  fs.mkdirSync(config.assetDir, { recursive: true })
  const diskPath = path.join(config.assetDir, hash)

  // Write file atomically if not already present
  if (!fs.existsSync(diskPath)) {
    const tempPath = `${diskPath}.tmp-${Date.now()}`
    fs.writeFileSync(tempPath, buffer)
    fs.renameSync(tempPath, diskPath)
  }

  // Insert or fetch existing asset record (content-addressed immutability)
  const existing = db.prepare('SELECT * FROM assets WHERE hash = ?').get(hash)
  if (existing) {
    return {
      ...existing,
      url: `/api/assets/${existing.hash}`,
      alreadyExisted: true,
    }
  }

  const info = db
    .prepare(
      `INSERT INTO assets (hash, mime_type, file_name, file_size, created_by, created_at, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(hash, mimeType, sanitizedName, fileSize, userId ?? null, now, notes ?? null)

  const created = db.prepare('SELECT * FROM assets WHERE id = ?').get(Number(info.lastInsertRowid))
  return {
    ...created,
    url: `/api/assets/${created.hash}`,
    alreadyExisted: false,
  }
}
