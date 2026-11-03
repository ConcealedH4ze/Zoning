/**
 * Session storage for the ZA "don't remind me this session" choice. It is
 * scoped to the signed-in user and expires with the 30-minute idle timeout,
 * the tab, or logout.
 */
const STORAGE_PREFIX = 'laoag:za-lock-bypass:'
const IDLE_MS = 30 * 60 * 1000

export function readZaBypass(userId) {
  if (!userId) return false
  try {
    const raw = JSON.parse(sessionStorage.getItem(`${STORAGE_PREFIX}${userId}`) || 'null')
    if (!raw?.at) return false
    return Date.now() - Number(raw.at) < IDLE_MS
  } catch {
    return false
  }
}

export function armZaBypass(userId) {
  if (!userId) return
  try {
    sessionStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify({ at: Date.now() }))
  } catch {
    /* storage can be unavailable in private mode */
  }
}

/** Clear the "don't remind me" choice on logout. */
export function clearZaBypass() {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index)
      if (key?.startsWith(STORAGE_PREFIX)) sessionStorage.removeItem(key)
    }
  } catch {
    /* nothing to clear */
  }
}
