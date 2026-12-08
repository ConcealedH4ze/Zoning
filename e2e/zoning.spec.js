import { expect, request as apiRequest, test } from '@playwright/test'

const apiBase = 'http://127.0.0.1:8099'
const PASSWORD = 'E2ePassword123!'
let recordId = null
let inspectionId = null

test.describe.configure({ mode: 'serial' })

async function apiSession(username) {
  const api = await apiRequest.newContext({ baseURL: apiBase })
  const login = await api.post('/api/auth/login', { data: { username, password: PASSWORD } })
  expect(login.ok(), await login.text()).toBeTruthy()
  return api
}

async function login(page, username) {
  await page.goto('/login')
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))
}

test.beforeAll(async () => {
  const api = await apiRequest.newContext({ baseURL: apiBase })
  const first = await api.post('/api/auth/register', {
    data: {
      name: 'System Administrator',
      username: 'e2e_admin',
      password: PASSWORD,
      role: 'admin',
    },
  })
  expect(first.status(), await first.text()).toBe(201)

  for (const [username, name, role] of [
    ['e2e_encoder', 'Encoder User', 'encoder'],
    ['e2e_monitoring', 'Monitoring Inspector', 'monitoring'],
    ['e2e_za', 'Zoning Administrator', 'za'],
  ]) {
    const registered = await api.post('/api/auth/register', { data: { name, username, password: PASSWORD, role } })
    expect(registered.status(), await registered.text()).toBe(201)
  }

  const signIn = await api.post('/api/auth/login', { data: { username: 'e2e_admin', password: PASSWORD } })
  expect(signIn.ok(), await signIn.text()).toBeTruthy()
  const listed = await (await api.get('/api/users')).json()
  for (const account of listed.users.filter((entry) => entry.status === 'pending')) {
    const approved = await api.post(`/api/users/${account.id}/approve`, { data: {} })
    expect(approved.ok(), await approved.text()).toBeTruthy()
  }

  // The seeded officer terms are drafts, so a certificate cannot print until
  // the Zoning Administrator confirms them. Do that once for the whole run.
  const za = await apiSession('e2e_za')
  const overview = await (await za.get('/api/signatories')).json()
  for (const office of overview.offices || []) {
    for (const term of office.terms || []) {
      const activated = await za.patch(`/api/signatories/${term.id}`, { data: { status: 'active' } })
      expect(activated.ok(), await activated.text()).toBeTruthy()
    }
  }
  const encoder = await apiSession('e2e_encoder')
  const barangay = await encoder.post('/api/barangays', { data: { number: '1', name: 'E2E Barangay' } })
  expect(barangay.status(), await barangay.text()).toBe(201)
  const lookups = await (await encoder.get('/api/lookups')).json()
  const created = await encoder.post('/api/lc', {
    data: {
      doc_no: 'LC-E2E-0001',
      doc_date: '2026-01-05',
      owner_name: 'E2E Owner',
      barangay_id: (await barangay.json()).barangay.id,
      classification_id: lookups.classifications[0].id,
      land_area: '100',
      lot_no: 'LOT-E2E',
      project_type: 'Residential House',
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  recordId = (await created.json()).record.id

  // A full certificate needs the recorded decision, which only the ZA sets,
  // so the encoder's print test runs on a record the office has decided.
  const saved = await (await za.get(`/api/lc/${recordId}`)).json()
  const decided = await za.put(`/api/lc/${recordId}`, {
    data: {
      doc_no: 'LC-E2E-0001',
      doc_date: '2026-01-05',
      owner_name: 'E2E Owner',
      barangay_id: saved.record.barangay_id,
      classification_id: saved.record.classification_id,
      land_area: '100',
      lot_no: 'LOT-E2E',
      project_type: 'Residential House',
      decision: 'Granted',
      version: saved.record.version,
    },
  })
  expect(decided.ok(), await decided.text()).toBeTruthy()
  const decidedBody = await decided.json()
  const approved = await za.post(`/api/lc/${recordId}/clearance-approval`, {
    data: { version: decidedBody.record.version },
  })
  expect(approved.ok(), await approved.text()).toBeTruthy()

  // Inspections are entered by the Zoning Administrator, who picks the Monitoring inspector.
  const inspectors = await (await za.get('/api/monitoring/inspectors')).json()
  const inspector = inspectors.inspectors.find((entry) => entry.name === 'Monitoring Inspector')
  expect(inspector, JSON.stringify(inspectors)).toBeTruthy()
  const inspection = await za.post('/api/monitoring', {
    data: {
      business_name: 'E2E Hardware Store',
      inspection_date: '2026-01-10',
      business_owner: 'E2E Owner',
      barangay_id: (await barangay.json()).barangay.id,
      lot_no: 'LOT-E2E',
      decision: 'Non-compliant',
      source_module: 'lc',
      source_record_id: recordId,
      inspector_id: inspector.id,
      follow_up_status: 'for_follow_up',
      follow_up_date: '2026-01-20',
    },
  })
  expect(inspection.status(), await inspection.text()).toBe(201)
  inspectionId = (await inspection.json()).record.id

  await za.dispose()
  await encoder.dispose()
  await api.dispose()
})

test('an encoder prints and reprints without involving the ZA', async ({ page }) => {
  await login(page, 'e2e_encoder')
  await expect(page.getByRole('link', { name: 'Monitoring', exact: true })).toHaveCount(0)
  await page.goto(`/lc/${recordId}`)
  await page.getByRole('button', { name: 'Actions' }).click()
  await expect(page.getByRole('menuitem', { name: /Monitor this record/i })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: /Export to Excel/i })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Certificate' }).click()

  const dialog = page.getByRole('dialog')
  // The full certificate is the office Word file: 8.5 × 13 in, not the A4 form.
  await expect(dialog.getByText(/215\.9 × 330\.2 mm/)).toBeVisible()
  await expect(dialog.getByText(/cannot be printed yet/i)).toHaveCount(0)

  const firstDownload = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Print PDF' }).click()
  expect((await firstDownload).suggestedFilename()).toMatch(/\.pdf$/i)

  const reprintButton = dialog.getByRole('button', { name: 'Reprint PDF' })
  await expect(reprintButton).toBeEnabled()

  const secondDownload = page.waitForEvent('download')
  await reprintButton.click()
  expect((await secondDownload).suggestedFilename()).toMatch(/\.pdf$/i)

  // Two prints were recorded, both by the encoder.
  const api = await apiSession('e2e_encoder')
  const preview = await (await api.get(`/api/printing/lc/${recordId}/preview`)).json()
  expect(preview.printCount).toBe(2)
  expect(preview.canReprint).toBe(true)
  await api.dispose()
})

test('the ZA opens the signatories section and the signatories are listed', async ({ page }) => {
  await login(page, 'e2e_za')
  await page.goto('/signatories')
  await expect(page.getByRole('heading', { name: 'Signatories' })).toBeVisible()
  await expect(page.getByText('Officers and CPDC coordinators', { exact: true })).toBeVisible()
  await expect(page.getByText('ENGR. GREGORY C. BARENG')).toBeVisible()
})

test('the ZA inbox loads', async ({ page }) => {
  await login(page, 'e2e_za')
  await page.goto('/za')
  await expect(page.getByRole('heading', { name: 'ZA inbox' })).toBeVisible()
  await expect(page.getByText('Awaiting decision')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Consistency checks' })).toBeVisible()
})

test('the admin audit page shows sessions and a verified chain', async ({ page }) => {
  await login(page, 'e2e_admin')
  await page.goto('/audit')
  await expect(page.getByText('Active sessions')).toBeVisible()
  await expect(page.getByText(/127\.0\.0\.1/).first()).toBeVisible()
  await expect(page.getByText(/Chain verified/)).toBeVisible()
})

test('the administrator sees a verified backup with its mirror copy', async ({ page }) => {
  await login(page, 'e2e_admin')
  await page.goto('/settings')

  await page.getByRole('button', { name: 'Back up now' }).click()
  await expect(page.getByText(/Verification/)).toBeVisible()
  await expect(page.getByText(/^Passed/)).toBeVisible()
  await expect(page.getByText(/Mirror:/)).toBeVisible()

  const api = await apiSession('e2e_admin')
  const info = await (await api.get('/api/admin/backups')).json()
  expect(info.health.lastOkAt).toBeTruthy()
  expect(info.health.error).toBeFalsy()
  expect(info.health.mirrorError).toBeFalsy()
  expect(info.health.stale).toBe(false)
  expect(info.files.length).toBeGreaterThan(0)

  const health = await (await api.get('/api/health')).json()
  expect(health.backupOk).toBe(true)
  await api.dispose()
})

test('monitoring staff reads approved records and inspections without editing', async ({ page }) => {
  await login(page, 'e2e_monitoring')

  // Monitoring lands on the approved-registry dashboard, not the encoder workspace.
  await expect(page.getByText('Dashboard', { exact: true }).first()).toBeVisible()

  // The full LC workspace is closed; its URLs land on the Monitoring Registry.
  await page.goto(`/lc/${recordId}`)
  await page.waitForURL(/\/registry$/)
  await expect(page.getByText('Approved records', { exact: true })).toBeVisible()

  // Inspections are entered by the ZA; Monitoring reads them read-only.
  await page.goto(`/monitoring/${inspectionId}`)
  await expect(page.getByText('E2E Hardware Store').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Edit|Continue draft|Edit submission)$/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Save follow-up' })).toHaveCount(0)

  // The approved LC with its linked inspection is visible in the read-only Inspections view.
  await page.goto('/monitoring')
  await expect(page.locator('table').getByText('E2E Owner').first()).toBeVisible()
  await expect(page.locator('table').getByText('Non-compliant').first()).toBeVisible()

  // Reports show the approved registry and collection summary in read-only mode.
  await page.goto('/reports')
  await expect(page.getByText('Reports', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Total collected this year')).toBeVisible()
})
