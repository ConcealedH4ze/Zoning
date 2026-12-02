/**
 * Certificate signatories and page geometry, shared by the server renderer,
 * the signatory route and the printing screens.
 *
 * An "office" is the position that signs; an `official_terms` row is one person
 * holding that office for a date range. Both the LC and the ZC draw their two
 * signature boxes from the same offices, so one officer change covers both
 * documents.
 */
export const OFFICES = [
  {
    key: 'zoning_officer',
    label: 'Zoning Officer',
    help: 'Signs "Recommending Approval" on LC and ZC certificates.',
  },
  {
    key: 'cpdc',
    label: 'City Planning and Development Coordinator',
    help: 'Signs "Approved by" on LC and ZC certificates.',
  },
  {
    key: 'issuing_officer',
    label: 'Issuing Officer',
    help: 'Optional name beside "Issued by" on the LC payment block.',
  },
]

export const OFFICE_KEYS = OFFICES.map((office) => office.key)

export function officeByKey(key) {
  return OFFICES.find((office) => office.key === key) || null
}

/** Signature boxes per document, in the order they are printed. */
export const DOCUMENT_SLOTS = {
  lc: [
    { slot: 'recommending', office: 'zoning_officer', label: 'Recommending Approval', required: true },
    { slot: 'approving', office: 'cpdc', label: 'Approved by', required: true },
    { slot: 'issuer', office: 'issuing_officer', label: 'Issued by', required: false },
  ],
  zc: [
    { slot: 'recommending', office: 'zoning_officer', label: 'Recommending Approval', required: true },
    { slot: 'approving', office: 'cpdc', label: 'Approved by', required: true },
  ],
}

/**
 * Page sizes and margins taken from the two Word files' section properties:
 * the LC is 8.5 x 13 in with 0.875in / 0.81in side margins, the ZC is Letter
 * with 1in margins and a 2.19in top margin below the letterhead.
 */
export const DOCUMENT_PAGES = {
  lc: {
    widthMm: 215.9,
    heightMm: 330.2,
    margin: { top: 25.4, left: 22.2, right: 20.6, bottom: 9.5 },
  },
  zc: {
    widthMm: 215.9,
    heightMm: 279.4,
    margin: { top: 55.6, left: 25.4, right: 25.4, bottom: 25.4 },
  },
}

/**
 * The letterhead as it sits in the Word page header: three lines at 12pt bold
 * and the office name at 14pt bold, all centred.
 */
export const LETTERHEAD = {
  lc: {
    topMm: 12.7,
    lines: [
      { text: 'REPUBLIC OF THE PHILIPPINES', size: 12 },
      { text: 'PROVINCE OF ILOCOS NORTE', size: 12 },
      { text: 'LAOAG CITY', size: 12 },
      { text: 'OFFICE OF THE CITY PLANNING AND DEVELOPMENT COORDINATOR', size: 14 },
    ],
    imageTopMm: 6,
    imageMaxHeightMm: 22,
  },
  zc: {
    topMm: 12.7,
    lines: [
      { text: 'REPUBLIC OF THE PHILIPPINES', size: 12 },
      { text: 'PROVINCE OF ILOCOS NORTE', size: 12 },
      { text: 'LAOAG CITY', size: 12 },
      { text: 'OFFICE OF THE CITY PLANNING AND DEVELOPMENT COORDINATOR', size: 14 },
    ],
    imageTopMm: 8,
    imageMaxHeightMm: 38,
  },
}

/** Contact lines: 7pt on the LC body and 8pt in the ZC footer, as in Word. */
export const DOCUMENT_FOOTERS = {
  lc: {
    size: 7,
    lines: [
      'Laoag City Hall, Brgy. 10. Tupaz St., Laoag City, Ilocos Norte 2900',
      'Tel No.: (077) 772-0001 loc 264',
      'Email: cpdo@laoagcity.gov.ph',
      'Website: www.laoagcity.gov.ph',
    ],
  },
  zc: {
    size: 8,
    lines: [
      'Laoag City Hall, Brgy. 10. Tupaz St., Laoag City, Ilocos Norte 2900',
      'Tel No.: (077) 772-0001 loc 264',
      'Email: cpdo@laoagcity.gov.ph',
      'Website: www.laoagcity.gov.ph',
    ],
  },
}

export const ACTING_MODES = [
  { key: 'none', label: 'Regular term' },
  { key: 'acting', label: 'Acting' },
  { key: 'oic', label: 'Officer-in-Charge (OIC)' },
]

export const TERM_STATUSES = [
  { key: 'draft', label: 'Draft' },
  { key: 'active', label: 'Active' },
  { key: 'retired', label: 'Retired' },
]
