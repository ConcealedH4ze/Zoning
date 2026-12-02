import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lcCompleteSchema, monitoringSchema, zcCompleteSchema } from '../shared/schemas.js'
import { toCsv } from '../server/excel.js'

const lcBase = {
  doc_no: '2026-001',
  doc_date: '2026-03-04',
  owner_name: 'Date Owner',
  barangay_id: 1,
  classification_id: 1,
  land_area: '100',
  project_type: 'Residential',
  lot_no: '123',
}

test('a date the calendar does not have is refused', () => {
  for (const doc_date of ['2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-12-00', '0000-01-01']) {
    const result = lcCompleteSchema.safeParse({ ...lcBase, doc_date })
    assert.equal(result.success, false, `${doc_date} should be refused`)
    assert.ok(result.error.issues.some((issue) => issue.path.join('.') === 'doc_date'))
  }

  // A real leap day is still accepted.
  assert.equal(lcCompleteSchema.safeParse({ ...lcBase, doc_date: '2024-02-29' }).success, true)
  assert.equal(lcCompleteSchema.safeParse({ ...lcBase, doc_date: '2026-12-01' }).success, true)
})

test('an optional date is refused only when it is filled in', () => {
  assert.equal(zcCompleteSchema.safeParse({
    doc_no: '2026-ZC-001',
    registered_owner: 'ZC Owner',
    total_area: '80',
    barangay_id: 1,
    date_issued: '2026-02-30',
  }).success, false)

  assert.equal(zcCompleteSchema.safeParse({
    doc_no: '2026-ZC-001',
    registered_owner: 'ZC Owner',
    total_area: '80',
    barangay_id: 1,
    date_issued: '2026-03-07',
    lc_approval_date: '',
  }).success, true)

  assert.equal(monitoringSchema.safeParse({
    inspection_date: '2026-03-01',
    business_name: 'Shop',
    business_owner: 'Owner',
    barangay_id: 1,
    decision: 'Compliant',
    inspector_id: 1,
    follow_up_status: 'resolved',
    follow_up_date: '2026-02-30',
  }).success, false)
})

test('CSV export keeps formula-looking text as text', () => {
  const columns = [
    { key: 'owner_name', label: 'Name' },
    { key: 'amount_paid', label: 'Amount' },
  ]
  const buffer = toCsv(
    { key: 'lc' },
    [
      { owner_name: '=HYPERLINK("http://evil.example","Click")', amount_paid: -25 },
      { owner_name: '+63 917 000 0000', amount_paid: 10 },
      { owner_name: 'Plain Name', amount_paid: 5 },
    ],
    columns,
  )
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '')
  assert.ok(text.includes(`"'=HYPERLINK(""http://evil.example"",""Click"")"`), text)
  assert.ok(text.includes(`'+63 917 000 0000`), text)
  assert.ok(text.includes('\nPlain Name,5') || text.includes('\r\nPlain Name,5'), text)
  // Numbers keep their sign: only strings are treated as possible formulas.
  assert.ok(text.includes(',-25'), text)
})
