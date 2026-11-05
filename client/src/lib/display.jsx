import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useAuth } from './auth.jsx'

/**
 * Reading comfort preferences. Older staff often need larger type, and the
 * choice has to survive a page reload without changing the record data.
 * Preferences are stored per account id so a shared office PC keeps each
 * person's setting.
 */
const DisplayContext = createContext({
  textSize: 'normal',
  setTextSize: () => {},
  contrast: false,
  toggleContrast: () => {},
})

export const TEXT_SIZES = [
  { value: 'normal', label: 'A', title: 'Normal text size' },
  { value: 'large', label: 'A+', title: 'Larger text' },
  { value: 'xlarge', label: 'A++', title: 'Largest text' },
]

export const TEXT_SIZE_LABELS = { normal: 'Normal', large: 'Large', xlarge: 'Largest' }

const storageKey = (name, userId) => `laoag-${name}:${userId ?? 'guest'}`

function readPreference(key, fallback) {
  try {
    const value = localStorage.getItem(key)
    return value === null ? fallback : value
  } catch {
    return fallback
  }
}

function writePreference(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* storage can be unavailable in locked-down browsers */
  }
}

export function DisplayProvider({ children }) {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const [textSize, setTextSizeState] = useState(() => readPreference(storageKey('text-size', null), 'normal'))
  const [contrast, setContrastState] = useState(
    () => readPreference(storageKey('contrast', null), 'normal') === 'high',
  )
  const loadedFor = useRef('guest')

  // Reload the saved choices whenever a different person signs in.
  useEffect(() => {
    const scope = String(userId ?? 'guest')
    if (loadedFor.current === scope) return
    loadedFor.current = scope
    const size = readPreference(storageKey('text-size', userId), 'normal')
    setTextSizeState(TEXT_SIZES.some((item) => item.value === size) ? size : 'normal')
    setContrastState(readPreference(storageKey('contrast', userId), 'normal') === 'high')
  }, [userId])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.textSize = textSize
    root.dataset.contrast = contrast ? 'high' : 'normal'
  }, [textSize, contrast])

  const setTextSize = (value) => {
    if (!TEXT_SIZES.some((item) => item.value === value)) return
    setTextSizeState(value)
    writePreference(storageKey('text-size', userId), value)
  }

  const toggleContrast = () => {
    setContrastState((current) => {
      const next = !current
      writePreference(storageKey('contrast', userId), next ? 'high' : 'normal')
      return next
    })
  }

  return (
    <DisplayContext.Provider value={{ textSize, setTextSize, contrast, toggleContrast }}>
      {children}
    </DisplayContext.Provider>
  )
}

export const useDisplay = () => useContext(DisplayContext)
