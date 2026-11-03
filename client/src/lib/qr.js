/** Download a QR data URL as a PNG. Draft images are named so they cannot be mistaken for a final label. */
export function downloadQrImage(dataUrl, docNo, { draft = false } = {}) {
  if (!dataUrl) return
  const base = String(docNo || 'document').replace(/[^\w.-]+/g, '-')
  const anchor = document.createElement('a')
  anchor.href = dataUrl
  anchor.download = `${base}${draft ? '-draft' : ''}-qr.png`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}
