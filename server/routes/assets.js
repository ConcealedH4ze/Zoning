import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import multer from 'multer'
import { requireAuth, requireRole } from '../auth.js'
import { HttpError, wrap } from '../util.js'
import { assetFilePath, getAssetByHash, MAX_ASSET_SIZE, storeAsset } from '../assets.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ASSET_SIZE + 512 * 1024 }, // Extra headroom so we can return a friendly 422 error
})

const router = express.Router()

/**
 * Upload logo, seal, or signature image.
 * ZA only. PNG, JPEG, WebP up to 2 MB. SVG rejected.
 */
router.post(
  '/',
  requireAuth,
  requireRole('za'),
  upload.single('file'),
  wrap(async (req, res) => {
    if (!req.file) {
      throw new HttpError(422, 'Choose an image file to upload.')
    }

    const asset = storeAsset({
      buffer: req.file.buffer,
      fileName: req.file.originalname,
      userId: req.user.id,
      notes: req.body?.notes || null,
    })

    res.status(asset.alreadyExisted ? 200 : 201).json({ asset })
  }),
)

/**
 * Serve immutable content-addressed asset by SHA-256 hash.
 * Served only from same origin with long-term cache headers.
 */
router.get(
  '/:hash',
  wrap(async (req, res) => {
    const hash = String(req.params.hash || '').toLowerCase()
    const asset = getAssetByHash(hash)
    if (!asset) {
      throw new HttpError(404, 'Asset not found.')
    }

    const filePath = assetFilePath(asset.hash, asset.mime_type)
    if (!fs.existsSync(filePath)) {
      throw new HttpError(404, 'Asset file missing from storage.')
    }

    res.setHeader('Content-Type', asset.mime_type)
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Length', asset.file_size)

    fs.createReadStream(filePath).pipe(res)
  }),
)

export default router
