import fs from 'node:fs'
import express from 'express'
import { requireAuth, requireRole } from '../auth.js'
import { backupInfo, createBackup, downloadSnapshot } from '../backup.js'
import { recordAudit } from '../audit.js'
import { wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRole('admin', 'it_admin'))

router.get(
  '/',
  wrap(async (req, res) => {
    res.json(backupInfo())
  }),
)

router.post(
  '/',
  wrap(async (req, res) => {
    const backup = createBackup('manual')
    recordAudit({
      entityType: 'system',
      entityId: 0,
      action: 'backup_create',
      field: 'backup',
      newValue: backup.filename,
      userId: req.user.id,
    })
    res.status(201).json({ backup, ...backupInfo() })
  }),
)

router.get(
  '/download',
  wrap(async (req, res, next) => {
    const file = downloadSnapshot()
    recordAudit({
      entityType: 'system',
      entityId: 0,
      action: 'backup_download',
      field: 'backup',
      newValue: file.filename,
      userId: req.user.id,
    })
    res.download(file.path, file.filename, (error) => {
      fs.unlink(file.path, () => {})
      if (error && !res.headersSent) next(error)
    })
  }),
)

export default router
