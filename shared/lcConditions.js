/**
 * Standard and additional conditions printed on the full-page Locational
 * Clearance certificate. All 16 items default to checked so existing records
 * keep their original behavior, while new or edited records can uncheck any
 * condition that does not apply and append custom conditions.
 */

export const LC_CONDITIONS = [
  'All conditions stipulated herein form part of this decision and are subject to monitoring non-compliance there with shall be a cause for cancellation or legal action.',
  'The applicable requirements of other government agencies and applicable provisions of existing laws shall be complied with.',
  'No major expansion, alteration and/or improvement shall be introduced without prior clearance from this Office.',
  'This decision shall not be construed as a certification of this Office as to the ownership by the applicant of the parcel of land subject of this decision.',
  'Any misrepresentation, false statement or allegation material to the issuance of this decision shall be sufficient cause for its revocation.',
  'Any complaint against the issuance of this Clearance found valid after due hearing shall be sufficient cause for its suspension or revocation.',
  'Provisions as to setback, yard requirement, bulk, easement, area, height and other restrictions shall strictly conform with the requirements of the National Building Code and other related laws.',
  'This decision shall be considered automatically revoked if project is not commenced within one (1) year from the date of issue;',
  'Any renovation and/or expansion of the project building subject of this decision shall be subject to DAR conversion requirement. Rules and Regulations and Policies being implemented by this office shall be sufficient cause for revocation and/or imposition of administrative sanctions pursuant to the provisions EO 648, as amended;',
]

export const LC_ADDITIONAL_CONDITIONS = [
  'This shall be without prejudice to the rights and interests of parties having valid claim/s over the lot/s subject of the application.',
  'This Clearance shall not be transferable to another site/person other than applicant.',
  'All aspects of construction shall conform to prevailing construction industry/standards and practices.',
  'This approval is not a permit to construct/develop. Secure the required Building Permit from the Office of the Building Official.',
  'Regular and adequate waste/garbage disposal shall be strictly observed.',
  'Adequate off-street parking space, loading and unloading areas shall be provided within the project site.',
  'Adequate safety measures against fire shall be provided at all times.',
]

export function defaultLcConditions() {
  return {
    standard: Array(LC_CONDITIONS.length).fill(true),
    standardRemoved: Array(LC_CONDITIONS.length).fill(false),
    additional: Array(LC_ADDITIONAL_CONDITIONS.length).fill(true),
    additionalRemoved: Array(LC_ADDITIONAL_CONDITIONS.length).fill(false),
    custom: [],
  }
}

export function normalizeLcConditions(value) {
  let parsed = value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return defaultLcConditions()
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      return defaultLcConditions()
    }
  }
  if (!parsed || typeof parsed !== 'object') return defaultLcConditions()
  return {
    standard: LC_CONDITIONS.map((_, index) =>
      Array.isArray(parsed.standard) && typeof parsed.standard[index] === 'boolean'
        ? parsed.standard[index]
        : true,
    ),
    standardRemoved: LC_CONDITIONS.map((_, index) =>
      Array.isArray(parsed.standardRemoved) && typeof parsed.standardRemoved[index] === 'boolean'
        ? parsed.standardRemoved[index]
        : false,
    ),
    additional: LC_ADDITIONAL_CONDITIONS.map((_, index) =>
      Array.isArray(parsed.additional) && typeof parsed.additional[index] === 'boolean'
        ? parsed.additional[index]
        : true,
    ),
    additionalRemoved: LC_ADDITIONAL_CONDITIONS.map((_, index) =>
      Array.isArray(parsed.additionalRemoved) && typeof parsed.additionalRemoved[index] === 'boolean'
        ? parsed.additionalRemoved[index]
        : false,
    ),
    custom: (Array.isArray(parsed.custom) ? parsed.custom : [])
      .map((item) => {
        if (item && typeof item === 'object') {
          const text = String(item.text ?? '').trim()
          return text ? { text, checked: item.checked !== false } : null
        }
        const text = String(item ?? '').trim()
        return text ? { text, checked: true } : null
      })
      .filter(Boolean)
      .slice(0, 20),
  }
}

export function serializeLcConditions(value) {
  return JSON.stringify(normalizeLcConditions(value))
}
