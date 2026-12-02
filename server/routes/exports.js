import express from 'express'
import { db } from '../db.js'
import { requireAuth, requireRole } from '../auth.js'
import { wrap } from '../util.js'

const router = express.Router()

async function sendWorkbook(res, filename, sheetName, columns, rows) {
  const ExcelJS = (await import('exceljs')).default
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet(sheetName)
  sheet.columns = columns
  for (const row of rows) sheet.addRow(row)
  sheet.getRow(1).font = { bold: true }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.send(Buffer.from(await workbook.xlsx.writeBuffer()))
}

router.get(
  '/exports/audit',
  requireAuth,
  requireRole('admin', 'za'),
  wrap(async (req, res) => {
    const rows = db
      .prepare(
        `SELECT a.created_at, a.entity_type, a.entity_id, a.action, a.field, a.old_value, a.new_value,
                u.name AS user_name
           FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
          ORDER BY a.id DESC LIMIT 10000`,
      )
      .all()
    await sendWorkbook(res, 'account-audit.xlsx', 'Audit', [
      { header: 'When', key: 'created_at', width: 22 },
      { header: 'Area', key: 'entity_type', width: 12 },
      { header: 'Target', key: 'entity_id', width: 10 },
      { header: 'Action', key: 'action', width: 22 },
      { header: 'Field', key: 'field', width: 18 },
      { header: 'From', key: 'old_value', width: 30 },
      { header: 'To', key: 'new_value', width: 40 },
      { header: 'By', key: 'user_name', width: 24 },
    ], rows)
  }),
)

export default router
