export class ApiError extends Error {
  constructor(message, status, data = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.data = data || {}
  }
}

const signalUnauthorized = () => window.dispatchEvent(new CustomEvent('laoag:unauthorized'))

async function request(path, { method = 'GET', body, signal, formData } = {}) {
  const headers = {}
  let payload
  if (formData) {
    payload = formData
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  let response
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      body: payload,
      signal,
      credentials: 'same-origin',
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new ApiError('Cannot reach the server. Check the network connection.', 0, {})
  }

  const contentType = response.headers.get('content-type') || ''
  const data = contentType.includes('application/json') ? await response.json().catch(() => null) : null

  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login' && path !== '/auth/me') signalUnauthorized()
    throw new ApiError(data?.error || `Request failed (${response.status}).`, response.status, data || {})
  }
  return data
}

export const api = {
  get: (path, options) => request(path, options),
  post: (path, body, options) => request(path, { ...options, method: 'POST', body }),
  put: (path, body, options) => request(path, { ...options, method: 'PUT', body }),
  patch: (path, body, options) => request(path, { ...options, method: 'PATCH', body }),
  del: (path, options) => request(path, { ...options, method: 'DELETE' }),
  upload: (path, formData, options) => request(path, { ...options, method: 'POST', formData }),
}

export async function downloadFile(path) {
  let response
  try {
    response = await fetch(`/api${path}`, { credentials: 'same-origin' })
  } catch {
    throw new ApiError('Cannot reach the server. Check the network connection.', 0, {})
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new ApiError(data?.error || 'The export could not be created.', response.status, data || {})
  }
  const blob = await response.blob()
  const disposition = response.headers.get('content-disposition') || ''
  const match = disposition.match(/filename="?([^";]+)"?/)
  return { blob, filename: match ? match[1] : 'export' }
}

export async function downloadFilePost(path, body) {
  let response
  try {
    response = await fetch(`/api${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    })
  } catch {
    throw new ApiError('Cannot reach the server. Check the network connection.', 0, {})
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new ApiError(data?.error || 'The download could not be created.', response.status, data || {})
  }
  const blob = await response.blob()
  const disposition = response.headers.get('content-disposition') || ''
  const match = disposition.match(/filename="?([^";]+)"?/)
  return { blob, filename: match ? match[1] : 'download.xlsx' }
}

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
