import express from 'express'
import { db, getSetting } from '../db.js'
import { config } from '../config.js'
import { requireAuth, requireRole } from '../auth.js'
import { wrap } from '../util.js'

const router = express.Router()
router.use(requireAuth, requireRole('admin', 'it_admin'))

router.get(
  '/overview',
  wrap(async (req, res) => {
    const users = db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
           COUNT(*) AS total
         FROM users`,
      )
      .get()
    res.json({
      pendingUsers: Number(users.pending || 0),
      activeUsers: Number(users.active || 0),
      totalUsers: Number(users.total || 0),
      lastBackupAt: getSetting('last_backup_at'),
      lastDailyBackup: getSetting('last_daily_backup'),
      version: config.version,
      backupFolder: config.backupDir,
    })
  }),
)

export default router
